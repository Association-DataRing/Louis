"""Bac à sable de Louis : exécute du Python non fiable et rend les fichiers créés.

Un seul fichier, stdlib uniquement, trois niveaux de confiance :

  serve    root sans privilège (seules capacités : SETUID et SETGID). Reçoit les
           demandes, lance les étapes ci-dessous, tue ce qui dépasse. Ne lit
           jamais un fichier écrit par le code exécuté.
  run      uid 65000. Pose les limites et le filtre seccomp, puis se remplace par
           le code de l'agent.
  collect  uid 65000, après la mort de tout processus du code. Contrôle et
           renvoie les fichiers de output/.
  kill     uid 65000. Tue tous les processus de cet uid.
  wipe     uid 65000. Vide l'espace de travail.

Une exécution à la fois. Si le ménage échoue, le superviseur s'arrête et Docker
relance un conteneur propre.
"""

import base64
import csv
import ctypes
import io
import json
import os
import re
import resource
import select
import shutil
import signal
import socket
import socketserver
import stat
import subprocess
import sys
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler
from xml.parsers import expat

UID = 65000
WORK = "/work"
SOCKET = "/run/sandbox/sandbox.sock"
MB = 1024 * 1024

RUN_SECONDS = min(int(os.environ.get("SANDBOX_RUN_SECONDS", "60")), 120)
QUEUE_SECONDS = 60
MAX_REQUEST = 80 * MB
MAX_FILES = 10
MAX_FILE = 25 * MB
MAX_OUTPUT = 30 * MB
MAX_LOG = 20_000


# ── Étape « run » (uid 65000) ───────────────────────────────────────────────

# Le profil seccomp de Docker bloque déjà une bonne part de ces appels. On ferme
# ici le réseau (y compris la socket du superviseur), les IPC qui survivraient à
# l'exécution, et la surface du noyau dont un script bureautique n'a pas besoin.
DENIED_SYSCALLS = (
    "socket shmget msgget semget mq_open ptrace process_vm_readv "
    "process_vm_writev pidfd_getfd add_key request_key keyctl unshare setns "
    "mount umount2 fsopen open_tree move_mount pivot_root chroot bpf "
    "perf_event_open userfaultfd io_uring_setup"
).split()


def deny_syscalls():
    lib = ctypes.CDLL("libseccomp.so.2", use_errno=True)
    lib.seccomp_init.restype = ctypes.c_void_p
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_rule_add_array.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint, ctypes.c_void_p,
    ]
    lib.seccomp_load.argtypes = [ctypes.c_void_p]
    allow, eperm = 0x7FFF0000, 0x00050001
    ctx = lib.seccomp_init(allow)
    if not ctx:
        raise OSError("seccomp_init")
    for name in DENIED_SYSCALLS:
        number = lib.seccomp_syscall_resolve_name(name.encode())
        if number == -1:
            raise OSError(f"seccomp: appel inconnu {name}")
        if lib.seccomp_rule_add_array(ctx, eperm, number, 0, None) != 0:
            raise OSError(f"seccomp: règle refusée {name}")
    if lib.seccomp_load(ctx) != 0:
        raise OSError("seccomp_load")


def run():
    request = json.load(sys.stdin.buffer)
    os.chdir(WORK)
    for folder in ("input", "output", ".tmp"):
        os.mkdir(folder)
    for item in request["files"]:
        with open(os.path.join("input", os.path.basename(item["name"])), "xb") as f:
            f.write(base64.b64decode(item["data"]))
    with open(".tmp/main.py", "w", encoding="utf-8") as f:
        f.write(request["code"])
    shutil.copytree("/opt/sandbox/mpl", ".tmp/mpl")
    del request

    # Priorité minimale : l'étape « kill » doit pouvoir démarrer pendant une
    # bombe de processus.
    os.nice(19)
    # Premier désigné si la mémoire du conteneur est épuisée.
    with open("/proc/self/oom_score_adj", "w") as f:
        f.write("1000")
    for limit, value in (
        (resource.RLIMIT_CPU, RUN_SECONDS),
        (resource.RLIMIT_AS, 1024 * MB),
        (resource.RLIMIT_FSIZE, 64 * MB),
        (resource.RLIMIT_NPROC, 48),
        (resource.RLIMIT_NOFILE, 256),
        (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(limit, (value, value))
    os.dup2(os.open("/dev/null", os.O_RDONLY), 0)
    for fd, name in ((1, ".tmp/stdout"), (2, ".tmp/stderr")):
        os.dup2(os.open(name, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), fd)
    deny_syscalls()
    os.execve(
        sys.executable,
        [sys.executable, "-I", "-B", "-u", "-X", "utf8", f"{WORK}/.tmp/main.py"],
        {
            "HOME": f"{WORK}/.tmp",
            "TMPDIR": f"{WORK}/.tmp",
            "MPLCONFIGDIR": f"{WORK}/.tmp/mpl",
            "MPLBACKEND": "Agg",
            "OPENBLAS_NUM_THREADS": "1",
            "OMP_NUM_THREADS": "1",
            "LANG": "C.UTF-8",
            "PATH": "/usr/local/bin:/usr/bin:/bin",
        },
    )


# ── Étape « collect » (uid 65000) ───────────────────────────────────────────

class Refused(Exception):
    """Fichier que Louis ne doit pas recevoir. Le message est lu par le modèle."""


OFFICE = {".docx", ".xlsx", ".pptx"}
MAGIC = {".pdf": b"%PDF-", ".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8\xff"}
TEXT = {".csv", ".txt", ".md", ".json"}

# Tout ce qui ferait appeler une adresse distante à l'ouverture du fichier (par
# Word, Excel ou le LibreOffice de l'aperçu) : c'est la seule sortie possible
# pour des données lues ici. Les liens cliquables restent permis.
FORMULA_TAGS = {
    "f", "definedName", "formula", "formula1", "formula2",
    "calculatedColumnFormula", "totalsRowFormula",
}
BAD_FORMULA = re.compile(
    r"\b(WEBSERVICE|IMAGE|IMPORT\w*|DDE|RTD|CALL|REGISTER(\.ID)?|EXEC|EVALUATE|FOPEN)\s*\(|\|\s*'"
    r"|'\s*https?:|(file|ftp|smb):|\\\\|[\"']\s*[/\\]{2}",
    re.I,
)
# Fonctions Excel autorisées, en plus de la liste d'interdits ci-dessus. INDIRECT
# n'y est pas : son adresse peut être assemblée à l'ouverture. LAMBDA et MAP non
# plus : elles appellent une fonction reçue par son nom, donc sans parenthèse.
STRINGS = re.compile(r"\"(?:[^\"]|\"\")*\"|'(?:[^']|'')*'")
COLUMN_QUOTE = re.compile(r"\[[^\]]*[\"']")
# HYPERLINK doit commencer par une adresse en clair, complète ou suivie de « & ».
LINK_CALL = re.compile(r"\bHYPERLINK\s*\(", re.I)
LINK_ARGUMENT = re.compile(r'\s*"((?:[^"]|"")*)"\s*([,)&])')
FUNCTION = re.compile(r"([^\W\d][\w.]*)\s*\(")
SAFE_FUNCTIONS = set("""
ABS ACCRINT ACCRINTM ADDRESS AGGREGATE AMORDEGRC AMORLINC AND ARRAYTOTEXT AVEDEV
AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS CEILING CEILING.MATH CHAR CHOOSE
CHOOSECOLS CHOOSEROWS CLEAN CODE COLUMN COLUMNS CONCAT CONCATENATE CORREL COUNT
COUNTA COUNTBLANK COUNTIF COUNTIFS COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM
COUPPCD CUMIPMT CUMPRINC DATE DATEDIF DATEVALUE DAVERAGE DAY DAYS DAYS360 DB DCOUNT
DCOUNTA DDB DGET DISC DMAX DMIN DOLLARDE DOLLARFR DPRODUCT DROP DSUM DURATION EDATE
EFFECT EOMONTH EVEN EXACT EXP EXPAND FALSE FILTER FIND FIXED FLOOR FLOOR.MATH
FORECAST FORECAST.LINEAR FREQUENCY FV FVSCHEDULE GEOMEAN GROWTH HLOOKUP HOUR HSTACK
HYPERLINK IF IFERROR IFNA IFS INDEX INT INTERCEPT INTRATE IPMT IRR ISBLANK ISERR
ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT ISNUMBER ISO.CEILING ISODD
ISOWEEKNUM ISPMT ISREF ISTEXT LARGE LEFT LEN LET LINEST LN LOG LOG10 LOOKUP
LOWER MATCH MAX MAXA MAXIFS MDURATION MEDIAN MID MIN MINA MINIFS
MINUTE MIRR MOD MODE MODE.SNGL MONTH MROUND N NA NETWORKDAYS NETWORKDAYS.INTL
NOMINAL NOT NOW NPER NPV NUMBERVALUE ODD OFFSET OR PDURATION PERCENTILE
PERCENTILE.EXC PERCENTILE.INC PERCENTRANK PERCENTRANK.INC PI PMT POWER PPMT PRICE
PRODUCT PROPER PV QUARTILE QUARTILE.INC QUOTIENT RAND RANDBETWEEN RANK RANK.AVG
RANK.EQ RATE RECEIVED REPLACE REPT RIGHT ROMAN ROUND ROUNDDOWN ROUNDUP ROW
ROWS RRI RSQ SEARCH SECOND SEQUENCE SIGN SLN SLOPE SMALL SORT SORTBY SQRT
STANDARDIZE STDEV STDEV.P STDEV.S STDEVP SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS
SUMPRODUCT SUMSQ SWITCH SYD T TAKE TBILLEQ TEXT TEXTAFTER TEXTBEFORE TEXTJOIN
TEXTSPLIT TIME TIMEVALUE TOCOL TODAY TOROW TRANSPOSE TREND TRIM TRIMMEAN TRUE TRUNC
TYPE UNICHAR UNICODE UNIQUE UPPER VALUE VALUETOTEXT VAR VAR.P VAR.S VARP VDB VLOOKUP
VSTACK WEEKDAY WEEKNUM WORKDAY WORKDAY.INTL WRAPCOLS WRAPROWS XIRR XLOOKUP XMATCH
XNPV XOR YEAR YEARFRAC YIELD
""".split())
MATH = ("http://schemas.openxmlformats.org/officeDocument/2006/math ",
        "http://purl.oclc.org/ooxml/officeDocument/math ")

# Un champ Word est identifié par son premier mot. Tout champ hors de cette liste
# est refusé, dont ceux qui chargent un autre fichier (INCLUDEPICTURE, LINK, DDE,
# DATABASE, RD).
FIELD_NAME = re.compile(r"[\s\"]*(=|[A-Za-z]+)")
WORD = ("http://schemas.openxmlformats.org/wordprocessingml/2006/main ",
        "http://purl.oclc.org/ooxml/wordprocessingml/main ")
# Zones que Word peut ignorer en entier : un champ doit y tenir tout entier.
COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006 "
BRANCHES = {COMPATIBILITY + "Choice", COMPATIBILITY + "Fallback",
            *(word + "txbxContent" for word in WORD)}
SAFE_FIELDS = set("""
= PAGE NUMPAGES SECTION SECTIONPAGES TOC TC TOA TA XE INDEX REF PAGEREF NOTEREF
STYLEREF SEQ HYPERLINK DATE TIME CREATEDATE SAVEDATE PRINTDATE EDITTIME AUTHOR
LASTSAVEDBY TITLE SUBJECT KEYWORDS COMMENTS FILENAME FILESIZE NUMWORDS NUMCHARS
REVNUM INFO DOCPROPERTY DOCVARIABLE USERNAME USERINITIALS USERADDRESS IF COMPARE
SET ASK FILLIN QUOTE MERGEFIELD MERGEREC MERGESEQ NEXT NEXTIF SKIPIF ADDRESSBLOCK
GREETINGLINE FORMTEXT FORMCHECKBOX FORMDROPDOWN SYMBOL EQ ADVANCE LISTNUM AUTONUM
AUTONUMLGL AUTONUMOUT CITATION BIBLIOGRAPHY BARCODE DISPLAYBARCODE GOTOBUTTON
""".split())
BAD_TAGS = {
    "attachedTemplate", "subDoc", "altChunk", "mailMerge", "externalBook",
    "externalReference", "OLEObject", "oleObject", "control",
}
# Une formule dans un CSV. Les noms de fonctions y sont traduits (SERVICEWEB en
# français) : on refuse donc tout appel, au lieu de lister les noms dangereux.
CSV_CALL = re.compile(r"\w\s*\(|\|")
# Seuls éléments autorisés à pointer vers une adresse externe.
# Le survol (hlinkHover, hlinkMouseOver) n'en fait pas partie : il agit sans clic.
CLICKABLE = {"hyperlink", "hlinkClick"}
# Un lien vers un partage réseau enverrait les identifiants Windows.
WEB_LINK = re.compile(r"(https?|mailto|tel):|(?!\w[\w+.-]*:|[/\\]{2})", re.I)
SVG = "http://www.w3.org/2000/svg "
REMOTE = re.compile(r"^\s*(\w[\w+.-]*:|//|\\\\)", re.I)
BAD_PART = re.compile(
    r"vbaProject|vbaData|macrosheets|dialogsheets|activeX|embeddings/|externalLinks/"
    r"|connections\.xml|queryTables|afchunk",
    re.I,
)
# Parties binaires, reconnues à leur contenu : l'extension ne prouve rien, car
# c'est une relation qui dit à Word ou à LibreOffice comment lire la partie.
IMAGE_PART = re.compile(r"\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|wdp)$", re.I)
IMAGE_MAGIC = (
    b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF8", b"BM", b"II*\x00", b"MM\x00*",
    b"\x01\x00\x00\x00", b"\xd7\xcd\xc6\x9a", b"\x01\x00\x09\x00", b"II\xbc",
)
# Polices (parfois brouillées) et réglages d'imprimante n'ont pas de signature :
# on vérifie que ce n'est pas du XML, quel que soit son encodage.
OPAQUE_PART = re.compile(r"\.(odttf|ttf|fntdata)$|printerSettings\d*\.bin$", re.I)
XML_START = re.compile(rb"[\xef\xbb\xbf\xff\xfe\x00\s]*<\x00*[\w:!?]|\x4c\x6f\xa7\x94")


def web_link(target):
    """Adresse web ou relative. Les lecteurs ignorent espaces et caractères de contrôle."""
    return bool(WEB_LINK.match(re.sub(r"[\x00-\x20\x7f-\xa0\u200b-\u200f\ufeff]", "", target)))


def check_formula(text, name):
    called = {f.upper() for f in FUNCTION.findall(STRINGS.sub('""', text))}
    called = {re.sub(r"^(_XLFN\.|_XLWS\.)+", "", f) for f in called}
    # Un guillemet dans un nom de colonne fausserait le repérage des textes.
    if (
        BAD_FORMULA.search(text) or COLUMN_QUOTE.search(text)
        or "_XLETA." in text.upper() or called - SAFE_FUNCTIONS
    ):
        unknown = ", ".join(sorted(called - SAFE_FUNCTIONS))[:80]
        raise Refused(f"formule non autorisée {unknown} ({name})")
    for call in LINK_CALL.finditer(text):
        address = LINK_ARGUMENT.match(text, call.end())
        joined = address and address[2] == "&"
        if not address or not web_link(address[1]) or (
            joined and not re.match(r"https?://|mailto:|tel:|#", address[1], re.I)
        ):
            raise Refused(f"HYPERLINK sans adresse web en clair ({name})")


def check_field(text, name):
    """`text` : instruction d'un champ, \x00 à la place des champs imbriqués."""
    found = FIELD_NAME.match(text)
    if not text.strip():
        return
    if not found or found[1].upper() not in SAFE_FIELDS:
        raise Refused(f"champ Word non autorisé : {text.strip()[:30]!r} ({name})")
    if found[1].upper() == "HYPERLINK":
        if "\x00" in text or not text[found.end():].strip():
            raise Refused(f"lien dont l'adresse est calculée ({name})")
        for quoted, bare in re.findall(r'"([^"]*)"|(\S+)', text[found.end():]):
            if not web_link(quoted or bare):
                raise Refused(f"lien vers un fichier ou un partage réseau ({name})")


def check_xml(data, name, external=()):
    """Contrôle une partie XML d'un fichier Office sans jamais suivre de lien.

    `external` : relations externes de cette partie, réservées aux liens
    cliquables. Rend celles que déclare la partie, si c'est un fichier .rels."""
    stack, formula, declared = [], [], set()
    # `fields` : champs Word ouverts, chacun [instruction, résultat commencé].
    # `floors` : nombre de champs ouverts à l'entrée de chaque zone ignorable.
    tags, fields, floors = [], [], []

    def in_field():
        """Un champ n'est lu que là où Word le lira aussi, sinon refus."""
        for tag in reversed(tags):
            if tag in BRANCHES:
                break
            if not tag.startswith(WORD) or tag.endswith((" del", " moveFrom")):
                raise Refused(f"champ Word mal placé ({name})")

    def start(tag, raw):
        local = "math" if tag.startswith(MATH) else tag.rsplit(" ", 1)[-1]
        # Ces éléments ne contiennent que du texte. Word et Excel ignoreraient un
        # élément inconnu placé au milieu, pas ce contrôle.
        parent = stack[-1] if stack else ""
        if parent == "instrText" or (parent in FORMULA_TAGS and not (
            local == "f" and parent.startswith("formula") and not "".join(formula).strip()
        )):
            raise Refused(f"élément inattendu dans une formule ou un champ ({name})")
        if local in FORMULA_TAGS and not FORMULA_TAGS.intersection(stack):
            formula.clear()
        # Avant le séparateur, un champ ne contient que son instruction.
        if fields and not fields[-1][1] and local in ("t", "delText", "sym"):
            raise Refused(f"champ Word mal formé ({name})")
        if local in ("fldChar", "instrText", "fldSimple"):
            in_field()
            if not tag.startswith(WORD):
                raise Refused(f"champ Word mal placé ({name})")
        stack.append(local)
        tags.append(tag)
        if tag in BRANCHES:
            floors.append(len(fields))

        # Toutes les valeurs d'un même nom, quel que soit l'espace de noms : un
        # attribut leurre ne doit pas masquer celui que lira Word.
        def values(*wanted):
            return [v for k, v in raw.items() if k.rsplit(" ", 1)[-1] in wanted]

        if local in BAD_TAGS or tag.startswith(SVG) or any(k.endswith((" link", " href")) for k in raw):
            raise Refused(f"contenu lié ou incorporé ({name})")
        if local == "Relationship":
            if any(" " in k for k in raw):
                raise Refused(f"relation invalide ({name})")
            if raw.get("TargetMode", "").strip().lower() == "external" or REMOTE.match(raw.get("Target", "")):
                if not raw.get("Type", "").endswith("/hyperlink"):
                    raise Refused(f"contenu distant lié ({name})")
                if not web_link(raw.get("Target", "")):
                    raise Refused(f"lien vers un fichier ou un partage réseau ({name})")
                declared.add(raw.get("Id"))
        if local not in CLICKABLE and any(
            v in external for k, v in raw.items()
            if k.rpartition(" ")[0].endswith("/relationships") or k.endswith(" relid")
        ):
            raise Refused(f"lien externe détourné ({name})")
        if not web_link(raw.get("href", "")):
            raise Refused(f"lien vers un fichier ou un partage réseau ({name})")
        if local == "fldSimple":
            # Champ imbriqué dans l'instruction d'un autre, comme avec fldChar.
            if fields and not fields[-1][1]:
                fields[-1][0] += "\x00"
            for instruction in values("instr"):
                check_field(instruction, name)
        if local == "fldChar":
            kinds = {v.strip().lower() for v in values("fldCharType")}
            if kinds == {"begin"}:
                if fields:
                    fields[-1][0] += "\x00"
                fields.append(["", False])
            elif len(fields) <= (floors[-1] if floors else 0) or len(kinds) != 1:
                raise Refused(f"champ Word mal formé ({name})")
            elif kinds == {"separate"}:
                fields[-1][1] = True
            else:
                check_field(fields.pop()[0], name)
        if local in ("imagedata", "fill", "image", "stroke", "background"):
            if any(REMOTE.match(v) for v in values("src", "href", "althref")):
                raise Refused(f"image distante liée ({name})")
        if any(v.strip().lower().startswith(("ppaction://program", "ppaction://macro")) for v in values("action")):
            raise Refused(f"action de programme ({name})")
        if local == "cfvo":
            for value in values("val"):
                check_formula(value, name)
        if any("macroEnabled" in v for v in values("ContentType")):
            raise Refused("macros")

    def chars(value):
        if "instrText" in stack:
            if len(fields) <= (floors[-1] if floors else 0) or fields[-1][1]:
                raise Refused(f"champ Word mal formé ({name})")
            fields[-1][0] += value
        elif fields and not fields[-1][1] and value.strip():
            raise Refused(f"champ Word mal formé ({name})")
        elif FORMULA_TAGS.intersection(stack):
            formula.append(value)

    def end(_tag):
        local = stack.pop()
        if tags.pop() in BRANCHES and floors.pop() != len(fields):
            raise Refused(f"champ Word mal formé ({name})")
        if local in FORMULA_TAGS:
            check_formula("".join(formula), name)

    def doctype(*_):
        raise Refused(f"DOCTYPE ({name})")

    parser = expat.ParserCreate(namespace_separator=" ")
    parser.StartElementHandler = start
    parser.CharacterDataHandler = chars
    parser.EndElementHandler = end
    parser.StartDoctypeDeclHandler = doctype
    try:
        parser.Parse(data, True)
    except expat.ExpatError:
        raise Refused(f"XML invalide ({name})")
    if fields:
        raise Refused(f"champ Word mal formé ({name})")
    return declared


def check_office(path):
    try:
        with zipfile.ZipFile(path) as archive:
            parts = archive.infolist()
            names = [p.filename for p in parts]
            if "[Content_Types].xml" not in names:
                raise Refused("ce n'est pas un fichier Office")
            if len(set(n.lower() for n in names)) != len(names):
                raise Refused("parties en double")
            if len(parts) > 5000 or sum(p.file_size for p in parts) > 200 * MB:
                raise Refused("trop volumineux une fois décompressé")
            external = {}
            # Les relations d'abord : elles disent quels liens sont externes.
            for part in sorted(parts, key=lambda p: not p.filename.lower().endswith(".rels")):
                name = part.filename
                # Un graphique PowerPoint embarque ses données en .xlsx.
                if re.search(r"embeddings/[^/]+\.xlsx$", name, re.I):
                    with archive.open(part) as inner:
                        check_office(inner)
                elif BAD_PART.search(name):
                    raise Refused(f"contenu actif ou incorporé ({name})")
                elif name.endswith("/") and part.file_size == 0:
                    continue
                elif IMAGE_PART.search(name):
                    if not archive.read(part).startswith(IMAGE_MAGIC):
                        raise Refused(f"image invalide ({name})")
                elif OPAQUE_PART.search(name):
                    if XML_START.match(archive.read(part)):
                        raise Refused(f"contenu déguisé ({name})")
                else:
                    folder, _, base = name.lower().rpartition("/")
                    rels = f"{folder}/_rels/{base}.rels".lstrip("/")
                    external[name.lower()] = check_xml(
                        archive.read(part), name, external.get(rels, ())
                    )
    except (zipfile.BadZipFile, zipfile.LargeZipFile, EOFError, RuntimeError,
            NotImplementedError):
        raise Refused("ce n'est pas un fichier Office valide")


def check_pdf(path):
    from pypdf import PdfReader
    from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject, StreamObject

    active = {"/JavaScript", "/Launch", "/SubmitForm", "/ImportData", "/GoToR", "/GoToE", "/Rendition"}
    # Script, fichier joint, formulaire XFA, page tirée d'un autre PDF.
    forbidden = {"/JS", "/EF", "/XFA", "/Ref"}
    media = {"/RichMedia", "/Movie", "/Sound", "/Screen", "/3D"}

    def walk(value):
        if isinstance(value, DictionaryObject):
            uri = value["/URI"] if "/URI" in value else ""
            if isinstance(uri, bytes):
                uri = uri.decode("latin-1")
            if "/Base" in value or (isinstance(uri, str) and not web_link(uri)):
                raise Refused("PDF avec un lien vers un fichier ou un partage réseau")
            # `value[clé]` suit les références indirectes, `value.get` non.
            def get(item, key):
                return item[key] if key in item else None

            if (
                forbidden.intersection(value) or get(value, "/Subtype") in media
                # Flux dont le contenu est dans un autre fichier.
                or (isinstance(value, StreamObject) and "/F" in value) or get(value, "/Type") == "/EmbeddedFile"
                or get(value, "/S") in active
            ):
                raise Refused("PDF avec action ou fichier incorporé")
            opening = get(value, "/OpenAction")
            if "/AA" in value or ("/S" in value and "/Next" in value) or (
                isinstance(opening, DictionaryObject) and get(opening, "/S") != "/GoTo"
            ):
                raise Refused("PDF avec action automatique")
            for key in value:
                walk(value.raw_get(key))
        elif isinstance(value, ArrayObject):
            for item in list.__iter__(value):
                walk(item)

    try:
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise Refused("PDF chiffré")
        ids = {(n, gen) for gen, table in reader.xref.items() for n in table}
        ids |= {(n, 0) for n in reader.xref_objStm}
        for number, generation in ids:
            walk(IndirectObject(number, generation, reader).get_object())
    except Refused:
        raise
    except Exception:
        raise Refused("PDF illisible")


def check_csv(text):
    """Refuse les formules, qu'un tableur exécuterait à l'ouverture."""
    csv.field_size_limit(MAX_FILE)
    text = text.lstrip("\ufeff")
    # Première ligne « sep=x » : Excel prend ce séparateur.
    chosen = re.match(r'"?sep=([^\r\n])', text, re.I)
    for delimiter in {",", ";", "\t", "|", *(chosen.groups() if chosen else ())} - {'"', " "}:
        for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter):
            for cell in row:
                cell = cell.strip()
                if cell[:1] in tuple("=+-@＝＋－＠") and (
                    CSV_CALL.search(cell) or BAD_FORMULA.search(cell)
                ):
                    raise Refused(
                        "une ligne ou une cellule CSV commence par = + - ou @ et ressemble"
                        " à une formule : utiliser un fichier .xlsx"
                    )


def read_output(name):
    ext = os.path.splitext(name)[1].lower().replace(".jpeg", ".jpg")
    if ext not in OFFICE and ext not in MAGIC and ext not in TEXT:
        allowed = " ".join(sorted(OFFICE | set(MAGIC) | TEXT))
        raise Refused(f"format non autorisé, formats acceptés : {allowed}")
    path = f"{WORK}/output/{name}"
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise Refused("ce n'est pas un fichier ordinaire")
        if info.st_size == 0:
            raise Refused("fichier vide")
        if info.st_size > MAX_FILE:
            raise Refused("dépasse 25 Mo")
        data = f.read(MAX_FILE + 1)
    if ext in OFFICE:
        check_office(path)
    elif ext in MAGIC:
        if not data.startswith(MAGIC[ext]):
            raise Refused("le contenu ne correspond pas à l'extension")
        if ext == ".pdf":
            check_pdf(path)
    else:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            raise Refused("texte non UTF-8")
        if "\x00" in text:
            raise Refused("texte non UTF-8")
        if ext == ".csv":
            try:
                check_csv(text)
            except csv.Error:
                raise Refused("CSV illisible")
    return data


def read_log(name):
    try:
        fd = os.open(f"{WORK}/.tmp/{name}", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            size = os.fstat(fd).st_size
            if size <= MAX_LOG:
                data = f.read(MAX_LOG)
            else:
                half = MAX_LOG // 2
                head = f.read(half)
                f.seek(-half, os.SEEK_END)
                data = head + b"\n[...]\n" + f.read(half)
        return data.decode("utf-8", "replace")
    except OSError:
        return ""


def collect():
    resource.setrlimit(resource.RLIMIT_AS, (768 * MB, 768 * MB))
    files, refused, total = [], [], 0
    try:
        names = sorted(os.listdir(f"{WORK}/output"))
    except OSError:
        names = []
    for name in names[:100]:
        shown = name.encode("utf-8", "replace").decode()[:120]
        try:
            if len(files) >= MAX_FILES:
                raise Refused(f"plus de {MAX_FILES} fichiers")
            data = read_output(name)
            total += len(data)
            if total > MAX_OUTPUT:
                raise Refused("dépasse 30 Mo au total")
            files.append({"name": shown, "data": base64.b64encode(data).decode()})
        except Refused as reason:
            refused.append({"name": shown, "reason": str(reason)})
        except (OSError, MemoryError, RecursionError):
            refused.append({"name": shown, "reason": "illisible"})
    stderr = read_log("stderr")
    if os.statvfs(WORK).f_bavail == 0:
        # Le message d'erreur du code n'a pas pu s'écrire non plus.
        stderr += "\nespace disque épuisé (256 Mo)"
    json.dump(
        {
            "stdout": read_log("stdout"),
            "stderr": stderr,
            "files": files,
            "refused": refused,
        },
        sys.stdout,
    )


def kill():
    try:
        os.kill(-1, signal.SIGKILL)
    except ProcessLookupError:
        pass


def wipe():
    # Le code a pu retirer ses propres droits sur ses dossiers.
    for folder, children, _ in os.walk(WORK):
        for child in children:
            path = os.path.join(folder, child)
            if not os.path.islink(path):
                os.chmod(path, 0o700)
    for entry in list(os.scandir(WORK)):
        if entry.is_dir(follow_symlinks=False):
            shutil.rmtree(entry.path)
        else:
            os.unlink(entry.path)


# ── Superviseur ─────────────────────────────────────────────────────────────

lock = threading.Lock()


def step(name, **options):
    """Lance une étape sous l'uid sans privilège, avec un environnement vide."""
    return subprocess.Popen(
        [sys.executable, "-I", "-B", "-X", "utf8", __file__, name],
        user=UID, group=UID, extra_groups=[], cwd="/", env={}, umask=0o077,
        start_new_session=True, **options,
    )


def survivors():
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{pid}/status") as f:
                status = f.read()
        except OSError:
            continue
        if f"\nUid:\t{UID}\t" in status and "\nState:\tZ" not in status:
            return True
    return False


def clean(wiped):
    """Aucun processus ni fichier ne doit survivre. Sinon, conteneur neuf."""
    try:
        deadline = time.monotonic() + 15
        while True:
            step("kill").wait(10)
            if not survivors():
                break
            if time.monotonic() > deadline:
                raise RuntimeError("processus survivants")
            time.sleep(0.05)
        if wiped and step("wipe").wait(20) != 0:
            raise RuntimeError("espace de travail non vidé")
    except Exception as error:
        print("ménage impossible, arrêt :", error, file=sys.stderr, flush=True)
        os._exit(1)


def hung_up(connection):
    readable, _, _ = select.select([connection], [], [], 0)
    return bool(readable) and connection.recv(1, socket.MSG_PEEK) == b""


def execute(body, connection):
    started = time.monotonic()
    outcome = "ok"
    try:
        process = step("run", stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
        try:
            process.stdin.write(body)
            process.stdin.close()
        except BrokenPipeError:
            pass
        while process.poll() is None:
            if time.monotonic() - started > RUN_SECONDS:
                outcome = "timeout"
                break
            if hung_up(connection):
                return None
            time.sleep(0.02)
        if outcome == "ok" and process.returncode != 0:
            outcome = "killed" if process.returncode < 0 else "error"
        clean(wiped=False)
        process.wait(5)
        collector = step("collect", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            raw, _ = collector.communicate(timeout=40)
            result = json.loads(raw)
        except (subprocess.TimeoutExpired, ValueError):
            result = {"stdout": "", "stderr": "", "files": [],
                      "refused": [{"name": "output", "reason": "contrôle impossible"}]}
        return {"outcome": outcome, "ms": round((time.monotonic() - started) * 1000), **result}
    finally:
        clean(wiped=True)


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def log_message(self, *_):
        pass

    def reply(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"ok": True})

    def do_POST(self):
        # En développement le service écoute en TCP local : cet en-tête empêche
        # une page web ouverte sur la même machine de l'appeler.
        if self.headers.get("X-Louis-Sandbox") != "1" or self.path != "/run":
            return self.reply(404, {"error": "not_found"})
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self.reply(411, {"error": "length"})
        if not 0 < length <= MAX_REQUEST:
            return self.reply(413, {"error": "too_large"})
        # Le verrou précède la lecture : une seule demande en mémoire à la fois.
        if not lock.acquire(timeout=QUEUE_SECONDS):
            return self.reply(503, {"error": "busy"})
        try:
            body = self.rfile.read(length)
            if len(body) != length:
                return
            result = execute(body, self.connection)
        finally:
            lock.release()
        if result is not None:
            self.reply(200, result)


class UnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


class TcpServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    allow_reuse_address = True


def serve():
    # Seuls autres endroits inscriptibles par tous : y laisser un fichier
    # permettrait de transmettre des données d'une exécution à la suivante.
    for shared in ("/dev/shm", "/dev/mqueue"):
        if os.path.isdir(shared):
            os.chmod(shared, 0o700)
    signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
    clean(wiped=True)
    port = os.environ.get("SANDBOX_TCP_PORT")
    if port:
        server = TcpServer(("0.0.0.0", int(port)), Handler)
    else:
        # Groupe 1001 : celui de l'app, seule autorisée à se connecter.
        os.chown(os.path.dirname(SOCKET), -1, os.getgid())
        os.chmod(os.path.dirname(SOCKET), 0o750)
        if os.path.exists(SOCKET):
            os.unlink(SOCKET)
        os.umask(0o117)
        server = UnixServer(SOCKET, Handler)
    print("sandbox prête", flush=True)
    server.serve_forever()


def health():
    port = os.environ.get("SANDBOX_TCP_PORT")
    family = socket.AF_INET if port else socket.AF_UNIX
    with socket.socket(family, socket.SOCK_STREAM) as s:
        s.settimeout(3)
        s.connect(("127.0.0.1", int(port)) if port else SOCKET)
        s.sendall(b"GET / HTTP/1.0\r\n\r\n")
        with s.makefile("rb") as reply:
            sys.exit(0 if b" 200 " in reply.read() else 1)


if __name__ == "__main__":
    {"serve": serve, "health": health, "run": run, "collect": collect,
     "kill": kill, "wipe": wipe}[sys.argv[1]]()

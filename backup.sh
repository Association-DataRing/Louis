#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Louis : sauvegarde de l'installation Docker Compose standard
#
# Écrit trois fichiers, tous chiffrés avec BACKUP_PASSPHRASE :
#   louis-<date>.dump.gpg       la base (pg_dump, format custom)
#   louis-<date>.files.tar.gpg  les documents (volume MinIO)
#   louis-<date>.env.gpg        le .env, donc ENCRYPTION_KEY : à garder ailleurs
#
# Variables :
#   BACKUP_PASSPHRASE     requise, différente d'ENCRYPTION_KEY
#   BACKUP_DIR            dossier de destination (défaut : ./backups)
#   LOUIS_DIR             dossier d'installation (défaut : celui de ce script)
#
# Rien n'est jamais écrit en clair : tout passe directement dans gpg.
# Restauration : ./restore.sh. Détails : docs/admin/backups.md
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
umask 077

: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE doit être définie (différente de ENCRYPTION_KEY)}"
cd "${LOUIS_DIR:-$(dirname "$0")}"

fail() { echo "[backup] ÉCHEC : $*" >&2; exit 1; }

command -v gpg >/dev/null || fail "gpg est absent (macOS : brew install gnupg, Debian/Ubuntu : apt install gnupg)."
[ -f .env ] || fail "pas de fichier .env dans $PWD. Indiquez le dossier d'installation avec LOUIS_DIR."

DOCKER="docker"; docker info >/dev/null 2>&1 || DOCKER="sudo docker"
compose() { $DOCKER compose -f docker-compose.prod.yml "$@"; }

BACKUP_DIR="${BACKUP_DIR:-./backups}"
BASE="${BACKUP_DIR}/louis-$(date -u +%Y-%m-%dT%H-%M-%SZ)"
mkdir -p "$BACKUP_DIR"

# Une sauvegarde incomplète ne doit pas passer pour une bonne : les fichiers ne
# prennent leur nom définitif qu'une fois les trois réussis.
trap 'rm -f "$BASE".*.partial' EXIT

encrypt() {
  gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
    --passphrase-fd 3 --output "$1.partial" 3< <(printf '%s' "$BACKUP_PASSPHRASE")
}

echo "[backup] base de données"
compose exec -T postgres pg_dump -U louis -d louis -Fc --no-owner --no-acl |
  encrypt "$BASE.dump.gpg" || fail "la base n'a pas pu être sauvegardée."

echo "[backup] documents"
MINIO="$(compose ps -a -q minio)"
[ -n "$MINIO" ] || fail "le conteneur minio n'existe pas."
$DOCKER cp "$MINIO:/data" - |
  encrypt "$BASE.files.tar.gpg" || fail "les documents n'ont pas pu être sauvegardés."

echo "[backup] configuration"
encrypt "$BASE.env.gpg" < .env || fail "le .env n'a pas pu être sauvegardé."

for f in dump files.tar env; do mv "$BASE.$f.gpg.partial" "$BASE.$f.gpg"; done

echo "[backup] terminé :"
du -h "$BASE".*
cat <<MSG

  SECRET : $BASE.env.gpg contient ENCRYPTION_KEY, qui déchiffre
  tous les documents. Rangez-le ailleurs que les deux autres fichiers, et la
  passphrase ailleurs encore. Sans lui, la sauvegarde est inutilisable.
MSG

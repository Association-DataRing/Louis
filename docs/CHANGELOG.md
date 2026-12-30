# Changelog

Toutes les évolutions notables sont documentées ici.

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/).
Versionnement : [SemVer](https://semver.org/lang/fr/).

## [Non publié] — Pré-launch publique

### 2026-12-30 : comptes, partage et sécurité

- **Aperçu Word** : un fichier .docx piégé pouvait exécuter du script dans la
  session de la personne qui l'ouvrait. Mise à jour recommandée à tous.
- **Connexion** : des essais faits par un inconnu ne bloquent plus un utilisateur
  sur un navigateur qu'il a déjà utilisé. Seuls les échecs comptent. Sans Redis,
  les plafonds sont comptés en mémoire au lieu de disparaître.
- **2FA** : secrets chiffrés en base, remplacement impossible sans désactivation
  préalable, réinitialisation par un administrateur (auditée).
- **Mot de passe réinitialisé par un administrateur** : ferme les sessions
  ouvertes du compte.
- **Suppression d'un compte** : refusée tant qu'il partage des données, avec un
  écran de transfert. Ses fichiers sont effacés du stockage.
- **Dernier administrateur** : ne peut plus être désactivé, rétrogradé ou
  supprimé, même par deux actions simultanées.
- **Projets partagés** : un collaborateur ne peut plus en sortir le document d'un
  autre. Le dossier d'un projet ne se supprime plus avant le projet.
- **Adresses saisies** (fournisseur, serveur MCP) : le contrôle porte sur
  l'adresse réellement jointe, redirections comprises.
- **Connexion** : un cabinet entier derrière une même adresse partageait dix
  connexions par quart d'heure. Seuls les échecs sont maintenant comptés.
- **Documents** : supprimer ou déplacer un document ne touche plus la version
  rangée dans un autre dossier, ni celle d'un collègue. Ses versions du même
  dossier le suivent. Un sous-dossier supprimé rend ses pièces au dossier parent.
  Deux enregistrements simultanés ne reçoivent plus le même numéro de version.
- **Équipes d'agents** : douze agents au plus par équipe.
- **Codes 2FA et codes de secours** : chacun ne sert qu'une fois, même envoyé
  deux fois en même temps, y compris pour désactiver la 2FA.
- **Export du journal d'audit** : au-delà de 100 000 lignes, il est refusé avec
  une explication, au lieu d'être tronqué sans prévenir.
- **Outils MCP** : un nom trop long pour OpenAI est raccourci. Les noms complets
  déjà enregistrés restent valables.
- **Chiffrement des anciens documents** : une coupure du script ne peut plus
  rendre un document illisible.
- **Réindexation** : un document modifié dans l'éditeur est réindexé, l'ancienne
  version n'est retirée qu'après une indexation réussie. Comptée dans
  `RATE_LIMIT_UPLOAD_PER_HOUR`.
- **Journal d'audit** : ajout et retrait de collaborateur, transferts, accès d'un
  administrateur à un projet dont il n'est pas membre.
- **Conservation des conversations** : durée réglable dans `/admin/cabinet`.

- **Journaux** : une panne de la base n'y écrit plus le texte des documents, des
  questions ou des réponses.
- **Quota** : les modèles OpenRouter à prix variable (`openrouter/auto`) faisaient
  baisser la consommation. Leur coût est maintenant inconnu, donc non compté.
- **PDF piégé** : un fichier aux centaines de milliers de fragments ne bloque plus
  le serveur.
- **Recherche** : les documents indexés en 0.3.0 avec un modèle local restent
  trouvables après la mise à jour, sans réindexation.
- **Installeur** : le registre donné par `LOUIS_IMAGE` est gardé dans le `.env`.

### 2026-12-30 : interface

- **Chat** : le panneau de document prend 60 % de la largeur au plus. Sur un
  portable, il ne laissait que 264 px à la conversation.
- **Chat** : l'équipe d'agents, les pièces jointes et le texte en cours de saisie
  sont conservés d'un tour à l'autre et au rechargement.
- **Chat** : modifier une question, relancer ou arrêter une réponse ne scinde
  plus la conversation. Les erreurs (plafond, session expirée, trop de messages)
  sont expliquées.
- **Documents** : confirmation avant de perdre une modification non enregistrée ;
  les longs PDF s'ouvrent page par page et défilent jusqu'au passage cité.
- **Recherche** : la barre latérale, la palette et le sélecteur de documents
  cherchent dans tout l'historique, plus seulement dans les 50 derniers éléments.
- **Accessibilité** : contrastes relevés, blocs de code lisibles en thème clair,
  cartes de fournisseur utilisables au clavier.
- **Formulaires** : une saisie refusée (clé d'API, compte, workflow) n'est plus
  effacée.
- **Anglais** : installation, dates et erreurs les plus courantes traduites.

### 2026-12-30 : installation, mises à jour et sauvegardes

- **Sauvegarde** : `backup.sh` et `restore.sh`, livrés par l'installeur, couvrent
  la base, les documents et le `.env`, chiffrés. L'ancien script ne marchait pas
  sur l'installation Docker.
- **Mise à jour** : `update.sh` et `update.ps1` récupèrent aussi le compose de la
  version visée et s'arrêtent en cas d'échec. Instances 0.3.0 et antérieures :
  relancer une fois la commande d'installation, dans le dossier d'origine.
- **Version** : `--tag` accepte `v0.3.0` ou `0.3.0` et s'applique aussi en mise à
  jour. Revenir à la 0.3.0 ou avant est refusé, car cela effacerait des données.
- **Installeur** : s'arrête si Louis est déjà installé dans un autre dossier, au
  lieu de casser l'instance. Il attend que la base réponde avant d'annoncer la fin.
- **HTTPS** : `AUTH_URL=https://…` dans le `.env` rend le cookie de session
  `Secure`. Chacun devra se reconnecter une fois.
- **Réglages** : limites de requêtes, budget de contexte, mémoire, OCR hors ligne
  et `CRON_SECRET` du `.env` arrivent enfin à l'application.
- **Purge des conversations** : appelée chaque jour par le service `cron` si
  `CRON_SECRET` et une durée sont définis.
- **Exploitation** : journaux Docker limités, mémoire de Gotenberg plafonnée,
  index ajoutés sur l'audit, les conversations et les analyses.
- **Publication** : tests avant toute image, `latest` réservé à la plus haute
  version stable, droits du jeton CI réduits.

### 2026-12-30 : réponses justes

- **BODACC** : la recherche ignorait le nom demandé et rendait les dernières
  annonces de France. Elle porte maintenant sur le nom ou le SIREN, et le filtre
  par type d'avis fonctionne.
- **BOFIP** : l'outil cherchait dans les circulaires. Il interroge maintenant la
  doctrine en vigueur publiée par le ministère, et lit une publication entière
  par sa référence BOI.
- **Régénérer** : garde les documents joints, et l'ancienne réponse reste en
  place tant que la nouvelle n'est pas complète.
- **Analyse tabulaire** : un long document est lu en entier, par parties. Avant,
  tout ce qui dépassait 80 000 caractères ressortait « non spécifié ».
- **Pannes du fournisseur** : une réponse coupée n'est plus enregistrée comme
  complète, les nouvelles tentatives se déclenchent, le vrai message s'affiche.
- **Agents** : un agent à court d'appels d'outils conclut au lieu de rendre une
  réponse vide.
- **Stop pendant un outil** : ne bloque plus la conversation.
- **Recherche documentaire** : un mot exact (n° de pourvoi, article) remonte,
  même face à des passages plus proches par le sens.
- **Coûts et plafonds** : comptent tous les appels, chacun au tarif de son
  modèle, y compris les tours arrêtés, l'analyse tabulaire et l'OCR par vision,
  et les imputent à la personne qui les déclenche. **Les montants affichés vont
  donc augmenter**, et un plafond mensuel peut être atteint plus tôt.
- **Judilibre et OCR** : une décision garde son dispositif ; un document numérisé
  de plus de 50 pages signale les pages non lues.
- **Sécurité** : un document joint ne peut plus imiter la fin de son bloc, et la
  consigne de ne pas obéir au contenu des outils s'applique toujours.

### 2026-12-30 : protection des données et des accès

- **Rotation d'`ENCRYPTION_KEY`** : l'ancienne procédure rendait tous les
  documents chiffrés illisibles. Un script re-chiffre maintenant tout sans perte.
- **Mise à jour de la base** : refuse tout changement qui effacerait des données,
  s'applique en une transaction et bloque le démarrage en cas d'échec. La
  protection vaut à partir de cette version : revenir à une version antérieure
  reste dangereux sans sauvegarde.
- **Projets** : un collaborateur retiré n'accède plus à l'historique du projet
  par une ancienne conversation.
- **Connexion** : les essais de mot de passe sont limités par compte, y compris
  hors du formulaire.
- **Actions serveur** : trois fonctions internes acceptaient l'identifiant d'un
  autre utilisateur depuis le navigateur. Elles n'y sont plus exposées.
- **Suppression d'un document** : efface toutes ses versions, leurs fichiers et
  leurs aperçus.
- **Aperçus PDF** : chiffrés comme le document. Pour les anciens :
  `docker compose -f docker-compose.prod.yml run --rm migrate npx tsx
  scripts/encrypt-backfill.ts`.
- **Installeur** : un mot de passe avec `$`, `#` ou une barre oblique inverse
  n'est plus modifié.

### 2026-12-30 : recherche documentaire en local, sans clé Mistral

- **Recherche** : le texte d'une version remplacée n'est plus cité, même si la
  nouvelle n'est pas encore indexée. La recherche dans l'historique d'un projet
  échouait dès qu'elle trouvait un résultat.
- **Consommation** : une réponse arrêtée en route est estimée et compte dans le
  plafond. Plafond atteint, l'OCR passe au moteur local gratuit.
- **Recherche** : avec un modèle d'embedding local et sans clé Mistral, les
  documents étaient indexés mais l'IA n'avait pas l'outil pour les chercher.
  Corrigé.
- **Installeur** : une adresse `localhost` (Ollama détecté, embedding local) est
  convertie en `host.docker.internal`, joignable depuis le conteneur, y compris
  sous Linux. La mise à jour corrige celle du `.env`. Un fournisseur déjà
  enregistré avec `localhost` est à corriger dans Paramètres > Providers.
- **Modèle d'embedding local par défaut** : `bge-m3` (1024 dimensions) remplace
  `nomic-embed-text` (768), refusé par la base.
- **Changement de modèle** : les documents indexés avec l'ancien sont marqués « à
  réindexer ». La réindexation couvre aussi les conversations de projet.
- **Mode strict** (`LOUIS_SSRF_STRICT`) : bloque aussi les noms internes, comme
  `host.docker.internal` ou les services Docker voisins.
- **OCR** : la page de réglage indique à quel provider partent les PDF scannés.

### 2026-12-23 : les agents exécutent du code dans un bac à sable

- **Nouvel outil `run_code`** : un agent écrit du Python pour créer un classeur
  Excel, une présentation, un graphique, un document Word ou PDF, remplir un
  modèle ou faire un calcul. Les fichiers arrivent dans les documents de
  l'utilisateur, avec un aperçu.
- **Isolation** : conteneur `sandbox` sans réseau, sans clé et sans accès aux
  données. Détail et limites dans `docs/security/sandbox.md`.
- **Réglage** : actif par défaut avec `docker-compose.prod.yml`, désactivable
  dans `/admin/cabinet`. Louis fonctionne sans ce service.
- **Gotenberg** passe sur un réseau interne séparé, sans accès à Internet, à la
  base ni au stockage.
- **Conversations** : les arguments des outils (recherche lancée, script exécuté)
  restent visibles après rechargement. Ils n'étaient pas enregistrés.
- **Configuration du cabinet** : le formulaire affichait « enregistré » sans rien
  écrire sur une instance neuve. Corrigé.
- **Aperçu** : il échouait quand le nom du fichier contenait un caractère comme
  « € ». Corrigé.
- **Installeur** : le choix « bloquer le réseau local » (`LOUIS_SSRF_STRICT`)
  était enregistré mais jamais transmis à l'application. Il l'est maintenant.

### 2026-12-23 : stockage de production, MinIO remplacé par SILO

- L'image `minio/minio` n'est plus téléchargeable : l'installeur et
  `docker-compose.prod.yml` échouaient. Le service `minio` utilise désormais
  SILO, un fork maintenu de MinIO, copié sur notre GHCR. Les documents déjà
  stockés restent lisibles, sans migration. Même image en développement.
- **Endpoint OpenAI-compatible** : le badge « UE » affiché d'office est remplacé
  par « Local » ou « À vérifier » selon l'URL, et le modèle par défaut est lu
  sur l'endpoint au lieu de `gpt-3.5-turbo`.
- **DeepSeek** : les outils sont retirés au dernier pas du chat, pour éviter
  qu'un appel d'outil s'affiche en texte brut.
- `.env.example` : retrait des clés de providers et de connecteurs, que
  l'application n'a jamais lues.
- **Dépendances** : Next.js 16.5.3 et les autres paquets de production signalés
  par `npm audit` sont mis à jour. Plusieurs avis publiés depuis août étaient
  critiques, dont des exécutions de code à distance dans Next.js.
- **Sécurité** : un fichier HTML importé s'ouvrait dans l'origine de Louis et
  pouvait y exécuter du script. Il est désormais téléchargé.
- **Image Docker** : l'aperçu et l'extraction des PDF échouaient, faute des
  fichiers de pdfjs et de tesseract. Ils sont maintenant dans l'image.
- **Équipes d'agents** : l'agent qui rédige la synthèse n'a plus d'outil de
  recherche. Il s'appuie sur le travail des autres et garde la production de
  documents.
- **Chat** : les sources trouvées dans les documents sont de nouveau cliquables,
  et l'extrait est surligné même s'il couvre plusieurs lignes. La salle de
  délibération affiche un onglet par tour et une colonne par agent.
- **Analyses tabulaires** : le formulaire propose les modèles activés dans les
  paramètres.
- **Coûts** : les modèles servis par OpenRouter ont un coût estimé, d'après leur
  grille publique (`npm run pricing:sync` la met à jour).

### 2026-06-16 — PDF → Markdown comme représentation canonique

- **Tout PDF devient du Markdown structuré**, qui se substitue au texte brut
  partout où il était consommé (RAG, injection prompt, analyses tabulaires,
  outil `search_documents`, diff de versions, affichage). Unifie le rendu avec
  l'OCR, qui produisait déjà du Markdown — fin de l'incohérence « PDF scanné =
  joli Markdown / PDF texte = texte brut ».
- **Conversion locale souveraine** : `src/lib/pdf/to-markdown.ts` reconstruit
  titres (par taille de police), paragraphes et listes via pdfjs, sans aucune
  clé ni appel externe. Remplace l'extraction texte-brut de `pdf-parse`.
- **OCR pluggable et configurable** (`src/lib/ocr/`) pour les PDF scannés, avec
  une chaîne automatique : Mistral OCR (endpoint dédié) si clé Mistral → sinon
  **OCR par modèle de vision** via une clé dispo (OpenRouter/OpenAI/Anthropic —
  ex. Pixtral via OpenRouter) → sinon **Tesseract local** (rastérisation pdfjs +
  `@napi-rs/canvas`, langue `fra`). Jamais bloquant. Une page **Paramètres → OCR**
  (`settings/ocr`, table `ocr_settings`) permet de forcer un moteur/modèle précis,
  et signale quand on retombe sur Tesseract faute de clé. Louis n'est jamais
  bloqué par l'absence de clé.
- **DocPanel** : bascule « Aperçu PDF / Markdown » — le PDF reste affiché
  fidèlement, et l'utilisateur peut voir le Markdown canonique (ce que l'IA lit)
  avec highlight des citations.
- **Chunking RAG markdown-aware** : un titre Markdown ouvre un nouveau chunk
  (frontière de section → meilleure pertinence).
- Schéma : `documents.text_format` (`'text' | 'markdown'`), appliqué via
  `db:push`. Le PDF original est **conservé** (téléchargement, archivage).
- Nouvelles deps : `@napi-rs/canvas`, `tesseract.js`. `next.config` :
  `serverExternalPackages`. Nouvelle var optionnelle `TESSERACT_LANG_PATH`
  (OCR hors-ligne).

### 2026-05-17 — Extraction de la landing publique

- **Landing + Remotion + page Mentions légales déplacés vers un repo
  séparé** (`louis-landing`, déployable indépendamment sur Vercel pour
  `louis.data-ring.net`). Le repo `louis` ne contient désormais que le
  code de l'application elle-même.
- `src/app/page.tsx` est désormais une simple redirection :
  `/dashboard` si session active, `/login` sinon.
- `src/app/layout.tsx` repassé en metadata minimaliste sans Open Graph
  marketing (`robots: noindex, nofollow`).
- Suppressions : `src/app/legal/`, `remotion/`, `remotion.config.ts`,
  `public/hero-demo.mp4`, `public/hero-poster.jpg`, `public/og-image.png`.
- devDeps retirées : `remotion`, `@remotion/bundler`, `@remotion/cli`,
  `@remotion/google-fonts`, `@remotion/renderer`. Scripts npm
  `video:*` supprimés.
- Bénéfice : ~600 lignes en moins, ~2 Mo d'assets binaires retirés du
  tracking, deploy de la landing découplé du cycle release de l'app.

### Sprint « publication open-source DataRing » — 2026-05-16

**Phase 0 — Audit de réalité features**
- Production de `docs/feature-status.md` : tableau complet 🟢🟡🔴 des
  fonctionnalités annoncées vs. effectivement implémentées
- Identification de 4 zones rouges : sub-APIs PISTE étendues, rate-limit
  Redis, audit log élargi, headers HTTP sécu

**Landing publique — refonte SaaS classique avec vidéo Remotion**
- Refonte complète de `src/app/page.tsx` selon un pattern SaaS classique
  généré via AIDesigner (run d7b753f3) puis porté avec les tokens du repo :
  Nav fixe + hero centré titre serif géant + vidéo qui peek du bas +
  citation Ulpien + section architecture asymétrique 7/5 (carte BYOK +
  terminal .env mock) + souveraineté providers FR/UE/US/auto-hébergés +
  manifeste 5-cards section dark + footer institutionnel
- `remotion/` : composition `LouisDemo` (12s, 1920×1080, 30fps) — intro
  logo + chat avec typewriter sur question avocat + tool call pill
  `legifrance_search` + réponse AI streamée + DocPanel slide-in avec
  highlight cible sur l'article 1245 du Code civil. Loop seamless via
  loopOpacity au boundary.
- Render output : `public/hero-demo.mp4` (885 kB, h264 CRF 23) +
  `public/hero-poster.jpg` (49 kB, frame 180) intégrés dans la hero
  via `<video autoPlay muted loop playsInline preload="metadata">`.
- npm scripts `video:preview` / `video:render` / `video:poster` ajoutés.
- Polices Remotion via `@remotion/google-fonts` (EB Garamond + Geist)
  pour cohérence avec l'identité de la landing.

**Phase 5 — Documentation**
- Création de `docs/` (21 fichiers) :
  - `docs/README.md` : index
  - `docs/installation/` : `docker-compose.md`, `bare-metal.md`
  - `docs/configuration/` : `env-vars.md` (référence exhaustive),
    `providers.md`, `connectors.md`
  - `docs/admin/` : `users.md`, `audit-log.md`, `backups.md`
  - `docs/architecture/` : `overview.md` (diagramme + flux), `data-model.md`
  - `docs/architecture/decisions/` : 4 ADRs (BYOK, AGPL, pgvector,
    MCP-native)
  - `docs/security/` : `threat-model.md` (10 vecteurs), `secret-rotation.md`
  - `docs/user/` : `chat.md`, `documents.md`
  - `docs/feature-status.md` (déjà créé Phase 0)
  - `docs/faq.md`, `docs/glossary.md`

**Phase 4 — Opérationnel & DX**
- Endpoints `/api/health` (liveness simple) et `/api/ready` (readiness avec
  ping DB Postgres + Redis, retourne 503 si une dépendance est down)
- `src/lib/log.ts` : logger minimaliste sans dépendance (~30 lignes)
  qui émet du JSON en prod et du texte humain en dev. Migration des
  `console.warn` de `audit.ts` et `rate-limit.ts`
- `Dockerfile` multi-stage prod (node:24-alpine, output standalone, user
  non-root nextjs, HEALTHCHECK interne) + `.dockerignore`
- `scripts/seed-demo.ts` + `npm run demo` : seed admin + 5 workflows
  juridiques + 1 projet "Affaire pilote" + 3 dossiers documents
  (Contrats / Jurisprudences / Mémos internes). Idempotent.
- `scripts/backup.sh` : pg_dump + chiffrement GPG AES-256 avec passphrase
  séparée d'`ENCRYPTION_KEY` (rotation-friendly)

**Phase 3 — Qualité code**
- Sweep complet des `z.string().uuid()` → `z.uuid()` et `z.string().trim().url()`
  → `z.url()` (5 fichiers, 7 occurrences)
- TypeScript target ES2017 → ES2022 (bundle plus léger, features natives Node 24)
- Token CSS `--success` / `--color-success` ajouté (light: oklch(0.55 0.13 160),
  dark: oklch(0.7 0.14 160)), remplace 6 occurrences de `bg-emerald-*` /
  `text-emerald-*` hardcodées
- Setup Vitest + 15 tests unitaires sur `src/lib/crypto.ts` (round-trip,
  tampering detection, missing key) et `src/lib/rate-limit.ts` (mock Redis,
  buckets, headers IETF)
- Nouveau job CI `Unit tests (Vitest)` + scripts `npm test`, `npm run test:watch`,
  `npm run test:coverage`
- Fix dernier warning ESLint dans `chat-shell.tsx` (`setOpenDoc` wrappé en
  `useCallback` pour stabilité de référence)

**Phase 2 — Durcissement sécurité**
- **Bump Next.js 16.2.3 → 16.2.6** : 3 vulnérabilités high (middleware/proxy
  bypass via dynamic route params, segment-prefetch routes, i18n Pages
  Router) + 1 high (cache poisoning RSC) corrigées
- **Rate-limit Redis** (`src/lib/rate-limit.ts`) sur 3 buckets :
  `chat` (30/min/user), `upload` (60/h/user), `login` (10/15min/IP).
  Fenêtre fixe via INCR+EXPIRE, fail-open si Redis indisponible. Headers
  `RateLimit-*` standardisés (draft IETF) sur les 429
- **Middleware HTTP** (`src/middleware.ts`) avec headers sécu : CSP,
  X-Content-Type-Options, X-Frame-Options DENY, Referrer-Policy strict,
  Permissions-Policy minimal, HSTS en prod
- **Crypto** (`src/lib/crypto.ts`) : cache `scryptSync` au module-load
  (évite 10-100ms par encrypt/decrypt sur chaque appel chat)
- **Sanitization filename** dans `/api/documents/upload` (S3 key) et
  `/api/documents/[id]/file` (Content-Disposition) — protection contre
  les injections CRLF/quote/backslash en header HTTP
- **SSL Postgres strict** : `DATABASE_SSL_REJECT_UNAUTHORIZED=true` par
  défaut, configurable
- **Audit log élargi** : `recordAudit` wiré sur provider.add/delete/toggle,
  connector.add/delete, doc.delete, cabinet.update, auth.login,
  auth.login.failed (avec raison : unknown / inactive / bad_password)
- **CI sécurité** : nouveaux jobs `audit` (`npm audit --omit=dev
  --audit-level=high`) et `licenses` (allowlist explicite compatible
  AGPL via license-checker)
- **SECURITY.md** complètement réécrite : modèle de sécurité explicite,
  mesures de défense en place, bonnes pratiques admin

**Phase 1 — Hygiène publication**
- `package.json` : ajout dépendance `nanoid` explicite (était transitive,
  risque de break sur clean install)
- `.env.example` : ajout `GOTENBERG_URL`, `DATABASE_SSL_*`, futurs
  `RATE_LIMIT_*`
- Réécriture complète du README en cohérence avec `docs/feature-status.md`
  (déclassement Judilibre/JADE/INPI/BODACC → planifié v0.1.x, mention
  honnête des zones partielles et planifiées)
- Identité publique unifiée : **association DataRing** porteur unique du
  projet — 9 références éditoriales antérieures remplacées (footer,
  métadonnées, placeholders cabinet, README, SECURITY)
- Ajout `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1 FR)
- Ajout `GOVERNANCE.md` (processus de décision solo-mainteneur,
  signature DCO, évolution prévue)
- Ajout `SUPPORT.md` (où poser une question / signaler un bug / une
  vulnérabilité)
- Ajout `CODEOWNERS` (D4kooo seul, alpha solo-mainteneur)
- Ajout `.github/dependabot.yml` (npm hebdo groupé par stack, GHA mensuel,
  Docker mensuel)
- `THIRD_PARTY/NOTICE.md` : retrait d'Inter (plus utilisée), ajout
  EB Garamond
- `SECURITY.md` : adresse `security@data-ring.net`

### Ajouté — Sprint « productivité cabinet »

**Killer feature : suivi de coûts**
- Catalogue des tarifs publics par modèle (`src/lib/providers/pricing.ts`)
  avec séparation EUR / USD (pas de conversion automatique)
- Page `/usage` : coût mensuel, tokens entrée / sortie, messages, détail
  par modèle trié par coût desc, total all-time
- Pill « coût estimé » dans le header du chat, à côté des tokens
- Modèles auto-hébergés (Albert, openai-compatible) à 0 — vous payez
  l'infra ailleurs

**Polish / complétude**
- Recherche globale **Cmd+K** : palette de commandes cmdk avec
  Conversations / Projets / Documents / Workflows / Navigation /
  Administration (admin-only)
- **Épingler les conversations** : tri pinned d'abord dans la sidebar,
  icône Pin filled dédiée
- **Export Markdown** d'une conversation (téléchargement Blob côté
  client)
- **Export PDF** via impression navigateur (`/print/chat/[id]` hors
  layout app, prose A4 imprimable, auto-`window.print()`)
- **Versioning des documents** : colonnes `parent_document_id` +
  `version`, item « Uploader nouvelle version » sur chaque ligne, vue
  groupée par famille avec historique repliable
- **Hiérarchie de dossiers** : table `document_folders` self-référencée,
  page `/documents?folder=<id>` avec breadcrumb, sous-menu « Déplacer
  vers (dossier) »

**Robustesse / qualité**
- Enveloppe **`ToolResult` uniforme** pour tous les outils IA (PISTE,
  Pappers, search_documents) — fini les `throw` opaques, le modèle
  reçoit `{ ok, reason, error }` et relaie un message actionnable :
  clé manquante, OAuth expiré, rate limit 429, timeout, 5xx, etc.
  Cache token PISTE invalidé sur 401 pour profiter d'un renouvellement
  silencieux
- **Tabular reviews async** : `runTabularReview` marque les lignes en
  « running » et schedule le traitement via `next/server::after()` —
  fenêtre coulissante de 3 workers concurrents, `<AutoRefresh>` côté
  client poll `router.refresh()` toutes les 2.5s tant qu'il y a du
  travail en vol. Un review de 50 docs ne timeout plus
- **Smoke tests E2E Playwright** : 11 routes principales × titre,
  Cmd+K, composer chat, login / mauvais mdp. Scripts `npm run test:e2e`
  et `test:e2e:ui`

## [Non publié] — Fondations

### Ajouté

**Fondations**
- Bootstrap Next.js 16 + React 19 + Tailwind v4 + shadcn/ui (preset radix-nova)
- React Compiler activé via babel-plugin-react-compiler
- Authentification NextAuth v5 (Credentials, sessions JWT, bcrypt)
- Chiffrement AES-256-GCM (`src/lib/crypto.ts`) avec dérivation scrypt
  depuis `ENCRYPTION_KEY` — utilisé pour toutes les clés tierces stockées
- Schéma Drizzle : `users`, `provider_keys`, `conversations`, `messages`,
  `connector_keys`, `documents`
- Docker Compose : Postgres 16 + pgvector, Redis 7, MinIO

**Landing publique**
- Page d'accueil avec sections Manifeste, Comment ça marche (4 étapes),
  Pour qui (cabinets / directions juridiques / juristes indépendants), CTA
- Header sticky, favicon SVG bleu de France, métadonnées Open Graph + Twitter
- Citation d'Ulpien et référence à Saint Louis sous le chêne de Vincennes

**Providers IA BYOK (`/providers`)**
- Catalogue de 7 providers : Mistral, Scaleway, OVH, Albert (Etalab),
  Anthropic, OpenAI, endpoint OpenAI-compatible (Ollama, vLLM, etc.)
- Badges de souveraineté FR / UE / US sur chaque clé
- Test de connexion via `/models` (Bearer ou x-api-key selon provider)
- Toggle actif + défaut par type
- Dialog d'ajout avec groupe Souverains / US dans le select

**Connecteurs juridiques BYOK (`/connectors`)**
- Catalogue : PISTE (passerelle Légifrance / Judilibre / JADE / INPI /
  BODACC) et Pappers
- Credentials JSON chiffrées en blob, champs dynamiques selon le type
- Badges "Débloque : …" pour pédagogie

**Chat streaming (`/chat`)**
- Sidebar des 30 dernières conversations, "Nouvelle conversation"
- Sélecteur de provider avec badge souveraineté visible
- Rendu markdown des réponses (react-markdown + GFM + tailwindcss/typography)
- Persistance auto (conversationId via messageMetadata du stream)
- System prompt FR anti-hallucination
- Joindre des documents au prompt via popover + chips
- **Tool calling** : Pappers (search + get) et Légifrance via PISTE
  (OAuth2 client_credentials + cache de token in-memory)
- UI tool parts compacts avec spinner / icône / résumé d'input
- **DocPanel side-by-side** : preview PDF natif via react-pdf,
  citations cliquables avec quote highlighting
- **Workflows** : bibliothèque de prompts cabinet + picker dans le composer
- **Projets** : conteneurs dossier client, move-to-project depuis
  Conversation et Document
- **Mentions de documents** dans les réponses cliquables (restent
  cliquables après reload)
- Mobile drawer hamburger

**Documents (`/documents`)**
- Upload PDF / DOCX / texte jusqu'à 25 Mo
- Stockage S3-compatible (MinIO en dev, Scaleway / OVH / AWS en prod)
- Extraction texte serveur : pdf-parse v1 (bundlé, sans worker) + mammoth
- Cap à 500 000 caractères avec badge "tronqué"
- RAG : chunking + embeddings Mistral + recherche vectorielle pgvector
- Liste avec icônes par type, taille formatée, état d'extraction

**Analyses tabulaires (`/tabular-reviews`)**
- Excel-style : sélection de N documents, définition de colonnes prompts,
  extraction structurée via `generateObject` + Zod
- Statut par ligne (pending / running / ok / error) avec relance ciblée

**Multi-utilisateur (`/admin`)**
- RBAC admin / member, page admin/users (create / toggle / role / delete)
- Pages `/profile` (informations + change password)

**Paramètres**
- Affichage email / dernière connexion / date de création
- Changement de nom affiché
- Changement de mot de passe (bcrypt.compare + bcrypt.hash 12 rounds,
  min 10 caractères, validation zod)

**Quincaillerie**
- GitHub Actions : CI lint + build sur push/PR vers main
- CONTRIBUTING.md, SECURITY.md, CHANGELOG.md, .nvmrc (Node 24)
- Issue templates (bug.yml, feature.yml, config.yml) et PR template
- README marketing avec badges, manifeste, roadmap publique

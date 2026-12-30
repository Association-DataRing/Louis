# Variables d'environnement

Référence exhaustive. La source de vérité est [`../../.env.example`](../../.env.example).

Avec l'installation Docker, ces lignes vont dans le `.env` du dossier
d'installation. Pour les appliquer :
`docker compose -f docker-compose.prod.yml up -d`. Une variable vide équivaut à
une variable absente. La base, Redis, le stockage et Gotenberg sont déjà réglés
dans le compose.

## Application

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `NODE_ENV` | non | `development` | `production` active HSTS, désactive le logger texte humain |
| `NEXT_PUBLIC_APP_URL` | non | `http://localhost:3000` | Ancien nom d'`AUTH_URL`, encore lu à défaut, hors Docker |
| `PORT` | non | `3000` | Port d'écoute Next |
| `HOSTNAME` | non | `0.0.0.0` | Bind address (utile en container) |

## Base de données

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `DATABASE_URL` | **oui** | — | Chaîne Postgres. Format : `postgresql://user:pass@host:port/db` |
| `DATABASE_SSL` | non | `false` | Force SSL même sans `sslmode=` dans l'URL |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | non | `true` | Refuser les certificats non signés. **Ne mettre `false` que pour un Postgres self-hosted avec cert auto-signé.** |

## Redis

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `REDIS_URL` | non | `redis://localhost:6379` | Utilisé pour le rate-limit. Si Redis est arrêté, les mêmes plafonds sont comptés en mémoire, et le journal le signale |

## Stockage S3-compatible

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `S3_ENDPOINT` | **oui en prod** | — | URL du provider S3 (vide → AWS default) |
| `S3_REGION` | non | `eu-west-3` | Région bucket |
| `S3_BUCKET` | non | `louis` | Nom du bucket (créé auto au premier upload si possible) |
| `S3_ACCESS_KEY_ID` | **oui** | — | |
| `S3_SECRET_ACCESS_KEY` | **oui** | — | |
| `S3_FORCE_PATH_STYLE` | non | auto | `true` pour MinIO. Détecté auto si `S3_ENDPOINT` contient `localhost` |

## Authentification

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `AUTH_SECRET` | **oui** | — | Secret JWT NextAuth. **Générer via `openssl rand -base64 32`**. Différent entre environnements. |
| `AUTH_URL` | derrière un proxy HTTPS | (vide) | Adresse publique avec le protocole, par exemple `https://louis.cabinet.fr`. En HTTPS, le cookie de session devient `Secure` et la connexion ne marche plus que par cette adresse. Vide : accès direct en HTTP, cookie sans `Secure` |

## Chiffrement

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `ENCRYPTION_KEY` | **oui** | aucun | Clé maîtresse AES-256-GCM : clés de providers et de connecteurs, et clé de chaque document. **Générer via `openssl rand -base64 32`**. Ne jamais la remplacer à la main, cf. [`security/secret-rotation.md`](../security/secret-rotation.md) |

## Génération de documents

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `GOTENBERG_URL` | non | — | URL Gotenberg pour le rendu DOCX→PDF. Fallback : LibreOffice local, puis HTML mammoth. Cf. [`installation/docker-compose.md`](../installation/docker-compose.md) |

## Exécution de code

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `LOUIS_SANDBOX_URL` | non | (vide) | Adresse du service `sandbox` : `unix:/run/sandbox/sandbox.sock` (posée par `docker-compose.prod.yml`) ou `http://127.0.0.1:3002` en développement. Vide = outil `run_code` absent. Cf. [`security/sandbox.md`](../security/sandbox.md) |

## OCR local

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `TESSERACT_LANG_PATH` | non | (vide) | Dossier contenant `fra.traineddata.gz`. Vide : Tesseract télécharge ce fichier au premier usage |

Avec Docker, sans accès à Internet : télécharger
[`fra.traineddata.gz`](https://cdn.jsdelivr.net/npm/@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz)
ailleurs, puis, dans le dossier d'installation :

```bash
docker compose -f docker-compose.prod.yml cp fra.traineddata.gz app:/tessdata/
echo "TESSERACT_LANG_PATH=/tessdata" >> .env
docker compose -f docker-compose.prod.yml up -d
```

## Contexte et mémoire

| Variable | Défaut | Description |
|---|---|---|
| `LOUIS_CONTEXT_BUDGET_TOKENS` | `100000` | Taille maximale de l'historique envoyé au modèle. À baisser sous la fenêtre d'un petit modèle local |
| `LOUIS_MEMORY_EXTRACTION` | (vide) | `1` : extrait les faits durables des conversations de projet, à valider dans les réglages. Coûte un appel au modèle par échange |

## Purge des conversations

Efface les conversations inactives depuis N jours, sauf les épinglées. Les
documents et le journal d'audit sont conservés. Désactivée par défaut : il faut
les deux réglages ci-dessous.

1. `CRON_SECRET` dans le `.env` (`openssl rand -hex 32`). Le service `cron` du
   compose appelle alors `/api/cron/retention` une fois par jour, et au démarrage.
2. La durée de conservation, dans `/admin/cabinet`. Champ vide : aucune purge.

Vérifier : `docker compose -f docker-compose.prod.yml logs cron`. Hors Docker,
une ligne de cron suffit :

```cron
0 4 * * * curl -fsS -X POST -H "x-cron-secret: VOTRE_CRON_SECRET" http://localhost:3000/api/cron/retention
```

## Rate-limiting

Les limites s'appliquent par utilisateur, sauf `LOGIN` (par IP) et `ACCOUNT`
(par email). `0` désactive la limite.

| Variable | Défaut | Description |
|---|---|---|
| `RATE_LIMIT_CHAT_PER_MINUTE` | `30` | Requêtes chat / minute / user |
| `RATE_LIMIT_UPLOAD_PER_HOUR` | `60` | Uploads et réindexations de documents / heure / user |
| `RATE_LIMIT_LOGIN_PER_15MIN` | `10` | Tentatives login / 15 min / IP, sauf depuis un navigateur déjà connecté à ce compte |
| `RATE_LIMIT_ACCOUNT_PER_15MIN` | `20` | Échecs de connexion / 15 min / email, tous chemins confondus. Une connexion réussie ne compte pas. Un navigateur déjà connecté à ce compte a son propre compteur : des essais faits par un inconnu ne le bloquent pas. Tous ces navigateurs réunis : 3 fois ce plafond |
| `RATE_LIMIT_TOTP_PER_15MIN` | `10` | Essais de code 2FA / 15 min / compte |

## Providers IA et connecteurs juridiques

Aucune variable : les clés (Mistral, Anthropic, PISTE, Pappers…) se saisissent
par utilisateur dans **Paramètres > Providers** et **Paramètres >
Connecteurs**, où elles sont chiffrées en base.

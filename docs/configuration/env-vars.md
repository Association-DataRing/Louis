# Variables d'environnement

Référence exhaustive. La source de vérité est [`../../.env.example`](../../.env.example).

## Application

| Variable | Requis | Défaut | Description |
|---|---|---|---|
| `NODE_ENV` | non | `development` | `production` active HSTS, désactive le logger texte humain |
| `NEXT_PUBLIC_APP_URL` | non | `http://localhost:3000` | URL publique de l'app, utilisée par certains links générés serveur |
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
| `REDIS_URL` | non | `redis://localhost:6379` | Utilisé pour le rate-limit. Si Redis est down, fail-open (autorise mais log) |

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

## Rate-limiting

Toutes les limites s'appliquent **par utilisateur authentifié** sauf
`login` qui s'applique **par IP** et `account` **par email**. Mettre à `0` désactive le bucket.

| Variable | Défaut | Description |
|---|---|---|
| `RATE_LIMIT_CHAT_PER_MINUTE` | `30` | Requêtes chat / minute / user |
| `RATE_LIMIT_UPLOAD_PER_HOUR` | `60` | Uploads et réindexations de documents / heure / user |
| `RATE_LIMIT_LOGIN_PER_15MIN` | `10` | Tentatives login / 15 min / IP, sauf depuis un navigateur déjà connecté à ce compte |
| `RATE_LIMIT_ACCOUNT_PER_15MIN` | `20` | Échecs de connexion / 15 min / email, tous chemins confondus. Une connexion réussie ne compte pas. Un navigateur déjà connecté à ce compte a son propre compteur : des essais faits par un inconnu ne le bloquent pas. Tous ces navigateurs réunis : 3 fois ce plafond |

## Providers IA et connecteurs juridiques

Aucune variable : les clés (Mistral, Anthropic, PISTE, Pappers…) se saisissent
par utilisateur dans **Paramètres > Providers** et **Paramètres >
Connecteurs**, où elles sont chiffrées en base.

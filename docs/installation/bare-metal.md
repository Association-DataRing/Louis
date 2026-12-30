# Installation bare-metal (sans Docker)

Pour les administrateurs qui veulent piloter chaque composant directement.

## Composants externes

Mettez en place vous-mêmes :

| Service | Version | Notes |
|---|---|---|
| PostgreSQL | ≥ 16 | Avec extension `pgvector` activée |
| Redis | ≥ 7 | Cache + rate-limit |
| Stockage S3-compatible | — | MinIO, Scaleway Object Storage, OVH, AWS S3 |
| Gotenberg (optionnel) | 8 | DOCX → PDF fidèle |

Pointer Louis vers chacun via les variables d'env — cf.
[`../configuration/env-vars.md`](../configuration/env-vars.md).

## Pré-requis Node

- **Node.js 24 LTS** (cf. `.nvmrc`)
- npm ≥ 10

## Build et démarrage

```bash
git clone https://github.com/Association-DataRing/Louis.git
cd louis

# Configuration
cp .env.example .env
# Remplir DATABASE_URL, REDIS_URL, S3_*, AUTH_SECRET, ENCRYPTION_KEY, etc.

npm ci
npm run db:setup
ADMIN_EMAIL=admin@cabinet.fr ADMIN_PASSWORD="..." npm run db:seed

npm run build
npm start
```

L'app écoute sur `http://localhost:3000` (configurable via `PORT`).

> `npm start` suffit pour essayer. En service permanent, utilisez le serveur
> autonome décrit dans [Process supervisor](#process-supervisor) : c'est celui de
> l'image Docker.

## Reverse proxy

Devant Louis, placer Caddy / Nginx / Traefik en HTTPS. Configurer :

- `X-Forwarded-For` correctement (sinon rate-limit login devient global)
- HSTS (déjà servi par Louis en `NODE_ENV=production`, mais doublez en proxy)
- WebSocket / SSE upstream pour les streams chat
- `AUTH_URL=https://louis.exemple.fr` côté Louis, puis redémarrer. Sans elle, le
  cookie de session n'est pas `Secure`. Avec elle, la connexion ne marche plus
  que par cette adresse.

Exemple Caddy minimal :

```
louis.exemple.fr {
  reverse_proxy localhost:3000
}
```

Caddy transmet déjà `X-Forwarded-For`. N'y mettez pas `{remote}` : cette valeur
contient le port, donc chaque connexion aurait son propre compteur de tentatives.

## Process supervisor

En prod, utilisez systemd / pm2 / runit. `next build` ne met ni `public` ni les
fichiers statiques dans le serveur autonome. Sans cette copie, à refaire après
chaque build, l'interface s'affiche sans style ni JavaScript :

```bash
cp -r public .next/standalone/
cp -r .next/static .next/standalone/.next/
```

Exemple systemd :

```ini
[Unit]
Description=Louis — IA juridique souveraine
After=network.target postgresql.service redis.service

[Service]
Type=simple
User=louis
WorkingDirectory=/opt/louis
EnvironmentFile=/etc/louis/env
ExecStart=/usr/bin/node /opt/louis/.next/standalone/server.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

## Mise à jour

Sauvegarder d'abord la base (cf. [`../admin/backups.md`](../admin/backups.md)).

```bash
git pull
npm ci
npx tsx scripts/setup-db.ts && npx tsx scripts/migrate-schema.ts   # refuse d'effacer des données
npm run build
cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/
# redémarrer le process
systemctl restart louis
```

Lire le `CHANGELOG.md` pour les ruptures de compatibilité (rares en
patch/minor releases).

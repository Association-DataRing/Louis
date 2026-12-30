# Sauvegarde et restauration

Louis stocke trois types de données critiques :

1. **Postgres** : utilisateurs, conversations, messages, provider keys
   chiffrées, connecteurs, audit log, workflows, projets, etc.
2. **Object storage (S3-compatible)** : binaires des documents uploadés
   (PDF, DOCX, texte) + PDFs preview générés
3. **`ENCRYPTION_KEY` et `AUTH_SECRET`** : sans la première, les documents
   chiffrés et les clés de providers sont perdus. Sans la seconde, les
   utilisateurs doivent seulement se reconnecter.

Une stratégie de backup robuste couvre les trois.

## Sauvegarder (installation Docker)

L'installeur dépose `backup.sh` dans le dossier d'installation. Louis doit tourner,
il n'est pas arrêté. Prérequis : `gpg` (macOS : `brew install gnupg`,
Debian/Ubuntu : `apt install gnupg`). Sous Windows, lancez le script depuis WSL.

```bash
cd louis
BACKUP_PASSPHRASE="$(cat /etc/louis/backup-passphrase)" ./backup.sh
```

Trois fichiers arrivent dans `./backups`, chiffrés avec `BACKUP_PASSPHRASE`. Rien
n'est écrit en clair sur le disque, même en cas d'échec.

| Fichier | Contenu |
|---|---|
| `louis-<date>.dump.gpg` | la base |
| `louis-<date>.files.tar.gpg` | les documents (volume MinIO) |
| `louis-<date>.env.gpg` | le `.env`. **Secret** : il contient `ENCRYPTION_KEY`, qui déchiffre tous les documents |

**Rangez le `.env.gpg` ailleurs que les deux autres**, et la passphrase ailleurs
encore. Copiez le tout hors du serveur : une sauvegarde restée sur la même machine
disparaît avec elle.

- `BACKUP_PASSPHRASE` : **différente** d'`ENCRYPTION_KEY` (cf. ci-dessous).
- `BACKUP_DIR` (facultatif) : dossier de destination, `./backups` par défaut.
- `LOUIS_DIR` (facultatif) : dossier d'installation, celui du script par défaut.

Instance plus ancienne, sans `backup.sh` : relancez la commande d'installation dans
le même dossier, elle l'ajoute.

### Pourquoi une passphrase distincte d'`ENCRYPTION_KEY` ?

Une sauvegarde contient des données chiffrées avec l'`ENCRYPTION_KEY` du moment.
Après une rotation, il faut donc l'**ancienne** clé pour s'en servir. Avec la même
valeur pour les deux, une fuite de l'une livrerait aussi l'autre.

### Chaque nuit

```cron
# 03:00, puis suppression des sauvegardes de plus de 30 jours
0 3 * * * cd /opt/louis && BACKUP_PASSPHRASE="$(cat /etc/louis/backup-passphrase)" ./backup.sh && find backups -name 'louis-*.gpg' -mtime +30 -delete
```

L'utilisateur du cron doit pouvoir lancer `docker` sans mot de passe.

## Restaurer

```bash
cd louis
BACKUP_PASSPHRASE="..." ./restore.sh backups/louis-2026-12-30T03-00-00Z
```

Le script vérifie les fichiers et la clé, demande une confirmation, puis arrête
Louis. La base est restaurée à part, dans une base vide, et s'arrête à la première
erreur : l'actuelle n'est remplacée qu'en cas de succès. Elle est alors renommée et
gardée, et le script affiche la commande pour la supprimer.

Les documents ajoutés depuis la sauvegarde restent dans le stockage, mais n'ont
plus de fiche dans Louis.

Si le script signale une `ENCRYPTION_KEY` différente (rotation depuis la
sauvegarde), affichez l'ancienne, mettez-la dans `.env`, puis recommencez :

```bash
gpg --decrypt backups/louis-2026-12-30T03-00-00Z.env.gpg | grep ENCRYPTION_KEY
```

Ne remplacez que cette ligne : le mot de passe Postgres du `.env` doit rester celui
de l'instance en place.

### Restaurer sur une nouvelle machine

1. Créer le dossier et y remettre le `.env` d'origine :
   ```bash
   mkdir louis
   (umask 077 && gpg --decrypt louis-2026-12-30T03-00-00Z.env.gpg > louis/.env)
   ```
2. Lancer l'installeur sur ce dossier. Il trouve le `.env` et garde ses secrets :
   ```bash
   npx -y github:Association-DataRing/Louis#installer --dir louis
   ```
   S'il propose de créer un compte administrateur, refusez : les comptes sont dans
   la sauvegarde.
3. Restaurer : `cd louis`, puis `./restore.sh` comme ci-dessus.

### Anciennes sauvegardes (`.sql.gpg`)

L'ancien script produisait un fichier SQL. Il se restaure dans une base vide :

```bash
docker compose -f docker-compose.prod.yml stop app
docker compose -f docker-compose.prod.yml exec postgres createdb -U louis louis_restore
gpg --decrypt louis-2026-05-16T03-00-00Z.sql.gpg |
  docker compose -f docker-compose.prod.yml exec -T postgres psql -U louis -d louis_restore -v ON_ERROR_STOP=1 --single-transaction -f -
docker compose -f docker-compose.prod.yml exec postgres psql -U louis -d postgres -c \
  "BEGIN; ALTER DATABASE louis RENAME TO louis_ancienne; ALTER DATABASE louis_restore RENAME TO louis; COMMIT"
docker compose -f docker-compose.prod.yml up -d
```

## Installation sans Docker, ou services managés

`backup.sh` ne s'applique pas. L'équivalent :

```bash
pg_dump -Fc --no-owner --no-acl "$DATABASE_URL" | gpg --symmetric --cipher-algo AES256 -o louis.dump.gpg
rclone sync louis-storage:louis /backup/storage/

# Restauration, dans une base vide
gpg --decrypt louis.dump.gpg | pg_restore --no-owner --no-acl --exit-on-error --single-transaction -d "$DATABASE_URL_BASE_VIDE"
```

## Secrets

`ENCRYPTION_KEY`, `AUTH_SECRET`, `BACKUP_PASSPHRASE` : stocker dans un
gestionnaire de secrets (Vault, AWS Secrets Manager, Scaleway Secret
Manager, OVH KMS, 1Password Business, Bitwarden Business). **JAMAIS** dans
le repo, JAMAIS dans le backup non chiffré.

En cas de perte d'`ENCRYPTION_KEY`, **les documents chiffrés sont perdus
définitivement**, comme les clés de providers et de connecteurs, et les codes
2FA sont refusés. Seules les conversations restent lisibles. Pour la changer sans perte :
[`../security/secret-rotation.md`](../security/secret-rotation.md).

## Test de restauration

Tester votre backup **avant** d'en avoir besoin, une fois par trimestre au moins :

1. Suivre « Restaurer sur une nouvelle machine » sur une machine de test
2. Se connecter avec un compte existant
3. Ouvrir une conversation et **un document** : c'est lui qui prouve que
   l'`ENCRYPTION_KEY` est la bonne

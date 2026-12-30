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

## Postgres

Le script [`../../scripts/backup.sh`](../../scripts/backup.sh) fait :

```bash
pg_dump $DATABASE_URL → louis-TIMESTAMP.sql
gpg --symmetric --cipher-algo AES256 → louis-TIMESTAMP.sql.gpg
shred le dump en clair
```

Variables requises :

- `DATABASE_URL` : la chaîne de connexion
- `BACKUP_PASSPHRASE` : **différente** de `ENCRYPTION_KEY` (cf. ci-dessous)
- `BACKUP_DIR` (optionnel) : dossier de destination (défaut `./backups`)

### Pourquoi une passphrase distincte d'`ENCRYPTION_KEY` ?

Une sauvegarde contient des données chiffrées avec l'`ENCRYPTION_KEY` du moment.
Après une rotation, il faut donc l'**ancienne** clé pour s'en servir. Avec la même
valeur pour les deux, une fuite de l'une livrerait aussi l'autre.

### Cron exemple

```cron
# Toutes les nuits à 03:00 (heure serveur)
0 3 * * * cd /opt/louis && BACKUP_PASSPHRASE="$(cat /etc/louis/backup-passphrase)" ./scripts/backup.sh
```

### Restauration

```bash
gpg --decrypt louis-2026-05-16T03-00-00Z.sql.gpg | psql $DATABASE_URL
```

## Object storage

Pas de script intégré — utilisez `rclone`, `aws-cli sync`, ou les outils
natifs de votre provider :

```bash
# Exemple rclone vers un second bucket / un disque local chiffré
rclone sync louis-storage:/ /backup/storage-2026-05-16/
```

Une bonne pratique : **différer** la rétention DB et stockage (ex. DB
gardée 30 jours, storage 90 jours) pour pouvoir restaurer un état cohérent
des deux à tout moment.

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

Tester votre backup **avant** d'en avoir besoin. Une fois par trimestre
au moins :

1. Cloner Louis dans un dossier de staging
2. Restaurer un dump récent
3. Utiliser l'`ENCRYPTION_KEY` en vigueur à la date du dump
4. Tenter de lister les utilisateurs, les conversations, et un document
5. Confirmer que la décompression et l'authentification fonctionnent

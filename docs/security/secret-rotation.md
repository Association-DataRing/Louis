# Rotation des secrets

Procédures de rotation pour les secrets critiques de Louis.

## `ENCRYPTION_KEY`

**Ne changez jamais cette clé à la main.** Elle protège les clés de providers,
de connecteurs et de serveurs MCP, les secrets 2FA, mais aussi la clé de chiffrement de **chaque
document**. Remplacée sans la procédure ci-dessous, tous les documents chiffrés
deviennent illisibles. Sans l'ancienne clé, la perte est définitive.

**Quand la changer** :
- Soupçon de compromission (fuite du fichier `.env`, accès admin compromis)
- Politique périodique (ex. tous les 24 mois)
- Départ d'une personne ayant eu accès à la clé

### Procédure

Le script re-chiffre tout en une seule transaction : il réussit en entier ou ne
change rien. Les utilisateurs n'ont rien à ressaisir. Il est fourni avec l'image
`migrate` ; si votre version ne l'a pas, mettez Louis à jour d'abord.

1. Sauvegarder la base **et** noter l'ancienne clé (cf.
   [`../admin/backups.md`](../admin/backups.md)).
2. Arrêter l'application :
   ```bash
   docker compose -f docker-compose.prod.yml stop app
   ```
3. Générer la nouvelle clé et lancer la rotation :
   ```bash
   export NEW_ENCRYPTION_KEY="$(openssl rand -base64 32)"
   echo "$NEW_ENCRYPTION_KEY"   # à noter dans votre gestionnaire de secrets
   docker compose -f docker-compose.prod.yml run --rm -e NEW_ENCRYPTION_KEY \
     migrate npx tsx scripts/rotate-encryption-key.ts
   ```
4. **Seulement si le script annonce la réussite**, remplacer `ENCRYPTION_KEY`
   dans le `.env`.
5. Relancer : `docker compose -f docker-compose.prod.yml up -d`, puis ouvrir un
   document pour vérifier.
6. Garder l'ancienne clé tant que vous conservez des sauvegardes antérieures :
   elles ne se lisent qu'avec elle.

Hors Docker : `ENCRYPTION_KEY=<actuelle> NEW_ENCRYPTION_KEY=<nouvelle> npx tsx
scripts/rotate-encryption-key.ts`, application arrêtée.

Si le script signale des éléments illisibles, vérifiez d'abord que
`ENCRYPTION_KEY` est la bonne. L'option `--ignorer-illisibles` laisse ces
éléments tels quels et traite les autres.

**Vous avez déjà changé la clé sans ce script ?** Remettez l'ancienne dans le
`.env` : les documents redeviennent lisibles. Suivez ensuite la procédure avec
`--ignorer-illisibles` ; seules les clés saisies entre-temps seront à ressaisir,
ainsi que les documents importés entre-temps à réimporter.

**Ancienne clé perdue ?** Les codes 2FA sont refusés. Chacun se connecte avec un
code de secours, ou un administrateur réinitialise sa 2FA dans **Admin →
Utilisateurs**. Si plus aucun administrateur ne peut entrer, retirez la 2FA de
l'un d'eux en base :

```sql
UPDATE users SET totp_enabled = false, totp_secret = NULL, backup_codes = NULL
WHERE email = 'admin@cabinet.fr';
```

## `AUTH_SECRET`

**Conséquence** : toutes les sessions JWT actives sont invalidées
immédiatement. Les utilisateurs doivent se reconnecter.

**Quand rotater** :
- Soupçon de compromission
- Politique périodique (ex. tous les 12 mois)
- Après un incident sécurité

### Procédure

1. Générer : `openssl rand -base64 32`
2. Mettre à jour `AUTH_SECRET` dans `.env` ou le gestionnaire de secrets
3. Redémarrer Louis
4. Les utilisateurs sont automatiquement déconnectés et redirigés vers `/login`

Pas de migration de données nécessaire.

## `BACKUP_PASSPHRASE`

**Conséquence** : les **nouveaux** backups utiliseront la nouvelle
passphrase. **Les anciens backups restent déchiffrables avec l'ancienne** —
gardez l'ancienne passphrase aussi longtemps que vous voulez pouvoir
restaurer ces backups.

### Procédure

1. Générer : `openssl rand -base64 32`
2. Mettre à jour la variable d'environnement utilisée par `scripts/backup.sh`
3. Documenter l'ancienne passphrase dans le gestionnaire de secrets, marquée
   "rétention pour backups antérieurs au YYYY-MM-DD"
4. Pas de redémarrage nécessaire

## Mots de passe utilisateurs

**Conséquence** : seul l'utilisateur concerné est impacté.

Pas de "reset password" UI en v0.1. Procédure manuelle (admin) :

1. Aller sur **Admin → Utilisateurs**
2. Cliquer "Modifier" sur la ligne du user concerné
3. Saisir un nouveau mot de passe initial
4. Communiquer le mot de passe à l'utilisateur hors-bande (Signal, en
   personne, etc.)
5. Inviter l'utilisateur à le changer dès la première connexion

À venir v0.2 : flow "mot de passe oublié" avec email de reset.

## Audit après rotation

Toutes les rotations admin (création / modification / suppression de
comptes) sont tracées dans `audit_log`. Une rotation `ENCRYPTION_KEY` ou
`AUTH_SECRET` n'est PAS tracée dans `audit_log` (ces secrets sont
manipulés hors-app, au niveau OS). Logger ces événements dans le journal
système de l'OS et la documentation interne du cabinet.

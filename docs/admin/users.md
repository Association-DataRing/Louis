# Gestion des utilisateurs

Réservé aux administrateurs (rôle `admin`).

## Accès

**Admin → Utilisateurs** (`/admin/users`) — visible uniquement pour les
comptes admin.

## Actions disponibles

### Créer un compte

- Bouton "Nouvel utilisateur"
- Champs : email, nom, mot de passe initial, rôle (admin / member)
- Le mot de passe initial doit être communiqué hors-bande et changé à la
  première connexion

### Désactiver / Réactiver

- `Désactiver` : l'utilisateur ne peut plus se connecter. Ses données
  (conversations, documents) restent intactes.
- `Réactiver` : restaure l'accès, aucune perte.

### Changer le rôle

- `member` → `admin` ou inversement
- Au moins un compte admin actif est requis en permanence — la
  désactivation/suppression du dernier admin est bloquée côté backend

### Réinitialiser le mot de passe ou la 2FA

Les deux actions ferment les sessions ouvertes du compte.

- **Mot de passe** : communiquez le nouveau hors-bande.
- **2FA** (téléphone et codes de secours perdus) : le compte se connecte ensuite
  avec son seul mot de passe. Vérifiez l'identité de la personne avant. Un
  administrateur ne peut pas retirer sa propre 2FA ainsi : il la désactive dans
  ses paramètres, avec un code.

### Supprimer

⚠️ **Action destructive et irréversible.** Supprime le compte ET ses
données (conversations, documents et leurs fichiers, provider keys, tabular
reviews, workflows). Une confirmation est demandée.

La suppression est refusée tant que le compte possède des données dont d'autres
se servent : projets partagés, documents rangés dans le projet d'un autre. Le
message nomme ces projets et propose de les **transférer** à un autre
utilisateur actif. Leurs documents et les conversations qui y sont rattachées
suivent. Le reste n'est pas transféré.

Seules des conversations du compte dans le projet d'un autre ne bloquent pas la
suppression : elles sont alors perdues pour l'équipe.

## Journal d'audit

Chaque action ci-dessus est enregistrée dans `audit_log` (`/admin/audit`)
avec l'admin acteur, la cible, et la date. Append-only.

## Bonnes pratiques

- **Ne jamais partager un compte** — toute action est attribuée à un
  utilisateur unique pour la traçabilité juridique
- **Comptes nominatifs** — pas de "compte secrétariat" partagé : chaque
  collaborateur du cabinet a son propre login
- **Rotation des admin** : un seul admin = SPOF. Avoir au moins 2 admin
  actifs
- **Désactiver plutôt que supprimer** quand un collaborateur quitte le
  cabinet : ses dossiers restent accessibles aux autres admin si besoin
  d'audit ultérieur

## Création d'un premier admin

Un admin initial est créé via `npm run db:seed` (ou `npm run demo` pour
l'install démo). Voir [`../installation/docker-compose.md`](../installation/docker-compose.md).

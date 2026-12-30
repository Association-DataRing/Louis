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
- Au moins un compte admin actif est requis en permanence : rétrograder,
  désactiver ou supprimer le dernier est refusé, même si deux admins agissent
  en même temps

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
se servent. Le message nomme les projets concernés et propose un **transfert** :

- **ses projets partagés**, leurs documents et les conversations du compte qui y
  sont rattachées vont à l'utilisateur actif que vous choisissez ;
- **ses documents et conversations dans le projet d'un autre** reviennent au
  propriétaire de ce projet.

Le reste n'est pas transféré et disparaît avec le compte.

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

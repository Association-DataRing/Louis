# Configuration des connecteurs juridiques

## PISTE

Plateforme commune de la DILA pour accéder à Légifrance, Judilibre et BOFIP via
OAuth. BODACC est interrogé en données ouvertes, sans clé.

- **Inscription** : https://piste.gouv.fr/
- **Documents** : créer une application, récupérer `client_id` et `client_secret`
- **Configuration Louis** : Settings → Connecteurs → "Ajouter PISTE"

### Couverture

| Source | Statut |
|---|---|
| Légifrance | 🟢 Implémenté (`legifrance_search`) |
| Judilibre | 🟢 Implémenté (`judilibre_search`) |
| BOFIP | 🟢 Implémenté (`bofip_search`) |
| BODACC | 🟢 Implémenté (`bodacc_search`) |
| JADE | ⚪ Planifié |
| INPI | ⚪ Planifié |

Voir [`../feature-status.md`](../feature-status.md) pour le détail.

### Test

Une fois configuré, dans le chat : "Cherche dans Légifrance les articles
sur la responsabilité du fait des produits défectueux." Le modèle doit
appeler `legifrance_search` et restituer des liens vers legifrance.gouv.fr.

## Pappers

Base entreprises (SIREN, dirigeants, bénéficiaires effectifs).

- **Inscription** : https://www.pappers.fr/api
- **Quota** : selon votre forfait Pappers
- **Configuration Louis** : Settings → Connecteurs → "Ajouter Pappers"

### Test

"Donne-moi le profil juridique de l'entreprise SIREN 552032534" — devrait
appeler `pappers_search` ou `pappers_get`.

## MCP (Model Context Protocol)

En plus des connecteurs natifs, Louis supporte **n'importe quel serveur
MCP** (HTTP ou SSE) configuré par utilisateur.

- **Configuration Louis** : Settings → Serveurs MCP → "Ajouter un serveur"
- Renseigner URL + headers d'auth si nécessaires
- Louis liste automatiquement les tools exposés par le serveur
- Les tools sont préfixés `mcp__<nom-serveur>__<nom-tool>` dans le chat
  pour éviter les collisions

### Cas d'usage typiques

- Brancher un serveur MCP maison qui interroge la base de précédents du
  cabinet
- Plugger une API métier (ERP, CRM, signature électronique) pour que
  Louis puisse l'appeler en cours de conversation
- Connecter une base de jurisprudence privée

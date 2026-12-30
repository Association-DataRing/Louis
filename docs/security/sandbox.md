# Bac à sable d'exécution de code

L'outil `run_code` laisse un agent écrire et exécuter du Python pour créer des
fichiers Excel, Word, PowerPoint, PDF ou des graphiques. Ce code est considéré
comme **hostile** : un document piégé peut convaincre le modèle d'écrire
n'importe quoi. Il s'exécute donc dans un conteneur séparé, `sandbox`.

## Parcours d'une exécution

1. L'agent appelle `run_code` avec un script et, au besoin, les identifiants des
   documents à fournir. Louis applique la même règle d'accès que `read_document` :
   documents de l'utilisateur, ou du projet courant.
2. Louis déchiffre ces documents et les envoie, avec le script, par une socket
   Unix.
3. Le script s'exécute sous un utilisateur sans droit, 60 secondes au plus.
4. Tous ses processus sont tués, puis les fichiers de `output/` sont contrôlés
   dans le bac à sable. Louis revérifie leur nom, leur format et leur taille.
5. Les fichiers acceptés deviennent des documents chiffrés de l'utilisateur.
   L'espace de travail est vidé.

Le script et son résultat restent visibles dans la conversation. Chaque
exécution est inscrite au journal d'audit (`code.run`).

## Ce que le code ne peut pas faire

| Menace | Barrière |
|---|---|
| Envoyer des données à l'extérieur | Aucune interface réseau (`network_mode: none`), et création de socket interdite par seccomp |
| Lire les clés, la base ou le stockage | Le conteneur n'en reçoit aucune, ses variables d'environnement sont vides de secret |
| Lire un document non fourni | Seuls les documents choisis sont copiés, après contrôle d'accès |
| Prendre la main sur l'hôte | Pas de socket Docker, système en lecture seule, uid 65000 sans capacité, `no-new-privileges`, aucun binaire setuid, espace de travail `noexec` |
| Laisser une trace pour l'exécution suivante | Processus tués, `/work` vidé, `/dev/shm` et files de messages fermés, IPC interdites. Si le ménage échoue, le conteneur redémarre |
| Épuiser le serveur | 1 Go de mémoire, 1 cœur, 48 processus, 256 Mo de disque, une exécution à la fois |
| Faire sortir des données par le fichier produit | Images et modèles distants, champs Word hors d'une liste autorisée, fonctions Excel hors d'une liste autorisée, DDE, SVG, liens au survol ou vers un partage réseau, macros, actions et médias PDF : fichier refusé |
| Attaquer Louis par le fichier produit | Liste fermée de formats (ni HTML ni SVG), signature vérifiée, taille bornée |
| Attaquer le convertisseur d'aperçu | Gotenberg est sur un réseau interne séparé : ni Internet, ni base, ni stockage |

`sandbox/test.sh` vérifie ces barrières avec du code hostile, dans la
configuration exacte de `docker-compose.prod.yml`. La CI le lance à chaque PR.

## Limites connues

- **Noyau partagé.** Un conteneur n'est pas une machine virtuelle : une faille du
  noyau Linux permettrait d'en sortir. Pour une isolation plus forte, installer
  [gVisor](https://gvisor.dev) sur l'hôte et ajouter `runtime: runsc` au service
  `sandbox`. Cette combinaison n'est pas testée par le projet.
- **Liens cliquables.** Ils restent permis dans les fichiers produits. Un lien
  piégé demande un clic de l'utilisateur, comme un lien dans une réponse.
- **CSV.** Une ligne ou une cellule qui commence par `=`, `+`, `-` ou `@` et
  contient un appel de fonction est refusée : Excel la lirait comme une formule.
  L'agent doit alors produire un `.xlsx`.
- **Contrôle des formats Office et PDF.** Ces formats sont vastes : le contrôle
  ferme les voies connues, il ne prouve pas qu'il n'en existe pas d'autre. Le
  mode protégé de Word et d'Excel reste utile pour un fichier produit à partir
  d'un document d'origine inconnue.
- **Résultats faux.** Le bac à sable protège le serveur, pas le raisonnement :
  un calcul produit par un agent se relit.

## Réglages

- **Désactiver** : case « Exécution de code par les agents » dans
  `/admin/cabinet`, ou `LOUIS_SANDBOX_URL=` (vide) dans `.env`.
- **Exiger une approbation avant chaque exécution** : ajouter `run_code` à
  `LOUIS_APPROVAL_TOOLS`. Cette variable remplace la liste par défaut :
  `LOUIS_APPROVAL_TOOLS=edit_document,mcp,run_code`. `mcp` couvre tous les
  outils MCP. Pour n'en viser qu'un, recopier son nom exact depuis la liste
  d'outils de l'éditeur d'agent.
- **Machine lente** : `SANDBOX_RUN_SECONDS` sur le service `sandbox` allonge la
  durée maximale (60 par défaut, 120 au plus).

## Ajouter une bibliothèque

Modifier `sandbox/requirements.in`, régénérer `requirements.txt` avec la commande
indiquée en tête du fichier (versions et empreintes figées), lancer
`sandbox/test.sh`, puis mettre à jour la description de l'outil dans
`src/lib/sandbox/tool.ts`.

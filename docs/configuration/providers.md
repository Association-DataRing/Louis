# Configuration des providers IA

Louis fonctionne en **Bring Your Own Key** : chaque utilisateur (ou
l'administrateur, pour un compte partagé) configure ses propres clés
provider. Aucune clé n'est partagée par défaut, aucun appel IA ne transite
par un serveur Louis tiers.

Toutes les clés sont chiffrées AES-256-GCM avec `ENCRYPTION_KEY` avant
stockage.

## Workflow général

1. Aller sur **Settings → Providers**
2. Cliquer "Ajouter une clé"
3. Choisir le type (Mistral, OpenAI, etc.)
4. Coller la clé API
5. Optionnel : tester la connexion via le bouton "Tester"
6. Activer la clé (toggle "Actif")
7. Optionnel : marquer comme "Par défaut" pour ce type de provider

## Providers supportés

### Mistral (recommandé en premier)

- **Source** : https://console.mistral.ai/
- **Souveraineté** : 🇫🇷 France
- **Utilisé pour** : chat + **embeddings RAG** (`mistral-embed`)
- **Note importante** : par défaut, la recherche dans vos documents passe par
  les embeddings de Mistral. Pour vous en passer, voir
  [Tout garder en local](#tout-garder-en-local). Sans l'un ni l'autre, seuls
  les documents joints à la conversation sont lus.

### Scaleway Generative APIs

- **Source** : https://console.scaleway.com/ → IAM → API Keys → Generative APIs
- **Souveraineté** : 🇫🇷 France
- **Modèles disponibles** : Llama 3.x, Mistral, Pixtral, etc.
- **Protocole** : OpenAI-compatible (Louis route via `api.scaleway.ai/v1`)

### OVHcloud AI Endpoints

- **Source** : https://endpoints.ai.cloud.ovh.net/
- **Souveraineté** : 🇫🇷 France
- **Particularité** : URL par modèle. Renseigner `baseUrl` si Louis ne
  reconnaît pas votre modèle (ex. `https://mixtral-8x7b-instruct.endpoints.kepler.ai.cloud.ovh.net/api/openai_compat/v1`)

### Albert (Etalab)

- **Source** : https://albert.api.etalab.gouv.fr/
- **Souveraineté** : 🇫🇷 France (Direction interministérielle du numérique)
- **Note** : modèles fournis par l'État français, dimensionnés pour des
  usages d'administration. Compte requis.

### Anthropic Claude

- **Source** : https://console.anthropic.com/
- **Souveraineté** : 🇺🇸 États-Unis (badge US affiché)
- **Recommandation** : pour les tâches juridiques fines (rédaction
  d'avenants, analyses complexes), Claude Sonnet 4.x est excellent. Le
  badge US permet à l'utilisateur de garder la main sur ce qui transite.

### OpenAI

- **Source** : https://platform.openai.com/
- **Souveraineté** : 🇺🇸 États-Unis (badge US affiché)
- **Modèles** : GPT-5.x, GPT-4o, etc.

### Endpoint OpenAI-compatible générique

Dans **Paramètres > Providers**, renseigner l'URL de base :

- **Ollama** : `http://localhost:11434/v1`
- **vLLM** auto-hébergé : `https://votre-serveur/v1`
- **llama.cpp** server : `http://localhost:8080/v1`

Si Louis tourne dans Docker, remplacez `localhost` par `host.docker.internal` :
dans le conteneur, `localhost` désigne le conteneur lui-même.

Le badge dépend de l'URL : « Local » si elle vise la machine ou le réseau
interne, « À vérifier » sinon (une API distante peut être hébergée hors UE).

Sans modèle choisi, Louis utilise le premier modèle de chat listé par
l'endpoint (`GET /models`).

## Coûts

La page **Settings → Coûts & usage** affiche les coûts estimés mensuels +
all-time, à partir du catalogue de prix dans
[`src/lib/providers/pricing.ts`](../../src/lib/providers/pricing.ts). Les
modèles auto-hébergés (Albert, Ollama, openai_compatible) sont comptés à 0
— l'infrastructure est facturée séparément.

## Rotation d'une clé

1. Aller sur **Settings → Providers**
2. Cliquer "Modifier" sur la clé concernée
3. Coller la nouvelle clé
4. Sauvegarder

La rotation est transparente — les conversations en cours qui réfèrent à
cette clé continuent de fonctionner (la clé est rechargée à chaque appel).

## Tout garder en local

Trois étapes envoient du contenu à un modèle. Pour que rien ne sorte de votre
infrastructure, les trois doivent être locales.

1. **Recherche dans les documents (embeddings)**, dans le `.env` :

   ```bash
   LOUIS_EMBEDDING_BASE_URL=http://host.docker.internal:11434/v1
   LOUIS_EMBEDDING_MODEL=bge-m3
   LOUIS_EMBEDDING_API_KEY=
   ```

   Puis `ollama pull bge-m3` et `docker compose -f docker-compose.prod.yml up -d`.
   Le modèle doit produire des vecteurs de 1024 dimensions. Dès que l'URL est
   renseignée, Mistral n'est plus appelé pour les embeddings.
2. **Chat** : une clé « Endpoint OpenAI-compatible » vers votre serveur local.
3. **PDF scannés** : dans **Paramètres > OCR**, choisissez Tesseract ou un modèle
   de vision local. En mode automatique, une clé Mistral, OpenRouter, OpenAI ou
   Anthropic active suffit pour que les pages partent chez ce provider.

Sous Linux, Ollama n'écoute que sur `127.0.0.1` : lancez-le avec
`OLLAMA_HOST=0.0.0.0` pour que Docker puisse le joindre, et fermez le port 11434
au reste du réseau, car Ollama n'a pas d'authentification. Un pare-feu comme `ufw`
bloque aussi les conteneurs : autorisez leur plage d'adresses, par exemple
`sudo ufw allow from 172.16.0.0/12 to any port 11434 proto tcp`.

**Après un changement de modèle**, les documents déjà indexés sont marqués « à
réindexer ». Chaque utilisateur clique sur **Documents > Indexer > Indexer les
nouveaux documents** ; l'historique des conversations de projet suit.

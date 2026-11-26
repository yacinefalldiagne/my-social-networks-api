# My Social Networks API v2.0.0

API REST événementielle construite avec Node.js, Express 5 et SQLite. La base est un fichier local (`data/social-networks.sqlite`) : aucun serveur ni installation séparée de base de données n'est nécessaire. Les migrations de schéma sont exécutées au démarrage et une petite base de démonstration est créée si la base est vide.

## Démarrage

Prérequis : Node.js 20 ou plus récent et pnpm.

```bash
pnpm install
pnpm dev
```

L'API écoute par défaut sur `http://localhost:3000`.

- `GET /` — informations de service
- `GET /health` — état du serveur et de SQLite
- `GET /api/v1` — catalogue des ressources
- `DATABASE_PATH` — chemin facultatif du fichier SQLite (par défaut `data/social-networks.sqlite`)
- `PORT` — port facultatif (par défaut `3000`)

Exemple : `curl http://localhost:3000/api/v1/events`.
Toutes les réponses de succès, sauf `204 No Content`, utilisent `{ "data": ... }`. Les erreurs utilisent `{ "error": { "code", "message", "details?" } }`. Les dates sont des chaînes ISO 8601 en UTC. Les requêtes qui créent ou modifient des données attendent du JSON.

## Ressources et endpoints

La collection complète, avec les requêtes d'exemple et leurs réponses capturées, se trouve dans [`postman/My-Social-Networks-API.postman_collection.json`](postman/My-Social-Networks-API.postman_collection.json).

| Ressource | Endpoints principaux |
|---|---|
| Utilisateurs | `GET/POST /api/v1/users`, `GET/PUT/DELETE /api/v1/users/:id` |
| Groupes et membres | `GET/POST /api/v1/groups`, `GET/PUT/DELETE /api/v1/groups/:id`, `GET/POST /api/v1/groups/:id/members`, `DELETE /api/v1/groups/:id/members/:userId` |
| Événements et participants | `GET/POST /api/v1/events`, `GET/PUT/DELETE /api/v1/events/:id`, `GET/POST /api/v1/events/:id/participants`, `DELETE /api/v1/events/:id/participants/:userId` |
| Fils, messages et commentaires | `/api/v1/threads`, `/api/v1/threads/:id/messages`, `/api/v1/messages/:id/comments`, `/api/v1/comments/:id` |
| Albums, photos et commentaires | `/api/v1/albums`, `/api/v1/albums/:id/photos`, `/api/v1/photos/:id/comments`, `/api/v1/photo-comments/:id` |
| Sondages, questions, options et votes | `/api/v1/polls`, `/api/v1/polls/:id/questions`, `/api/v1/poll-questions/:id/options`, `/api/v1/polls/:id/votes` |
| Billetterie | `/api/v1/ticket-types`, `/api/v1/events/:eventId/tickets`, `/api/v1/tickets/:id` |
| Shopping list | `/api/v1/events/:eventId/shopping-items`, `/api/v1/shopping-items/:id` |
| Covoiturage (bonus) | `/api/v1/events/:eventId/carpools`, `/api/v1/carpools/:id` |

Les endpoints de ressources prennent en charge les opérations de lecture, création, modification et suppression. Les parcours détaillés et exemples de corps JSON sont dans Postman.

## Règles métier appliquées

- Adresse e-mail utilisateur unique, sans distinction de casse.
- Un événement conserve au moins un organisateur ; sa fin doit suivre son début. Le partage externe (`externalSharingEnabled`) n'est activable que sur un événement public d'un groupe public.
- Un groupe conserve au moins un administrateur ; les membres ne créent des événements que si l'option est activée. `inviteGroupMembers: true` ajoute automatiquement les membres au nouvel événement.
- Un fil est rattaché à exactement un groupe ou un événement. La publication exige l'appartenance au groupe/événement ; l'auteur seul modifie ou supprime son message/commentaire. L'option de groupe peut interdire les publications des membres.
- Un album est rattaché à un événement ; la création d'album est réservée aux organisateurs, les photos et commentaires aux participants, et l'auteur gère ses photos/commentaires.
- Un sondage requiert au moins une question et deux choix par question. Chaque participant donne exactement une réponse par question ; un nouveau vote remplace son choix précédent.
- La billetterie et les ventes sont réservées aux événements publics. Une personne (email) ne prend qu'un billet par événement ; le stock est vérifié de façon atomique et ne peut être réduit sous les ventes existantes.
- Une chose apportée est unique par événement, sans distinction de casse. Shopping et covoiturage sont refusés si la fonctionnalité correspondante n'est pas activée. Une annonce de covoiturage appartient à son conducteur.
- Les clés étrangères SQLite suppriment en cascade les éléments dépendants, sauf les suppressions qui rendraient une billetterie vendue incohérente.

## Tests et données d'exemple

```bash
pnpm test
pnpm seed
pnpm postman:generate
```

`pnpm test` exécute des scénarios HTTP contre une instance Express/SQLite en mémoire, puis vérifie qu'une donnée créée via l'API survit à la fermeture et à la réouverture d'un véritable fichier SQLite temporaire. Aucun serveur de base ni service externe n'est requis. `pnpm postman:generate` démarre lui aussi une instance isolée, appelle réellement les routes HTTP dans un parcours CRUD, capture les corps et statuts retournés, puis écrit la collection Postman ci-dessus. Les exemples sont donc issus des réponses de l'application, pas de réponses simulées. La collection utilise `{{baseUrl}}` (valeur initiale `http://localhost:3000/api/v1`) et des variables de collection pour les IDs créés durant le parcours.

## Limite d'authentification

Le sujet ne spécifie pas de mécanisme de connexion. Les champs `userId`/`createdById` servent à appliquer les relations et rôles métier, mais ne prouvent pas l'identité de la personne qui envoie la requête. Avant toute exposition publique, branchez une authentification et dérivez l'identifiant d'acteur de la session vérifiée plutôt que de faire confiance à ces champs.

## Publication de la documentation Postman

Le dépôt contient la collection générée et ses exemples. Pour obtenir l'URL publique demandée dans le cahier des charges, importez ce JSON dans Postman puis publiez la documentation depuis Postman. Aucun compte ou jeton Postman n'est configuré dans ce projet, donc une URL publique ne peut pas être créée automatiquement ici.

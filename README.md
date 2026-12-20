# Bouquet Piégé

Jeu de bluff et de paris, de 3 à 6 joueurs. Chacun sur son téléphone, on rejoint avec un lien ou un code à 4 lettres, sans compte.

- Chacun a 4 disques : 3 fleurs et 1 piège.
- À chaque manche, tout le monde pose un disque face cachée ; puis, à son tour, on ajoute un disque sur sa pile ou on lance un défi : « je retourne N fleurs ».
- Les autres montent l'annonce ou passent. Le dernier à avoir parlé relève le défi.
- Il retourne d'abord toute sa propre pile, puis choisit chez les autres (toujours le disque du dessus).
- Défi réussi : un point. Deux points : victoire.
- Piège retourné : on perd un disque, au hasard si c'est le piège d'un autre, au choix (en secret) si c'est le sien. Sans disque, on est éliminé ; le dernier en lice gagne.

En plus : narrateur vocal (lit le journal public), classement de la soirée, reconnexion automatique.

Projet personnel, gratuit et non commercial, sans lien avec un éditeur de jeux. Le site demande aux moteurs de recherche de ne pas l'indexer.

## Lancer en local

```bash
npm install
npm start      # http://localhost:3000
npm test       # règles + partie complète à 3 clients
```

## Mettre en ligne (Render, gratuit)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/benmesswass/bouquet-piege)

Offre gratuite : le serveur s'endort après 15 min sans visite (premier chargement ~50 s) et une partie en cours est perdue s'il redémarre.

## Architecture

Monolithe modulaire, état en mémoire, même socle que Minuit au Village, Fil Rouge et Mèche Courte.

```
src/game/engine.js        règles pures : pose, enchères, retournement, pertes, élimination, victoire
src/rooms/roomService.js  salles, hôte, classement, vue personnelle par joueur
src/transport/            API Socket.io : validation des entrées, erreurs typées
src/observability.js      logs JSON structurés + compteurs (/healthz)
public/                   client mobile en JS natif, sans build
test/                     node:test
```

Le serveur fait autorité : chacun ne reçoit que sa propre pile et sa main. Des autres, on ne voit que le nombre de disques et ceux déjà retournés ; le disque perdu par un challenger n'est connu que de lui. Vérifié par le test d'intégration.

### Contrat d'API (Socket.io)

Chaque événement répond `{ ok: true, ... }` ou `{ ok: false, error: { code, message } }` ; l'état complet arrive par l'événement `state`.

| Événement | Données |
|---|---|
| `room:create` / `room:join` / `room:leave` | `{ name }` / `{ code, name, token? }` / – |
| `lobby:kick` (hôte) | `{ playerId }` |
| `game:start` / `game:reset` / `scores:reset` (hôte) | – |
| `game:place` | `{ kind: 'flower' \| 'skull' }` |
| `game:challenge` / `game:raise` | `{ value }` |
| `game:pass` / `game:nextRound` | – |
| `game:flip` (challenger) | `{ target }` |
| `game:discard` (challenger tombé sur son piège) | `{ kind }` |

Codes d'erreur : `ROOM_NOT_FOUND`, `NAME_REQUIRED`, `NAME_TAKEN`, `ROOM_FULL`, `NOT_HOST`, `NOT_IN_ROOM`, `NOT_PLAYING`, `NOT_ENOUGH_PLAYERS`, `BAD_PLAYER_COUNT`, `BAD_PHASE`, `NOT_YOUR_TURN`, `INVALID_MOVE`, `INVALID_INPUT`, `INTERNAL`.

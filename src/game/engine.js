'use strict';

// Règles de Bouquet Piégé, sans I/O : fonctions pures sur un objet "game".
// Chacun a 4 disques (3 fleurs, 1 piège). On les pose face cachée, puis on parie sur le nombre
// de disques qu'on peut retourner sans tomber sur un piège. 2 défis réussis = victoire.
const { GameError } = require('../errors');

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 6;
const WINS_NEEDED = 2;

const nameOf = (g, id) => g.names[id] || '?';
const bad = (message) => { throw new GameError('INVALID_MOVE', message); };
const active = (g) => g.players.filter((id) => !g.eliminated[id]);
const onTable = (g) => g.players.reduce((n, id) => n + g.stacks[id].length, 0);

// Disques encore en main (possédés et pas encore posés cette manche).
function hand(g, id) {
  const placedFlowers = g.stacks[id].filter((d) => d === 'flower').length;
  const placedSkull = g.stacks[id].includes('skull') ? 1 : 0;
  return { flower: g.discs[id].flower - placedFlowers, skull: g.discs[id].skull - placedSkull };
}
const handSize = (g, id) => { const h = hand(g, id); return h.flower + h.skull; };

function nextActive(g, from, skip = () => false) {
  const order = g.players;
  let i = order.indexOf(from);
  for (let k = 0; k < order.length; k++) {
    i = (i + 1) % order.length;
    const id = order[i];
    if (!g.eliminated[id] && !skip(id)) return id;
  }
  return null;
}

function createGame({ players, names, rng = Math.random }) {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new GameError('BAD_PLAYER_COUNT', `Il faut entre ${MIN_PLAYERS} et ${MAX_PLAYERS} joueurs.`);
  }
  const g = {
    players: players.slice(),
    names: { ...names },
    rng,
    discs: Object.fromEntries(players.map((id) => [id, { flower: 3, skull: 1 }])),
    wins: Object.fromEntries(players.map((id) => [id, 0])),
    eliminated: {},
    first: players[Math.floor(rng() * players.length)],
    round: 0,
    winner: null,
    log: [],
  };
  startRound(g, g.first);
  return g;
}

function startRound(g, first) {
  g.round += 1;
  g.first = first;
  g.stacks = Object.fromEntries(g.players.map((id) => [id, []]));
  g.flipped = Object.fromEntries(g.players.map((id) => [id, 0])); // disques retournés depuis le haut de chaque pile
  g.phase = 'place'; // place → turn → bid → reveal (→ discard) → roundEnd
  g.current = null;
  g.bid = null;
  g.passed = {};
  g.found = 0;
  g.outcome = null;
  g.log.push(`Manche ${g.round} : chacun pose un disque. ${nameOf(g, first)} jouera en premier.`);
}

// Poser un disque : d'abord tous ensemble (pose initiale), puis à son tour.
function place(g, id, kind) {
  if (g.eliminated[id] || !g.players.includes(id)) throw new GameError('NOT_PLAYING', 'Tu ne joues plus.');
  if (kind !== 'flower' && kind !== 'skull') bad('Disque invalide.');
  if (g.phase === 'place') {
    if (g.stacks[id].length) bad('Tu as déjà posé ton premier disque.');
  } else if (g.phase === 'turn') {
    if (g.current !== id) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas ton tour.");
  } else {
    throw new GameError('BAD_PHASE', 'On ne pose plus de disque pendant les paris.');
  }
  if (hand(g, id)[kind] < 1) bad(kind === 'skull' ? "Tu n'as plus ton piège en main." : "Tu n'as plus de fleur en main.");
  g.stacks[id].push(kind);
  if (g.phase === 'place') {
    if (active(g).every((p) => g.stacks[p].length === 1)) {
      g.phase = 'turn';
      g.current = g.first;
    }
  } else {
    g.log.push(`${nameOf(g, id)} ajoute un disque.`);
    g.current = nextActive(g, id);
  }
}

// Lancer le défi : annoncer combien de disques on retournera sans tomber sur un piège.
function challenge(g, id, value) {
  if (g.phase !== 'turn') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  if (g.current !== id) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas ton tour.");
  const total = onTable(g);
  if (!Number.isInteger(value) || value < 1 || value > total) bad(`Annonce entre 1 et ${total}.`);
  g.phase = 'bid';
  g.bid = { value, by: id };
  g.passed = {};
  g.log.push(`${nameOf(g, id)} lance le défi : ${value}.`);
  afterBid(g, id);
}

function raise(g, id, value) {
  requireBidTurn(g, id);
  const total = onTable(g);
  if (!Number.isInteger(value) || value <= g.bid.value || value > total) bad(`Surenchéris entre ${g.bid.value + 1} et ${total}.`);
  g.bid = { value, by: id };
  g.log.push(`${nameOf(g, id)} monte à ${value}.`);
  afterBid(g, id);
}

function pass(g, id) {
  requireBidTurn(g, id);
  g.passed[id] = true;
  g.log.push(`${nameOf(g, id)} passe.`);
  afterBid(g, id);
}

function requireBidTurn(g, id) {
  if (g.phase !== 'bid') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  if (g.current !== id) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas ton tour.");
}

function afterBid(g, lastId) {
  const contenders = active(g).filter((p) => !g.passed[p]);
  // Fin des enchères : un seul joueur reste, ou l'annonce atteint le total des disques posés.
  if (contenders.length === 1 || g.bid.value === onTable(g)) return startReveal(g);
  g.current = nextActive(g, lastId, (p) => g.passed[p]);
  return undefined;
}

// Le challenger retourne d'abord ses propres disques, du haut vers le bas.
function startReveal(g) {
  g.phase = 'reveal';
  const c = g.bid.by;
  g.current = c;
  g.log.push(`${nameOf(g, c)} doit retourner ${g.bid.value} disque${g.bid.value > 1 ? 's' : ''}, en commençant par les siens.`);
  const own = g.stacks[c];
  while (g.flipped[c] < own.length && g.found < g.bid.value) {
    const disc = own[own.length - 1 - g.flipped[c]];
    g.flipped[c] += 1;
    if (disc === 'skull') return fail(g, c);
    g.found += 1;
  }
  if (g.found >= g.bid.value) return succeed(g);
  return undefined;
}

// Retourner le disque du dessus (non retourné) de la pile d'un adversaire.
function flip(g, id, target) {
  if (g.phase !== 'reveal') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  if (g.bid.by !== id) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas ton défi.");
  if (target === id || !g.players.includes(target)) bad('Choisis la pile d\'un adversaire.');
  const stack = g.stacks[target];
  if (g.flipped[target] >= stack.length) bad('Tous les disques de cette pile sont déjà retournés.');
  const disc = stack[stack.length - 1 - g.flipped[target]];
  g.flipped[target] += 1;
  if (disc === 'skull') return fail(g, target);
  g.found += 1;
  g.log.push(`${nameOf(g, id)} retourne une fleur chez ${nameOf(g, target)} (${g.found}/${g.bid.value}).`);
  if (g.found >= g.bid.value) return succeed(g);
  return undefined;
}

function succeed(g) {
  const c = g.bid.by;
  g.wins[c] += 1;
  g.outcome = { challenger: c, success: true, skullOwner: null };
  g.log.push(`Défi réussi pour ${nameOf(g, c)} !`);
  if (g.wins[c] >= WINS_NEEDED) return finish(g, c, `${nameOf(g, c)} réussit un deuxième défi et gagne la partie !`);
  g.phase = 'roundEnd';
  g.nextFirst = c;
  return undefined;
}

function fail(g, skullOwner) {
  const c = g.bid.by;
  g.outcome = { challenger: c, success: false, skullOwner, lost: null };
  g.log.push(skullOwner === c
    ? `${nameOf(g, c)} tombe sur son propre piège !`
    : `${nameOf(g, c)} tombe sur le piège de ${nameOf(g, skullOwner)} !`);
  if (skullOwner === c) {
    // Son propre piège : il choisit lui-même, en secret, le disque qu'il perd.
    g.phase = 'discard';
    g.current = c;
    return undefined;
  }
  // Piège d'un adversaire : un disque du challenger est retiré au hasard.
  const d = g.discs[c];
  const pool = [...Array(d.flower).fill('flower'), ...Array(d.skull).fill('skull')];
  loseDisc(g, c, pool[Math.floor(g.rng() * pool.length)], skullOwner);
  return undefined;
}

function discard(g, id, kind) {
  if (g.phase !== 'discard') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  if (g.bid.by !== id) throw new GameError('NOT_YOUR_TURN', "Ce n'est pas à toi de choisir.");
  if ((kind !== 'flower' && kind !== 'skull') || g.discs[id][kind] < 1) bad('Choisis un disque que tu possèdes.');
  loseDisc(g, id, kind, id);
}

function loseDisc(g, c, kind, skullOwner) {
  g.discs[c][kind] -= 1;
  g.outcome.lost = kind; // connu seulement du challenger (filtré dans la vue)
  const left = g.discs[c].flower + g.discs[c].skull;
  g.log.push(`${nameOf(g, c)} perd un disque (il lui en reste ${left}).`);
  if (left === 0) {
    g.eliminated[c] = true;
    g.log.push(`${nameOf(g, c)} est éliminé.`);
    const alive = active(g);
    if (alive.length === 1) return finish(g, alive[0], `${nameOf(g, alive[0])} est le dernier en lice et gagne la partie !`);
    // Éliminé par le piège d'un autre : ce joueur commence. Par le sien : le suivant commence.
    g.nextFirst = skullOwner !== c ? skullOwner : nextActive(g, c);
  } else {
    g.nextFirst = c;
  }
  g.phase = 'roundEnd';
  return undefined;
}

function nextRound(g) {
  if (g.phase !== 'roundEnd') throw new GameError('BAD_PHASE', "Ce n'est pas le moment.");
  startRound(g, g.nextFirst);
}

function finish(g, winner, text) {
  g.phase = 'over';
  g.winner = winner;
  g.current = null;
  g.log.push(text);
}

module.exports = {
  MIN_PLAYERS, MAX_PLAYERS, WINS_NEEDED,
  createGame, place, challenge, raise, pass, flip, discard, nextRound, hand, handSize, onTable,
};

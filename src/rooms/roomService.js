'use strict';

// Module "salles" : joueurs, hôte, enchaînement des parties, classement de la soirée.
// Le serveur fait autorité : viewFor ne donne à chacun que ce qu'il a le droit de voir.
const crypto = require('crypto');
const { GameError } = require('../errors');
const engine = require('../game/engine');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const { MIN_PLAYERS, MAX_PLAYERS } = engine;
const MAX_IN_ROOM = 12; // joueurs + spectateurs

function createRoomService({ logger, metrics, onChange = () => {}, onKick = () => {}, rng = Math.random, timing = {} } = {}) {
  const hostGraceMs = timing.hostGraceMs ?? 30000;
  const idleMs = timing.idleMs ?? 2 * 60 * 60 * 1000;
  const rooms = new Map();

  const fail = (code, message) => { throw new GameError(code, message); };

  function mustRoom(code) {
    const room = rooms.get(code);
    if (!room) fail('ROOM_NOT_FOUND', "Cette partie n'existe pas (ou plus).");
    return room;
  }

  function mustPlayer(room, id) {
    const p = room.players.get(id);
    if (!p) fail('NOT_IN_ROOM', "Tu ne fais pas partie de cette partie.");
    return p;
  }

  function requireHost(room, id) {
    mustPlayer(room, id);
    if (room.hostId !== id) fail('NOT_HOST', "Seul l'hôte peut faire ça.");
  }

  function requirePhase(room, ...phases) {
    if (!phases.includes(room.phase)) fail('BAD_PHASE', "Ce n'est pas le moment.");
  }

  const activePlayers = (room) => room.order.map((id) => room.players.get(id)).filter((p) => !p.spectator && !p.left);

  function changed(room) {
    room.lastActivity = Date.now();
    onChange(room);
  }

  function newCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!rooms.has(code)) return code;
    }
  }

  function nameTaken(room, name, exceptId) {
    const n = name.toLowerCase();
    return [...room.players.values()].some((p) => p.id !== exceptId && !p.left && p.name.toLowerCase() === n);
  }

  function addPlayer(room, name, socketId) {
    if (room.players.size >= MAX_IN_ROOM) fail('ROOM_FULL', 'La partie est pleine.');
    const lobby = room.phase === 'lobby';
    if (lobby && activePlayers(room).length >= MAX_PLAYERS) fail('ROOM_FULL', `${MAX_PLAYERS} joueurs maximum.`);
    const p = {
      id: crypto.randomBytes(6).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      socketId,
      connected: true,
      spectator: !lobby, // arrivé pendant une partie : joue à la suivante
      left: false,
    };
    room.players.set(p.id, p);
    room.order.push(p.id);
    return p;
  }

  function removePlayer(room, id) {
    room.players.delete(id);
    room.order = room.order.filter((x) => x !== id);
    delete room.scores[id];
  }

  function transferHost(room) {
    const candidates = room.order.map((id) => room.players.get(id)).filter((p) => p.id !== room.hostId && !p.left);
    const next = candidates.find((p) => p.connected) || candidates[0];
    if (!next) return;
    logger.info('room.host_transferred', { room: room.code, from: room.hostId, to: next.id });
    room.hostId = next.id;
  }

  function deleteRoom(room) {
    clearTimeout(room.hostTimer);
    rooms.delete(room.code);
    logger.info('room.deleted', { room: room.code });
  }

  // ---------- salle ----------
  function createRoom(name, socketId) {
    const room = {
      code: newCode(),
      lastActivity: Date.now(),
      hostId: null,
      players: new Map(),
      order: [],
      phase: 'lobby', // lobby | game
      game: null,
      scores: {}, // classement de la soirée : { playerId: { wins, games } }
      hostTimer: null,
    };
    const player = addPlayer(room, name, socketId);
    room.hostId = player.id;
    rooms.set(room.code, room);
    metrics.inc('rooms_created');
    logger.info('room.created', { room: room.code, playerId: player.id });
    changed(room);
    return { room, player };
  }

  function joinRoom(code, name, token, socketId) {
    const room = mustRoom(code);
    const known = token && [...room.players.values()].find((p) => p.token === token);
    if (known) {
      Object.assign(known, { socketId, connected: true, left: false });
      if (name && room.phase === 'lobby' && name !== known.name && !nameTaken(room, name, known.id)) known.name = name;
      if (room.hostId === known.id) clearTimeout(room.hostTimer);
      logger.info('player.rejoined', { room: code, playerId: known.id });
      changed(room);
      return { room, player: known, rejoined: true };
    }
    if (!name) fail('NAME_REQUIRED', 'Choisis un pseudo.');
    if (nameTaken(room, name)) fail('NAME_TAKEN', 'Ce pseudo est déjà pris dans cette partie.');
    const player = addPlayer(room, name, socketId);
    metrics.inc('players_joined');
    logger.info('player.joined', { room: code, playerId: player.id, spectator: player.spectator });
    changed(room);
    return { room, player, rejoined: false };
  }

  function leave(code, id) {
    const room = rooms.get(code);
    const p = room?.players.get(id);
    if (!p) return;
    const playing = room.phase === 'game' && room.game.phase !== 'over' && room.game.players.includes(id);
    if (playing) Object.assign(p, { left: true, connected: false, socketId: null });
    else removePlayer(room, id);
    if (room.hostId === id) transferHost(room);
    logger.info('player.left', { room: code, playerId: id });
    if (![...room.players.values()].some((x) => !x.left)) return deleteRoom(room);
    changed(room);
  }

  function disconnect(code, id, socketId) {
    const room = rooms.get(code);
    const p = room?.players.get(id);
    if (!p || p.socketId !== socketId) return;
    p.connected = false;
    p.socketId = null;
    if (room.hostId === id) {
      clearTimeout(room.hostTimer);
      room.hostTimer = setTimeout(() => {
        const host = room.players.get(room.hostId);
        if (rooms.get(room.code) === room && (!host || !host.connected)) { transferHost(room); changed(room); }
      }, hostGraceMs);
      room.hostTimer.unref?.();
    }
    changed(room);
  }

  function kick(code, id, targetId) {
    const room = mustRoom(code);
    requireHost(room, id);
    if (room.phase === 'game' && room.game.phase !== 'over') fail('BAD_PHASE', 'Attends la fin de la partie.');
    const target = mustPlayer(room, targetId);
    if (targetId === id) fail('INVALID_TARGET', 'Tu ne peux pas te retirer toi-même.');
    removePlayer(room, targetId);
    logger.info('player.kicked', { room: code, playerId: targetId });
    if (target.socketId) onKick(target.socketId);
    changed(room);
  }

  // ---------- partie ----------
  function startGame(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    requirePhase(room, 'lobby');
    const players = activePlayers(room);
    if (players.length < MIN_PLAYERS) fail('NOT_ENOUGH_PLAYERS', `Il faut au moins ${MIN_PLAYERS} joueurs.`);
    room.game = engine.createGame({
      players: players.map((p) => p.id),
      names: Object.fromEntries(players.map((p) => [p.id, p.name])),
      rng,
    });
    room.phase = 'game';
    metrics.inc('games_started');
    logger.info('game.started', { room: code, players: players.length });
    changed(room);
  }

  function play(code, action) {
    const room = mustRoom(code);
    requirePhase(room, 'game');
    const g = room.game;
    const before = g.phase;
    action(g);
    if (before !== 'over' && g.phase === 'over') {
      for (const pid of g.players) {
        const sc = room.scores[pid] || (room.scores[pid] = { wins: 0, games: 0 });
        sc.games += 1;
        if (g.winner === pid) sc.wins += 1;
      }
      metrics.inc('games_finished');
      logger.info('game.finished', { room: code, rounds: g.round });
    }
    changed(room);
  }

  const place = (code, id, kind) => play(code, (g) => engine.place(g, id, kind));
  const challenge = (code, id, value) => play(code, (g) => engine.challenge(g, id, value));
  const raise = (code, id, value) => play(code, (g) => engine.raise(g, id, value));
  const pass = (code, id) => play(code, (g) => engine.pass(g, id));
  const flip = (code, id, target) => play(code, (g) => engine.flip(g, id, target));
  const discard = (code, id, kind) => play(code, (g) => engine.discard(g, id, kind));
  const nextRound = (code, id) => {
    const room = mustRoom(code);
    mustPlayer(room, id);
    play(code, (g) => engine.nextRound(g));
  };

  function resetScores(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    room.scores = {};
    changed(room);
  }

  function resetToLobby(code, id) {
    const room = mustRoom(code);
    requireHost(room, id);
    if (room.phase === 'lobby') return;
    for (const p of [...room.players.values()]) {
      if (p.left) removePlayer(room, p.id);
      else p.spectator = false;
    }
    room.phase = 'lobby';
    room.game = null;
    logger.info('room.reset', { room: code });
    changed(room);
  }

  // ---------- vue par joueur (contrat envoyé au client) ----------
  // On ne voit que ses propres disques ; chez les autres : le nombre, et les disques déjà retournés.
  function viewFor(room, id) {
    const view = {
      code: room.code,
      phase: room.phase,
      hostId: room.hostId,
      you: id,
      players: room.order.map((pid) => {
        const p = room.players.get(pid);
        return { id: pid, name: p.name, connected: p.connected, spectator: p.spectator, left: p.left };
      }),
      limits: { min: MIN_PLAYERS, max: MAX_PLAYERS },
      scores: room.scores,
      game: null,
    };
    const g = room.game;
    if (!g) return view;
    const inGame = g.players.includes(id);
    const o = g.outcome;
    view.game = {
      order: g.players,
      names: g.names,
      round: g.round,
      phase: g.phase,
      current: g.current,
      first: g.first,
      bid: g.bid,
      passed: g.passed,
      found: g.found,
      onTable: engine.onTable(g),
      winsNeeded: engine.WINS_NEEDED,
      seats: g.players.map((pid) => {
        const st = g.stacks[pid];
        return {
          id: pid,
          discs: g.discs[pid].flower + g.discs[pid].skull,
          inHand: engine.handSize(g, pid),
          stack: st.length,
          shown: st.slice(st.length - g.flipped[pid]).reverse(), // disques retournés, du haut vers le bas
          wins: g.wins[pid],
          eliminated: !!g.eliminated[pid],
        };
      }),
      me: inGame ? { hand: engine.hand(g, id), stack: g.stacks[id].slice(), discs: { ...g.discs[id] } } : null,
      outcome: o ? { challenger: o.challenger, success: o.success, skullOwner: o.skullOwner, lost: o.challenger === id ? o.lost : null } : null,
      winner: g.winner,
      log: g.log.slice(-40),
      logCount: g.log.length, // permet au client de savoir quelles lignes sont nouvelles (narrateur)
    };
    return view;
  }

  // ---------- exploitation ----------
  function sweep() {
    const limit = Date.now() - idleMs;
    for (const room of [...rooms.values()]) {
      const someoneHere = [...room.players.values()].some((p) => p.connected);
      if (!someoneHere && room.lastActivity < limit) deleteRoom(room);
    }
  }

  function stats() {
    let connected = 0;
    const phases = {};
    for (const room of rooms.values()) {
      phases[room.phase] = (phases[room.phase] || 0) + 1;
      for (const p of room.players.values()) if (p.connected) connected += 1;
    }
    return { rooms: rooms.size, connectedPlayers: connected, phases };
  }

  function shutdown() {
    for (const room of rooms.values()) clearTimeout(room.hostTimer);
  }

  return {
    createRoom, joinRoom, leave, disconnect, kick,
    startGame, place, challenge, raise, pass, flip, discard, nextRound, resetToLobby, resetScores,
    viewFor, getRoom: (code) => rooms.get(code), sweep, stats, shutdown,
  };
}

module.exports = { createRoomService };

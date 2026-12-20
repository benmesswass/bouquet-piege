'use strict';

// Test d'intégration : vrai serveur, 3 vrais clients Socket.io, une partie jouée jusqu'à la victoire.
// Vérifie le contrat API, qu'aucun disque caché ne fuite, et le classement.
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createApp } = require('../src/server');
const { createLogger } = require('../src/observability');

const logs = [];
const logger = createLogger({ level: 'info', out: { write: (line) => logs.push(JSON.parse(line)) } });

function client(url) {
  const c = connect(url, { transports: ['websocket'], forceNew: true });
  c.states = [];
  c.on('state', (s) => c.states.push(s));
  return c;
}
const call = (c, event, data = {}) => new Promise((resolve) => c.emit(event, data, resolve));
const last = (c) => c.states.at(-1);
function waitFor(c, predicate, label, ms = 4000) {
  return new Promise((resolve, reject) => {
    const check = () => { const s = last(c); if (s && predicate(s)) { clearInterval(t); clearTimeout(l); resolve(s); } };
    const t = setInterval(check, 5);
    const l = setTimeout(() => { clearInterval(t); reject(new Error(`timeout: ${label}`)); }, ms);
    check();
  });
}

test('une partie complète à 3 joueurs', async (t) => {
  const { server, close, service } = createApp({ logger, rng: () => 0 });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const clients = [client(url), client(url), client(url)];
  t.after(async () => { for (const x of clients) x.close(); await close(); });
  const [a, b] = clients;

  const created = await call(a, 'room:create', { name: 'Alice' });
  const code = created.code;
  const byId = { [created.playerId]: a };
  assert.equal((await call(a, 'game:start')).error.code, 'NOT_ENOUGH_PLAYERS');
  for (const [x, name] of [[clients[1], 'Bob'], [clients[2], 'Chloé']]) {
    const r = await call(x, 'room:join', { code, name });
    byId[r.playerId] = x;
  }
  assert.equal((await call(a, 'game:start')).ok, true);
  const room = service.getRoom(code);

  // Chaque manche : tout le monde pose une fleur, le premier joueur défie à 1 et les autres passent.
  for (let round = 0; round < 4 && room.game.phase !== 'over'; round++) {
    // b pose son piège à la première manche : jamais retourné (le challenger ne retourne que le sien)
    for (const x of clients) {
      const s = await waitFor(x, (v) => v.game?.phase === 'place', 'pose');
      const kind = round === 0 && x === b ? 'skull' : 'flower';
      assert.equal((await call(x, 'game:place', { kind })).ok, true);
      assert.ok(s.game.me.hand.flower >= 1);
    }
    const g = room.game;
    const first = byId[g.current];
    assert.equal((await call(first, 'game:challenge', { value: 4 })).error.code, 'INVALID_MOVE');
    assert.equal((await call(first, 'game:challenge', { value: 1 })).ok, true);
    while (room.game.phase === 'bid') {
      const r = await call(byId[room.game.current], 'game:pass');
      assert.equal(r.ok, true, JSON.stringify(r));
    }
    if (room.game.phase === 'roundEnd') assert.equal((await call(b, 'game:nextRound')).ok, true);
  }
  const end = await waitFor(a, (v) => v.game?.phase === 'over', 'fin');
  assert.ok(end.game.winner);
  assert.equal(end.scores[end.game.winner].wins, 1);

  // Aucune vue ne contient la composition des piles ou des mains des autres
  for (const x of clients) for (const s of x.states) {
    if (!s.game) continue;
    for (const seat of s.game.seats) {
      assert.equal(typeof seat.stack, 'number');
      assert.ok(seat.shown.length <= seat.stack);
    }
  }
  const bobSkullSeenByOthers = clients.filter((x) => x !== b).some((x) => x.states.some((s) => s.game?.seats.some((seat) => seat.shown.includes('skull'))));
  assert.equal(bobSkullSeenByOthers, false, 'un piège jamais retourné reste secret');

  assert.equal((await call(a, 'game:reset')).ok, true);
  await waitFor(b, (s) => s.phase === 'lobby', 'salon');
  assert.deepEqual(logs.filter((l) => l.level === 'error'), []);
});

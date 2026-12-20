'use strict';

// Règles critiques : pose, enchères, retournement (les siens d'abord), réussite, échec, élimination.
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../src/game/engine');

const P = ['a', 'b', 'c'];
const names = { a: 'A', b: 'B', c: 'C' };
const newGame = (rng = () => 0) => engine.createGame({ players: P, names, rng }); // rng 0 → "a" commence

// Pose initiale identique pour tous, puis on passe en phase de tour.
function setup(g, kinds = { a: 'flower', b: 'flower', c: 'flower' }) {
  for (const id of P) engine.place(g, id, kinds[id]);
}

test('pose initiale : un disque chacun, puis le premier joueur commence', () => {
  const g = newGame();
  engine.place(g, 'a', 'flower');
  assert.throws(() => engine.place(g, 'a', 'flower'), { code: 'INVALID_MOVE' });
  engine.place(g, 'b', 'skull');
  engine.place(g, 'c', 'flower');
  assert.equal(g.phase, 'turn');
  assert.equal(g.current, 'a');
  assert.deepEqual(engine.hand(g, 'b'), { flower: 3, skull: 0 });
});

test('on ne peut pas poser deux pièges : il n\'y en a qu\'un', () => {
  const g = newGame();
  setup(g, { a: 'skull', b: 'flower', c: 'flower' });
  assert.throws(() => engine.place(g, 'a', 'skull'), { code: 'INVALID_MOVE' });
});

test('défi : annonce bornée par le nombre de disques posés, surenchère, passe', () => {
  const g = newGame();
  setup(g);
  assert.throws(() => engine.challenge(g, 'a', 4), { code: 'INVALID_MOVE' });
  engine.challenge(g, 'a', 1);
  assert.equal(g.phase, 'bid');
  assert.equal(g.current, 'b');
  assert.throws(() => engine.raise(g, 'b', 1), { code: 'INVALID_MOVE' });
  engine.raise(g, 'b', 2);
  engine.pass(g, 'c');
  engine.pass(g, 'a');
  assert.equal(g.phase, 'reveal');
  assert.equal(g.bid.by, 'b');
});

test('annoncer le total met fin aux enchères tout de suite', () => {
  const g = newGame();
  setup(g);
  engine.challenge(g, 'a', 3);
  assert.equal(g.phase, 'reveal');
});

test('le challenger retourne d\'abord ses disques ; tout fleuri = défi réussi', () => {
  const g = newGame();
  setup(g);
  engine.challenge(g, 'a', 2);
  engine.pass(g, 'b');
  engine.pass(g, 'c');
  assert.equal(g.flipped.a, 1, 'son propre disque est retourné automatiquement');
  assert.throws(() => engine.flip(g, 'a', 'a'), { code: 'INVALID_MOVE' });
  engine.flip(g, 'a', 'b');
  assert.equal(g.phase, 'roundEnd');
  assert.equal(g.wins.a, 1);
});

test('deux défis réussis : victoire', () => {
  const g = newGame();
  g.wins.a = 1;
  setup(g);
  engine.challenge(g, 'a', 1);
  engine.pass(g, 'b');
  engine.pass(g, 'c');
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'a');
});

test("piège d'un adversaire : le challenger perd un disque au hasard et commence la manche suivante", () => {
  const g = newGame();
  setup(g, { a: 'flower', b: 'skull', c: 'flower' });
  engine.challenge(g, 'a', 2);
  engine.pass(g, 'b');
  engine.pass(g, 'c');
  engine.flip(g, 'a', 'b');
  assert.equal(g.phase, 'roundEnd');
  assert.equal(g.discs.a.flower + g.discs.a.skull, 3);
  assert.equal(g.outcome.skullOwner, 'b');
  assert.equal(g.nextFirst, 'a');
});

test('son propre piège : le challenger choisit le disque perdu', () => {
  const g = newGame();
  setup(g, { a: 'skull', b: 'flower', c: 'flower' });
  engine.challenge(g, 'a', 1);
  engine.pass(g, 'b');
  engine.pass(g, 'c');
  assert.equal(g.phase, 'discard');
  engine.discard(g, 'a', 'skull');
  assert.deepEqual(g.discs.a, { flower: 3, skull: 0 });
});

test('plus aucun disque : éliminé ; dernier en lice = vainqueur', () => {
  const g = newGame();
  g.discs.a = { flower: 0, skull: 1 };
  g.eliminated.c = true;
  g.stacks = { a: [], b: [], c: [] };
  g.phase = 'place';
  engine.place(g, 'a', 'skull');
  engine.place(g, 'b', 'flower');
  engine.challenge(g, 'a', 1);
  engine.pass(g, 'b');
  engine.discard(g, 'a', 'skull');
  assert.equal(g.eliminated.a, true);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'b');
});

test('manche suivante : piles vidées, disques restants rendus', () => {
  const g = newGame();
  setup(g);
  engine.challenge(g, 'a', 1);
  engine.pass(g, 'b');
  engine.pass(g, 'c');
  engine.nextRound(g);
  assert.equal(g.phase, 'place');
  assert.equal(g.round, 2);
  assert.ok(P.every((id) => g.stacks[id].length === 0));
});

'use strict';

// Référencement : l'accueil est explorable, les salles de partie (temporaires) ne doivent jamais être indexées.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const { createLogger } = require('../src/observability');

test('robots.txt autorise l\'accueil et exclut les salles ; une salle porte noindex', async (t) => {
  const { server, close } = createApp({ logger: createLogger({ level: 'error' }) });
  await new Promise((r) => server.listen(0, r));
  t.after(close);
  const base = `http://localhost:${server.address().port}`;
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Disallow: \/r\/$/m);
  const room = await fetch(`${base}/r/ABCD`);
  assert.equal(room.status, 200);
  assert.equal(room.headers.get('x-robots-tag'), 'noindex');
  const home = await fetch(`${base}/`);
  assert.equal(home.headers.get('x-robots-tag'), null);
  assert.doesNotMatch(await home.text(), /noindex/);
});

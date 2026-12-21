'use strict';

// Référencement : c'est la vitrine (site/) qui doit être indexée, pas l'app.
// L'accueil de l'app porte donc noindex (lisible car robots.txt laisse explorer),
// et les salles de partie (temporaires) aussi, via l'en-tête X-Robots-Tag.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const { createLogger } = require('../src/observability');

test('robots.txt laisse explorer, salles exclues ; accueil et salle en noindex', async (t) => {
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
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /<meta name="robots" content="noindex">/);
  assert.match(homeHtml, /hub-footer[\s\S]*salondesjeux\.onrender\.com\/\?utm_source=bouquet-piege&amp;utm_medium=app&amp;utm_campaign=retour-hub[\s\S]*Tous nos jeux/);
});

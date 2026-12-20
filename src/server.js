'use strict';

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { createLogger, createMetrics } = require('./observability');
const { createRoomService } = require('./rooms/roomService');
const { registerSocketApi } = require('./transport/socketApi');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
// Site vitrine statique (règles, FAQ) : toujours éveillé, c'est lui qu'on présente aux moteurs de recherche.
const SITE_URL = 'https://bouquetpiege.onrender.com';

function createApp({ logger = createLogger({ level: process.env.LOG_LEVEL || 'info' }), timing, rng } = {}) {
  const metrics = createMetrics();
  const startedAt = Date.now();
  let api = null;

  const service = createRoomService({
    logger,
    metrics,
    timing,
    rng,
    onChange: (room) => api?.broadcast(room),
    onKick: (socketId) => api?.kick(socketId),
  });

  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (req, res) => {
    res.json({ ok: true, uptimeSec: Math.round((Date.now() - startedAt) / 1000), ...service.stats(), counters: metrics.snapshot() });
  });
  // max-age=0 + ETag : le navigateur revalide à chaque chargement, donc jamais d'ancienne version après un déploiement.
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: 0 }));
  // Moteurs de recherche : la page d'accueil du jeu oui, les salles de partie (temporaires) non.
  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /r/\nDisallow: /api/\nDisallow: /healthz\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
  });
  app.get('/r/:code', (req, res) => {
    res.set('X-Robots-Tag', 'noindex');
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  app.use((req, res) => res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Page introuvable.' } }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    logger.error('http.failed', { path: req.path, err });
    res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: 'Erreur du serveur.' } });
  });

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 10_000, pingInterval: 20_000, pingTimeout: 25_000 });
  api = registerSocketApi({ io, service, logger, metrics });

  const sweeper = setInterval(() => service.sweep(), 10 * 60 * 1000);
  sweeper.unref();

  function close() {
    clearInterval(sweeper);
    service.shutdown();
    io.close();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { app, server, io, service, close };
}

if (require.main === module) {
  const logger = createLogger({ level: process.env.LOG_LEVEL || 'info' });
  const port = Number(process.env.PORT) || 3000;
  const { server, close } = createApp({ logger });
  server.listen(port, () => logger.info('server.started', { port }));

  const stop = (signal) => {
    logger.info('server.stopping', { signal });
    close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('unhandledRejection', (err) => logger.error('process.unhandled_rejection', { err }));
  process.on('uncaughtException', (err) => {
    logger.error('process.uncaught_exception', { err });
    process.exit(1);
  });
}

module.exports = { createApp };

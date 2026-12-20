'use strict';

// Couche transport : traduit les événements Socket.io en appels au module salles.
// Contrat : chaque événement répond par ack { ok: true, ... } ou { ok: false, error: { code, message } }.
// L'état de la partie est poussé via l'événement "state" (vue personnelle, toujours complète).
const { GameError } = require('../errors');
const v = require('./validate');

function registerSocketApi({ io, service, logger, metrics }) {
  io.on('connection', (socket) => {
    metrics.inc('socket_connections');

    const session = () => {
      const { code, playerId } = socket.data;
      if (!code || !playerId) throw new GameError('NOT_IN_ROOM', "Tu n'es dans aucune partie.");
      return [code, playerId];
    };

    const bind = (code, playerId) => {
      const prev = socket.data;
      if (prev.code && (prev.code !== code || prev.playerId !== playerId)) {
        service.disconnect(prev.code, prev.playerId, socket.id);
      }
      socket.data = { code, playerId };
    };

    const on = (event, handler) => {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          const result = handler(payload && typeof payload === 'object' ? payload : {}) || {};
          reply({ ok: true, ...result });
        } catch (err) {
          if (err instanceof GameError) {
            logger.debug('request.rejected', { event, code: err.code, room: socket.data.code, playerId: socket.data.playerId });
            reply({ ok: false, error: { code: err.code, message: err.message } });
          } else {
            metrics.inc('handler_errors');
            logger.error('request.failed', { event, room: socket.data.code, playerId: socket.data.playerId, err });
            reply({ ok: false, error: { code: 'INTERNAL', message: 'Erreur du serveur, réessaie.' } });
          }
        }
      });
    };

    on('room:create', (p) => {
      const name = v.name(p.name);
      if (!name) throw new GameError('NAME_REQUIRED', 'Choisis un pseudo.');
      const { room, player } = service.createRoom(name, socket.id);
      bind(room.code, player.id);
      return { code: room.code, playerId: player.id, token: player.token };
    });

    on('room:join', (p) => {
      const code = v.code(p.code);
      const { room, player, rejoined } = service.joinRoom(code, v.name(p.name), v.token(p.token), socket.id);
      bind(room.code, player.id);
      return { code: room.code, playerId: player.id, token: player.token, rejoined };
    });

    on('room:leave', () => {
      const [code, id] = session();
      service.leave(code, id);
      socket.data = {};
    });

    on('lobby:kick', (p) => service.kick(...session(), v.playerId(p.playerId)));
    on('game:start', () => service.startGame(...session()));
    on('game:place', (p) => service.place(...session(), v.kind(p.kind)));
    on('game:challenge', (p) => service.challenge(...session(), v.amount(p.value)));
    on('game:raise', (p) => service.raise(...session(), v.amount(p.value)));
    on('game:pass', () => service.pass(...session()));
    on('game:flip', (p) => service.flip(...session(), v.playerId(p.target)));
    on('game:discard', (p) => service.discard(...session(), v.kind(p.kind)));
    on('game:nextRound', () => service.nextRound(...session()));
    on('game:reset', () => service.resetToLobby(...session()));
    on('scores:reset', () => service.resetScores(...session()));

    socket.on('disconnect', () => {
      const { code, playerId } = socket.data;
      if (code && playerId) service.disconnect(code, playerId, socket.id);
    });
  });

  // Appelé par le module salles à chaque changement : chaque joueur reçoit SA vue.
  function broadcast(room) {
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) io.to(p.socketId).emit('state', service.viewFor(room, p.id));
    }
  }

  function kick(socketId) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) return;
    socket.data = {};
    socket.emit('kicked');
  }

  return { broadcast, kick };
}

module.exports = { registerSocketApi };

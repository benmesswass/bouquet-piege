'use strict';

// Validation stricte des entrées client. Tout ce qui arrive du réseau est suspect.
const { GameError } = require('../errors');

const invalid = (message = 'Requête invalide.') => new GameError('INVALID_INPUT', message);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function name(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string') throw invalid('Pseudo invalide.');
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

function code(v) {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!/^[A-Z]{4}$/.test(s)) throw new GameError('ROOM_NOT_FOUND', 'Code de partie invalide.');
  return s;
}

const token = (v) => (typeof v === 'string' && /^[a-f0-9]{32}$/.test(v) ? v : null);

function playerId(v) {
  if (typeof v !== 'string' || !/^[a-f0-9]{12}$/.test(v)) throw invalid();
  return v;
}

function kind(v) {
  if (v !== 'flower' && v !== 'skull') throw invalid('Disque invalide.');
  return v;
}

function amount(v) {
  if (!Number.isInteger(v) || v < 1 || v > 24) throw invalid('Annonce invalide.');
  return v;
}

module.exports = { name, code, token, playerId, kind, amount };

'use strict';

// Erreur métier typée : code stable pour le client, message lisible pour le joueur.
class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GameError';
    this.code = code;
  }
}

module.exports = { GameError };

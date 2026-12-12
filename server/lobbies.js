import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { finishGame } from './game.js';

const CODE_COUNT = 1_000_000;

export function createLobbies() {
  const matches = new Map();
  const connections = new Map();
  const notFound = { code: 'LOBBY_NOT_FOUND', message: 'Комната не найдена. Проверьте код или создайте новую комнату.' };

  function bind(match, player, socketId) {
    if (player.socketId !== null) connections.delete(player.socketId);
    player.socketId = socketId;
    connections.set(socketId, { match, player });
  }

  function addPlayer(match, socketId) {
    const player = {
      id: randomUUID(),
      token: randomBytes(32).toString('hex'),
      socketId: null,
      ready: false,
      fleet: [],
      shots: new Map(),
    };
    match.players.push(player);
    bind(match, player, socketId);
    return { match, changed: true, data: { code: match.code, token: player.token } };
  }

  const alreadyJoined = { code: 'ALREADY_IN_LOBBY', message: 'Это соединение уже привязано к комнате.' };

  return {
    create(socketId) {
      if (connections.has(socketId)) return { error: alreadyJoined };
      if (matches.size === CODE_COUNT) {
        return { error: { code: 'LOBBY_LIMIT', message: 'Свободных кодов комнат пока нет.' } };
      }

      const start = randomInt(CODE_COUNT);
      let number = start;
      let code = String(number).padStart(6, '0');
      while (matches.has(code)) {
        number = (number + 1) % CODE_COUNT;
        code = String(number).padStart(6, '0');
      }

      const match = {
        code,
        phase: 'waiting',
        players: [],
        activePlayerId: null,
        turnId: 0,
        turnEndsAt: null,
        winnerId: null,
      };
      matches.set(code, match);
      return addPlayer(match, socketId);
    },

    join(socketId, code) {
      const match = matches.get(code);
      if (!match) return { error: notFound };
      if (match.phase === 'finished') {
        return { error: { code: 'GAME_FINISHED', message: 'Партия завершена. Создайте новое лобби.' } };
      }
      if (match.players.length === 2) {
        return { error: { code: 'LOBBY_FULL', message: 'Оба места в комнате заняты.' } };
      }
      if (connections.has(socketId)) return { error: alreadyJoined };

      match.phase = 'setup';
      return addPlayer(match, socketId);
    },

    resume(socketId, code, token) {
      const match = matches.get(code);
      if (!match) return { error: notFound };
      const player = match.players.find(participant => participant.token === token);
      if (!player) {
        return { error: { code: 'INVALID_TOKEN', message: 'Токен восстановления недействителен.' } };
      }

      const current = connections.get(socketId);
      if (current && current.player !== player) return { error: alreadyJoined };

      bind(match, player, socketId);
      return { match, changed: true };
    },

    findPlayer(socketId) {
      return connections.get(socketId);
    },

    leave(match, player) {
      connections.delete(player.socketId);
      match.players = match.players.filter(participant => participant !== player);
      const [remaining] = match.players;
      if (!remaining) {
        matches.delete(match.code);
      } else if (match.phase === 'setup') {
        match.phase = 'waiting';
        remaining.ready = false;
      } else {
        // Сохраняем отметки на поле оставшегося игрока без токена и флота соперника.
        match.departedShots = player.shots;
        if (match.phase === 'playing') finishGame(match, remaining.id, 'surrender');
      }
      return { changed: true };
    },

    disconnect(socketId) {
      const binding = connections.get(socketId);
      if (!binding) return undefined;

      connections.delete(socketId);
      binding.player.socketId = null;
      return binding.match;
    },
  };
}

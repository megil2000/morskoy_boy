import { Server } from 'socket.io';
import { expireTurn, randomizeFleet, readyPlayer, shoot, snapshot } from './game.js';
import { createLobbies } from './lobbies.js';

export function createSocketServer(httpServer, {
  origin = '*',
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  const io = new Server(httpServer, { cors: { origin } });
  const lobbies = createLobbies();
  const timers = new Map();

  function publish(match) {
    for (const player of match.players) {
      const socket = io.sockets.sockets.get(player.socketId);
      if (socket) socket.emit('game:state', snapshot(match, player));
    }
  }

  function syncTimer(match) {
    const current = timers.get(match);
    const turnId = match.turnId;
    if (current && match.phase === 'playing' && current.turnId === turnId) return;
    if (current) {
      cancel(current.handle);
      timers.delete(match);
    }
    if (match.phase !== 'playing') return;

    const timer = { turnId };
    timer.handle = schedule(() => {
      if (timers.get(match) !== timer) return;

      timers.delete(match);
      if (expireTurn(match, turnId, now())) publish(match);
      syncTimer(match);
    }, Math.max(0, match.turnEndsAt - now()));
    timers.set(match, timer);
  }

  io.on('connection', socket => {
    function command(event, run) {
      socket.on(event, (...args) => {
        const ack = args.at(-1);
        if (typeof ack !== 'function') return;
        const payload = args[0];
        if (args.length !== 2 || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
          ack({ ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Передайте данные команды объектом.' } });
          return;
        }

        const { match, changed, data, error } = run(payload);
        if (changed) syncTimer(match);
        ack(error ? { ok: false, error } : { ok: true, ...data });
        if (changed) publish(match);
      });
    }

    function withPlayer(run) {
      return payload => {
        const binding = lobbies.findPlayer(socket.id);
        if (!binding) {
          return { error: { code: 'NOT_IN_LOBBY', message: 'Сначала войдите в комнату.' } };
        }
        const { match, player } = binding;
        return { match, ...run(match, player, payload) };
      };
    }

    command('lobby:create', () => lobbies.create(socket.id));
    command('lobby:join', ({ code }) => lobbies.join(socket.id, code));
    command('lobby:resume', ({ code, token }) => lobbies.resume(socket.id, code, token));
    command('lobby:leave', withPlayer(lobbies.leave));
    command('fleet:randomize', withPlayer(randomizeFleet));
    command('player:ready', withPlayer((match, player) => readyPlayer(match, player, now())));
    command('game:shoot', withPlayer((match, player, payload) => shoot(match, player, payload, now())));

    socket.on('disconnect', () => {
      const match = lobbies.disconnect(socket.id);
      if (match) publish(match);
    });
  });

  httpServer.on('close', () => {
    for (const timer of timers.values()) cancel(timer.handle);
    timers.clear();
  });
  return io;
}

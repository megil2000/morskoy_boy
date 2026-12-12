import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { io as connect } from 'socket.io-client';
import { createSocketServer } from './socket-server.js';

function fakeClock() {
  let time = 10_000;
  const timers = new Set();

  return {
    timers,
    set(value) {
      time = value;
    },
    now: () => time,
    schedule(run, delay) {
      const timer = { run, at: time + delay };
      timers.add(timer);
      return timer;
    },
    cancel(timer) {
      timers.delete(timer);
    },
    current() {
      assert.equal(timers.size, 1);
      return [...timers][0];
    },
    fire(timer) {
      timers.delete(timer);
      timer.run();
    },
  };
}

function event(socket) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off('game:state', receive);
      reject(new Error('Не получен снимок game:state'));
    }, 1_000);

    function receive(state) {
      clearTimeout(timeout);
      resolve(state);
    }

    socket.once('game:state', receive);
  });
}

function command(socket, name, payload = {}) {
  return socket.timeout(1_000).emitWithAck(name, payload);
}

async function change(sockets, action) {
  const pending = sockets.map(event);
  return Promise.all([action(), ...pending]);
}

function assertError(ack, code) {
  assert.equal(ack.ok, false);
  assert.equal(ack.error.code, code);
  assert.equal(typeof ack.error.message, 'string');
}

function counts(board) {
  return board.flat().reduce((result, value) => {
    result[value] = (result[value] ?? 0) + 1;
    return result;
  }, {});
}

async function setup(t) {
  const clock = fakeClock();
  const http = createServer();
  const server = createSocketServer(http, clock);
  const clients = [];
  const received = [];
  t.after(async () => {
    for (const socket of clients) socket.disconnect();
    await server.close();
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');

  async function client() {
    const socket = connect(`http://127.0.0.1:${http.address().port}`, {
      forceNew: true,
      reconnection: false,
      timeout: 1_000,
    });
    clients.push(socket);
    socket.on('game:state', state => received.push(state));
    await once(socket, 'connect');
    return socket;
  }

  return { client, received, clock };
}

test('партия через Socket.IO, дедлайн, повторный вход и персональные снимки', { timeout: 10_000 }, async t => {
  const { client, received, clock } = await setup(t);
  const a = await client();
  const b = await client();
  const extra = await client();
  const [created, waiting] = await change([a], () => command(a, 'lobby:create'));
  const { code, token } = created;
  assert.equal(created.ok, true);
  assert.match(code, /^\d{6}$/);
  assert.equal(waiting.phase, 'waiting');
  assert.equal(waiting.players.length, 1);
  assertError(await command(extra, 'lobby:resume', { code: 'xxxxxx', token }), 'LOBBY_NOT_FOUND');

  const [joined, aSetup, bSetup] = await change([a, b], () => command(b, 'lobby:join', { code }));
  assert.equal(joined.ok, true);
  assert.equal(joined.code, code);
  assert.notEqual(joined.token, token);
  assert.equal(aSetup.phase, 'setup');
  assert.equal(aSetup.selfId, waiting.selfId);
  assert.notEqual(bSetup.selfId, aSetup.selfId);
  assertError(await command(extra, 'lobby:resume', { code, token: 'wrong' }), 'INVALID_TOKEN');
  assertError(await command(a, 'player:ready'), 'INVALID_FLEET');
  assertError(await command(a, 'game:shoot', null), 'INVALID_PAYLOAD');

  await change([a, b], () => command(a, 'fleet:randomize'));
  const [, aFleet] = await change([a, b], () => command(a, 'fleet:randomize'));
  const [, aAfterB, bFleet] = await change([a, b], () => command(b, 'fleet:randomize'));
  assert.deepEqual(aAfterB.ownFleet, aFleet.ownFleet);
  for (const state of [aAfterB, bFleet]) {
    assert.deepEqual(counts(state.ownBoard), { ship: 20, unknown: 80 });
    assert.deepEqual(counts(state.opponentBoard), { unknown: 100 });
  }

  await change([a, b], () => command(a, 'player:ready'));
  assertError(await command(a, 'fleet:randomize'), 'FLEET_LOCKED');
  const [, start] = await change([a, b], () => command(b, 'player:ready'));
  assert.equal(start.phase, 'playing');
  assert.equal(start.activePlayerId, aSetup.selfId);
  assert.equal(start.turnId, 1);
  assert.equal(start.turnEndsAt, 40_000);

  const [first, ...remaining] = bFleet.ownFleet.flat();
  const oldTimer = clock.current();
  clock.set(start.turnEndsAt - 1);
  const [hit, aHit, bHit] = await change([a, b], () =>
    command(a, 'game:shoot', { ...first, turnId: start.turnId }));
  assert.deepEqual(hit, { ok: true });
  assert.equal(aHit.turnId, 2);
  assert.equal(aHit.turnEndsAt, 69_999);
  assert.equal(aHit.activePlayerId, aSetup.selfId);
  assert.deepEqual(counts(aHit.opponentBoard), { hit: 1, unknown: 99 });
  assert.equal(bHit.ownBoard[first.row][first.col], 'hit');
  assert.deepEqual(counts(bHit.opponentBoard), { unknown: 100 });
  const hitTimer = clock.current();
  clock.fire(oldTimer);
  assert.equal(clock.current(), hitTimer);
  assertError(await command(a, 'game:shoot', { ...remaining[0], turnId: 1 }), 'STALE_TURN');
  assertError(await command(a, 'game:shoot', { ...first, turnId: 2 }), 'CELL_ALREADY_SHOT');
  assertError(await command(a, 'game:shoot', { row: -1, col: 0, turnId: 2 }), 'INVALID_COORDINATES');
  assertError(await command(a, 'game:shoot', { row: 0, col: 1.5, turnId: 2 }), 'INVALID_COORDINATES');
  assertError(await command(b, 'game:shoot', { ...first, turnId: 2 }), 'NOT_YOUR_TURN');

  clock.set(aHit.turnEndsAt);
  const [late, afterTimeout] = await change([a, b], () =>
    command(a, 'game:shoot', { ...remaining[0], turnId: 2 }));
  assertError(late, 'TURN_EXPIRED');
  assert.equal(afterTimeout.activePlayerId, bSetup.selfId);
  assert.equal(afterTimeout.turnId, 3);
  assert.deepEqual(afterTimeout.opponentBoard, aHit.opponentBoard);
  const nextTimer = clock.current();
  clock.fire(hitTimer);
  assert.equal(clock.current(), nextTimer);

  const [, offline] = await change([a], () => b.disconnect());
  assert.equal(offline.players.find(player => player.id === bSetup.selfId).connected, false);
  assert.equal(clock.current(), nextTimer);
  const bAgain = await client();
  assertError(await command(extra, 'lobby:join', { code }), 'LOBBY_FULL');
  const [resumedB, aOnline, bOnline] = await change([a, bAgain], () =>
    command(bAgain, 'lobby:resume', { code, token: joined.token }));
  assert.deepEqual(resumedB, { ok: true });
  assert.equal(bOnline.selfId, bSetup.selfId);
  assert.deepEqual(bOnline.ownBoard, bHit.ownBoard);
  assert.deepEqual(bOnline.opponentBoard, bHit.opponentBoard);
  assert.equal(aOnline.activePlayerId, bSetup.selfId);
  assert.equal(aOnline.turnId, 3);
  assert.equal(clock.current(), nextTimer);

  const emptyRow = aOnline.ownBoard.findIndex(row => row.includes('unknown'));
  const emptyCol = aOnline.ownBoard[emptyRow].indexOf('unknown');
  const [miss, aAfterMiss, bAfterMiss] = await change([a, bAgain], () =>
    command(bAgain, 'game:shoot', { row: emptyRow, col: emptyCol, turnId: 3 }));
  assert.deepEqual(miss, { ok: true });
  assert.equal(aAfterMiss.activePlayerId, aSetup.selfId);
  assert.equal(aAfterMiss.ownBoard[emptyRow][emptyCol], 'miss');
  assert.deepEqual(counts(bAfterMiss.opponentBoard), { unknown: 99, miss: 1 });

  const replacement = await client();
  const [resumedA, replacementState] = await change([replacement, bAgain], () =>
    command(replacement, 'lobby:resume', { code, token }));
  assert.deepEqual(resumedA, { ok: true });
  assert.deepEqual(replacementState, aAfterMiss);
  assertError(await command(a, 'game:shoot', { ...remaining[0], turnId: 4 }), 'NOT_IN_LOBBY');
  a.disconnect();

  const activeTimer = clock.current();
  clock.set(replacementState.turnEndsAt - 1);
  clock.fire(activeTimer);
  assert.equal(clock.current().at, replacementState.turnEndsAt);
  clock.set(replacementState.turnEndsAt + 1);
  const [, bTurn, aWatching] = await change([bAgain, replacement], () => clock.fire(clock.current()));
  assert.equal(bTurn.activePlayerId, bSetup.selfId);
  assert.equal(bTurn.turnId, 5);
  assert.equal(bTurn.turnEndsAt, clock.now() + 30_000);
  assert.equal(aWatching.players.find(player => player.id === aSetup.selfId).connected, true);

  const aOffline = event(bAgain);
  replacement.disconnect();
  assert.equal((await aOffline).players.find(player => player.id === aSetup.selfId).connected, false);
  clock.set(bTurn.turnEndsAt);
  const [, disconnectedTurn] = await change([bAgain], () => clock.fire(clock.current()));
  assert.equal(disconnectedTurn.activePlayerId, aSetup.selfId);
  assert.equal(disconnectedTurn.turnId, 6);
  const finalA = await client();
  const [, resumedTurn] = await change([finalA, bAgain], () => command(finalA, 'lobby:resume', { code, token }));
  assert.equal(resumedTurn.turnId, 6);
  assert.deepEqual(resumedTurn.opponentBoard, aHit.opponentBoard);

  let latest = resumedTurn;
  let opponentLatest;
  let previousTimer;
  for (const target of remaining) {
    previousTimer = clock.current();
    const [ack, shooter, defender] = await change([finalA, bAgain], () =>
      command(finalA, 'game:shoot', { ...target, turnId: latest.turnId }));
    assert.deepEqual(ack, { ok: true });
    latest = shooter;
    opponentLatest = defender;
  }
  assert.equal(latest.phase, 'finished');
  assert.equal(latest.finishReason, 'fleet_destroyed');
  assert.equal(latest.winnerId, aSetup.selfId);
  assert.equal(opponentLatest.winnerId, aSetup.selfId);
  assert.deepEqual(counts(latest.opponentBoard), { sunk: 20, unknown: 80 });
  assert.deepEqual(counts(opponentLatest.opponentBoard), { unknown: 99, miss: 1 });
  assert.equal(clock.timers.size, 0);
  clock.fire(previousTimer);
  assert.equal(clock.timers.size, 0);
  assertError(await command(finalA, 'game:shoot', { ...first, turnId: 24 }), 'INVALID_PHASE');
  const [, finishedAgain] = await change([finalA], () => command(finalA, 'lobby:resume', { code, token }));
  assert.deepEqual(finishedAgain, latest);

  for (const state of received) {
    assert.deepEqual(Object.keys(state).sort(), [
      'code', 'phase', 'selfId', 'players', 'ownFleet', 'ownBoard', 'opponentBoard',
      ...(state.phase === 'playing' ? ['activePlayerId', 'turnId', 'turnEndsAt'] : []),
      ...(state.phase === 'finished' ? ['winnerId', 'finishReason'] : []),
    ].sort());
    assert.ok(state.opponentBoard.flat().every(value => ['unknown', 'miss', 'hit', 'sunk'].includes(value)));
    assert.ok(state.players.every(player => Object.keys(player).sort().join(',') === 'connected,id,ready'));
    const expectedFleet = state.selfId === aSetup.selfId ? aFleet.ownFleet : bFleet.ownFleet;
    if (state.ownFleet.length && state.phase !== 'setup') assert.deepEqual(state.ownFleet, expectedFleet);
    assert.equal(JSON.stringify(state).includes(token), false);
    assert.equal(JSON.stringify(state).includes(joined.token), false);
  }

  const [, afterWin] = await change([bAgain], () => command(finalA, 'lobby:leave'));
  assert.equal(afterWin.winnerId, latest.winnerId);
  assert.equal(afterWin.finishReason, 'fleet_destroyed');
  assert.deepEqual(afterWin.ownBoard, opponentLatest.ownBoard);
  assert.deepEqual(await command(bAgain, 'lobby:leave'), { ok: true });
  assertError(await command(extra, 'lobby:join', { code }), 'LOBBY_NOT_FOUND');
});

test('выход до боя освобождает место, выход обоих удаляет лобби', async t => {
  const { client } = await setup(t);
  const [a, b, c] = await Promise.all([client(), client(), client()]);
  const [{ code, token }] = await change([a], () => command(a, 'lobby:create'));
  await change([a, b], () => command(b, 'lobby:join', { code }));
  const [, fleet] = await change([b, a], () => command(b, 'fleet:randomize'));
  await change([b, a], () => command(b, 'player:ready'));
  const [left, waiting] = await change([b], () => command(a, 'lobby:leave'));
  assert.deepEqual(left, { ok: true });
  assert.equal(waiting.phase, 'waiting');
  assert.deepEqual(waiting.players, [{ id: fleet.selfId, ready: false, connected: true }]);
  assertError(await command(a, 'lobby:resume', { code, token }), 'INVALID_TOKEN');
  assertError(await command(a, 'lobby:leave'), 'NOT_IN_LOBBY');
  const [, next] = await change([b, c], () => command(c, 'lobby:join', { code }));
  assert.equal(next.phase, 'setup');
  assert.deepEqual(next.ownFleet, fleet.ownFleet);

  const exits = await Promise.all([b, c].map(socket => command(socket, 'lobby:leave')));
  assert.deepEqual(exits, [{ ok: true }, { ok: true }]);
  assertError(await command(a, 'lobby:join', { code }), 'LOBBY_NOT_FOUND');
  const [newLobby] = await change([a], () => command(a, 'lobby:create'));
  assert.deepEqual(await command(a, 'lobby:leave'), { ok: true });
  assertError(await command(b, 'lobby:join', { code: newLobby.code }), 'LOBBY_NOT_FOUND');
});

for (const active of [true, false]) {
  test(`сдача в ${active ? 'свой' : 'чужой'} ход завершает бой и останавливает таймер`, async t => {
    const { client, clock } = await setup(t);
    const [a, b] = await Promise.all([client(), client()]);
    const [created] = await change([a], () => command(a, 'lobby:create'));
    const { code } = created;
    const [joined] = await change([a, b], () => command(b, 'lobby:join', { code }));
    await change([a, b], () => command(a, 'fleet:randomize'));
    const [, , fleet] = await change([a, b], () => command(b, 'fleet:randomize'));
    await change([a, b], () => command(a, 'player:ready'));
    const [, start] = await change([a, b], () => command(b, 'player:ready'));
    const [, shooter, defender] = await change([a, b], () =>
      command(a, 'game:shoot', { ...fleet.ownFleet[0][0], turnId: start.turnId }));
    const timer = clock.current();
    const [leaver, winner, before] = active ? [a, b, defender] : [b, a, shooter];
    const [ack, result] = await change([winner], () => command(leaver, 'lobby:leave'));
    assert.deepEqual(ack, { ok: true });
    assert.equal(result.phase, 'finished');
    assert.equal(result.winnerId, before.selfId);
    assert.equal(result.finishReason, 'surrender');
    assert.deepEqual(result.ownBoard, before.ownBoard);
    assert.deepEqual(result.opponentBoard, before.opponentBoard);
    assert.equal(clock.timers.size, 0);
    clock.fire(timer);
    assert.equal(clock.timers.size, 0);
    assertError(await command(leaver, 'lobby:join', { code }), 'GAME_FINISHED');
    assertError(await command(leaver, 'game:shoot'), 'NOT_IN_LOBBY');
    const [, restored] = await change([winner], () =>
      command(winner, 'lobby:resume', { code, token: active ? joined.token : created.token }));
    assert.deepEqual(restored, result);
    assert.deepEqual(await command(winner, 'lobby:leave'), { ok: true });
    assertError(await command(leaver, 'lobby:join', { code }), 'LOBBY_NOT_FOUND');
  });
}

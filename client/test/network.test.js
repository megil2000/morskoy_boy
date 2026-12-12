import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { connectGame } from '../src/network.js'

const code = '000013'
const credentials = { code, token: 'personal' }
const board = { code, selfId: 'A', phase: 'playing', turnId: 7 }

function setup(t, saved = false, wait = 1000) {
  class Socket extends EventEmitter {
    connect() { this.connected = true; this.emit('connect') }
    disconnect() { this.connected = false; this.emit('disconnect') }
  }
  const socket = new Socket()
  const data = new Map()
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key)
  }
  if (saved) data.set('morskoy.session.test', JSON.stringify(credentials))
  let model
  const requests = []
  for (const event of ['lobby:resume', 'game:shoot', 'lobby:create', 'lobby:join', 'lobby:leave']) {
    socket.on(event, (payload, ack) => requests.push({ event, payload, ack }))
  }
  const client = connectGame('test', next => { model = next }, { open: () => socket, storage, wait })
  t.after(() => client.close())
  return { client, socket, requests, data, model: () => model }
}

test('Сохранение личного токена, если снимок пришёл раньше ack', t => {
  const { client, socket, requests, model, data } = setup(t)
  client.send('lobby:create')
  socket.emit('game:state', { code, phase: 'waiting' })
  assert.equal(model().busy, true)
  requests[0].ack({ ok: true, ...credentials })
  assert.deepEqual(JSON.parse([...data.values()][0]), credentials)
  assert.equal(model().state.phase, 'waiting')
})

test('Выход очищает сессию по ack без ожидания снимка и переподключения', t => {
  const { client, socket, requests, model, data } = setup(t, true)
  requests[0].ack({ ok: true })
  socket.emit('game:state', board)
  client.send('lobby:leave')
  client.send('lobby:leave')
  assert.equal(requests.length, 2)
  assert.equal(data.size, 1)
  socket.emit('game:state', { ...board, phase: 'finished' })
  requests[1].ack({ ok: true })
  socket.emit('game:state', board)
  assert.equal(data.size, 0)
  assert.equal(model().state, null)
  assert.equal(model().busy, false)
  assert.equal(model().status, 'online')
  client.send('lobby:create')
  assert.deepEqual(requests.map(r => r.event), ['lobby:resume', 'lobby:leave', 'lobby:create'])
})

test('При ошибке выхода игрок остаётся в лобби и может повторить запрос', t => {
  const { client, socket, requests, model, data } = setup(t, true)
  requests[0].ack({ ok: true })
  socket.emit('game:state', { code, phase: 'waiting' })
  client.send('lobby:leave')
  requests[1].ack({ ok: false, error: { code: 'TEMPORARY', message: 'Повторите попытку' } })
  assert.equal(model().state.phase, 'waiting')
  assert.equal(model().message, 'Повторите попытку')
  assert.equal(data.size, 1)
  client.send('lobby:leave')
  requests[2].ack({ ok: true })
  assert.equal(model().state, null)
  assert.equal(data.size, 0)
})

test('Один выстрел до получения нового хода', t => {
  const { client, socket, requests, model } = setup(t, true)
  assert.deepEqual(requests[0].payload, credentials)
  requests[0].ack({ ok: true })
  socket.emit('game:state', board)
  const shot = { row: 0, col: 3, turnId: 7 }
  client.send('game:shoot', shot)
  client.send('game:shoot', shot)
  assert.equal(requests.length, 2)
  requests[1].ack({ ok: true })
  socket.emit('game:state', board)
  assert.equal(model().busy, true)
  socket.emit('game:state', { ...board, turnId: 8 })
  assert.equal(model().busy, false)
  assert.equal(model().state.turnId, 8)
})

test('Потерянный ack вызывает восстановление, выстрел не повторяется', async t => {
  const { client, socket, requests, model } = setup(t, true, 30)
  requests[0].ack({ ok: true })
  socket.emit('game:state', board)
  const resumed = new Promise(resolve => socket.once('lobby:resume', resolve))
  client.send('game:shoot', { row: 1, col: 2, turnId: 7 })
  await resumed
  requests[1].ack({ ok: true })
  requests[2].ack({ ok: true })
  socket.emit('game:state', { ...board, phase: 'finished' })
  assert.equal(model().state.phase, 'finished')
  assert.deepEqual(requests.map(r => r.event), ['lobby:resume', 'game:shoot', 'lobby:resume'])
})

test('Временная ошибка сохраняет сессию, неизвестное лобби возвращает в меню', t => {
  const { client, requests, model, data } = setup(t, true)
  requests[0].ack({ ok: false, error: { code: 'TEMPORARY', message: 'Повторите попытку' } })
  assert.equal(model().status, 'retry')
  assert.equal(data.size, 1)
  client.retry()
  requests[1].ack({ ok: false, error: { code: 'LOBBY_NOT_FOUND', message: 'Лобби не найдено' } })
  assert.equal(model().message, 'Лобби не найдено')
  assert.equal(model().state, null)
  assert.equal(data.size, 0)
})

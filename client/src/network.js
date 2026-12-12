import { io } from 'socket.io-client'

export function connectGame(address, update, { open = io, storage = sessionStorage, wait = 8000 } = {}) {
  const key = 'morskoy.session.' + address
  let credentials
  try { credentials = JSON.parse(storage.getItem(key)) } catch { storage.removeItem(key) }
  const socket = open(address, { autoConnect: false })
  let state = null
  let status = 'connecting'
  let message = ''
  let rejectedCode = null
  let pending = null
  let stopped = false

  function publish() {
    update({ state, status, message, rejectedCode, busy: Boolean(pending) })
  }

  function cancel() {
    clearTimeout(pending?.timer)
    pending = null
  }

  function forget() {
    credentials = null
    storage.removeItem(key)
    state = null
  }

  function recover() {
    cancel()
    rejectedCode = null
    status = 'connecting'
    message = credentials ? 'Запрашиваем актуальное состояние партии.' : 'Ответ потерян. Проверьте соединение и повторите вход.'
    socket.disconnect()
    socket.connect()
    publish()
  }

  function send(event, data = {}) {
    if (!socket.connected || pending || (status !== 'online' && event !== 'lobby:resume')) return
    const request = { event, data, acknowledged: false, snapshot: null }
    pending = request
    rejectedCode = null
    message = ''
    request.timer = setTimeout(recover, wait)
    publish()
    socket.emit(event, data, reply => {
      if (stopped || pending !== request) return
      // После выхода снимок получают только оставшиеся участники.
      if (event === 'lobby:leave' && (reply?.ok || reply?.error?.code === 'NOT_IN_LOBBY')) {
        cancel()
        forget()
        publish()
        return
      }
      if (!reply?.ok) {
        if (credentials && request.snapshot && event !== 'lobby:resume') state = request.snapshot
        cancel()
        message = reply?.error?.message || 'Сервер отклонил запрос.'
        if (event === 'lobby:join') rejectedCode = data.code
        if (event === 'lobby:resume') {
          if (['INVALID_TOKEN', 'LOBBY_NOT_FOUND'].includes(reply?.error?.code)) {
            forget()
            status = 'online'
          } else {
            status = 'retry'
          }
        }
        publish()
        return
      }
      if (event === 'lobby:create' || event === 'lobby:join') {
        credentials = { code: reply.code, token: reply.token }
        storage.setItem(key, JSON.stringify(credentials))
      }
      request.acknowledged = true
      finish(request)
    })
  }

  function finish(request) {
    const snapshot = request.snapshot
    if (!request.acknowledged || !snapshot || snapshot.code !== credentials?.code) return
    if (request.event === 'game:shoot' && snapshot.phase === 'playing' &&
        snapshot.turnId === request.data.turnId) return
    if (request.event === 'player:ready' && !snapshot.players.some(p => p.id === snapshot.selfId && p.ready)) return
    if (request.event === 'fleet:randomize' && !snapshot.ownBoard?.some(row => row.includes('ship'))) return
    state = snapshot
    cancel()
    status = 'online'
    publish()
  }

  socket.on('connect', () => {
    status = credentials ? 'resuming' : 'online'
    if (credentials) send('lobby:resume', credentials)
    else publish()
  })
  socket.on('disconnect', reason => {
    cancel()
    status = 'offline'
    publish()
    if (!stopped && reason === 'io server disconnect') socket.connect()
  })
  socket.on('connect_error', () => {
    status = 'offline'
    publish()
  })
  socket.on('game:state', snapshot => {
    if (!snapshot || (credentials && snapshot.code !== credentials.code)) return
    if (pending) {
      pending.snapshot = snapshot
      finish(pending)
    } else if (credentials && status === 'online') {
      state = snapshot
      publish()
    }
  })
  publish()
  socket.connect()
  return {
    send,
    retry: recover,
    close() {
      stopped = true
      cancel()
      socket.removeAllListeners()
      socket.disconnect()
    }
  }
}

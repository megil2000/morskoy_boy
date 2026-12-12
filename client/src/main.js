import './style.css'
import { connectGame } from './network.js'
import { makeBoard } from './board.js'
import { drawChart } from './chart.js'

const el = id => document.getElementById(id)
const defaultAddress = import.meta.env.VITE_SERVER_URL || 'http://' + (location.hostname || 'localhost') + ':3000'
let address = localStorage.getItem('morskoy.address') || defaultAddress
let model
let connection
const setupBoard = makeBoard(el('fleet-board'))
const ownBoard = makeBoard(el('own'))
const targetBoard = makeBoard(el('target'), (row, col) => {
  if (canFire()) connection.send('game:shoot', { row, col, turnId: model.state.turnId })
})

function seconds() {
  return Math.max(0, Math.ceil((model.state.turnEndsAt - Date.now()) / 1000))
}

function canFire() {
  const s = model.state
  return model.status === 'online' && !model.busy && s?.phase === 'playing' &&
    s.activePlayerId === s.selfId && seconds() > 0
}

let previousSeconds
function tick() {
  if (model?.state?.phase !== 'playing') return
  const remaining = seconds()
  if (previousSeconds === remaining) return
  previousSeconds = remaining
  const mins = String(Math.floor(remaining / 60)).padStart(2, '0')
  const secs = String(remaining % 60).padStart(2, '0')
  el('clock').textContent = mins + ':' + secs
  el('time-bar').value = remaining
  if (remaining === 0) targetBoard(model.state.opponentBoard)
}

function renderCode() {
  const code = el('code').value
  const valid = /^[0-9]{6}$/.test(code)
  const rejected = code === model.rejectedCode
  el('code').setAttribute('aria-invalid', String(rejected))
  el('code-hint').textContent = rejected ? model.message : 'Введите шесть цифр из приглашения.'
  el('join-button').className = valid && !rejected ? 'primary' : 'outline'
  el('join-button').disabled = model.status !== 'online' || model.busy || !valid
}

function playerRow(name, player, waiting) {
  const row = document.createElement('li')
  const title = document.createElement('strong')
  const status = document.createElement('span')
  title.textContent = name
  if (!player) status.textContent = 'Ожидаем подключения'
  else if (!player.connected) status.textContent = 'Нет связи'
  else if (player.ready) {
    status.textContent = 'Готов к бою'
    row.className = 'ready'
  } else status.textContent = waiting ? 'В лобби' : 'Расстановка'
  row.append(title, status)
  return row
}

const formatCode = code => code.slice(0, 3) + ' ' + code.slice(3)
function renderLobby(s) {
  const waiting = s.phase === 'waiting'
  const self = s.players.find(p => p.id === s.selfId)
  const rival = s.players.find(p => p.id !== s.selfId)
  const locked = Boolean(self?.ready)
  el('lobby-title').textContent = waiting ? 'Ожидание соперника' : locked ? 'Флот подтверждён' : 'Расстановка флота'
  el('lobby-hint').textContent = waiting ? 'После подключения соперника оба игрока смогут расставить флот.' :
    locked ? 'Вы готовы. Ждём, пока соперник подтвердит свой флот.' : 'Корабли можно расставлять заново до подтверждения готовности.'
  el('room-code').textContent = formatCode(s.code)
  el('players').replaceChildren(playerRow('Вы', self, waiting),
    playerRow(rival ? 'Соперник' : 'Второе место свободно', rival, waiting))
  el('fleet-title').textContent = waiting ? 'Ожидаем второго игрока' : 'Ваш флот'
  el('fleet-title').parentElement.classList.toggle('waiting', waiting)
  el('waiting-note').hidden = !waiting
  el('fleet-controls').hidden = waiting
  setupBoard(s.ownBoard)
  const hasFleet = s.ownBoard?.some(row => row.includes('ship'))
  el('randomize').textContent = hasFleet ? 'Расставить заново' : 'Расставить флот'
  el('ready').textContent = locked ? 'Флот подтверждён' : 'Подтвердить готовность'
  el('randomize').disabled = waiting || locked || model.busy || model.status !== 'online'
  el('ready').disabled = el('randomize').disabled || !hasFleet
}

function sunkShips(board) {
  let count = 0
  board?.forEach((row, r) => row.forEach((value, c) => {
    if (value === 'sunk' && row[c - 1] !== 'sunk' && board[r - 1]?.[c] !== 'sunk') count++
  }))
  return count
}

function renderMatch(s) {
  const finished = s.phase === 'finished'
  const myTurn = s.activePlayerId === s.selfId
  const won = s.winnerId === s.selfId
  el('turn').textContent = finished ? (won ? 'Победа!' : 'Поражение') : (myTurn ? 'Ваш ход' : 'Ход соперника')
  el('turn-hint').textContent = finished
    ? (won ? 'Последний корабль соперника потоплен.' : 'Соперник потопил ваш последний корабль.')
    : (myTurn ? 'Выберите клетку на поле соперника.' : 'Соперник выбирает клетку на вашем поле.')
  if (s.finishReason === 'surrender') el('turn-hint').textContent = 'Соперник сдался и вышел из игры.'
  el('turn').closest('header').classList.toggle('opponent', !finished && !myTurn)
  el('clock').hidden = el('time-bar').hidden = finished
  el('stat-label').textContent = finished ? 'Потоплено' : 'До конца хода'
  el('score').hidden = !finished
  if (finished) el('score').textContent = sunkShips(s.opponentBoard) + ' / 10'
  previousSeconds = undefined
  tick()
  ownBoard(s.ownBoard)
  targetBoard(s.opponentBoard, canFire())
  el('match-code').textContent = 'Лобби　' + formatCode(s.code)
  el('match-code').hidden = finished
  el('leave-match').textContent = finished ? 'В меню' : 'Выйти из игры'
}

function render(next) {
  model = next
  const { status, state, busy, message } = next
  const statuses = {
    online: 'Сервер подключён', connecting: 'Подключение…', offline: 'Восстанавливаем соединение',
    resuming: 'Возвращаемся в партию…', retry: 'Связь с партией потеряна'
  }
  el('status').textContent = statuses[status]
  el('status').classList.toggle('online', status === 'online')
  el('notice').hidden = !message || next.rejectedCode != null
  el('notice').textContent = el('notice').hidden ? '' : message
  el('retry').hidden = status !== 'retry'
  const inLobby = state?.phase === 'waiting' || state?.phase === 'setup'
  el('menu').hidden = Boolean(state)
  el('lobby').hidden = !inLobby
  el('match').hidden = !state || inLobby
  el('leave-lobby').disabled = el('leave-match').disabled = busy || status !== 'online'
  if (el('surrender').open && (state?.phase !== 'playing' || status !== 'online')) el('surrender').close()
  if (!state) {
    el('create').disabled = status !== 'online' || busy
    renderCode()
  } else if (inLobby) renderLobby(state)
  else renderMatch(state)
}

function start() {
  connection?.close()
  el('address').value = address
  connection = connectGame(address, render)
}
el('address-form').onsubmit = event => {
  event.preventDefault()
  const field = el('address')
  const url = new URL(field.value)
  if (!['http:', 'https:'].includes(url.protocol)) {
    field.setCustomValidity('Введите HTTP- или HTTPS-адрес сервера.')
    field.reportValidity()
    return
  }
  address = url.origin
  localStorage.setItem('morskoy.address', address)
  el('settings').open = false
  start()
}
el('code').oninput = renderCode
el('address').oninput = () => el('address').setCustomValidity('')
el('create').onclick = () => connection.send('lobby:create')
el('join').onsubmit = event => {
  event.preventDefault()
  connection.send('lobby:join', { code: el('code').value })
}
el('randomize').onclick = () => connection.send('fleet:randomize')
el('ready').onclick = () => connection.send('player:ready')
el('leave-lobby').onclick = () => connection.send('lobby:leave')
el('leave-match').onclick = () => {
  if (model.state.phase === 'playing') el('surrender').showModal()
  else connection.send('lobby:leave')
}
el('confirm-leave').onclick = () => connection.send('lobby:leave')
el('retry').onclick = () => connection.retry()
drawChart(el('chart'))
setInterval(tick, 200)
start()

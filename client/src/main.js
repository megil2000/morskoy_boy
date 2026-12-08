import './style.css'
import { connectGame } from './network.js'
import { makeBoard } from './board.js'
import { drawChart } from './chart.js'

const el = id => document.getElementById(id)
const defaultAddress = import.meta.env.VITE_SERVER_URL || 'http://' + (location.hostname || 'localhost') + ':3000'
let address = localStorage.getItem('morskoy.address') || defaultAddress
let model
let connection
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
  el('clock').textContent = remaining + ' с'
  if (remaining === 0) targetBoard(model.state.opponentBoard)
}

function render(next) {
  model = next
  const { status, state: s, busy, message } = next
  const online = status === 'online'
  const statuses = {
    online: 'На связи', connecting: 'Подключение…', offline: 'Восстанавливаем соединение',
    resuming: 'Возвращаемся в партию…', retry: 'Связь с партией потеряна'
  }
  el('status').textContent = statuses[status]
  el('status').classList.toggle('online', online)
  el('notice').hidden = !message
  el('notice').textContent = message
  el('retry').hidden = status !== 'retry'
  el('connection-help').hidden = Boolean(s) || status !== 'offline'
  el('menu').hidden = Boolean(s)
  el('room').hidden = !s
  el('create').disabled = el('join').querySelector('button').disabled = !online || busy
  if (!s) return

  const setup = s.phase === 'setup'
  const playing = s.phase === 'playing'
  const finished = s.phase === 'finished'
  const self = s.players.find(p => p.id === s.selfId)
  el('room-code').textContent = 'Лобби / ' + s.code
  el('room-title').textContent = {
    waiting: 'Ожидание соперника', setup: 'Расстановка флота', playing: 'Морской бой',
    finished: s.winnerId === s.selfId ? 'Вы победили' : 'Победил соперник'
  }[s.phase]
  el('turn').textContent = {
    waiting: 'Передайте сопернику код лобби.',
    setup: self?.ready ? 'Флот готов. Ожидаем соперника.' : 'Расставьте корабли и подтвердите готовность.',
    playing: s.activePlayerId === s.selfId ? 'Ваш ход' : 'Ход соперника',
    finished: 'Партия завершена.'
  }[s.phase]
  el('players').replaceChildren(...s.players.map(p => {
    const li = document.createElement('li')
    li.textContent = (p.id === s.selfId ? 'Вы' : 'Соперник') + ' · ' +
      (!p.connected ? 'нет связи' : setup ? (p.ready ? 'готов' : 'расстановка') : 'на связи')
    return li
  }))
  el('clock').hidden = !playing
  previousSeconds = undefined
  tick()
  el('room').querySelector('.boards').hidden = s.phase === 'waiting'
  el('target-panel').hidden = el('legend').hidden = !(playing || finished)
  ownBoard(s.ownBoard)
  targetBoard(s.opponentBoard, canFire())
  el('randomize').hidden = el('ready').hidden = !setup
  el('randomize').disabled = !online || busy || self?.ready
  el('ready').disabled = el('randomize').disabled || !s.ownBoard?.some(row => row.includes('ship'))
  el('again').hidden = !finished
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
el('connection-help').onclick = () => {
  el('settings').open = true
  el('address').focus()
}
el('address').oninput = () => el('address').setCustomValidity('')
el('create').onclick = () => connection.send('lobby:create')
el('join').onsubmit = event => {
  event.preventDefault()
  connection.send('lobby:join', { code: el('code').value })
}
el('randomize').onclick = () => connection.send('fleet:randomize')
el('ready').onclick = () => connection.send('player:ready')
el('again').onclick = () => connection.newGame()
el('retry').onclick = () => connection.retry()
drawChart(el('chart'))
setInterval(tick, 200)
start()

const SIZE = 10;
const SHIP_LENGTHS = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1];
const TURN_DURATION = 30_000;

function isCoordinate(value) {
  return Number.isInteger(value) && value >= 0 && value < SIZE;
}

function cellKey({ row, col }) {
  return row * SIZE + col;
}

function* neighbors({ row, col }) {
  for (let r = row - 1; r <= row + 1; r++) {
    for (let c = col - 1; c <= col + 1; c++) {
      if (isCoordinate(r) && isCoordinate(c)) yield cellKey({ row: r, col: c });
    }
  }
}

function placements(length) {
  const options = [];
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      if (col + length <= SIZE) {
        options.push(Array.from({ length }, (_, i) => ({ row, col: col + i })));
      }
      if (length > 1 && row + length <= SIZE) {
        options.push(Array.from({ length }, (_, i) => ({ row: row + i, col })));
      }
    }
  }
  return options;
}

const placementsByLength = new Map(
  [...new Set(SHIP_LENGTHS)].map(length => [length, placements(length)]),
);

function placeShips(fleet, occupied, random) {
  if (fleet.length === SHIP_LENGTHS.length) return fleet;

  const options = [...placementsByLength.get(SHIP_LENGTHS[fleet.length])];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  for (const ship of options) {
    if (ship.some(cell => [...neighbors(cell)].some(key => occupied.has(key)))) continue;

    const keys = ship.map(cellKey);
    for (const key of keys) occupied.add(key);
    fleet.push(ship);
    if (placeShips(fleet, occupied, random)) return fleet;
    fleet.pop();
    for (const key of keys) occupied.delete(key);
  }

  return null;
}

export function generateFleet(random = Math.random) {
  return placeShips([], new Set(), random).map(ship => ship.map(cell => ({ ...cell })));
}

export function isValidFleet(fleet) {
  if (!Array.isArray(fleet) || fleet.length !== SHIP_LENGTHS.length) return false;

  const lengths = [];
  const occupied = new Set();
  for (const ship of fleet) {
    if (!Array.isArray(ship) || ship.length === 0) return false;

    const ordered = [...ship];
    if (!ordered.every(cell => cell && isCoordinate(cell.row) && isCoordinate(cell.col))) {
      return false;
    }

    ordered.sort((a, b) => a.row - b.row || a.col - b.col);
    const [first, second] = ordered;
    const vertical = second?.row > first.row;
    if (!ordered.every(({ row, col }, i) => (
      row === first.row + (vertical ? i : 0) &&
      col === first.col + (vertical ? 0 : i)
    ))) return false;

    if (ship.some(cell => [...neighbors(cell)].some(key => occupied.has(key)))) return false;
    for (const cell of ship) occupied.add(cellKey(cell));
    lengths.push(ship.length);
  }

  return lengths.sort((a, b) => b - a).every((length, i) => length === SHIP_LENGTHS[i]);
}

function nextTurn(match, playerId, now) {
  match.activePlayerId = playerId;
  match.turnId++;
  match.turnEndsAt = now + TURN_DURATION;
}

export function randomizeFleet(match, player) {
  if (match.phase !== 'setup' || player.ready) {
    return { error: { code: 'FLEET_LOCKED', message: 'Расстановка доступна только до готовности в фазе подготовки.' } };
  }
  player.fleet = generateFleet();
  return { changed: true };
}

export function readyPlayer(match, player, now) {
  if (match.phase !== 'setup') {
    return { error: { code: 'INVALID_PHASE', message: 'Сейчас нельзя подтвердить готовность.' } };
  }
  if (player.ready) return {};
  if (!isValidFleet(player.fleet)) {
    return { error: { code: 'INVALID_FLEET', message: 'Сначала расставьте флот.' } };
  }

  player.ready = true;
  if (match.players.every(participant => participant.ready)) {
    match.phase = 'playing';
    nextTurn(match, match.players[0].id, now);
  }
  return { changed: true };
}

export function expireTurn(match, turnId, now) {
  if (match.phase !== 'playing' || match.turnId !== turnId || now < match.turnEndsAt) {
    return false;
  }
  const opponent = match.players.find(player => player.id !== match.activePlayerId);
  nextTurn(match, opponent.id, now);
  return true;
}

export function finishGame(match, winnerId, reason) {
  match.phase = 'finished';
  match.winnerId = winnerId;
  match.finishReason = reason;
  match.activePlayerId = null;
  match.turnEndsAt = null;
}

export function shoot(match, player, { row, col, turnId }, now) {
  if (match.phase !== 'playing') {
    return { error: { code: 'INVALID_PHASE', message: 'Партия сейчас не в бою.' } };
  }
  if (player.id !== match.activePlayerId) {
    return { error: { code: 'NOT_YOUR_TURN', message: 'Сейчас ход соперника.' } };
  }
  if (turnId !== match.turnId) {
    return { error: { code: 'STALE_TURN', message: 'Этот номер хода уже не актуален.' } };
  }
  if (expireTurn(match, turnId, now)) {
    return { changed: true, error: { code: 'TURN_EXPIRED', message: 'Время на выстрел истекло.' } };
  }
  if (!isCoordinate(row) || !isCoordinate(col)) {
    return { error: { code: 'INVALID_COORDINATES', message: 'Координаты должны быть целыми числами от 0 до 9.' } };
  }

  const key = cellKey({ row, col });
  if (player.shots.has(key)) {
    return { error: { code: 'CELL_ALREADY_SHOT', message: 'В эту клетку уже стреляли.' } };
  }

  const opponent = match.players.find(participant => participant !== player);
  const ship = opponent.fleet.find(cells => cells.some(cell => cellKey(cell) === key));
  player.shots.set(key, ship ? 'hit' : 'miss');
  if (ship && ship.every(cell => player.shots.has(cellKey(cell)))) {
    for (const cell of ship) player.shots.set(cellKey(cell), 'sunk');
    if (opponent.fleet.every(cells => cells.every(cell => player.shots.has(cellKey(cell))))) {
      finishGame(match, player.id, 'fleet_destroyed');
      return { changed: true };
    }
  }

  nextTurn(match, ship ? player.id : opponent.id, now);
  return { changed: true };
}

function board(shots, fleet = []) {
  const ownCells = new Set(fleet.flat().map(cellKey));
  return Array.from({ length: SIZE }, (_, row) => (
    Array.from({ length: SIZE }, (_, col) => {
      const key = cellKey({ row, col });
      return shots?.get(key) ?? (ownCells.has(key) ? 'ship' : 'unknown');
    })
  ));
}

export function snapshot(match, player) {
  const opponent = match.players.find(participant => participant !== player);
  const state = {
    code: match.code,
    phase: match.phase,
    selfId: player.id,
    players: match.players.map(({ id, ready, socketId }) => ({
      id,
      ready,
      connected: socketId !== null,
    })),
    ownFleet: player.fleet.map(ship => ship.map(cell => ({ ...cell }))),
    ownBoard: board(opponent?.shots ?? match.departedShots, player.fleet),
    opponentBoard: board(player.shots),
  };
  if (match.phase === 'playing') {
    state.activePlayerId = match.activePlayerId;
    state.turnId = match.turnId;
    state.turnEndsAt = match.turnEndsAt;
  }
  if (match.phase === 'finished') {
    state.winnerId = match.winnerId;
    state.finishReason = match.finishReason;
  }
  return state;
}

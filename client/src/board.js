const letters = 'АБВГДЕЖЗИК'
const marks = { unknown: '', water: '', ship: '', miss: '●', hit: '×', sunk: '×' }
const labels = { unknown: 'неизвестно', water: 'вода', ship: 'корабль', miss: 'промах', hit: 'ранен', sunk: 'убит' }

export function makeBoard(container, fire) {
  const cells = []
  container.className = 'board'
  function axis(text) {
    const node = document.createElement('span')
    node.className = 'axis'
    node.textContent = text
    container.append(node)
  }
  axis('')
  for (const letter of letters) axis(letter)
  for (let row = 0; row < 10; row++) {
    axis(row + 1)
    for (let col = 0; col < 10; col++) {
      const cell = document.createElement(fire ? 'button' : 'span')
      if (fire) cell.addEventListener('click', () => fire(row, col))
      container.append(cell)
      cells.push(cell)
    }
  }
  return (board, canShoot = false) => {
    cells.forEach((cell, index) => {
      const row = Math.floor(index / 10)
      const col = index % 10
      const value = board?.[row]?.[col]
      const kind = Object.hasOwn(marks, value) ? value : 'unknown'
      cell.className = 'cell ' + kind
      if (kind === 'ship' && !fire) {
        const neighbours = [
          ['left', row, col - 1], ['right', row, col + 1],
          ['up', row - 1, col], ['down', row + 1, col]
        ]
        for (const [direction, r, c] of neighbours) {
          if (['ship', 'hit'].includes(board[r]?.[c])) cell.classList.add(direction)
        }
      }
      cell.textContent = marks[kind]
      const label = letters[col] + (row + 1) + ', ' + labels[kind]
      cell.title = label
      cell.setAttribute('aria-label', label)
      if (fire) cell.disabled = !canShoot || value !== 'unknown'
    })
  }
}

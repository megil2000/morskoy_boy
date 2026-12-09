import assert from 'node:assert/strict';
import test from 'node:test';
import { generateFleet, isValidFleet } from './game.js';

test('авторасстановка создаёт непрерывные корабли заданных размеров без соседей', () => {
  const fleets = Array.from({ length: 100 }, () => generateFleet());
  fleets.push(generateFleet(() => 0));
  for (const fleet of fleets) {
    assert.equal(isValidFleet(fleet), true);
    assert.deepEqual(fleet.map(ship => ship.length), [4, 3, 3, 2, 2, 2, 1, 1, 1, 1]);
    assert.equal(fleet.flat().length, 20);

    for (const [index, ship] of fleet.entries()) {
      const first = ship[0];
      const horizontal = first.row === ship.at(-1).row;
      for (const [offset, { row, col }] of ship.entries()) {
        assert.ok(row >= 0 && row < 10 && col >= 0 && col < 10);
        assert.equal(row, first.row + (horizontal ? 0 : offset));
        assert.equal(col, first.col + (horizontal ? offset : 0));
        for (const other of fleet.slice(index + 1).flat()) {
          assert.ok(Math.max(Math.abs(row - other.row), Math.abs(col - other.col)) > 1);
        }
      }
    }
  }
});

test('проверка флота отклоняет соседство, дубликаты и выход за поле', () => {
  const fleet = generateFleet();
  const invalid = cell => [...fleet.slice(0, -1), [cell]];
  assert.equal(isValidFleet(invalid(fleet[0][0])), false);
  assert.equal(isValidFleet(invalid({ row: -1, col: 0 })), false);

  const first = fleet[0][0];
  const diagonal = {
    row: first.row === 0 ? 1 : first.row - 1,
    col: first.col === 0 ? 1 : first.col - 1,
  };
  assert.equal(isValidFleet(invalid(diagonal)), false);
});
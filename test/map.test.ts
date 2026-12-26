// Where the cards stand on the map: what has to be finished first stands on the left, and no line runs through a card.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';

interface Entry {
  id: string;
  after: string[];
}
interface Layout {
  columns: number;
  height: number;
  spots: Map<string, { column: number; y: number }>;
  lines: { from: string; to: string; way: { column: number; y: number }[] }[];
}
const { layout, straight } = (await import(new URL('../src/board/layout.js', import.meta.url).href)) as {
  layout: (cards: Entry[]) => Layout;
  /** Without what follows from the rest. */
  straight: (cards: Entry[]) => Map<string, string[]>;
};
const entry = (id: string, ...after: string[]): Entry => ({ id, after });
const GAME = [
  entry('C01'),
  entry('C02', 'C01'),
  entry('C03', 'C02'),
  entry('C04', 'C02'),
  ...['C05', 'C06', 'C07', 'C08', 'C10'].map((id) => entry(id, 'C04')),
  entry('C09', 'C02'),
  entry('C11', 'C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10'),
];

/** Nothing overlaps, everything is on the map, and lines go to the right. A line that passes a column has room there. */
function sound(cards: Entry[], { spots, lines, height, columns }: Layout): void {
  equal(spots.size, cards.length);
  const taken: { column: number; y: number; half: number; what: string }[] = [];
  for (const [id, { column, y }] of spots) {
    ok(y >= -1e-6 && y <= height - 1 + 1e-6 && column >= 0 && column < columns, `${id}: ${column}, ${y} of ${columns}, ${height}`);
    taken.push({ column, y, half: 0.5, what: id });
  }
  for (const { from, to, way } of lines) {
    ok(way.length >= 2);
    deepEqual([way[0], way.at(-1)], [spots.get(from), spots.get(to)]);
    way.forEach(({ column }, n) => n && equal(column, way[n - 1]!.column + 1, `${from} to ${to}`));
    for (const { column, y } of way.slice(1, -1)) taken.push({ column, y, half: 0, what: `a line to ${to}` });
  }
  for (const one of taken)
    for (const other of taken)
      if (one !== other && one.column === other.column && one.what !== other.what)
        ok(Math.abs(one.y - other.y) >= one.half + other.half - 1e-6, `${one.what} and ${other.what}`);
}

test('lines that follow from others are left out', () => {
  const direct = straight(GAME);
  deepEqual(direct.get('C11'), ['C03', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10']);
  deepEqual(direct.get('C04'), ['C02']);
});

test('the longest way decides the column', () => {
  const map = layout(GAME);
  sound(GAME, map);
  equal(map.columns, 5);
  deepEqual(
    ['C01', 'C02', 'C04', 'C09', 'C05', 'C11'].map((id) => map.spots.get(id)!.column),
    [0, 1, 2, 2, 3, 4],
  );
  equal(map.lines.length, 1 + 3 + 5 + 7);
  ok(map.height <= 8, String(map.height));
});

test('cards that belong to nothing stand below the others, side by side', () => {
  const cards = [...GAME, entry('X1'), entry('X2'), entry('X3')],
    map = layout(cards);
  sound(cards, map);
  const [one, two, three] = ['X1', 'X2', 'X3'].map((id) => map.spots.get(id)!);
  deepEqual([one!.column, two!.column, three!.column], [0, 1, 2]);
  ok(one!.y === two!.y && [...map.spots].every(([id, { y }]) => id.startsWith('X') || y < one!.y));
});

test('nothing at all, one card, and many without any order', () => {
  sound([], layout([]));
  sound([entry('A')], layout([entry('A')]));
  const many = Array.from({ length: 20 }, (_, n) => entry(`N${n}`)),
    map = layout(many);
  sound(many, map);
  ok(map.height <= 6, 'they do not all stand in one column');
});

test('a card that waits for one of another version, or for itself, does no harm', () => {
  const cards = [entry('A', 'OLD'), entry('B', 'A', 'B')];
  sound(cards, layout(cards));
  equal(layout(cards).lines.length, 1);
});

test('large plans of every shape, and the same one always looks the same', () => {
  let seed = 7;
  const chance = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 60; round++) {
    const size = 5 + Math.floor(chance() * 45),
      cards = Array.from({ length: size }, (_, n) => entry(`C${n}`, ...Array.from({ length: n }, (_, m) => `C${m}`).filter(() => chance() < 2 / size)));
    const begun = performance.now(),
      map = layout(cards);
    ok(performance.now() - begun < 1000);
    sound(cards, map);
    deepEqual(layout(cards), map);
  }
});

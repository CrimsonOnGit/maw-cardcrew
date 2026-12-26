// Where the cards stand on the map. A card stands to the right of everything it needs, and lines have room to pass between the cards.

/**
 * @typedef {{ gap: number, from: Place, to: Place }} Joint gap: behind which column.
 * @typedef {{ id: string, after: string[] }} Entry
 * @typedef {{ column: number, y: number }} Spot y: in heights of a card, from the top.
 * @typedef {{ from: string, to: string, way: Spot[] }} Line
 * @typedef {{ key: string, card: string | null, size: number, y: number }} Place card: null for the room of a line that passes.
 */

const LANE = 0.4,
  /** So many cards without any line stand side by side, if the map is not wider anyway. */
  SIDE_BY_SIDE = 5,
  SWEEPS = 12;

/** What each card needs, without what follows from the rest: if C needs B, and B needs A, nobody has to say that C needs A. @param {Entry[]} cards @returns {Map<string, string[]>} */
export function straight(cards) {
  const known = new Map(cards.map(({ id, after }) => [id, after])),
    needs = (/** @type {string} */ id) => (known.get(id) ?? []).filter((one) => one !== id && known.has(one)),
    /** @type {Map<string, Set<string>>} */ all = new Map();
  /** Everything before it, however far. @param {string} id @returns {Set<string>} */
  const before = (id) => {
    let found = all.get(id);
    if (found) return found;
    all.set(id, (found = new Set()));
    for (const one of needs(id)) for (const far of [one, ...before(one)]) found.add(far);
    return found;
  };
  return new Map(
    cards.map(({ id }) => {
      const mine = [...new Set(needs(id))];
      return [id, mine.filter((one) => !mine.some((other) => other !== one && before(other).has(one)))];
    }),
  );
}

/** @param {Entry[]} cards @returns {{ columns: number, height: number, spots: Map<string, Spot>, lines: Line[] }} */
export function layout(cards) {
  const needs = straight(cards),
    used = new Set([...needs.values()].flat()),
    linked = cards.filter(({ id }) => used.has(id) || needs.get(id)?.length).map(({ id }) => id),
    alone = cards.filter(({ id }) => !linked.includes(id)).map(({ id }) => id),
    /** @type {Map<string, number>} */ depth = new Map();
  /** @param {string} id @returns {number} */
  const deep = (id) => {
    const found = depth.get(id);
    if (found !== undefined) return found;
    depth.set(id, 0);
    const mine = Math.max(-1, ...(needs.get(id) ?? []).map(deep)) + 1;
    depth.set(id, mine);
    return mine;
  };
  /** @type {Place[][]} */
  const table = [];
  linked.forEach((id, n) => (table[deep(id)] ??= []).push({ key: id, card: id, size: 1, y: n }));

  /** From column to column. All lines to one card share their room. @type {Joint[]} */
  const joints = [],
    /** @type {{ from: string, to: string, way: Place[] }[]} */ ways = [],
    placeOf = new Map(table.flat().map((place) => [place.key, place]));
  for (const to of linked)
    for (const from of needs.get(to) ?? []) {
      const way = [/** @type {Place} */ (placeOf.get(from))];
      for (let column = deep(from) + 1; column < deep(to); column++) {
        const key = `${column} ${to}`;
        let lane = placeOf.get(key);
        if (!lane) {
          lane = { key, card: null, size: LANE, y: way[0]?.y ?? 0 };
          placeOf.set(key, lane);
          table[column]?.push(lane);
        }
        way.push(lane);
      }
      way.push(/** @type {Place} */ (placeOf.get(to)));
      ways.push({ from, to, way });
      way.forEach((place, n) => {
        const last = way[n - 1];
        if (last && !joints.some((joint) => joint.from === last && joint.to === place)) joints.push({ gap: deep(from) + n, from: last, to: place });
      });
    }
  arrange(table, joints);

  const places = table.flat(),
    top = places.length ? Math.min(...places.map(({ y, size }) => y - size / 2)) : 0,
    /** @type {Map<string, Spot>} */ spots = new Map(),
    /** @type {Map<Place, Spot>} */ spotOf = new Map();
  table.forEach((column, n) =>
    column.forEach((place) => {
      const spot = { column: n, y: place.y - top - 0.5 };
      spotOf.set(place, spot);
      if (place.card) spots.set(place.card, spot);
    }),
  );
  let height = places.length ? Math.max(...places.map(({ y, size }) => y - top + size / 2)) : 0;
  const columns = Math.max(table.length, Math.min(alone.length, SIDE_BY_SIDE));
  alone.forEach((id, n) => spots.set(id, { column: n % columns, y: height + Math.floor(n / columns) }));
  height += Math.ceil(alone.length / (columns || 1));
  return { columns, height, spots, lines: ways.map(({ from, to, way }) => ({ from, to, way: way.map((place) => /** @type {Spot} */ (spotOf.get(place))) })) };
}

/** Brings what belongs together to the same height, with as few crossings as it finds. @param {Place[][]} table @param {Joint[]} joints */
function arrange(table, joints) {
  const left = Map.groupBy(joints, ({ to }) => to),
    right = Map.groupBy(joints, ({ from }) => from);
  /** @param {Place} place @param {boolean} back @returns {Place[]} */
  const beside = (place, back) => (back ? (right.get(place) ?? []).map(({ to }) => to) : (left.get(place) ?? []).map(({ from }) => from));
  const middle = (/** @type {Place[]} */ all, /** @type {number} */ otherwise) =>
    all.length ? all.reduce((sum, { y }) => sum + y, 0) / all.length : otherwise;
  table.forEach(settle);
  /** @type {Map<Place, number> | null} */
  let best = null;
  let fewest = Infinity;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const back = sweep % 2 === 1;
    for (const column of back ? table.toReversed() : table) {
      const wanted = new Map(column.map((place) => [place, middle(beside(place, back), place.y)]));
      column.sort((a, b) => /** @type {number} */ (wanted.get(a)) - /** @type {number} */ (wanted.get(b)));
      for (const [place, y] of wanted) place.y = y;
      settle(column);
    }
    const now = crossings(joints);
    if (now < fewest) {
      fewest = now;
      best = new Map(table.flat().map((place) => [place, place.y]));
    }
  }
  if (!best) return;
  for (const [place, y] of best) place.y = y;
  // The order is good. Now every card comes as near as possible to the middle of what it belongs to.
  for (const column of table) column.sort((a, b) => a.y - b.y);
  for (let sweep = 0; sweep < SWEEPS; sweep++)
    for (const column of sweep % 2 ? table.toReversed() : table) {
      for (const place of column) place.y = middle([...beside(place, false), ...beside(place, true)], place.y);
      settle(column);
    }
}

/** The places of a column keep their order and get the room they need, each as near as possible to where it wants to be. @param {Place[]} column */
function settle(column) {
  /** Neighbours that push each other stand together as one block. @type {{ sum: number, count: number, places: Place[] }[]} */
  const blocks = [];
  let offset = 0;
  const offsets = column.map(({ size }, n) => (n ? (offset += ((column[n - 1]?.size ?? 0) + size) / 2) : 0));
  column.forEach((place, n) => {
    let block = { sum: place.y - (offsets[n] ?? 0), count: 1, places: [place] };
    for (let last = blocks.at(-1); last && last.sum / last.count >= block.sum / block.count; last = blocks.at(-1)) {
      blocks.pop();
      block = { sum: last.sum + block.sum, count: last.count + block.count, places: [...last.places, ...block.places] };
    }
    blocks.push(block);
  });
  let n = 0;
  for (const { sum, count, places } of blocks) for (const place of places) place.y = sum / count + (offsets[n++] ?? 0);
}

/** @param {Joint[]} joints */
function crossings(joints) {
  let found = 0;
  joints.forEach((one, n) => {
    for (const other of joints.slice(n + 1)) if (one.gap === other.gap && (one.from.y - other.from.y) * (one.to.y - other.to.y) < 0) found++;
  });
  return found;
}

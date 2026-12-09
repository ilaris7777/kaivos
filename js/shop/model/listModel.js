// Shop list model: builds rows and applies search / shelf / sort / "own only". DOM-free.
import { MATERIALS } from '../../mine/data/materials.js';
import * as E from './economy.js';
import * as M from './market.js';
import { contractInfo } from './contracts.js';

export const SORTS = ['rarity', 'name', 'price', 'change', 'amount', 'value'];
/** Direction a sort starts in when picked: name A-Z (asc), everything else biggest first (desc). */
export const DEFAULT_DIR = { rarity: 'desc', name: 'asc', price: 'desc', change: 'desc', amount: 'desc', value: 'desc' };
const RARITY_RANK = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4, Mythical: 5 };
/** Market groups (shelves), in display order. By material class: ore (coal, iron, copper, tin, silver, gold) = ore, gem (quartz, garnet, malachite) = gem, soil + stone (soil, sand, clay, gravel, limestone, granite, soapstone, slate, chalk, schist) = earth. */
export const GROUPS = ['ore', 'gem', 'earth'];
export const groupOf = (mat) => (mat.cls === 'ore' ? 'ore' : mat.cls === 'gem' ? 'gem' : 'earth');
const collator = new Intl.Collator('fi');

/**
 * Market rows (one per sellable material): { key, matId, name, rarity, rank, shelf (= group), color, price (unit price now, contract included while units are left), base,
 * change (vs last visit, fraction), surge ({pct,left}|null), contract ({pct,left,units}|null), hist, amount + value (BACKPACK amount and its quote),
 * stored + storedValue (STORAGE amount and its quote) }. `nameOf(matId)` gives the display name.
 */
export function sellRows(state, nameOf) {
  const pack = new Map(E.mineralStock(state, 'backpack').map((r) => [r.matId, r]));
  const chest = new Map(E.mineralStock(state, 'storage').map((r) => [r.matId, r]));
  const rows = [];
  MATERIALS.forEach((m, matId) => {
    if (!(m.price > 0)) return;
    const p = pack.get(matId), s = chest.get(matId);
    rows.push({ key: String(matId), matId, name: nameOf(matId), rarity: m.rarity, rank: RARITY_RANK[m.rarity] || 0, shelf: groupOf(m), color: m.color,
      price: E.unitPrice(state, matId), base: m.price, change: M.changeFor(state, matId), surge: M.surgeInfo(state, matId), contract: contractInfo(state, matId),
      hist: M.historyOf(state, matId), amount: p ? p.amount : 0, value: p ? p.value : 0, stored: s ? s.amount : 0, storedValue: s ? s.value : 0 });
  });
  return rows;
}

/** Shelves (groups) present in the rows, in GROUPS order (other shelf ids, e.g. goods, keep first-seen order). */
export function shelvesOf(rows) {
  const seen = [...new Set(rows.map((r) => r.shelf))];
  return seen.sort((a, b) => (GROUPS.indexOf(a) < 0 ? 99 : GROUPS.indexOf(a)) - (GROUPS.indexOf(b) < 0 ? 99 : GROUPS.indexOf(b)));
}

const owned = (r) => r.amount > 0 || (r.stored || 0) > 0;
const passes = (r, q, opts) => (!opts.onlyOwned || owned(r)) && (!q || r.name.toLocaleLowerCase('fi').includes(q));

/**
 * Filter + sort. opts: { query, shelf ('' = all), sort, dir ('asc'|'desc'), onlyOwned }.
 * Name sorts A-Z by default, the numeric sorts put the biggest first (dir flips that); ties fall back to the name A-Z.
 */
export function applyView(rows, opts) {
  const q = (opts.query || '').trim().toLocaleLowerCase('fi');
  const out = rows.filter((r) => passes(r, q, opts) && (!opts.shelf || r.shelf === opts.shelf));
  const by = SORTS.includes(opts.sort) ? opts.sort : 'name';
  const dir = opts.dir === 'asc' || opts.dir === 'desc' ? opts.dir : DEFAULT_DIR[by];
  const key = by === 'rarity' ? 'rank' : by;
  const sign = dir === DEFAULT_DIR[by] ? 1 : -1;       // 1 = the natural direction of this sort
  out.sort((a, b) => sign * (by === 'name' ? collator.compare(a.name, b.name) : b[key] - a[key]) || collator.compare(a.name, b.name));
  return out;
}

/** Per shelf: how many rows pass search + own-only (the shelf filter itself is ignored) and whether one of them has a surge or a contract. */
export function shelfStats(rows, opts) {
  const q = (opts.query || '').trim().toLocaleLowerCase('fi');
  const stats = { '': { count: 0, surge: false, contract: false } };
  for (const r of rows) {
    if (!passes(r, q, opts)) continue;
    const s = stats[r.shelf] || (stats[r.shelf] = { count: 0, surge: false, contract: false });
    s.count++; stats[''].count++;
    if (r.surge) { s.surge = true; stats[''].surge = true; }
    if (r.contract) { s.contract = true; stats[''].contract = true; }
  }
  return stats;
}

/** Splits an ordered list into [{ id, rows }] by shelf, in GROUPS order, keeping the row order inside each group. */
export function groupRows(list) {
  return shelvesOf(list).map((id) => ({ id, rows: list.filter((r) => r.shelf === id) }));
}

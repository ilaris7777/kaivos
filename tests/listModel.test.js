import test from 'node:test';
import assert from 'node:assert/strict';
import { MAT_INDEX } from '../js/mine/data/materials.js';
import { sellRows, applyView, shelvesOf, shelfStats, groupRows, groupOf, SORTS } from '../js/shop/model/listModel.js';

const names = { [MAT_INDEX.coal]: 'Kivihiili', [MAT_INDEX.iron]: 'Rautamalmi', [MAT_INDEX.silver]: 'Hopeamalmi' };
const nameOf = (id) => names[id] || 'Muu' + id;
const st = () => ({ backpack: { items: { [MAT_INDEX.coal]: 10 } }, storage: { items: { [MAT_INDEX.iron]: 3, [MAT_INDEX.coal]: 99 } } });

const rows = () => sellRows(st(), nameOf);
const ids = (l) => l.map((r) => r.matId);

test('sellRows: backpack amount and storage amount side by side', () => {
  const r = rows(), by = (id) => r.find((x) => x.matId === id);
  assert.equal(by(MAT_INDEX.coal).amount, 10);
  assert.equal(by(MAT_INDEX.coal).stored, 99);
  assert.equal(by(MAT_INDEX.iron).amount, 0);
  assert.equal(by(MAT_INDEX.iron).stored, 3);
  assert.equal(by(MAT_INDEX.iron).storedValue, 30);
  assert.equal(by(MAT_INDEX.iron).value, 0);
  assert.ok(!r.some((x) => x.matId === MAT_INDEX.bedrock));
});

test('groups: ores, crystals, earth', () => {
  const g = (id) => rows().find((r) => r.matId === MAT_INDEX[id]).shelf;
  for (const id of ['coal', 'iron', 'copper', 'tin', 'silver']) assert.equal(g(id), 'ore');
  assert.equal(g('quartz'), 'gem');
  for (const id of ['soil', 'sand', 'clay', 'gravel', 'limestone', 'granite']) assert.equal(g(id), 'earth');
  assert.deepEqual(shelvesOf(rows()), ['ore', 'gem', 'earth']);
  assert.equal(groupOf({ cls: 'stone' }), 'earth');
});

test('applyView: own-only counts backpack OR storage, search, shelf', () => {
  const r = rows();
  assert.deepEqual(applyView(r, { onlyOwned: true, sort: 'name' }).map((x) => x.name), ['Kivihiili', 'Rautamalmi']);
  assert.equal(applyView(r, { onlyOwned: false }).length, r.length);
  assert.deepEqual(ids(applyView(r, { query: ' RAUTA ' })), [MAT_INDEX.iron]);
  assert.deepEqual(ids(applyView(r, { shelf: 'ore', onlyOwned: true, sort: 'name' })), [MAT_INDEX.coal, MAT_INDEX.iron]);
  assert.deepEqual(ids(applyView(r, { shelf: 'earth', onlyOwned: true })), []);
});

test('applyView: sorts and direction', () => {
  const r = rows(), own = { onlyOwned: true };
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'amount' })), [MAT_INDEX.coal, MAT_INDEX.iron]);   // backpack: coal 10, iron 0
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'amount', dir: 'asc' })), [MAT_INDEX.iron, MAT_INDEX.coal]);
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'rarity' })), [MAT_INDEX.iron, MAT_INDEX.coal]);   // Uncommon before Common
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'rarity', dir: 'asc' })), [MAT_INDEX.coal, MAT_INDEX.iron]);
  assert.deepEqual(applyView(r, { ...own, sort: 'name', dir: 'desc' }).map((x) => x.name), ['Rautamalmi', 'Kivihiili']);
  assert.deepEqual(applyView(r, { ...own, sort: 'name' }).map((x) => x.name), ['Kivihiili', 'Rautamalmi']);
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'price' })), [MAT_INDEX.iron, MAT_INDEX.coal]);
  assert.deepEqual(ids(applyView(r, { ...own, sort: 'price', dir: 'asc' })), [MAT_INDEX.coal, MAT_INDEX.iron]);
  assert.ok(SORTS.includes('change') && SORTS.includes('value'));
});

test('groupRows and shelfStats', () => {
  const list = applyView(rows(), { onlyOwned: false, sort: 'rarity' });
  const g = groupRows(list);
  assert.deepEqual(g.map((x) => x.id), ['ore', 'gem', 'earth']);
  assert.equal(g[0].rows.length, 13);   // coal, iron, copper, tin, silver, gold, bog iron, lead, zinc + nickel, cobalt, platinum, meteoric iron (chunk 9)
  assert.equal(g.reduce((a, x) => a + x.rows.length, 0), list.length);
  assert.ok(g[0].rows.every((r) => r.shelf === 'ore'));
  const stats = shelfStats(rows(), { onlyOwned: true });
  assert.equal(stats[''].count, 2); assert.equal(stats.ore.count, 2); assert.equal(stats.earth, undefined);
  const q = shelfStats(rows(), { query: 'kivi' });
  assert.equal(q[''].count, 1);
});

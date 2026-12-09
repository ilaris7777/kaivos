// Kartta 2, K6: the new-game menu choices, the slot icons' labels, "Kartan luonne" and the bridge polish (reveal on build, unique island labels).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../js/map/model/islandgen.js';
import { MAP_CHOICES, DEFAULT_MAP_CODE, newMapCode } from '../js/menu/startMenu.js';
import { t } from '../js/shared/i18n.js';
import { newGame } from '../js/shared/state.js';
import { mapCharacter, THEME_REVEAL_HEXES } from '../js/map/model/character.js';
import { worldRecipe } from '../js/map/model/recipe.js';
import { buildBridge, canBuild, siteOf, bridgeKeyOf, islandList } from '../js/map/model/bridges.js';
import { isleLabels, compassOf } from '../js/map/ui/isleLabels.js';

test('the new-game choices are Saaristo (2, the default) and Manner (3); code 1 cannot be created', () => {
  assert.deepEqual(MAP_CHOICES.map((c) => c.code), [2, 3]);
  assert.equal(DEFAULT_MAP_CODE, 2);
  assert.equal(t(MAP_CHOICES[0].label), 'Saaristo'); assert.equal(t(MAP_CHOICES[1].label), 'Manner');
  for (const c of MAP_CHOICES) assert.ok(t(c.desc) && !t(c.desc).startsWith('menu.'), 'a one-line description');
  assert.equal(newMapCode('2'), 2); assert.equal(newMapCode('3'), 3);
  for (const bad of ['1', 1, undefined, null, '', 'x', 0, 4]) assert.equal(newMapCode(bad), 2, 'never 1: ' + bad);
});
test('old slots read "Manner (klassinen)"', () => { assert.equal(t('menu.map.1'), 'Manner (klassinen)'); assert.equal(t('menu.map.2'), 'Saaristo'); assert.equal(t('menu.map.3'), 'Manner'); });

test('Kartan luonne: none on code 1; hidden below 150 explored hexes; then the theme name or null (Tavallinen)', () => {
  assert.equal(mapCharacter(newGame(5, { mapVersion: 1 })), null);
  for (const code of [2, 3]) {
    const st = newGame(77, { mapVersion: code });
    st.map.explored = Array.from({ length: THEME_REVEAL_HEXES - 1 }, (_, i) => i + ',0');
    assert.deepEqual(mapCharacter(st), { revealed: false, n: 149, need: 150 });
    st.map.explored.push('999,0');
    const c = mapCharacter(st), th = worldRecipe(77, code).theme;
    assert.equal(c.revealed, true); assert.equal(c.name, th ? th.name : null);
  }
  let named = 0, plain = 0;                                  // both outcomes exist across seeds
  for (let s = 1; s <= 60; s++) { const st = newGame(s, { mapVersion: 3 }); st.map.explored = Array.from({ length: 150 }, (_, i) => i + ',0'); mapCharacter(st).name ? named++ : plain++; }
  assert.ok(named > 0 && plain > 0);
});

function builtGame(seed = 2024) {
  const st = newGame(seed, { mapVersion: 2 }); st.money = 1e7;
  const to = islandList(st).find((x) => !x.reached).cell, site = siteOf(st, bridgeKeyOf('0,0', to));
  const i = site.cells[0] === '0,0' ? 0 : 1; st.map.pos = { q: site.ends[i].q, r: site.ends[i].r };
  return { st, site };
}
test('building a bridge reveals its sea hexes (code 2)', () => {
  const { st, site } = builtGame(), before = new Set(st.map.explored);
  assert.ok(site.hexes.some((h) => !before.has(h.q + ',' + h.r)), 'some of the sea was unknown');
  assert.equal(canBuild(st, site.key).ok, true);
  assert.equal(buildBridge(st, site.key).ok, true);
  for (const h of site.hexes) assert.ok(st.map.explored.includes(h.q + ',' + h.r));
  for (const k of before) assert.ok(st.map.explored.includes(k), 'nothing forgotten');
});
test('a refused build reveals nothing', () => {
  const { st, site } = builtGame(); st.money = 0; const n = st.map.explored.length;
  assert.equal(buildBridge(st, site.key).ok, false); assert.equal(st.map.explored.length, n);
});

test('island labels in the lists are unique, short and deterministic', () => {
  let dupBase = 0;
  for (const seed of [1, 2, 3, 2024, 99, 12345]) {
    const st = newGame(seed, { mapVersion: 2 }), cells = islandList(st).map((x) => x.cell);
    for (const ring of [true, false]) {
      const m = isleLabels(st, cells, { ring }), vals = [...m.values()];
      assert.equal(new Set(vals).size, vals.length, 'unique, seed ' + seed);
      assert.deepEqual([...isleLabels(st, cells, { ring }).entries()], [...m.entries()]);
      for (const v of vals) assert.ok(v.length <= 48, v);
    }
    if (cells.length > new Set(cells.map((c) => isleLabels(st, [c]).get(c))).size) dupBase++;
  }
  assert.ok(dupBase > 0, 'the fixtures do contain same-named islands');
});
test('compass: home has none, others one of eight', () => {
  const st = newGame(2024, { mapVersion: 2 });
  assert.equal(compassOf(st, '0,0'), '');
  for (const { cell } of islandList(st)) if (cell !== '0,0') assert.ok(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].includes(compassOf(st, cell)));
});

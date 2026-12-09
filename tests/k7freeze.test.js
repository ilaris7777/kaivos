// K7 freeze: the recipe tables of map codes 2 (Saaristo) and 3 (Manner) are frozen for v1. A changed number would change every existing v2 map, so this test pins a hash of every export of
// js/map/data/mapv2.js and js/map/data/islands.js (functions by their source). If it fails you changed a frozen table: revert it and add a new map code (kartta2-suunnitelma.md section 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as MAPV2 from '../js/map/data/mapv2.js';
import * as ISLANDS from '../js/map/data/islands.js';

/** Stable text of a module's exports: keys sorted at every level, numbers as JSON, functions by their source. */
function stableText(x) {
  if (typeof x === 'function') return 'fn:' + x.toString();
  if (Array.isArray(x)) return '[' + x.map(stableText).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + stableText(x[k])).join(',') + '}';
  return JSON.stringify(x === Infinity ? 'Infinity' : x);
}
const hashOf = (mod) => createHash('sha256').update(stableText({ ...mod })).digest('hex').slice(0, 16);

const PINNED = { mapv2: '6f18ae780dd000ab', islands: '78ad74b00c1775ff' };

test('FROZEN for map codes 2/3 v1: the recipe tables (mapv2.js) are unchanged', () => {
  assert.equal(hashOf(MAPV2), PINNED.mapv2, 'js/map/data/mapv2.js changed: frozen for map codes 2/3 v1 - add a new map code instead');
});
test('FROZEN for map codes 2/3 v1: the island tables (islands.js) are unchanged', () => {
  assert.equal(hashOf(ISLANDS), PINNED.islands, 'js/map/data/islands.js changed: frozen for map codes 2/3 v1 - add a new map code instead');
});
test('K7 balance numbers: the Raunioiden maa theme and the start-island Harvinainen lift', () => {
  assert.deepEqual(MAPV2.THEMES.find((t) => t.id === 'rauniot').density, { abandoned: 1.8, ancientMap: 1.5 });
  assert.deepEqual(ISLANDS.LIFTS[0], { tier: 3, rings: [0, 0] });
  assert.deepEqual(MAPV2.HOME_SHARE, [0.55, 0.80]);                 // user decision (K3), not a K7 knob
});

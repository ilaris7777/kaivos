import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS, MIN_TRADE_PRICE } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, biomeOf } from '../js/mine/data/biomes.js';
import { generate, countMat, heightFor, checksum, needsUnlock, GEN_VERSION, MIN_GEN_VERSION } from '../js/mine/model/gen.js';
import { createMine, updateMine } from '../js/mine/model/mine.js';
import { sandStep, wake } from '../js/mine/model/sand.js';
import { updatePlayer, MUD_SPEED } from '../js/mine/model/physics.js';
import { rasterChunk, TX } from '../js/mine/art/texels.js';
import { newGame, SAVE_VERSION } from '../js/shared/state.js';
import { migrate } from '../js/shared/migrate.js';
import * as M from '../js/shop/model/market.js';
import * as O from '../js/shop/model/orders.js';
import { sellRows, groupOf } from '../js/shop/model/listModel.js';
import t from '../js/shared/text/fi.js';

const NEW = ['mud', 'peat', 'bogiron', 'amber', 'bogoak', 'marble', 'lead', 'zinc', 'fluorite', 'fossil', 'redsand', 'sandstone', 'opal'];
const idx = (k) => MAT_INDEX[k];
const depthM = (f, i) => ((i / f.w | 0) - f.surface[i % f.w]) / 4;
// minerals generated only in one biome (materials.js `biome`)
const BIOME_OF = Object.fromEntries(NEW.filter((k) => MATERIALS[idx(k)].biome).map((k) => [k, MATERIALS[idx(k)].biome]));
const ALL_UNLOCKED = MATERIALS.map((m, i) => i).filter((i) => i && needsUnlock(i) && MATERIALS[i].cls !== 'base');

// ---- data

test('phase 2 materials: ids 21-33 in table order, the older ids are untouched, numbers from the plan table', () => {
  assert.deepEqual(NEW.map(idx), [21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33]);
  assert.equal(MAT_INDEX.schist, 20); assert.equal(MAT_INDEX.bedrock, 13); assert.equal(MATERIALS.length, 56);
  const row = (k) => { const m = MATERIALS[idx(k)]; return [m.rarity, m.hardness, m.weight, m.price, m.yield, m.granular]; };
  assert.deepEqual(row('mud'), ['Common', 0.8, 1.1, 0.5, 1, false]);
  assert.deepEqual(row('peat'), ['Common', 0.8, 0.8, 0.9, 1, false]);
  assert.deepEqual(row('bogiron'), ['Common', 3.0, 1.3, 4, 1, false]);
  assert.deepEqual(row('amber'), ['Rare', 2.5, 0.4, 75, 0.5, false]);
  assert.deepEqual(row('bogoak'), ['Epic', 2.4, 1.4, 150, 0.5, false]);
  assert.deepEqual(row('marble'), ['Uncommon', 5.5, 1.2, 14, 1, false]);
  assert.deepEqual(row('lead'), ['Uncommon', 4.5, 1.6, 13, 1, false]);
  assert.deepEqual(row('zinc'), ['Uncommon', 5.0, 1.3, 15, 1, false]);
  assert.deepEqual(row('fluorite'), ['Rare', 5.0, 0.4, 50, 0.6, false]);
  assert.deepEqual(row('fossil'), ['Rare', 4.0, 1.0, 80, 0.5, false]);
  assert.deepEqual(row('redsand'), ['Common', 0.8, 1.0, 1.1, 1, true]);
  assert.deepEqual(row('sandstone'), ['Common', 3.5, 1.2, 3.5, 1, false]);
  assert.deepEqual(row('opal'), ['Epic', 5.5, 0.4, 320, 0.3, false]);
  const fi = { mud: 'Muta', peat: 'Turve', bogiron: 'Järvimalmi', amber: 'Meripihka', bogoak: 'Suotammi', marble: 'Marmori', lead: 'Lyijymalmi', zinc: 'Sinkkimalmi', fluorite: 'Fluoriitti', fossil: 'Fossiili', redsand: 'Punahiekka', sandstone: 'Hiekkakivi', opal: 'Opaali' };
  for (const k of NEW) { assert.equal(t['mat.' + k], fi[k]); assert.ok(/^#[0-9a-f]{6}$/.test(MATERIALS[idx(k)].color)); }
  assert.equal(new Set(NEW.map((k) => MATERIALS[idx(k)].color)).size, 13);
  assert.equal(t['rarity.Epic'], 'Eeppinen');
  for (const k of NEW.filter((k) => !['mud', 'peat', 'redsand', 'sandstone'].includes(k))) assert.ok(VEINS[k] && VEINS[k].freq > 0, k + ' has a vein');
  for (const k of ['mud', 'peat', 'redsand', 'sandstone']) assert.ok(!VEINS[k], k + ' is a base layer, not a vein');
});

test('biome data: layers cover every depth with real materials, names are Finnish', () => {
  assert.deepEqual(BIOME_IDS, ['home', 'bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater']);
  assert.equal(biomeOf('nowhere').id, 'home'); assert.equal(BIOMES.home.layers, null);
  for (const id of BIOME_IDS) {
    const b = BIOMES[id]; assert.equal(b.id, id); assert.ok(t['mine.biome.' + id]);
    assert.ok(b.look.sky.length === 2 && b.look.soil.length === 4 && b.look.rock.length === 4 && b.look.leaf.length === 5);
    if (!b.layers) continue;
    for (const l of b.layers) { assert.ok(MAT_INDEX[l.id] > 0, l.id); assert.ok(l.to > l.from); }
    for (let m = 0; m < 200; m += 0.25) assert.ok(b.layers.some((l) => m >= l.from && m < l.to), id + ' layer at ' + m + ' m');
    for (const k of Object.keys(b.veins)) assert.ok(MAT_INDEX[k], k);
    for (const [k, hs] of Object.entries(b.hosts)) { assert.ok(MAT_INDEX[k]); for (const h of hs) assert.ok(MAT_INDEX[h]); }
  }
  assert.equal(BIOMES.karst.caves.from, 3); assert.ok(BIOMES.karst.caves.thr < BIOMES.home.caves.thr);
  assert.deepEqual(BIOMES.desert.plants.filter((k) => k !== 'cactus' && k !== 'shrub'), []); assert.ok(BIOMES.desert.trees[0] >= 2 && BIOMES.desert.trees[0] + BIOMES.desert.trees[1] <= 5);
  assert.equal(biomeOf('constructor').id, 'home'); assert.equal(biomeOf('__proto__').id, 'home'); assert.equal(biomeOf('toString').id, 'home');   // inherited object keys are not biomes
});

// ---- generator versions

// checksums of generate({ genVersion: 5, seed, w 160, h 240, genVersion 3 }) captured BEFORE the phase-2 changes: [mat, den, surface, tree x] per seed
const V3 = { 1: [1420112554, 3612373169, 634346046, 627022830], 2: [1372671015, 2262194097, 3232073962, 935156250], 7: [3069255661, 2449396181, 2680739517, 2035896764],
  12345: [1054298594, 4270195904, 935226451, 1433544450], 987654321: [4177238331, 2132067450, 4173091777, 2296553696] };
const V3_DEEP = [705359447, 563026673];       // seed 31, h 600, gold garnet soapstone slate malachite unlocked

test('genVersion 3 mines (every save made so far) reproduce byte for byte, whatever biome is passed', () => {
  assert.equal(GEN_VERSION, 7); assert.equal(MIN_GEN_VERSION, 2);
  for (const seed of Object.keys(V3)) {
    const opt = { seed: +seed, w: 160, h: 240, genVersion: 3, boosts: +seed === 7 ? { iron: { freq: 0.5, depthShift: 0.2 } } : {} };
    for (const biome of [undefined, 'home', 'bog', 'karst', 'desert']) {
      const f = generate({ genVersion: 5, ...opt, biome });
      assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), checksum(f.trees.map((x) => x.x))], V3[seed], 'seed ' + seed + ' ' + biome);
      assert.equal(f.biome, 'home');
      for (const k of NEW) assert.equal(countMat(f, k), 0, k + ' absent in version 3');
    }
  }
  const g = generate({ genVersion: 5, seed: 31, w: 160, h: 600, genVersion: 3, unlocked: [14, 15, 16, 17, 18] });
  assert.deepEqual([checksum(g.mat), checksum(g.den)], V3_DEEP);
});

test('a version 4 home mine equals version 3 until lead or zinc is unlocked; they only replace stone', () => {
  for (const seed of [1, 5, 9, 31]) {
    const a = generate({ genVersion: 5, seed, h: heightFor(100), genVersion: 3, unlocked: [] }), b = generate({ genVersion: 5, seed, h: heightFor(100), genVersion: 4, unlocked: [] });
    assert.deepEqual([checksum(b.mat), checksum(b.den), checksum(b.surface)], [checksum(a.mat), checksum(a.den), checksum(a.surface)], 'seed ' + seed);
    assert.deepEqual(b.trees, a.trees);
    for (const k of NEW) assert.equal(countMat(b, k), 0, k);
    const c = generate({ genVersion: 5, seed, h: heightFor(100), genVersion: 4, unlocked: [idx('lead'), idx('zinc')] });
    let changed = 0;
    for (let i = 0; i < a.mat.length; i++) {
      if (a.mat[i] === c.mat[i]) continue;
      changed++;
      assert.ok(c.mat[i] === idx('lead') || c.mat[i] === idx('zinc') || (MATERIALS[a.mat[i]] || {}).granular || (MATERIALS[c.mat[i]] || {}).granular || !a.mat[i], 'only lead/zinc (or sand settling) differ');
      if (c.mat[i] === idx('lead') || c.mat[i] === idx('zinc')) assert.ok(MATERIALS[a.mat[i]].cls === 'stone' && depthM(c, i) >= 25 * 0.999, 'lead/zinc replace stone from 25 m');
    }
    assert.ok(changed > 100 && countMat(c, 'lead') > 50 && countMat(c, 'zinc') > 50);
  }
});

test('every biome is deterministic, seed dependent and fills its own base layers', () => {
  for (const biome of BIOME_IDS) {
    const a = generate({ genVersion: 5, seed: 8, h: heightFor(50), biome }), b = generate({ genVersion: 5, seed: 8, h: heightFor(50), biome }), c = generate({ genVersion: 5, seed: 9, h: heightFor(50), biome });
    assert.equal(checksum(a.mat), checksum(b.mat)); assert.equal(checksum(a.den), checksum(b.den)); assert.deepEqual(a.trees, b.trees);
    assert.notEqual(checksum(a.mat), checksum(c.mat));
    assert.equal(a.biome, biome);
  }
  const home = generate({ genVersion: 5, seed: 8, h: heightFor(50) });
  for (const biome of ['bog', 'karst', 'desert']) assert.notEqual(checksum(generate({ genVersion: 5, seed: 8, h: heightFor(50), biome }).mat), checksum(home.mat));
  // a mine can be deepened: the upper part of a biome mine does not depend on h
  const s = generate({ genVersion: 5, seed: 8, h: heightFor(50), biome: 'bog', unlocked: [] }), d = generate({ genVersion: 5, seed: 8, h: heightFor(70), biome: 'bog', unlocked: [] });
  const rows = s.h - 12; let diff = 0;
  for (let i = 0; i < rows * s.w; i++) if (s.mat[i] !== d.mat[i]) diff++;
  assert.equal(diff, 0);
});

test('biome minerals appear only in their biome, only when unlocked, and inside their depth range', () => {
  const locked = generate({ genVersion: 5, seed: 31, h: heightFor(100), biome: 'bog', unlocked: [] });
  for (const k of ['amber', 'bogoak']) assert.equal(countMat(locked, k), 0, k + ' locked');
  for (const k of ['mud', 'peat', 'bogiron']) assert.ok(countMat(locked, k) > 0, k + ' is Common: always there in a bog');
  const total = {};
  for (const seed of [31, 77, 123]) for (const biome of BIOME_IDS) {
    const f = generate({ genVersion: 5, seed, h: heightFor(100), biome });                 // everything unlocked
    for (const k of NEW) {
      const n = countMat(f, k), def = MATERIALS[idx(k)];
      const there = k === 'lead' || k === 'zinc' ? true : biome !== 'home' && (def.biome === biome || ((k === 'mud' || k === 'peat') && biome === 'bog'));
      if (!there) { assert.equal(n, 0, k + ' must not exist in ' + biome); continue; }
      total[biome + k] = (total[biome + k] || 0) + n;     // rare veins (bog oak 0.008) may miss a seed: judged over the three seeds
    }
    // depth windows (blobs overhang a little; base layers carry the wavy layer border of +-0.6 m)
    for (let i = 0; i < f.mat.length; i++) {
      const m = f.mat[i]; if (m < 21 || MATERIALS[m].id === 'magma') continue;   // magma (chunk 3) has its own tests
      const id = MATERIALS[m].id, d = depthM(f, i), b = BIOMES[biome], bv = (b.veins && b.veins[id]) || {};
      if (b.layers && b.layers.some((l) => l.id === id)) { const l = b.layers.find((x) => x.id === id); assert.ok((MATERIALS[m].granular || d >= l.from - 1) && d < l.to + 1, id + ' layer ' + d); continue; }   // loose sand may slump off a dune top
      const lo = bv.from != null ? bv.from : MATERIALS[m].from, hi = bv.to != null ? bv.to : MATERIALS[m].to;
      assert.ok(d >= lo * 0.999 && d < hi + 3, id + ' at ' + d + ' m in ' + biome);
    }
  }
  for (const [key, n] of Object.entries(total)) assert.ok(n > 30, key + ' over three seeds (' + n + ')');
});

test('host rules: nuggets replace only their host (peat, limestone/chalk, sandstone, stone ...)', () => {
  const HOST = { bog: { amber: ['peat'], bogoak: ['peat'], bogiron: ['mud', 'peat', 'clay'] }, karst: { fossil: ['limestone', 'chalk'], marble: ['limestone', 'granite'], fluorite: ['limestone', 'granite'] }, desert: { opal: ['sandstone'] } };
  for (const biome of Object.keys(HOST)) for (const [k, hosts] of Object.entries(HOST[biome])) {
    const off = ALL_UNLOCKED.filter((i) => i !== idx(k)), f0 = VEINS[k].freq;
    if (!needsUnlock(idx(k))) VEINS[k].freq = 0;               // a Common nugget (bog iron) is always on: switch its veins off for the comparison run
    const seed = k === 'bogoak' ? 123 : 31;          // bog oak (freq 0.008) misses seed 31
    const a = generate({ genVersion: 5, seed, h: heightFor(100), biome, unlocked: off });
    VEINS[k].freq = f0;
    const b = generate({ genVersion: 5, seed, h: heightFor(100), biome, unlocked: ALL_UNLOCKED });
    let n = 0;
    for (let i = 0; i < a.mat.length; i++) if (b.mat[i] === idx(k) && a.mat[i] !== b.mat[i]) { n++; const was = MATERIALS[a.mat[i]].id, order = Object.keys(VEINS);
      assert.ok(hosts.includes(was) || order.indexOf(was) > order.indexOf(k) /* an earlier vein takes the cell before a later nugget gets it */, k + ' replaced ' + was); }
    assert.ok(n > 15, k + ' replaced something in ' + biome + ' (' + n + ')');
  }
  // lead and zinc: stone only, never soil / sand / mud
  for (const biome of BIOME_IDS) {
    const a = generate({ genVersion: 5, seed: 14, h: heightFor(100), biome, unlocked: [] }), b = generate({ genVersion: 5, seed: 14, h: heightFor(100), biome });
    for (let i = 0; i < a.mat.length; i++) if ((b.mat[i] === idx('lead') || b.mat[i] === idx('zinc')) && a.mat[i] !== b.mat[i]) assert.equal(MATERIALS[a.mat[i]].cls, 'stone', biome);
  }
});

test('bog oak is a sideways log; karst has caves from 3 m; the desert has no trees; every biome keeps the shop flat', () => {
  // average horizontal run of bog oak cells is much longer than the vertical one (judged over 12 mines: at freq 0.008 one mine has only a few logs)
  let hr = 0, hn = 0, vr = 0, vn = 0;
  const id = idx('bogoak');
  for (let seed = 1; seed <= 12; seed++) {
    const f = generate({ genVersion: 5, seed, h: heightFor(30), biome: 'bog' });
    for (let y = 0; y < f.h; y++) { let run = 0; for (let x = 0; x <= f.w; x++) { if (x < f.w && f.mat[y * f.w + x] === id) run++; else if (run) { hr += run; hn++; run = 0; } } }
    for (let x = 0; x < f.w; x++) { let run = 0; for (let y = 0; y <= f.h; y++) { if (y < f.h && f.mat[y * f.w + x] === id) run++; else if (run) { vr += run; vn++; run = 0; } } }
  }
  assert.ok(hr / hn > 1.4 * (vr / vn), 'logs: ' + (hr / hn).toFixed(1) + ' wide vs ' + (vr / vn).toFixed(1) + ' high');
  const airBelow = (g, from, to) => { let n = 0; for (let y = 0; y < g.h - 6; y++) for (let x = 2; x < g.w - 2; x++) { const d = (y - g.surface[x]) / 4; if (d > from && d <= to && !g.mat[y * g.w + x]) n++; } return n; };
  const k = generate({ genVersion: 5, seed: 31, h: heightFor(100), biome: 'karst' }), hm = generate({ genVersion: 5, seed: 31, h: heightFor(100) });
  assert.ok(airBelow(k, 3, 9) > 200, 'karst caves in the top 9 m');      // (home air in that range is only loose sand that fell into caves below)
  const from = BIOMES.karst.caves.from; BIOMES.karst.caves.from = 999;     // the same mine without caves
  const nc = generate({ genVersion: 5, seed: 31, h: heightFor(100), biome: 'karst' }); BIOMES.karst.caves.from = from;
  assert.ok(airBelow(k, 3, 9) - airBelow(nc, 3, 9) > 200, 'karst caves open from 3 m');
  assert.equal(from, 3);
  assert.ok(airBelow(k, 9, 60) > airBelow(hm, 9, 60));
  const des = generate({ genVersion: 5, seed: 31, h: heightFor(100), biome: 'desert' });
  assert.ok(des.trees.length >= 2 && des.trees.length <= 4, 'desert has 2-4 plants');
  for (const tr of des.trees) { assert.ok(tr.kind === 'cactus' || tr.kind === 'shrub'); assert.ok(des.mat[tr.y * des.w + tr.x] !== 0 && des.mat[(tr.y - 1) * des.w + tr.x] === 0, 'plant stands on the sand'); }
  for (const tr of generate({ genVersion: 5, seed: 31, h: heightFor(100), biome: 'bog' }).trees) assert.equal(tr.kind, undefined);
  for (const biome of ['bog', 'karst']) assert.ok(generate({ genVersion: 5, seed: 31, h: heightFor(100), biome }).trees.length >= 3);
  for (const biome of BIOME_IDS) {
    const g = generate({ genVersion: 5, seed: 6, h: heightFor(50), biome }), cx = g.shop.x0;
    for (let x = cx; x < g.shop.x1; x++) assert.equal(g.surface[x], g.shop.y, biome + ' shop ground is flat');
    for (let x = 0; x < g.w; x++) { assert.ok(g.mat[g.surface[x] * g.w + x] !== 0, biome + ' surface cell is solid'); if (g.surface[x] > 0) assert.equal(g.mat[(g.surface[x] - 1) * g.w + x], 0, biome + ' sky above the surface'); }
  }
});

test('red sand and sandstone: nothing moves on the first sand ticks of a desert mine (settled at generation)', async () => {
  for (const seed of [1, 2, 3, 4242, 90210]) for (const biome of ['desert', 'bog', 'karst']) {
    const mine = await createMine({ seed, h: heightFor(60), biome, genVersion: 4, unlocked: [] });
    assert.equal(mine.biome, biome);
    mine.player.x = 3; mine.player.y = 0;                    // out of the way
    wake(mine, 0, 0, mine.w, mine.h);
    let moves = 0; for (let i = 0; i < 5; i++) moves += sandStep(mine);
    assert.equal(moves, 0, biome + ' ' + seed);
  }
  const d = generate({ genVersion: 5, seed: 5, h: heightFor(60), biome: 'desert' });
  assert.ok(countMat(d, 'redsand') > 3000 && countMat(d, 'sandstone') > 5000);
});

// ---- physics

test('mud slows walking to x0.7; solid ground does not', () => {
  const run = (matId) => {
    const w = 60, h = 40, mat = new Uint8Array(w * h), floor = 30;
    for (let y = floor; y < h; y++) for (let x = 0; x < w; x++) mat[y * w + x] = matId;
    const mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), player: { x: 10, y: floor, vx: 0, vy: 0, onGround: true, climbing: false, facing: 1 } };
    const st = newGame(1);
    for (let i = 0; i < 20; i++) updatePlayer(mine, st, { moveX: 1, moveY: 0 }, 1 / 60);       // reach full speed first
    const x0 = mine.player.x;
    for (let i = 0; i < 40; i++) updatePlayer(mine, st, { moveX: 1, moveY: 0 }, 1 / 60);
    return mine.player.x - x0;
  };
  const soil = run(idx('soil')), mud = run(idx('mud')), peat = run(idx('peat'));
  assert.equal(MUD_SPEED, 0.7);
  assert.ok(soil > 8);
  assert.ok(Math.abs(mud / soil - 0.7) < 0.03, 'mud ' + (mud / soil).toFixed(3));
  assert.ok(Math.abs(peat / soil - 1) < 0.03);
});

// ---- art

function tile(id) {
  const w = 32, h = 32, mat = new Uint8Array(w * h).fill(MAT_INDEX[id]);
  const mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), surface: new Int16Array(w).fill(-5), cx: 1, cy: 1 };
  const out = new Uint32Array((32 * TX) ** 2); rasterChunk(mine, 0, 32, out);
  let r = 0, g = 0, b = 0; const cols = new Set();
  for (const c of out) { r += c & 255; g += (c >> 8) & 255; b += (c >> 16) & 255; cols.add(c); }
  return { rgb: [r / out.length, g / out.length, b / out.length], colours: cols.size, out };
}

test('phase 2 art: 13 recognisably different tiles with a 5-tone look, none equal to an older mineral', () => {
  const res = NEW.map((id) => ({ id, ...tile(id) }));
  for (const a of res) {
    assert.ok(a.colours >= (a.id === 'redsand' ? 4 : 5), a.id + ' uses >= 5 tones (' + a.colours + ')');   // red sand is deliberately calm: 3 ramp tones plus the edge-lit one
    for (const b of res) if (a.id < b.id) assert.ok(Math.hypot(...a.rgb.map((v, i) => v - b.rgb[i])) > 9, a.id + ' vs ' + b.id);
  }
  for (const id of ['soil', 'sand', 'clay', 'gravel', 'limestone', 'granite', 'coal', 'iron', 'copper', 'tin', 'quartz', 'silver', 'gold', 'garnet', 'soapstone', 'slate', 'malachite', 'chalk', 'schist']) {
    const o = tile(id);
    for (const a of res) assert.ok(Math.hypot(...a.rgb.map((v, i) => v - o.rgb[i])) > 5, a.id + ' vs ' + id);
  }
  // character checks: marble is pale, red sand is red, bog oak is darker than mud, amber is yellow-orange, lead is blue-grey
  const by = Object.fromEntries(res.map((r) => [r.id, r.rgb]));
  assert.ok(by.marble.every((v) => v > 190));
  assert.ok(by.redsand[0] > by.redsand[1] * 1.6 && by.redsand[0] > by.redsand[2] * 2);
  assert.ok(by.bogoak[0] < by.mud[0] && by.mud[0] < by.sandstone[0]);
  assert.ok(by.amber[0] > by.amber[2] * 1.2 && by.amber[1] > by.bogiron[1]);
  assert.ok(by.lead[2] >= by.lead[0] && by.lead[2] > by.lead[0] - 1);
  for (const a of res) assert.ok(a.out.every((c) => c >>> 24 === 255), a.id + ' opaque');
});

test('phase 2 art: nuggets sit on their own host texture, sparkle minerals are flagged when exposed', () => {
  // host colours: bog iron on the mud ramp, opal on sandstone, fluorite on limestone (a nugget cell is not mostly granite)
  const mine = (id) => { const w = 32, h = 32, mat = new Uint8Array(w * h).fill(MAT_INDEX[id]); return { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), surface: new Int16Array(w).fill(-5), cx: 1, cy: 1 }; };
  for (const id of ['amber', 'fluorite', 'opal']) {
    const m = mine(id); m.mat[5 * 32 + 5] = 0;                    // one open cell: its neighbours are exposed
    const sp = rasterChunk(m, 0, 32, new Uint32Array((32 * TX) ** 2));
    assert.ok(sp.length >= 32 + 3, id + ' sparkles when exposed');
    const closed = rasterChunk(mine(id), 0, 32, new Uint32Array((32 * TX) ** 2));
    assert.equal(closed.length, 32);                              // only the top row, which borders the sky
  }
  for (const id of ['mud', 'peat', 'marble', 'bogoak', 'fossil', 'redsand', 'sandstone', 'bogiron', 'lead', 'zinc']) { const m = mine(id); m.mat[5 * 32 + 5] = 0; assert.equal(rasterChunk(m, 0, 32, new Uint32Array((32 * TX) ** 2)).length, 0, id + ' does not sparkle'); }
});

// ---- market, orders, list

test('phase 2 market: all sellable, cheap biome Commons are filler, Epic has its own depth', () => {
  const s = newGame(21);
  for (const k of NEW) { const i = idx(k); assert.ok(M.SELLABLE.includes(i)); assert.ok(M.unitPrice(s, i) > 0); assert.ok(M.quote(s, i, 5) > 0); }
  for (const k of ['mud', 'peat', 'redsand', 'sandstone']) assert.equal(M.depthOf(idx(k)), M.FILLER_DEPTH, k);
  assert.equal(M.depthOf(idx('bogiron')), 1000); assert.equal(M.depthOf(idx('marble')), 400); assert.equal(M.depthOf(idx('amber')), 300);
  assert.equal(M.depthOf(idx('bogoak')), 200); assert.equal(M.depthOf(idx('opal')), 200);
  assert.ok(M.sigmaOf(idx('opal')) > M.sigmaOf(idx('amber')));
  for (const k of NEW) assert.ok(M.sigmaOf(idx(k)) > 0 && M.depthOf(idx(k)) > 0);
  // a held lead/zinc/epic can surge, a mud / peat / red sand / sandstone / bog iron (price < MIN_TRADE_PRICE) never
  for (const k of NEW) s.storage.items[idx(k)] = 3;
  s.mine.unlocked = ALL_UNLOCKED;
  const picks = new Set();
  for (let i = 0; i < 12000; i++) { M.tickMarket(s, 5); if (s.market.surge) picks.add(s.market.surge.mat); }
  for (const k of ['mud', 'peat', 'redsand', 'sandstone', 'bogiron']) assert.ok(!picks.has(idx(k)), k + ' never surges');
  for (const k of ['lead', 'zinc', 'amber', 'opal', 'bogoak', 'marble', 'fossil', 'fluorite']) assert.ok(picks.has(idx(k)), k + ' can surge');
  assert.ok(MATERIALS[idx('bogiron')].price < MIN_TRADE_PRICE && MATERIALS[idx('lead')].price >= MIN_TRADE_PRICE);
});

test('phase 2 orders: unlocked non-filler minerals can be ordered, cheap ones never', () => {
  const s = newGame(5);
  for (const k of NEW) assert.ok(O.CELL_SHARE[k] > 0, k + ' has a CELL_SHARE');
  const base = O.candidates(s);
  for (const k of NEW) assert.ok(!base.includes(idx(k)), k + ' not orderable before it is unlocked / Common');
  s.mine.unlocked = NEW.map(idx);
  const c = O.candidates(s);
  for (const k of ['marble', 'lead', 'zinc', 'amber', 'fluorite', 'fossil', 'bogoak', 'opal']) assert.ok(c.includes(idx(k)), k);
  for (const k of ['mud', 'peat', 'bogiron', 'redsand', 'sandstone']) assert.ok(!c.includes(idx(k)), k + ' price < MIN_TRADE_PRICE or filler');
});

test('phase 2 list model: groups and rows', () => {
  const s = newGame(2), g = (k) => groupOf(MATERIALS[idx(k)]);
  for (const k of ['bogiron', 'lead', 'zinc']) assert.equal(g(k), 'ore', k);
  for (const k of ['amber', 'fluorite', 'opal', 'fossil']) assert.equal(g(k), 'gem', k);
  for (const k of ['mud', 'peat', 'bogoak', 'marble', 'redsand', 'sandstone']) assert.equal(g(k), 'earth', k);
  const rows = sellRows(s, (i) => t['mat.' + MATERIALS[i].id]);
  for (const k of NEW) assert.ok(rows.some((r) => r.matId === idx(k) && r.name === t['mat.' + k]), k);
  const e = rows.find((r) => r.matId === idx('opal')); assert.equal(e.rank, 3); assert.equal(e.rarity, 'Epic');
});

// ---- save

test('save v7-v8: biome defaults on new games and migration keeps old mines on their generator', () => {
  assert.equal(SAVE_VERSION, 21);
  const s = newGame(9);
  assert.equal(s.mine.biome, 'home'); assert.equal(s.map.nextBiome, undefined); assert.equal(s.mine.genVersion, 7);
  const old = newGame(9); old.v = 6; old.mine.genVersion = 3; delete old.mine.biome; delete old.map.nextBiome; old.mine.seed = 4711;
  const out = migrate({ v: 6, state: JSON.parse(JSON.stringify(old)) });
  assert.equal(out.v, 21); assert.equal(out.mine.biome, 'home'); assert.equal(out.map.nextBiome, undefined);
  assert.equal(out.mine.genVersion, 3); assert.equal(out.mine.seed, 4711);          // the mine keeps its version
  const bog = newGame(9); bog.v = 7; bog.mine.biome = 'bog'; bog.map.nextBiome = 'desert';
  const kept = migrate({ v: 7, state: JSON.parse(JSON.stringify(bog)) });
  assert.equal(kept.mine.biome, 'bog'); assert.equal(kept.map.nextBiome, undefined);       // v8: an unclaimed biome cannot be the next mine
  bog.map.biomes = ['desert'];
  assert.equal(migrate({ v: 8, state: JSON.parse(JSON.stringify(bog)) }).map.nextBiome, undefined);
});

test('createMine passes the biome through and remembers it on the mine', async () => {
  const m = await createMine({ seed: 3, h: heightFor(50), biome: 'karst', genVersion: 4 });
  assert.equal(m.biome, 'karst'); assert.ok(countMatMine(m, 'marble') > 50 && countMatMine(m, 'fossil') > 20);
  const old = await createMine({ seed: 3, h: heightFor(50), biome: 'karst', genVersion: 3 });
  assert.equal(old.biome, 'home');
  const def = await createMine({ seed: 3, h: heightFor(50) });
  assert.equal(def.biome, 'home');
});
function countMatMine(m, id) { let n = 0; for (const v of m.mat) if (v === MAT_INDEX[id]) n++; return n; }

import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS } from '../js/mine/data/materials.js';
import { generate, heightFor, checksum, needsUnlock, GEN_VERSION, SURFACE_ROW } from '../js/mine/model/gen.js';
import { MAT_CODE } from '../js/map/data/codes.js';
import { newGame } from '../js/shared/state.js';
import * as M from '../js/shop/model/market.js';
import * as O from '../js/shop/model/orders.js';
import * as Mu from '../js/shop/model/museum.js';
import { scan } from '../js/mine/model/scanner.js';
import { isMineralMat } from '../js/mine/model/aimassist.js';
import t from '../js/shared/text/fi.js';

const NEW = ['ash', 'basalt', 'kimberlite', 'ember', 'chalcedony', 'amethyst', 'obsidian', 'ancient', 'topaz', 'diamond'];
const idx = (k) => MAT_INDEX[k];
const ALL = MATERIALS.map((m, i) => i).filter((i) => i && needsUnlock(i) && MATERIALS[i].cls !== 'base');
const depthM = (f, i) => ((i / f.w | 0) - f.surface[i % f.w]) / 4;

// checksums of generate() for genVersion 2/3/4 captured BEFORE phase 4: [mat, den, surface, tree x] per version|biome|seed|width|depth
const GOLDEN = {"2|home|1|160|50":[202721391,2839953538,634346046,627022830],"2|home|1|320|150":[1519580813,1359299568,450169419,2141148721],"2|home|7|160|50":[1324317710,1283753183,2680739517,2035896764],"2|home|7|320|150":[2589235915,3356195325,194476518,2231135459],"2|home|12345|160|50":[674681046,729944609,935226451,1433544450],"2|home|12345|320|150":[3088122576,3507940675,3332285237,1123141653],"3|home|1|160|50":[1944933434,2130112470,634346046,627022830],"3|home|1|320|150":[219079467,1359299568,450169419,2141148721],"3|home|7|160|50":[349398365,1283753183,2680739517,2035896764],"3|home|7|320|150":[1782259817,4149383061,194476518,2231135459],"3|home|12345|160|50":[2602784468,729944609,935226451,1433544450],"3|home|12345|320|150":[799036809,3507940675,3332285237,1123141653],"4|home|1|160|50":[661380407,2130112470,634346046,627022830],"4|home|1|320|150":[3232700242,1359299568,450169419,2141148721],"4|home|7|160|50":[2061036675,1283753183,2680739517,2035896764],"4|home|7|320|150":[2601119298,4149383061,194476518,2231135459],"4|home|12345|160|50":[1450345947,729944609,935226451,1433544450],"4|home|12345|320|150":[4266064291,3507940675,3332285237,1123141653],"4|bog|1|160|50":[3438515230,3739391167,634346046,998351250],"4|bog|1|320|150":[1031927253,1964706080,450169419,2935130650],"4|bog|7|160|50":[1394879204,1971540274,2680739517,142523084],"4|bog|7|320|150":[887412712,2170243568,194476518,2808124564],"4|bog|12345|160|50":[2352200383,2389236286,935226451,591774427],"4|bog|12345|320|150":[1346815694,458807330,3332285237,3831476862],"4|karst|1|160|50":[42308720,3079581,634346046,627022830],"4|karst|1|320|150":[3938331642,4086902594,450169419,2141148721],"4|karst|7|160|50":[121401262,3447252598,2680739517,2035896764],"4|karst|7|320|150":[1871254215,3298003594,194476518,2231135459],"4|karst|12345|160|50":[4129272322,2288962190,935226451,1433544450],"4|karst|12345|320|150":[2900320563,3577489980,3332285237,1123141653],"4|desert|1|160|50":[192659715,2115083739,634346046,1068593120],"4|desert|1|320|150":[2590409268,4104352420,450169419,452533936],"4|desert|7|160|50":[2792525582,594415804,2680739517,3706893370],"4|desert|7|320|150":[2134846786,1797864826,194476518,1771428073],"4|desert|12345|160|50":[2162003001,1845721180,935226451,143071117],"4|desert|12345|320|150":[34012065,3396804581,3332285237,46033046]};

test('phase 4 minerals: ids 34-43, numbers from the plan table, flags, Finnish names', () => {
  assert.deepEqual(NEW.map(idx), [34, 35, 36, 37, 38, 39, 40, 41, 42, 43]);
  assert.equal(MATERIALS.length, 56); assert.ok(MATERIALS.length < 256);
  const row = (k) => { const m = MATERIALS[idx(k)]; return [m.cls, m.rarity, m.hardness, m.weight, m.price, m.yield]; };
  assert.deepEqual(row('ash'), ['soil', 'Common', 0.9, 0.7, 1.4, 1]);
  assert.deepEqual(row('basalt'), ['stone', 'Common', 6.5, 1.3, 4.5, 1]);
  assert.deepEqual(row('kimberlite'), ['stone', 'Common', 6.0, 1.3, 5, 1]);
  assert.deepEqual(row('ember'), ['stone', 'Uncommon', 7.0, 1.3, 9, 1]);
  assert.deepEqual(row('chalcedony'), ['gem', 'Uncommon', 6.5, 1.0, 16, 1]);
  assert.deepEqual(row('amethyst'), ['gem', 'Rare', 7.0, 0.4, 65, 0.5]);
  assert.deepEqual(row('obsidian'), ['gem', 'Epic', 6.0, 1.0, 160, 0.45]);
  assert.deepEqual(row('ancient'), ['stone', 'Epic', 7.0, 1.3, 190, 0.4]);
  assert.deepEqual(row('topaz'), ['gem', 'Epic', 8.0, 0.4, 320, 0.3]);
  assert.deepEqual(row('diamond'), ['gem', 'Legendary', 12, 0.2, 3500, 0.15]);
  assert.deepEqual(NEW.filter((k) => MATERIALS[idx(k)].filler), ['ash', 'basalt', 'kimberlite']);
  assert.deepEqual(NEW.filter((k) => MATERIALS[idx(k)].free), ['ember']);
  assert.ok(MATERIALS[idx('ash')].granular);
  const fi = { ash: 'Vulkaaninen tuhka', basalt: 'Basaltti', kimberlite: 'Kimberliitti', ember: 'Hehkukivi', chalcedony: 'Kalsedoni', amethyst: 'Ametisti', obsidian: 'Obsidiaani', ancient: 'Muinaiskivi', topaz: 'Topaasi', diamond: 'Timantti' };
  for (const k of NEW) { assert.equal(t['mat.' + k], fi[k]); assert.ok(/^#[0-9a-f]{6}$/.test(MATERIALS[idx(k)].color)); assert.ok(MAT_CODE[k]); }
  assert.equal(t['rarity.Legendary'], 'Legendaarinen');
  assert.equal(new Set(NEW.map((k) => MATERIALS[idx(k)].color)).size, 10);
  const codes = MATERIALS.filter((m) => m.id !== 'air').map((m) => MAT_CODE[m.id]); assert.equal(new Set(codes).size, codes.length, 'marker codes are unique');
  assert.ok(VEINS.ember && VEINS.chalcedony && VEINS.obsidian);
});

test('old mines are byte for byte unchanged: genVersion 2, 3 and 4, every biome, narrow and wide, shallow and 150 m', () => {
  assert.equal(GEN_VERSION, 7);
  let n = 0;
  for (const [key, want] of Object.entries(GOLDEN)) {
    const [gv, biome, seed, w, d] = key.split('|');
    const f = generate({ genVersion: 5, seed: +seed, w: +w, h: heightFor(+d), genVersion: +gv, biome });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), checksum(f.trees.map((x) => x.x))], want, key); n++;
    // unlocking everything changes nothing that the phase-4 minerals could touch below version 5
    for (let i = 0; i < f.mat.length; i++) if (f.mat[i] >= 34) assert.fail('new material in an old mine ' + key);
  }
  assert.equal(n, 36);
});

test('old mines with every mineral unlocked never get a phase-4 material either', () => {
  for (const gv of [2, 3, 4]) for (const biome of ['home', 'bog', 'karst', 'desert']) {
    const f = generate({ genVersion: 5, seed: 9, w: 160, h: heightFor(150), genVersion: gv, biome, unlocked: ALL });
    assert.equal(f.mat.some((m) => m >= 34), false, gv + ' ' + biome);
  }
});

test('v5 home mine: basalt only from 60 m, ember only from 100 m, no structure or volcanic minerals yet', () => {
  let basalt = 0, ember = 0;
  for (const seed of [1, 2, 3, 4]) {
    const f = generate({ genVersion: 5, seed, w: 160, h: heightFor(150), genVersion: 5, unlocked: [] });
    for (let i = 0; i < f.mat.length; i++) {
      const m = f.mat[i]; if (m < 34) continue;
      const id = MATERIALS[m].id, d = depthM(f, i);
      if (id === 'basalt') { basalt++; assert.ok(d >= 60, 'basalt at ' + d); }
      else if (id === 'ember') { ember++; assert.ok(d >= 100 * 0.999, 'ember at ' + d); }
      else if (id === 'magma') assert.ok(d >= 120, 'magma at ' + d);   // chunk 3: pockets from 120 m
      else assert.fail(id + ' is not generated in a v5 home mine (chunk 1)');
    }
  }
  assert.ok(basalt > 4000, 'basalt ' + basalt); assert.ok(ember > 100, 'ember ' + ember);
  const shallow = generate({ genVersion: 5, seed: 1, w: 160, h: heightFor(50), genVersion: 5, unlocked: ALL });
  assert.equal(shallow.mat.some((m) => m >= 34), false);
  const f60 = generate({ genVersion: 5, seed: 1, w: 160, h: heightFor(59), genVersion: 5, unlocked: ALL });
  assert.equal(f60.mat.some((m) => m >= 34), false);
});

test('v5 changes nothing above 60 m: the upper part of a v4 and a v5 mine is identical', () => {
  const a = generate({ genVersion: 5, seed: 5, w: 160, h: heightFor(150), genVersion: 4 }), b = generate({ genVersion: 5, seed: 5, w: 160, h: heightFor(150), genVersion: 5 });
  for (let i = 0; i < a.mat.length; i++) { if (depthM(a, i) < 59.9) assert.equal(a.mat[i], b.mat[i], 'cell ' + i); }
  assert.deepEqual([...a.surface], [...b.surface]);
});

test('v5 mines deepen without moving the upper part (basalt and ember are depth-stable)', () => {
  const a = generate({ genVersion: 5, seed: 6, w: 160, h: heightFor(110), genVersion: 5 }), b = generate({ genVersion: 5, seed: 6, w: 160, h: heightFor(150), genVersion: 5 });
  const lim = SURFACE_ROW + 4 * 100 + 6;
  for (let y = 0; y < lim; y++) for (let x = 0; x < 160; x++) assert.equal(a.mat[y * 160 + x], b.mat[y * 160 + x]);
});

test('needsUnlock: ember rock is free, other Uncommon+ minerals still need a claim', () => {
  assert.equal(needsUnlock(idx('ember')), false);
  assert.equal(needsUnlock(idx('diamond')), true); assert.equal(needsUnlock(idx('topaz')), true); assert.equal(needsUnlock(idx('chalcedony')), true);
  assert.equal(needsUnlock(idx('basalt')), false); assert.equal(needsUnlock(idx('silver')), true);
  const f = generate({ genVersion: 5, seed: 1, w: 160, h: heightFor(150), genVersion: 5, unlocked: [] });
  assert.ok(f.mat.some((m) => m === idx('ember')), 'ember appears with an empty unlock list');
});

test('museum: Legendary bonus is 1.3 % and Diamond gives it', () => {
  assert.equal(Mu.BONUS.Legendary, 0.013); assert.equal(Mu.bonusOf(idx('diamond')), 0.013);
  const s = newGame(1); s.museum.donated = [idx('diamond')];
  assert.ok(Math.abs(Mu.museumBonus(s) - 0.013) < 1e-12);
  assert.equal(Mu.SPECIMENS.length, 53); assert.ok(Mu.SPECIMENS.includes(idx('diamond')));
});

test('market: Legendary volatility and depth, the new minerals are sellable and filler flags feed FILLER', () => {
  assert.equal(M.SIGMA.Legendary, 0.12); assert.equal(M.DEPTH.Legendary, 120);
  assert.equal(M.sigmaOf(idx('diamond')), 0.12); assert.equal(M.depthOf(idx('diamond')), 120);
  for (const k of NEW) assert.ok(M.SELLABLE.includes(idx(k)), k);
  for (const k of ['ash', 'basalt', 'kimberlite']) { assert.ok(M.FILLER.has(idx(k))); assert.equal(M.depthOf(idx(k)), M.FILLER_DEPTH); }
  const s = newGame(2); M.tickMarket(s, 600);
  assert.ok(M.unitPrice(s, idx('diamond')) > 0);
  // an old market without the new minerals loads and gets them at rate 1
  const old = JSON.parse(JSON.stringify(s.market)); for (const k of NEW) { delete old.rates[idx(k)]; delete old.supply[idx(k)]; delete old.hist[idx(k)]; }
  const fixed = M.sanitizeMarket(old, 2);
  for (const k of NEW) assert.equal(fixed.rates[idx(k)], 1);
});

test('basalt, kimberlite, ash and Legendary diamond never become a market surge or an order', () => {
  for (const seed of [1, 2, 3]) {
    const s = newGame(seed);
    for (const k of NEW) { s.backpack.items[idx(k)] = 5; }                  // holding them makes them surge candidates unless excluded
    s.mine.unlocked = ALL.slice();
    const surges = new Set();
    for (let i = 0; i < 400; i++) { M.tickMarket(s, 5); if (s.market.surge) surges.add(s.market.surge.mat); }
    assert.ok(surges.size > 3, 'some surges happen');
    for (const k of ['basalt', 'kimberlite', 'ash', 'diamond']) assert.equal(surges.has(idx(k)), false, k);
    const cands = O.candidates(s);
    for (const k of ['basalt', 'kimberlite', 'ash', 'diamond']) assert.equal(cands.includes(idx(k)), false, k + ' not orderable');
    assert.ok(cands.includes(idx('topaz')) && cands.includes(idx('ember')) === false || cands.includes(idx('topaz')), 'topaz stays orderable');
    O.tickOrders(s, 1);
    for (const o of s.orders.list) assert.ok(![idx('basalt'), idx('kimberlite'), idx('ash'), idx('diamond')].includes(o.mat));
  }
});

test('scanner ignores basalt and kimberlite (filler) but marks ember, gems and diamond', () => {
  const w = 40, h = 40, mat = new Uint8Array(w * h);
  const mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), prot: new Uint8Array(w * h), surface: new Int16Array(w).fill(2) };
  for (let y = 5; y < 35; y++) for (let x = 5; x < 35; x++) mat[y * w + x] = idx('basalt');
  for (let y = 10; y < 14; y++) for (let x = 10; x < 16; x++) mat[y * w + x] = idx('kimberlite');
  assert.deepEqual(scan(mine, 20, 20), []);
  mat[25 * w + 25] = idx('diamond'); mat[25 * w + 26] = idx('diamond');
  const r = scan(mine, 20, 20); assert.equal(r.length, 1); assert.equal(r[0].mat, idx('diamond'));
  for (let x = 30; x < 33; x++) mat[9 * w + x] = idx('ember');
  assert.ok(scan(mine, 20, 20).some((m) => m.mat === idx('ember')));
});

test('aim assist: kimberlite, basalt and ash are not minerals; ember and gems are', () => {
  for (const k of ['kimberlite', 'basalt', 'ash']) assert.equal(isMineralMat(idx(k)), false, k);
  for (const k of ['ember', 'diamond', 'topaz', 'amethyst', 'chalcedony', 'obsidian', 'ancient']) assert.equal(isMineralMat(idx(k)), true, k);
  assert.equal(isMineralMat(idx('slate')), true);   // unchanged
});

test('museum: ember and structure minerals show "?" until met', () => {
  const s = newGame(3);
  assert.equal(Mu.isKnown(s, idx('ember')), false); assert.equal(Mu.isKnown(s, idx('kimberlite')), false);
  s.museum.seen = [idx('ember')]; assert.equal(Mu.isKnown(s, idx('ember')), true);
});

// v5 is released: its output must never change in place (a change goes behind a new GEN_VERSION or a pinned per-mine feature). 24 fields, magma included (150 m).
const GOLDEN5 = {"5|home|1|160|50":[661380407,2130112470,634346046,627022830],"5|home|1|160|150":[442650003,3416559684,634346046,627022830],"5|home|1|320|50":[1351561246,1384451322,450169419,2141148721],"5|home|1|320|150":[3097428017,1359299568,450169419,2141148721],"5|home|7|160|50":[2061036675,1283753183,2680739517,2035896764],"5|home|7|160|150":[4248747372,3957243779,2680739517,2035896764],"5|home|7|320|50":[2313279932,3582987478,194476518,2231135459],"5|home|7|320|150":[3263737099,4149383061,194476518,2231135459],"5|home|12345|160|50":[1450345947,729944609,935226451,1433544450],"5|home|12345|160|150":[1848027736,852679906,935226451,1433544450],"5|home|12345|320|50":[2903397048,382708194,3332285237,1123141653],"5|home|12345|320|150":[10830240,3507940675,3332285237,1123141653],"5|volcanic|1|160|50":[1622584294,2715925796,634346046,1346178921],"5|volcanic|1|160|150":[2318504938,3214430615,634346046,1346178921],"5|volcanic|1|320|50":[3267128603,1036908299,450169419,644310223],"5|volcanic|1|320|150":[3044079024,610747109,450169419,644310223],"5|volcanic|7|160|50":[752609543,4213509799,2680739517,698354588],"5|volcanic|7|160|150":[1490307996,908195394,2680739517,698354588],"5|volcanic|7|320|50":[4097382827,1602704216,194476518,4080981715],"5|volcanic|7|320|150":[3936728964,14429176,194476518,4080981715],"5|volcanic|12345|160|50":[4239027059,502448772,935226451,2225956560],"5|volcanic|12345|160|150":[1242965128,1335051912,935226451,2225956560],"5|volcanic|12345|320|50":[537339841,4056589554,3332285237,3477462336],"5|volcanic|12345|320|150":[1299184728,2920200705,3332285237,3477462336]};

test('genVersion 5 golden checksums: home and volcanic, 160/320 wide, 50/150 m (magma included)', () => {
  let n = 0, magma = 0;
  for (const [key, want] of Object.entries(GOLDEN5)) {
    const [gv, biome, seed, w, d] = key.split('|');
    const f = generate({ genVersion: 5, seed: +seed, w: +w, h: heightFor(+d), genVersion: +gv, biome });
    assert.deepEqual([checksum(f.mat), checksum(f.den), checksum(f.surface), checksum(f.trees.map((x) => x.x))], want, key); n++;
    if (f.mat.includes(MAT_INDEX.magma)) magma++;
  }
  assert.equal(n, 24); assert.ok(magma >= 8, 'magma in ' + magma);
});

test('review fixes: legendary rate cap 0.75-1.4, phase-4 CELL_SHARE, volcanic noise threshold', async () => {
  const s = newGame(5); s.market.nextSurge = 1e9; const dia = idx('diamond');
  let lo = 9, hi = 0;
  for (let i = 0; i < 20000; i++) { M.tickMarket(s, 5); const r = s.market.rates[dia]; lo = Math.min(lo, r); hi = Math.max(hi, r); }
  assert.ok(lo >= 0.75 && hi <= 1.4, lo + '-' + hi);
  const want = { ash: 0.1, basalt: 0.1, kimberlite: 0.1, ember: 0.03, chalcedony: 0.02, amethyst: 0.01, obsidian: 0.00006, ancient: 0.005, topaz: 0.006, diamond: 0.002 };
  for (const [k, v] of Object.entries(want)) assert.equal(O.CELL_SHARE[k], v, k);
  const { VOLCANIC_NOISE } = await import('../js/map/data/discoveries.js'); assert.equal(VOLCANIC_NOISE.thr, 0.68);
});

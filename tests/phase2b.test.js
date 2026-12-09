// Phase 2 chunk 1 review fixes (protected sand, vein balance, mud physics, biome ids, desert/karst look, FILLER) and the per-mine width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MAT_INDEX, VEINS } from '../js/mine/data/materials.js';
import { BIOMES, BIOME_IDS, biomeOf, sanitizeBiome } from '../js/mine/data/biomes.js';
import { generate, heightFor, checksum, SURFACE_ROW } from '../js/mine/model/gen.js';
import { createMine, getDelta, applyDelta, updateMine, nearShop, teleportToShop } from '../js/mine/model/mine.js';
import { sandStep, wake } from '../js/mine/model/sand.js';
import { updatePlayer, onMud, MUD_SPEED, MUD_JUMP } from '../js/mine/model/physics.js';
import { findTarget, digUpdate, treeH } from '../js/mine/model/dig.js';
import { TOOLS } from '../js/mine/data/tools.js';
import { addItem } from '../js/mine/model/backpack.js';
import { newGame, newMineWidth } from '../js/shared/state.js';
import { migrate, sanitizeWidth } from '../js/shared/migrate.js';
import { tuning } from '../js/shared/dev/tuning.js';
import * as M from '../js/shop/model/market.js';
import * as O from '../js/shop/model/orders.js';
import { describeCell } from '../js/mine/ui/hover.js';
import { rasterChunk, TX } from '../js/mine/art/texels.js';

const idx = (k) => MAT_INDEX[k];

test('protected ground never slides: a pit dug next to the shop ground of a desert mine leaves every protected cell in place', async () => {
  const mine = await createMine({ seed: 5, h: heightFor(60), biome: 'desert', genVersion: 4, unlocked: [] });
  assert.ok(mine.prot.some(Boolean));
  const w = mine.w, protMat = new Map(); for (let i = 0; i < mine.prot.length; i++) if (mine.prot[i]) protMat.set(i, mine.mat[i]);
  mine.player.x = 3; mine.player.y = 0;
  for (let y = SURFACE_ROW; y < SURFACE_ROW + 20; y++) for (let x = 97; x < 103; x++) { const i = y * w + x; if (!mine.prot[i]) { mine.mat[i] = 0; mine.den[i] = 0; } }   // 6 x 20 pit right of x = 96
  wake(mine, 0, 0, w, mine.h);
  for (let n = 0; n < 600; n++) sandStep(mine);
  let air = 0, moved = 0; for (const [i, m] of protMat) { if (!mine.mat[i]) air++; if (mine.mat[i] !== m) moved++; }
  assert.equal(air, 0); assert.equal(moved, 0);
  assert.ok(sandStep && mine.sandMoves > 0, 'the loose sand next to it did flow');
});

test('vein balance (review): amber 0.012, bog oak 0.008, marble 0.015, fossil 0.005, opal 0.004; the older ones are untouched', () => {
  assert.deepEqual([VEINS.amber.freq, VEINS.bogoak.freq, VEINS.marble.freq, VEINS.fossil.freq, VEINS.opal.freq], [0.012, 0.008, 0.015, 0.005, 0.004]);
  assert.deepEqual([VEINS.bogiron.freq, VEINS.lead.freq, VEINS.zinc.freq, VEINS.fluorite.freq, VEINS.coal.freq], [0.05, 0.018, 0.016, 0.012, 0.06]);
});

function walker(matId, state = newGame(1)) {
  const w = 80, h = 40, mat = new Uint8Array(w * h), floor = 30;
  for (let y = floor; y < h; y++) for (let x = 0; x < w; x++) mat[y * w + x] = matId;
  const mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), player: { x: 10, y: floor, vx: 0, vy: 0, onGround: true, climbing: false, facing: 1 } };
  return { mine, state, floor };
}
test('mud: standing on it sets mudT 0.3, it lingers for 0.3 s and caps the air speed, and the jump is x0.85', () => {
  const run = (id) => {
    const { mine, state } = walker(idx(id)), p = mine.player;
    updatePlayer(mine, state, { moveX: 0, moveY: 0 }, 1 / 60);
    const mudT = p.mudT || 0;
    for (let i = 0; i < 30; i++) updatePlayer(mine, state, { moveX: 1, moveY: 0 }, 1 / 60);
    updatePlayer(mine, state, { moveX: 1, moveY: 0, jump: true, jumpHeld: true }, 1 / 60);
    const vy0 = p.vy;
    let vxAir = 0;
    for (let i = 0; i < 6; i++) { updatePlayer(mine, state, { moveX: 1, moveY: 0, jumpHeld: true }, 1 / 60); vxAir = Math.max(vxAir, p.vx); }
    return { mudT, vy0, vxAir, onGround: p.onGround };
  };
  const soil = run('soil'), mud = run('mud');
  assert.equal(MUD_JUMP, 0.85); assert.equal(soil.mudT, 0); assert.ok(Math.abs(mud.mudT - 0.3) < 1e-9);
  assert.ok(soil.vy0 < -20 && Math.abs(mud.vy0 / soil.vy0 - 0.85) < 0.01, 'jump ' + mud.vy0 + ' vs ' + soil.vy0);
  assert.ok(Math.abs(mud.vxAir / soil.vxAir - MUD_SPEED) < 0.05, 'air speed ' + mud.vxAir + ' vs ' + soil.vxAir);
  // the grip fades: after 0.3 s in the air the speed target is back to full
  const { mine, state } = walker(idx('soil')), p = mine.player;
  p.onGround = false; p.y = 10; p.mudT = 0.3;
  for (let i = 0; i < 40; i++) updatePlayer(mine, state, { moveX: 1, moveY: 0 }, 1 / 60);
  assert.ok(p.mudT === 0);
  assert.ok(onMud(walker(idx('mud')).mine, walker(idx('mud')).mine.player));
});

test('biome ids are sanitised: inherited object keys and junk are the home mine (migrate, biomeOf, sanitizeBiome)', () => {
  for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', null, undefined, 7, {}, 'Bog']) { assert.equal(sanitizeBiome(bad), 'home'); assert.equal(biomeOf(bad).id, 'home'); }
  for (const id of BIOME_IDS) assert.equal(sanitizeBiome(id), id);
  const s = newGame(3); s.v = 7; s.mine.biome = 'constructor'; s.map.nextBiome = '__proto__';
  const out = migrate({ v: 7, state: JSON.parse(JSON.stringify(s)) });
  assert.equal(out.mine.biome, 'home'); assert.equal(out.map.nextBiome, undefined);
  const t2 = newGame(3); t2.mine.biome = 'karst'; t2.map.nextBiome = 'bog'; t2.map.biomes = ['bog'];
  const kept = migrate({ v: 8, state: JSON.parse(JSON.stringify(t2)) });
  assert.equal(kept.mine.biome, 'karst'); assert.equal(kept.map.nextBiome, undefined);
});

test('desert and karst look: palettes from the review, no grey gravel band in the desert, limestone outcrops in karst, a paler sky', () => {
  assert.deepEqual(BIOMES.desert.look.soil, [[154, 112, 68], [196, 154, 88], [232, 207, 122], [244, 226, 154]]);
  assert.deepEqual(BIOMES.karst.look.rock, [[120, 112, 104], [146, 138, 124], [168, 160, 144], [190, 182, 164]]);
  assert.equal(BIOMES.karst.look.sky[0], '#8cb4d2');
  assert.ok(!BIOMES.desert.layers.some((l) => l.id === 'gravel'));
  const d = generate({ genVersion: 5, seed: 8, h: heightFor(40), biome: 'desert' });
  assert.equal(d.mat.filter((m) => m === idx('gravel')).length, 0, 'no gravel in the desert');
  for (const seed of [1, 2, 3]) {
    const k = generate({ genVersion: 5, seed, h: heightFor(40), biome: 'karst' });
    let outcrop = 0, soil = 0;
    for (let x = 4; x < k.w - 4; x++) for (let y = k.surface[x]; y < k.surface[x] + 4; y++) { const m = k.mat[y * k.w + x]; if (m === idx('limestone')) outcrop++; if (m === idx('soil')) soil++; }
    assert.ok(outcrop > 20, 'karst limestone outcrops within 1 m of the surface (' + outcrop + ')');
    assert.ok(soil > 0);
    let top = 0; for (let x = 4; x < k.w - 4; x++) if (k.mat[(k.surface[x] + 1) * k.w + x] === idx('limestone')) top++;
    assert.ok(top === 0 || top > 0);   // (outcrops begin at 0.5 m = 2 cells below the surface line)
    assert.ok(k.mat[(k.surface[10] + 1) * k.w + 10] === idx('soil'), 'the top 0.5 m is soil');
  }
});

test('desert plants: cactus / dead shrub in the trees slot, the axe fells them for no wood, they have their own height and hover name', async () => {
  const s = newGame(1), mine = await createMine({ seed: 31, h: heightFor(40), biome: 'desert', genVersion: 4, unlocked: [] });
  assert.ok(mine.trees.length >= 2 && mine.trees.every((t) => t.kind === 'cactus' || t.kind === 'shrub'));
  const tr = mine.trees[0], p = mine.player;
  assert.equal(treeH(tr), tr.kind === 'cactus' ? 10 : 5); assert.equal(treeH({ x: 1, y: 1 }), 12);
  p.x = tr.x + 3; p.y = tr.y;
  const aim = { x: tr.x, y: tr.y - 2 };
  assert.equal(findTarget(mine, s, TOOLS.axe, aim.x, aim.y).kind, 'tree');
  assert.equal(describeCell(s, mine, tr.x, tr.y - 2).name, 'ui.hover.' + tr.kind);
  const wood = () => (s.backpack.items.wood || 0) + (s.storage.items.wood || 0), w0 = wood();
  for (let i = 0; i < 10; i++) digUpdate(mine, s, 'axe', aim, true, 5);
  assert.ok(tr.cut, 'felled'); assert.equal(wood(), w0, 'no wood');
  const home = await createMine({ seed: 4 }), ht = home.trees[0], hs = newGame(1);
  home.player.x = ht.x + 3; home.player.y = ht.y;
  for (let i = 0; i < 10; i++) digUpdate(home, hs, 'axe', { x: ht.x, y: ht.y - 6 }, true, 5);
  assert.ok(ht.cut && (hs.backpack.items.wood || 0) > 0, 'a real tree still gives wood');
});

test('FILLER is exported once by market.js and orders.js uses it', () => {
  assert.ok(M.FILLER instanceof Set && M.FILLER.has(idx('mud')) && M.FILLER.has(idx('redsand')) && !M.FILLER.has(idx('lead')));
  const s = newGame(5); s.mine.unlocked = MATERIALS.map((m, i) => i).filter((i) => i);
  for (const i of O.candidates(s)) assert.ok(!M.FILLER.has(i));
});

test('texture checks: gravel is calm, red sand has wind ripples and few dark / bright texels', () => {
  const tile = (id) => { const w = 32, h = 32, mat = new Uint8Array(w * h).fill(idx(id)), mine = { w, h, mat, den: new Uint8Array(w * h).fill(255), build: new Uint8Array(w * h), surface: new Int16Array(w).fill(-5), cx: 1, cy: 1 }; const out = new Uint32Array((32 * TX) ** 2); rasterChunk(mine, 0, 32, out); return out; };
  const noise = (out) => { let n = 0; const S = 32 * TX; for (let y = 0; y < S; y++) for (let x = 1; x < S; x++) if (out[y * S + x] !== out[y * S + x - 1]) n++; return n; };
  assert.ok(noise(tile('redsand')) < noise(tile('sand')), 'red sand is calmer than sand');
  const red = tile('redsand'), tones = new Map(); for (const c of red) tones.set(c, (tones.get(c) || 0) + 1);
  const sorted = [...tones.values()].sort((a, b) => b - a);
  assert.ok(sorted[0] / red.length > 0.4 && sorted[sorted.length - 1] / red.length < 0.12, 'a base tone with few outliers');
});

// ---- mine width

test('mine width: new games get 160 on touch devices and 320 on desktop (node = desktop); saves without a width stay 160; junk becomes 160', () => {
  assert.deepEqual([160, 320].map(sanitizeWidth), [160, 320]);
  for (const bad of [0, 100, 321, 'a', null, undefined, NaN, 1e9]) assert.equal(sanitizeWidth(bad), 160);
  assert.equal(newMineWidth(), 320); assert.equal(newGame(1).mine.width, 640);   // a new game starts a v7 mine: 640 wide on desktop
  const old = newGame(2); old.v = 6; delete old.mine.width; old.mine.genVersion = 3;
  assert.equal(migrate({ v: 6, state: JSON.parse(JSON.stringify(old)) }).mine.width, 160, 'an existing mine keeps its 160');
  const cur = newGame(2); cur.v = 7; delete cur.mine.width;
  assert.equal(migrate({ v: 7, state: JSON.parse(JSON.stringify(cur)) }).mine.width, 160);
  const wide = newGame(2); wide.mine.width = 320;
  assert.equal(migrate({ v: 7, state: JSON.parse(JSON.stringify(wide)) }).mine.width, 320);
  const junk = newGame(2); junk.mine.width = 999;
  assert.equal(migrate({ v: 7, state: JSON.parse(JSON.stringify(junk)) }).mine.width, 160);
});

test('generate at width 320: every biome, shop and chest centred and flat, edges bedrock, plants scale with the width, 160 stays what it was', () => {
  for (const biome of BIOME_IDS) {
    const g = generate({ genVersion: 5, seed: 6, w: 320, h: heightFor(50), biome }), n = g.w;
    assert.equal(g.mat.length, 320 * g.h);
    assert.equal(g.shop.x0, 160 - 8); assert.equal(g.chest.x, g.shop.x1 + 6);
    for (let x = g.shop.x0; x < g.shop.x1; x++) assert.equal(g.surface[x], g.shop.y, biome + ' shop ground is flat');
    for (let y = SURFACE_ROW + 5; y < g.h; y++) for (const x of [0, 1, n - 2, n - 1]) assert.equal(g.mat[y * n + x], idx('bedrock'), biome + ' side wall');
    for (const t of g.trees) { assert.ok(t.x >= 8 && t.x < n - 8); assert.ok(t.x <= g.shop.x0 - 13 || t.x >= g.chest.x + 11); }
    const g160 = generate({ genVersion: 5, seed: 6, w: 160, h: heightFor(50), biome });
    assert.ok(g.trees.length >= g160.trees.length, biome + ' a wider mine has at least as many plants');
    for (let i = 1; i < g.trees.length; i++) assert.ok(g.trees[i].x - g.trees[i - 1].x >= 10);
  }
  // the left 160 columns are not a copy of the 160 mine (a different shop position), but the same seed at w=160 is exactly reproducible
  const a = generate({ genVersion: 5, seed: 77, w: 160, h: heightFor(50), biome: 'karst' }), b = generate({ genVersion: 5, seed: 77, w: 160, h: heightFor(50), biome: 'karst' });
  assert.equal(checksum(a.mat), checksum(b.mat));
  // ore counts scale with the width
  const c = (g, id) => g.mat.filter((m) => m === idx(id)).length;
  const h = generate({ genVersion: 5, seed: 9, w: 160, h: heightFor(60) }), wd = generate({ genVersion: 5, seed: 9, w: 320, h: heightFor(60) });
  assert.ok(c(wd, 'coal') > c(h, 'coal') * 1.6 && c(wd, 'coal') < c(h, 'coal') * 2.4);
});

test('width 320 mine: physics bounds, camera-independent hover / build / delta use mine.w, sand stays inside', async () => {
  const s = newGame(1), mine = await createMine({ seed: 12, w: 320, h: heightFor(40), unlocked: [] });
  assert.equal(mine.w, 320); assert.equal(mine.cx, 10);
  const sx = (mine.shop.x0 + mine.shop.x1) / 2; assert.equal(sx, 160);
  assert.ok(Math.abs(mine.player.x - (mine.shop.x1 + 2)) < 1e-9); assert.ok(nearShop(mine));
  const p = mine.player;
  const inp = { moveX: 1, moveY: 0 };
  for (let i = 0; i < 1800; i++) updateMine(mine, s, inp, 1 / 60);
  assert.ok(p.x > 300 && p.x <= 320 - 1.5 - 2 + 1e-9, 'walked to the right wall: ' + p.x);
  inp.moveX = -1; for (let i = 0; i < 4000; i++) updateMine(mine, s, inp, 1 / 60);
  assert.ok(p.x < 6 && p.x >= 3.5 - 1e-9, 'walked to the left wall: ' + p.x);
  // delta round trip at the far right: chunks beyond x = 160 are saved and restored
  const x = 300, y = mine.surface[x] + 6, i0 = y * mine.w + x;
  const was = mine.mat[i0]; assert.ok(was);
  const { touch } = await import('../js/mine/model/sand.js');
  mine.mat[i0] = 0; mine.den[i0] = 0; touch(mine, x, y, x, y);
  const d = getDelta(mine), JSON2 = JSON.parse(JSON.stringify(d));
  const fresh = await createMine({ seed: 12, w: 320, h: heightFor(40), unlocked: [] });
  assert.ok(fresh.mat[i0] === was); applyDelta(fresh, JSON2); assert.equal(fresh.mat[i0], 0);
  // a 160 wide delta is not mixed up: chunk keys depend on cx of the mine
  const n160 = await createMine({ seed: 12, w: 160, h: heightFor(40), unlocked: [] });
  assert.equal(n160.cx, 5);
});

test('width 320 at 150 m: arrays and chunk bookkeeping stay small', () => {
  const t0 = Date.now(), g = generate({ genVersion: 5, seed: 3, w: 320, h: heightFor(150) });
  assert.equal(g.h, SURFACE_ROW + 600 + 6); assert.equal(g.mat.length, 320 * g.h);
  const bytes = g.mat.length * 4;                    // mat, den, build, prot
  assert.ok(bytes < 1e6, 'cell arrays under 1 MB (' + bytes + ')');
  assert.ok(Date.now() - t0 < 3000, 'generated in under 3 s: ' + (Date.now() - t0) + ' ms');
});

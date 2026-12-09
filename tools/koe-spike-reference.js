// Tekninen koe: solukenttä + marching squares -reunat + jatkuva kaivu + valuva hiekka.
// Mittaa ruutuajan ja tarkistaa Web Workerin ja IndexedDB:n toimivuuden artefaktissa.
import { MATS, GRANULAR, generate, hash32 } from './gen.js';

const W = 512, H = 1400, CH = 32;
const SIZES = [3, 4, 5];
let CELL = 4;
const CX = Math.ceil(W / CH), CY = Math.ceil(H / CH);
const T = 128;
const SEED = 20261207;

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const ctx = canvas.getContext('2d', { alpha: false });
const tune = { rasterBudget: 3, digRate: 13, digRx: 7, digRy: 5, digPower: 140 };

let field = null;          // { mat, den, surface }
let dpr = Math.min(window.devicePixelRatio || 1, 3);
let chunkCv = [];          // per-chunk canvases
let rastered = new Uint8Array(CX * CY);
let dirty = new Uint8Array(CX * CY);
let queue = [];
let active = new Uint8Array(CX * CY);
let sleep = new Uint8Array(CX * CY);
let activeList = [];
let cam = { x: 0, y: 0 };
let dig = { x: W / 2, y: 30, t: 0, acc: 0 };
let pointer = null;
let info = { worker: 'odottaa…', genMs: 0, idb: 'odottaa…' };
let test = null;           // running measurement
let stats = { frames: [], sim: 0, sand: 0, raster: 0, draw: 0, n: 0, maxQueue: 0 };
let sandMoves = 0, step = 0;

// ---------- generation: module worker first, main thread as fallback ----------
function genInWorker() {
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); }
    catch (e) { reject(e); return; }
    const timer = setTimeout(() => { w.terminate(); reject(new Error('aikakatkaisu 8 s')); }, 8000);
    w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data); };
    w.onerror = (e) => { clearTimeout(timer); w.terminate(); reject(new Error(e.message || 'virhe')); };
    w.postMessage({ seed: SEED, w: W, h: H });
  });
}

async function boot() {
  try {
    const f = await genInWorker();
    field = f; info.genMs = f.ms; info.worker = `toimii (moduuli), generointi ${Math.round(f.ms)} ms`;
  } catch (e) {
    const t0 = performance.now();
    field = generate({ seed: SEED, w: W, h: H });
    info.genMs = performance.now() - t0;
    info.worker = `ei toiminut (${e.message}), pääsäie ${Math.round(info.genMs)} ms`;
  }
  dig.y = field.surface[W / 2] + 2;
  allocChunks();
  resize();
  centerCam();
  rasterVisibleNow();
  testIdb();
  requestAnimationFrame(frame);
}

// ---------- IndexedDB + CompressionStream ----------
async function testIdb() {
  try {
    const t0 = performance.now();
    const raw = new Uint8Array(W * H * 2);
    raw.set(field.mat, 0); raw.set(field.den, W * H);
    let blob = new Blob([raw]);
    let packed = 'ei pakkausta';
    if (typeof CompressionStream !== 'undefined') {
      blob = await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
      packed = 'deflate-raw';
    }
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('kaivoskoe', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('s');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    await new Promise((res, rej) => {
      const tx = db.transaction('s', 'readwrite'); tx.objectStore('s').put(blob, 'mine');
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    const back = await new Promise((res, rej) => {
      const r = db.transaction('s').objectStore('s').get('mine');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    db.close();
    const ms = Math.round(performance.now() - t0);
    const ok = back && back.size === blob.size;
    info.idb = ok ? `toimii, ${Math.round(blob.size / 1024)} kt (${packed}), ${ms} ms` : 'luku palautti eri koon';
  } catch (e) {
    info.idb = `ei toiminut (${e && e.message ? e.message : e})`;
  }
}

// ---------- chunks ----------
function makeCanvas(px) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(px, px);
  const c = document.createElement('canvas'); c.width = c.height = px; return c;
}
function allocChunks() {
  chunkCv = Array.from({ length: CX * CY }, () => makeCanvas(CH));
  rastered.fill(0); dirty.fill(0); queue = [];
}
function markDirtyRect(x0, y0, x1, y1) {
  const a = Math.max(0, Math.floor((x0 - 1) / CH)), b = Math.min(CX - 1, Math.floor((x1 + 1) / CH));
  const c = Math.max(0, Math.floor((y0 - 1) / CH)), d = Math.min(CY - 1, Math.floor((y1 + 1) / CH));
  for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) {
    const k = cy * CX + cx;
    if (rastered[k] && !dirty[k]) { dirty[k] = 1; queue.push(k); }
  }
}
function wake(x0, y0, x1, y1) {
  const a = Math.max(0, Math.floor(x0 / CH) - 1), b = Math.min(CX - 1, Math.floor(x1 / CH) + 1);
  const c = Math.max(0, Math.floor(y0 / CH) - 1), d = Math.min(CY - 1, Math.floor(y1 / CH) + 1);
  for (let cy = c; cy <= d; cy++) for (let cx = a; cx <= b; cx++) {
    const k = cy * CX + cx; sleep[k] = 0;
    if (!active[k]) { active[k] = 1; activeList.push(k); }
  }
}

// Falling-sand look: crisp square cells, speckled shades per material, dark outline where
// solid meets open space, dark speckled back wall in dug/cave areas, grass on the topsoil.
const RGB = MATS.map(m => m.color ? [1, 3, 5].map(i => parseInt(m.color.slice(i, i + 2), 16)) : [0, 0, 0]);
const mix = (c, k) => c.map(v => Math.max(0, Math.min(255, Math.round(v * k))));
const toward = (c, t, k) => c.map((v, i) => Math.round(v + (t[i] - v) * k));
const SHADES = RGB.map(c => [mix(c, 0.74), c, mix(c, 1.13), toward(c, [255, 255, 255], 0.38)]);
const OUTLINE = RGB.map(c => mix(c, 0.42));
const WALL = [[46, 34, 44], [38, 28, 37], [55, 41, 52]];
const GRASS = [[86, 176, 62], [64, 148, 50], [118, 200, 78]];
function shadeIdx(h, granular) {
  const r = (h >>> 8) & 255;
  if (r < 56) return 0; if (r < (granular ? 190 : 205)) return 1; if (r < (granular ? 230 : 243)) return 2; return 3;
}
function rasterChunk(k) {
  const cx = k % CX, cy = (k / CX) | 0;
  const x0 = cx * CH, y0 = cy * CH;
  const cv = chunkCv[k], c = cv.getContext('2d');
  const img = c.createImageData(CH, CH), d = img.data, mat = field.mat, den = field.den, surf = field.surface;
  for (let ly = 0; ly < CH; ly++) {
    const y = y0 + ly; if (y >= H) break;
    for (let lx = 0; lx < CH; lx++) {
      const x = x0 + lx; if (x >= W) break;
      const i = y * W + x, m = mat[i], o = (ly * CH + lx) * 4, h = hash32(7, x, y);
      let col;
      if (!m) {
        if (y <= surf[x]) continue;                 // open sky stays transparent
        col = WALL[h % 3];                          // back wall behind dug space
      } else {
        const open = (y > 0 && !mat[i - W]) || (x > 0 && !mat[i - 1]) || (x < W - 1 && !mat[i + 1]) || (y < H - 1 && !mat[i + W]);
        if (m === 1 && y <= surf[x] + 1 && (y === 0 || !mat[i - W] || y <= surf[x])) col = GRASS[h % 3];
        else if (open) col = OUTLINE[m];
        else col = SHADES[m][shadeIdx(h, GRANULAR[m])];
        if (den[i] < 200) col = mix(col, 0.55 + den[i] / 200 * 0.45);
      }
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  rastered[k] = 1; dirty[k] = 0;
}

// Pixel-art miner, drawn in cells (5 wide x 8 tall = 2 m). Original design.
const SPRITE = [
  '.YYY.',
  'YYLYY',
  '.SSS.',
  '.SES.',
  'BBBBB',
  'SBBBS',
  '.PPP.',
  '.D.D.',
];
const PAL = { Y: '#ffc53d', L: '#fff7c2', S: '#f2b48c', E: '#2b1d1a', B: '#2f6fd6', P: '#3b3550', D: '#5a3a2a' };
const PICK = ['..GGG', '...G.', '..H..', '.H...']; // pickaxe held to the right
const PALP = { G: '#c9ccd6', H: '#8a5a34' };
let hero = { x: W / 2, y: 0, face: 1, vy: 0 };

function visibleRange() {
  const vw = canvas.clientWidth / CELL, vh = canvas.clientHeight / CELL;
  return {
    a: Math.max(0, Math.floor(cam.x / CH)), b: Math.min(CX - 1, Math.floor((cam.x + vw) / CH)),
    c: Math.max(0, Math.floor(cam.y / CH)), d: Math.min(CY - 1, Math.floor((cam.y + vh) / CH)),
  };
}
function rasterVisibleNow() {
  const r = visibleRange();
  for (let cy = r.c; cy <= r.d; cy++) for (let cx = r.a; cx <= r.b; cx++) {
    const k = cy * CX + cx; if (!rastered[k] || dirty[k]) rasterChunk(k);
  }
  queue = queue.filter(k => dirty[k]);
}

// ---------- digging ----------
function hit(px, py) {
  const rx = tune.digRx, ry = tune.digRy;
  const x0 = Math.max(0, Math.floor(px - rx)), x1 = Math.min(W - 1, Math.ceil(px + rx));
  const y0 = Math.max(0, Math.floor(py - ry)), y1 = Math.min(H - 1, Math.ceil(py + ry));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = (x - px) / rx, dy = (y - py) / ry, q = dx * dx + dy * dy;
    if (q > 1) continue;
    const i = y * W + x, m = field.mat[i];
    if (!m || m === 9) continue;
    const nd = field.den[i] - tune.digPower * (1 - q * 0.6);
    if (nd <= 0) { field.mat[i] = 0; field.den[i] = 0; } else field.den[i] = nd;
  }
  markDirtyRect(x0, y0, x1, y1);
  wake(x0, y0 - 4, x1, y1);
}

function addSand(n) {
  const bw = 50, bh = Math.ceil(n / bw);
  const x0 = Math.round(Math.max(4, Math.min(W - bw - 4, dig.x - bw / 2)));
  const y0 = Math.max(2, Math.round(cam.y + 4));
  let put = 0;
  for (let y = y0; y < y0 + bh * 2 && put < n; y++) for (let x = x0; x < x0 + bw && put < n; x++) {
    const i = y * W + x; if (!field.mat[i]) { field.mat[i] = 3; field.den[i] = 255; put++; }
  }
  markDirtyRect(x0, y0, x0 + bw, y0 + bh * 2);
  wake(x0, y0, x0 + bw, y0 + bh * 2);
  return put;
}

// ---------- falling sand (only in active chunks) ----------
function sandStep() {
  const mat = field.mat, den = field.den, flip = step & 1;
  const next = [];
  for (const k of activeList) {
    const cx = k % CX, cy = (k / CX) | 0;
    const x0 = cx * CH, y0 = cy * CH, x1 = Math.min(W, x0 + CH), y1 = Math.min(H - 1, y0 + CH);
    let moved = 0;
    for (let y = y1 - 1; y >= y0; y--) {
      for (let s = 0; s < CH; s++) {
        const x = flip ? x0 + s : x1 - 1 - s;
        if (x >= x1) continue;
        const i = y * W + x, m = mat[i];
        if (!m || !GRANULAR[m]) continue;
        let j = i + W;
        if (mat[j]) {
          const dir = ((x + y + step) & 1) ? 1 : -1;
          if (x + dir > 0 && x + dir < W - 1 && !mat[j + dir] && !mat[i + dir]) j += dir;
          else if (x - dir > 0 && x - dir < W - 1 && !mat[j - dir] && !mat[i - dir]) j -= dir;
          else continue;
        }
        mat[j] = m; den[j] = den[i]; mat[i] = 0; den[i] = 0; moved++;
        const jx = j % W, jy = (j / W) | 0;
        markDirtyRect(Math.min(x, jx), y, Math.max(x, jx), jy);
        if (((jy / CH) | 0) !== cy || ((jx / CH) | 0) !== cx) wake(jx, jy, jx, jy);
      }
    }
    sandMoves += moved;
    if (moved) { sleep[k] = 0; next.push(k); }
    else if (++sleep[k] < 30) next.push(k);
    else active[k] = 0;
  }
  // chunks woken during this pass are already in activeList via push; dedupe
  const seen = new Set(next);
  for (const k of activeList) if (active[k] && !seen.has(k)) { seen.add(k); next.push(k); }
  activeList = next;
}

// ---------- loop ----------
function centerCam() {
  const vw = canvas.clientWidth / CELL, vh = canvas.clientHeight / CELL;
  const tx = dig.x - vw / 2, ty = dig.y - vh * 0.45;
  cam.x = Math.max(0, Math.min(W - vw, tx));
  cam.y = Math.max(0, Math.min(H - vh, ty));
}

function simStep(dt) {
  step++;
  const t0 = performance.now();
  const auto = !!test || $('auto').checked;
  if (auto) {
    dig.t += dt;
    dig.acc += dt * tune.digRate;
    while (dig.acc >= 1) {
      dig.acc -= 1;
      dig.x = W / 2 + Math.sin(dig.t * 0.6) * 140;
      dig.y = Math.min(H - 20, dig.y + 0.9);
      hit(dig.x, dig.y);
    }
  } else if (pointer) {
    dig.acc += dt * tune.digRate;
    while (dig.acc >= 1) { dig.acc -= 1; dig.x = pointer.x; dig.y = pointer.y; hit(pointer.x, pointer.y); }
  }
  const t1 = performance.now();
  sandStep();
  const t2 = performance.now();
  stats.sim += t1 - t0; stats.sand += t2 - t1;
}

let last = 0, acc = 0;
function frame(ts) {
  const dtMs = last ? Math.min(100, ts - last) : 16.7;
  last = ts;
  acc += dtMs;
  let steps = 0;
  while (acc >= 1000 / 60 && steps < 4) { simStep(1 / 60); acc -= 1000 / 60; steps++; }
  if (steps === 4) acc = 0;
  if (!pointer) centerCam();

  const t0 = performance.now();
  // raster: newly visible chunks immediately, dirty ones by budget (closest first)
  const r = visibleRange();
  for (let cy = r.c; cy <= r.d; cy++) for (let cx = r.a; cx <= r.b; cx++) {
    const k = cy * CX + cx; if (!rastered[k]) rasterChunk(k);
  }
  stats.maxQueue = Math.max(stats.maxQueue, queue.length);
  if (queue.length) {
    const mx = cam.x / CH, my = cam.y / CH;
    queue.sort((p, q) => {
      const dp = Math.abs((p % CX) - mx) + Math.abs(((p / CX) | 0) - my);
      const dq = Math.abs((q % CX) - mx) + Math.abs(((q / CX) | 0) - my);
      return dp - dq;
    });
    let n = 0;
    while (queue.length && n < tune.rasterBudget) { const k = queue.shift(); if (dirty[k]) { rasterChunk(k); n++; } }
  }
  const t1 = performance.now();
  draw(r);
  const t2 = performance.now();
  stats.raster += t1 - t0; stats.draw += t2 - t1; stats.n++;
  if (test) test.frames.push(dtMs);
  stats.frames.push(dtMs); if (stats.frames.length > 120) stats.frames.shift();
  if (test && ts - test.start >= test.dur) finishTest();
  if (stats.n % 15 === 0) hud();
  requestAnimationFrame(frame);
}

function solidAt(x, y) { x = Math.round(x); y = Math.round(y); return x < 0 || x >= W || y >= H || (y >= 0 && field.mat[y * W + x] && field.den[y * W + x] >= 128); }
function updateHero() {
  // stand just beside the dig point, fall onto solid ground, face the digging direction
  const tx = dig.x - 6 * hero.face;
  hero.face = dig.x >= hero.x ? 1 : -1;
  hero.x += (tx - hero.x) * 0.2;
  let fy = Math.max(hero.y, dig.y - 12);
  while (fy < H - 1 && !solidAt(hero.x, fy + 1) && !solidAt(hero.x - 2, fy + 1) && !solidAt(hero.x + 2, fy + 1)) fy++;
  hero.y = fy > dig.y + 6 ? dig.y + 6 : fy;
}
function drawGrid(rows, pal, ox, oy, s, flip) {
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < rows[r].length; c++) {
    const ch = rows[r][flip ? rows[r].length - 1 - c : c]; if (ch === '.') continue;
    ctx.fillStyle = pal[ch]; ctx.fillRect(ox + c * s, oy + r * s, s, s);
  }
}
function draw(r) {
  const cw = canvas.width, chh = canvas.height;
  const s = dpr * CELL;
  // snap the camera to whole device pixels so every cell edge is crisp
  const camX = Math.round(cam.x * s) / s, camY = Math.round(cam.y * s) / s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#6ec6ff'; ctx.fillRect(0, 0, cw, chh);
  for (let cy = r.c; cy <= r.d; cy++) for (let cx = r.a; cx <= r.b; cx++) {
    const k = cy * CX + cx;
    ctx.drawImage(chunkCv[k], Math.round((cx * CH - camX) * s), Math.round((cy * CH - camY) * s), CH * s, CH * s);
  }
  updateHero();
  const hx = Math.round((Math.round(hero.x) - 2 - camX) * s), hy = Math.round((Math.round(hero.y) - 7 - camY) * s);
  const flip = hero.face < 0;
  drawGrid(SPRITE, PAL, hx, hy, s, flip);
  drawGrid(PICK, PALP, hx + (flip ? -3 : 3) * s, hy + 3 * s, s, flip);
}

// ---------- HUD + test ----------
function pct(arr, p) { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * p))] || 0; }
function hud() {
  const f = stats.frames, avg = f.reduce((a, b) => a + b, 0) / Math.max(1, f.length);
  const n = Math.max(1, stats.n);
  $('fps').textContent = `${Math.round(1000 / avg)} fps`;
  $('detail').textContent =
    `ruutu ${avg.toFixed(1)} ms · kaivu ${(stats.sim / n).toFixed(2)} · hiekka ${(stats.sand / n).toFixed(2)} · ` +
    `piirto lohkoihin ${(stats.raster / n).toFixed(2)} · kokoaminen ${(stats.draw / n).toFixed(2)} ms\n` +
    `aktiivisia lohkoja ${activeList.length} · jono ${queue.length} · solu ${CELL} px · syvyys ${Math.round((dig.y - field.surface[Math.round(dig.x)] ) / 4)} m\n` +
    `Worker: ${info.worker}\nIndexedDB: ${info.idb}`;
  stats.sim = stats.sand = stats.raster = stats.draw = 0; stats.n = 0;
  if (test) $('run').textContent = `Mitataan… ${Math.ceil((test.dur - (performance.now() - test.start)) / 1000)} s`;
}

function startTest() {
  if (test) return;
  field = generate({ seed: SEED, w: W, h: H });
  dig = { x: W / 2, y: field.surface[W / 2] + 2, t: 0, acc: 0 };
  active.fill(0); activeList = []; sleep.fill(0); sandMoves = 0;
  allocChunks(); centerCam(); rasterVisibleNow();
  stats.maxQueue = 0;
  test = { start: performance.now(), dur: 60000, frames: [], sandAt: [5000, 25000, 45000] };
  const tick = () => {
    if (!test) return;
    const el = performance.now() - test.start;
    while (test.sandAt.length && el >= test.sandAt[0]) { test.sandAt.shift(); addSand(2000); }
    setTimeout(tick, 250);
  };
  tick();
}

function finishTest() {
  const f = test.frames; test = null;
  $('run').textContent = 'Aloita 60 s mittaus';
  const avgMs = f.reduce((a, b) => a + b, 0) / f.length;
  const avg = 1000 / avgMs, p99 = pct(f, 0.99), slow = f.filter(x => x > 20).length / f.length * 100;
  const verdict = avg >= 58 && p99 <= 25 ? 'Läpäisi: 60 fps pitää' : avg >= 50 ? 'Rajalla: optimointia tarvitaan' : 'Ei läpäissyt: harkitaan WebGL:ää';
  const txt = [
    `Tekninen koe – tulos`,
    `${verdict}`,
    `Keskimäärin ${avg.toFixed(1)} fps, hitain 1 % ${(1000 / p99).toFixed(0)} fps (${p99.toFixed(1)} ms)`,
    `Yli 20 ms ruutuja ${slow.toFixed(1)} %, ruutuja ${f.length}`,
    `Hiekan siirtoja ${sandMoves}, suurin likaisten lohkojen jono ${stats.maxQueue}`,
    `Solukoko ${CELL} px, tarkkuus ${dpr}×, näyttö ${canvas.clientWidth}×${canvas.clientHeight}`,
    `Worker: ${info.worker}`,
    `IndexedDB: ${info.idb}`,
    `Laite: ${navigator.userAgent}`,
  ].join('\n');
  $('result').textContent = txt;
  $('dlg').hidden = false;
}

function resize() {
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
}

// ---------- input ----------
function toCell(e) {
  const b = canvas.getBoundingClientRect();
  return { x: cam.x + (e.clientX - b.left) / CELL, y: cam.y + (e.clientY - b.top) / CELL };
}
canvas.addEventListener('pointerdown', (e) => { if (test) return; pointer = toCell(e); canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => { if (pointer) pointer = toCell(e); });
const up = () => { pointer = null; };
canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);

$('run').addEventListener('click', startTest);
$('sand').addEventListener('click', () => addSand(2000));
$('res').addEventListener('click', () => {
  CELL = SIZES[(SIZES.indexOf(CELL) + 1) % SIZES.length];
  $('res').textContent = `Solukoko ${CELL} px`;
  centerCam(); rasterVisibleNow();
});
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('result').textContent); $('copy').textContent = 'Kopioitu'; }
  catch { const r = document.createRange(); r.selectNodeContents($('result')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('copy').textContent = 'Valittu, kopioi itse'; }
});
$('close').addEventListener('click', () => { $('dlg').hidden = true; $('copy').textContent = 'Kopioi tulos'; });
new ResizeObserver(() => { if (field) { resize(); } }).observe(canvas);

$('res').textContent = `Solukoko ${CELL} px`;
window.__koe = { startTest, get test() { return test; }, info, tune };
boot().catch((e) => { $('detail').textContent = 'Käynnistysvirhe: ' + e.message; });

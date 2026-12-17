// Mine renderer: each cell is 4x4 texels (texels.js), cached per 32x32-cell chunk and drawn scaled with smoothing off.
// DOM is only touched inside createRenderer(); the module imports fine in node.
import { MATERIALS } from '../data/materials.js';
import { TOOLS } from '../data/tools.js';
import { hash32 } from '../../shared/rng.js';
import { tuning } from '../../shared/dev/tuning.js';
import { bus } from '../../shared/bus.js';
import { createParticles } from '../fx/particles.js';
import { CH } from '../model/sand.js';
import { rasterChunk, TX } from './texels.js';
import { t } from '../../shared/i18n.js';
import { heroFrames, TOOL_POSE, HOLD_TOOLS, HERO_PAL, HOLD_PAL, LIT_PAL, CHARGE, HOOK, bakeRows, bakeShaded, MUSEUM, MUSEUM_PAL, bakeTree, bakePlant, STATION, STATION_PAL } from './sprites.js';
import { ELEV } from '../model/elevator.js';
import { blastRadius } from '../model/blast.js';
import { SURFACE_ROW } from '../model/gen.js';
import { MUSEUM_W, museumSite } from '../model/museumSite.js';
import { treeH } from '../model/dig.js';
import { isSeen, chunkCells } from '../model/fog.js';
import { createChunkCache } from './chunkCache.js';
import { biomeOf } from '../data/biomes.js';
import { QUALITY_COLOR } from '../../map/data/quality.js';
import { chestTier } from '../../map/model/quality.js';
import { SCAN } from '../model/scanner.js';
import { drawGlints } from './glint.js';
import { beamLen } from '../../shop/data/upgrades.js';
import { localPlayer } from '../model/players.js';
import { playerCtx } from '../../shared/party.js';

const hex = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const mix = (c, k) => c.map(v => Math.max(0, Math.min(255, Math.round(v * k))));

const HUT = [
  '......RRRR......', '....RRRRRRRR....', '..RRRRRRRRRRRR..', '.RRRRRRRRRRRRRR.', 'RRRRRRRRRRRRRRRR',
  '.WWWWWWWWWWWWWW.', '.WGGWWDDDDWWGGW.', '.WGGWWDDDDWWGGW.', '.WWWWWDDDDWWWWW.', '.WWWWWDDDDWWWWW.',
];
const HUTP = { R: '#b8432f', W: '#c9a46a', G: '#8fd3ff', D: '#5a3a22' };
const CHEST = ['.DDDD.', 'DCCCCD', 'DCKKCD', 'DDDDDD'];
const CHESTP = { D: '#6b3f1d', C: '#9a5a2a', K: '#ffd35a' };
// treasure chest of the chamber (6 x 4 cells, the protected footprint): gold-banded wood with a teal rune stone; open = lid up over a heap of gold
const TCHEST = ['.DDDD.', 'BCCCCB', 'BCTTCB', 'DDDDDD'];
const TCHEST_OPEN = ['.YGGY.', 'DYGYGD', 'BCCCCB', 'DDDDDD'];
const TCHESTP = { D: '#3b2a18', C: '#7a4e24', B: '#c9a45a', T: '#3ce0c8', Y: '#ffe27a', G: '#d9a93a' };

// abandoned mine: the old headframe over the first shaft (11 cells wide, the 5-cell shaft runs between the legs) and the warning sign at the entrance
const HEADFRAME = [
  '....GGG....', '...HGWGH...', '...HBWBH...', '..HH.W.HH..', '..H..W..H..', '..HBBBBBH..', '.HH.....HH.', '.H.......H.', 'HH.......HH', 'H.........H',
];
const HEADFRAME_PAL = { H: '#6e5b49', B: '#54453a', G: '#8a93a6', W: '#c9ccd6' };
const SIGN = ['.BBBBB.', 'BXBBBXB', 'BBXBXBB', 'BBBXBBB', 'BBXBXBB', 'BXBBBXB', '.BBBBB.', '...P...', '...P...', '...P...'];
const SIGN_PAL = { B: '#8a6a44', X: '#c0453a', P: '#54453a' };

function makeCanvas(px) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(px, px);
  const c = document.createElement('canvas'); c.width = c.height = px; return c;
}

/**
 * createRenderer(canvas, mine) -> { draw(state, cam), resize(), invalidateAll(), worldToScreen(x,y), screenToWorld(x,y), destroy() }
 * draw(state, cam): cam is an object {x,y} (top-left, in cells; defaults to mine.cam) that is smoothly moved to follow the player.
 * Set cam.free = true to stop following. worldToScreen/screenToWorld use canvas-relative CSS px and the last drawn camera.
 */
export const ZOOMS = [50, 75, 100, 125, 150, 200];
/** CSS px per cell on screen: base cell size x zoom %. */
export function viewPx(settings, fallback = 4) {
  const base = (settings && settings.cellPx) || fallback, z = (settings && settings.zoom) || 100;
  return base * z / 100;
}
// Desktop render resolutions (width of the backing canvas). 'auto' = the screen's own pixel density (max 3).
export const RESOLUTIONS = { auto: 0, hd: 1280, fullhd: 1920, qhd: 2560, uhd: 3840 };
/** Device pixels per CSS pixel for a resolution setting and a canvas CSS width. */
export function renderScale(res, cssW, devDpr, lean = 0) {
  const target = RESOLUTIONS[res];
  if (!target || !cssW) return lean ? leanScale(Math.min(devDpr || 1, 3), lean) : Math.min(devDpr || 1, 3);
  return Math.max(0.5, Math.min(4, target / cssW));
}

/**
 * Desktop 'auto': the fewest backing pixels that still give the same picture. A cell is TX texels, so at dpr d a texel is d * cellPx / TX device px. When the
 * screen's dpr is a whole k times a smaller scale whose texel is still a whole number of px, the canvas is drawn at that scale and the browser blows it up
 * k times with image-rendering: pixelated: every texel stays as sharp, with k*k times fewer pixels to fill (a 4K / 200 % screen: 4x fewer).
 */
export function leanScale(dpr, cellPx) {
  for (let k = Math.floor(dpr); k >= 2; k--) {
    const r = dpr / k, tex = r * cellPx / TX;
    if (Math.abs(r - Math.round(r)) < 1e-6 && Math.abs(tex - Math.round(tex)) < 1e-6 && tex >= 1) return r;
  }
  return dpr;
}

export function createRenderer(canvas, mine) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const look = biomeOf(mine.biome).look;          // sky, edge ground and tree colours of the mine's biome
  canvas.style.imageRendering = 'pixelated';
  let dpr = Math.min((typeof devicePixelRatio !== 'undefined' && devicePixelRatio) || 1, 3);
  let chestOwned = false, cellPx = tuning.cellPx, reduced = false, last = 0, time = 0, flashT = 0, flashA = 0, flashCool = 0;
  const FLASH_S = 0.14, FLASH_ALPHA = 0.35, FLASH_GAP = 0.4;       // photosensitivity: dim flash, never two within 0.4 s
  const cams = { x: 0, y: 0 };                 // camera used for the last draw (without shake), for the helpers
  const cache = createChunkCache(mine.cx * mine.cy, () => makeCanvas(CH * TX));      // LRU: at most max(192, 1.3 x the chunks in view) canvases alive
  let have = new Uint8Array(mine.cx * mine.cy);
  const particles = createParticles();
  const shk = { x: 0, y: 0 };
  let img = null;

  const offs = [
    bus.on('dig', (e) => {
      if (e.hold) { particles.emitDig(e.x, e.y, e.mat, 2, reduced); return; }     // hold tools: a continuous stream of at most 2 particles per hit, no shake
      particles.emitDig(e.x, e.y, e.mat, 5 + (e.n | 0), reduced); const m = MATERIALS[e.mat]; if (m && m.cls !== 'soil') particles.shake(0.25, reduced);
    }),
    bus.on('bounce', (e) => { particles.emitSpark(e.x, e.y, e.hold ? 2 : 6, reduced); if (!e.hold) particles.shake(0.6, reduced); }),   // hold tools bounce ~8 times a second: sparks only
    bus.on('steam', (e) => particles.emitSteam(e.x, e.y, reduced)),
    bus.on('magma', (e) => particles.emitSpark(e.x, e.y, 6, reduced)),      // magma touch: a few sparks (fewer with reduced motion)
    bus.on('fuse', (e) => particles.emitSpark(e.x, e.y, 2, reduced)),
    bus.on('blast', (e) => {
      particles.emitBlast(e.x, e.y, e.r, reduced);
      if (reduced) return;                                                  // flash and shake are off with reduced motion
      const vw = canvas.clientWidth / cellPx, vh = canvas.clientHeight / cellPx, dx = e.x - (cams.x + vw / 2), dy = e.y - (cams.y + vh / 2);
      if (Math.abs(dx) > vw / 2 + e.r || Math.abs(dy) > vh / 2 + e.r) return;     // off-screen blast: no flash, no shake
      const k = Math.max(0.25, 1 - Math.hypot(dx, dy) / (Math.hypot(vw, vh) / 2 + e.r));   // weaker the farther from the screen centre
      particles.shake(1.6 * k, reduced);
      if (flashCool <= 0) { flashT = FLASH_S; flashA = FLASH_ALPHA * k; flashCool = FLASH_GAP; }
    }),
  ];

  // Decorative ground beyond the mine's side walls (wide screens): lit soil on top, darker granite below, 4 texels per cell.
  const edgeCv = [null, null];
  const EDGE_ROWS = 1024;                       // a deep mine's edge ground is one 1024-row canvas drawn repeatedly (a canvas of 4 * 4000+ px is too tall for iOS)
  let edgeH = 0;                                // rows the edge canvases were made for
  const edgeRows = () => Math.min(mine.h, EDGE_ROWS);
  function edge(side) {
    if (edgeH !== edgeRows()) { for (const c of edgeCv) if (c) { c.width = 0; c.height = 0; } edgeCv[0] = edgeCv[1] = null; edgeH = edgeRows(); }
    if (edgeCv[side]) return edgeCv[side];
    const { w, surface: surf } = mine, h = edgeRows(), sy = surf[side ? w - 1 : 0], W = CH * TX, H = h * TX;
    let cv;
    if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(W, H);
    else { cv = document.createElement('canvas'); cv.width = W; cv.height = H; }
    const c = cv.getContext('2d'), im = c.createImageData(W, H), d = im.data;
    const soil = look.soil, rock = look.rock;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const cy = y / TX; if (cy < sy + 1) continue;
      const hh = hash32(11 + side, x, y), o = (y * W + x) * 4, r = hh & 255;
      const dTop = y - (sy + 1) * TX;
      let col;
      if (dTop === 0) col = soil[3]; else if (dTop === 1) col = soil[2];
      else if (cy <= sy + 10) col = soil[r < 30 ? 0 : r > 230 ? 2 : 1];
      else col = mix(rock[r < 60 ? 0 : r > 215 ? 3 : r > 120 ? 2 : 1], Math.max(0.6, 1 - (cy - sy) / (h * 1.6)));
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
    }
    c.putImageData(im, 0, 0);
    return (edgeCv[side] = cv);
  }

  let sparks = new Array(mine.cx * mine.cy);
  let fogTile = new Array(mine.cx * mine.cy), fogSeen = new Uint32Array(mine.cx * mine.cy);   // fog alpha tile per chunk (16x16) and the mask version it shows (+1); they go with the chunk when the LRU recycles it
  let u32 = null;
  /** A mine deepened in place has more chunks now: grow the per-chunk tables. */
  function syncSize() {
    const n = mine.cx * mine.cy;
    if (have.length >= n) return;
    const h2 = new Uint8Array(n); h2.set(have); have = h2;
    const s2 = new Array(n); for (let i = 0; i < sparks.length; i++) s2[i] = sparks[i]; sparks = s2;
    cache.ensure(n);
    const f2 = new Array(n); for (let i = 0; i < fogTile.length; i++) f2[i] = fogTile[i]; fogTile = f2;
    const v2 = new Uint32Array(n); v2.set(fogSeen); fogSeen = v2;
  }
  function raster(k) {
    const got = cache.acquire(k);
    if (got.evicted >= 0) { have[got.evicted] = 0; sparks[got.evicted] = null; fogTile[got.evicted] = null; }   // evicted: raster and sparks go together, made again on demand
    const c = got.canvas.getContext('2d');
    if (!img) { img = c.createImageData(CH * TX, CH * TX); u32 = new Uint32Array(img.data.buffer); }
    sparks[k] = rasterChunk(mine, k, CH, u32);
    c.putImageData(img, 0, 0);
    have[k] = 1; mine.dirtyChunk[k] = 0;
  }

  // ---- baked sprites (first use)
  let art = null;
  function bake() {
    const f = heroFrames(), toolPal = HERO_PAL;
    const tool = (rows) => bakeRows(rows, toolPal);
    art = {
      hero: Object.fromEntries(Object.entries(f).map(([k, rows]) => [k, bakeRows(rows, HERO_PAL)])),
      tools: {
        pickaxe: { idle: tool(TOOL_POSE.pickaxe.idle.rows), windup: tool(TOOL_POSE.pickaxe.windup.rows), strike: tool(TOOL_POSE.pickaxe.strike.rows) },
        axe: { idle: tool(TOOL_POSE.axe.idle.rows), windup: tool(TOOL_POSE.axe.windup.rows), strike: tool(TOOL_POSE.axe.strike.rows) },
        wedge: { idle: tool(TOOL_POSE.wedge.idle.rows), windup: tool(TOOL_POSE.wedge.windup.rows), strike: tool(TOOL_POSE.wedge.strike.rows) },
        shovel: { idle: tool(TOOL_POSE.shovel.idle.rows), windup: tool(TOOL_POSE.shovel.windup.rows), strike: tool(TOOL_POSE.shovel.strike.rows) },
        ...Object.fromEntries(HOLD_TOOLS.map((id) => [id, { aim: bakeRows(TOOL_POSE[id].aim.rows, HOLD_PAL), down: bakeRows(TOOL_POSE[id].down.rows, HOLD_PAL), up: bakeRows(TOOL_POSE[id].up.rows, HOLD_PAL) }])),
      },
      dynamite: { idle: bakeRows(TOOL_POSE.dynamite.idle.rows, HOLD_PAL) },
      charge: bakeRows(CHARGE, HOLD_PAL), chargeLit: bakeRows(CHARGE, { ...HOLD_PAL, ...LIT_PAL }),
      glove: bakeRows(TOOL_POSE.glove, HERO_PAL), hook: bakeRows(HOOK, HOLD_PAL),
      station: bakeShaded(STATION, STATION_PAL, 7), hut: bakeShaded(HUT, HUTP, 3), museum: bakeShaded(MUSEUM, MUSEUM_PAL, 5), chest: bakeShaded(CHEST, CHESTP, 4), tchest: bakeShaded(TCHEST, TCHESTP, 9), tchestOpen: bakeShaded(TCHEST_OPEN, TCHESTP, 9), headframe: bakeShaded(HEADFRAME, HEADFRAME_PAL, 5), sign: bakeShaded(SIGN, SIGN_PAL, 6),
      trees: [],
    };
  }
  /** Draw a baked texel canvas with its top-left at world cell (wx, wy) + texel offset (ox, oy). */
  function blitT(cv, wx, wy, ox, oy, camX, camY, s) {
    const t = s / TX, X = Math.round((wx - camX) * s + ox * t), Y = Math.round((wy - camY) * s + oy * t);
    ctx.drawImage(cv, X, Y, Math.round(cv.width * t), Math.round(cv.height * t));
  }


  // Museum: render-only, on wooden posts down to the ground (the terrain is never touched, old mines stay identical)
  function drawMuseum(camX, camY, s, vw) {
    const site = mine.museumSite || (mine.museumSite = museumSite(mine));
    if (site.x1 < camX - 2 || site.x0 > camX + vw + 2) return;
    const base = site.y;                                    // the sprite's bottom edge: the highest ground under it
    for (const px of site.posts) {                          // post from the floor to the first solid cell below
      let y = base; while (y < mine.h - 1 && y < site.low + 2 && !mine.mat[y * mine.w + px]) y++;
      const l = Math.round((px - camX) * s), t = Math.round((base - camY) * s), b = Math.round((y + 1 - camY) * s);
      ctx.fillStyle = '#4a3020'; ctx.fillRect(l, t, Math.round(s), b - t);
      ctx.fillStyle = '#7a5434'; ctx.fillRect(l, t, Math.max(1, Math.round(s * 0.6)), b - t);
    }
    ctx.fillStyle = '#4a3020'; ctx.fillRect(Math.round((site.x0 + 1 - camX) * s), Math.round((base - camY) * s), Math.round((MUSEUM_W - 2) * s), Math.max(1, Math.round(s * 0.5)));   // beam under the steps
    blitT(art.museum, site.x0, base - MUSEUM.length, -1, -1, camX, camY, s);
  }
  // Elevator: the winch frame on the ground above the shaft, the cable from its wheel to the cabin's roof, and the cabin (a cage with a floor) at its floor y.
  // The rails are cells in the build layer (texels.js). Everything is drawn from the sim state; the lamp is steady (nothing flashes, so reduced motion needs no variant).
  function drawStation(el, camX, camY, s, ghost) {
    const T = s / TX, top = el.top, sy = top - STATION.length;
    if (ghost) ctx.globalAlpha = 0.45;
    for (const col of [el.x - 3, el.x + 3]) {                // the posts reach down to the ground where it lies lower than the station row
      const ground = Math.min(mine.h, mine.surface[col] === undefined ? top : mine.surface[col]);
      if (ground > top) {
        const l = Math.round((col - camX) * s) + Math.round(T), r = Math.round((col + 1 - camX) * s) - Math.round(T), t0 = Math.round((top - camY) * s), b0 = Math.round((ground - camY) * s);
        ctx.fillStyle = '#7e5232'; ctx.fillRect(l, t0, r - l, b0 - t0); ctx.fillStyle = '#a0703f'; ctx.fillRect(l, t0, Math.round(T), b0 - t0);
      }
    }
    blitT(art.station, el.x - 4, sy, -1, -1, camX, camY, s);
    if (ghost) ctx.globalAlpha = 1;
  }
  function drawCabin(el, camX, camY, s) {
    const T = s / TX, u = Math.max(1, Math.round(T));
    const L = Math.round((el.x - ELEV.half - camX) * s), R = Math.round((el.x + ELEV.half + 1 - camX) * s);
    const fT = Math.round((el.y - camY) * s), fB = Math.round((el.y + 1 - camY) * s), rT = Math.round((el.y - ELEV.cabH - camY) * s);
    const wheelY = Math.round((el.top - STATION.length + 2.5 - camY) * s), cx = Math.round((el.x + 0.5 - camX) * s);
    // cable: dark outline, a light and a shaded strand (from the winch wheel to the roof ring)
    if (wheelY < rT) {
      ctx.fillStyle = '#14101c'; ctx.fillRect(cx - 2 * u, wheelY, 4 * u, rT - wheelY);
      ctx.fillStyle = '#cdd3df'; ctx.fillRect(cx - u, wheelY, u, rT - wheelY); ctx.fillStyle = '#8a93a6'; ctx.fillRect(cx, wheelY, u, rT - wheelY);
    }
    // back panel (the cage is open, the rock shows through), then posts, mid rail, roof, lamp, floor
    ctx.fillStyle = 'rgba(20,16,36,0.38)'; ctx.fillRect(L, rT, R - L, fT - rT);
    for (const [px, hi] of [[L, true], [R - 2 * u, false]]) {
      ctx.fillStyle = '#14101c'; ctx.fillRect(px - (hi ? u : 0), rT, 3 * u, fT - rT);
      ctx.fillStyle = '#4a5164'; ctx.fillRect(px, rT, 2 * u, fT - rT);
      ctx.fillStyle = hi ? '#aab3c5' : '#6b7388'; ctx.fillRect(px, rT, u, fT - rT);
    }
    ctx.fillStyle = '#8a93a6'; ctx.fillRect(L + 2 * u, Math.round((el.y - 3.5 - camY) * s), R - L - 4 * u, u);
    ctx.fillStyle = '#4a5164'; ctx.fillRect(L + 2 * u, Math.round((el.y - 3.5 - camY) * s) + u, R - L - 4 * u, u);
    ctx.fillStyle = '#14101c'; ctx.fillRect(L - u, rT - u, R - L + 2 * u, 3 * u);
    ctx.fillStyle = '#c0432f'; ctx.fillRect(L - u, rT, R - L + 2 * u, 2 * u); ctx.fillStyle = '#ff7a5c'; ctx.fillRect(L - u, rT, R - L + 2 * u, u);
    ctx.fillStyle = '#14101c'; ctx.fillRect(cx - 2 * u, rT - 2 * u, 4 * u, 2 * u); ctx.fillStyle = '#aab3c5'; ctx.fillRect(cx - u, rT - 2 * u, 2 * u, 2 * u);   // ring
    ctx.fillStyle = '#ffe27a'; ctx.fillRect(cx - u, rT + 2 * u, 2 * u, 2 * u);                                                                   // lamp
    ctx.fillStyle = '#14101c'; ctx.fillRect(L - u, fT - u, R - L + 2 * u, fB - fT + 2 * u);                                                     // floor: outline, planks, hazard edge
    ctx.fillStyle = '#7e5232'; ctx.fillRect(L, fT, R - L, fB - fT);
    ctx.fillStyle = '#c08c52'; ctx.fillRect(L, fT, R - L, 2 * u);
    ctx.fillStyle = '#3a2220'; ctx.fillRect(L, fB - u, R - L, u);
    for (let k = 0, x = L; x < R; k++, x += 2 * u) { ctx.fillStyle = k & 1 ? '#14101c' : '#f2c230'; ctx.fillRect(x, fB - 2 * u, Math.min(2 * u, R - x), u); }
  }
  /** A chest's quality frame (chunk 7): a 2-px outline round the chest footprint in the tier colour (dark under-stroke) and one pip per tier above it (shape and count, not colour alone). */
  function drawChestFrame(r, tier, camX, camY, s) {
    const col = QUALITY_COLOR[tier] || '#fff', x = Math.round((r.x0 - 1 - camX) * s), y = Math.round((r.y0 - 1 - camY) * s), w = Math.round((r.x1 - r.x0 + 2) * s), h = Math.round((r.y1 - r.y0 + 2) * s);
    ctx.save(); ctx.lineWidth = 4; ctx.strokeStyle = '#000'; ctx.strokeRect(x, y, w, h); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.strokeRect(x, y, w, h);
    const rad = Math.max(2, Math.round(s * 0.7)), gap = rad * 2.6;
    for (let i = 0; i < tier; i++) { const px = x + w / 2 + (i - (tier - 1) / 2) * gap, py = y - rad * 2; ctx.beginPath(); ctx.arc(px, py, rad + 1, 0, 6.3); ctx.fillStyle = '#000'; ctx.fill(); ctx.beginPath(); ctx.arc(px, py, rad, 0, 6.3); ctx.fillStyle = col; ctx.fill(); }
    ctx.restore();
  }
  /** The elevator chest: a small (2.4 x 1.6 cells) wooden chest with an iron band on the cabin floor's left corner. */
  function drawCabinChest(el, camX, camY, s) {
    const u = Math.max(1, Math.round(s / TX)), x = Math.round((el.x - ELEV.half + 0.4 - camX) * s), b = Math.round((el.y - camY) * s), w = Math.round(2.4 * s), h = Math.round(1.6 * s), y = b - h;
    ctx.fillStyle = '#14101c'; ctx.fillRect(x - u, y - u, w + 2 * u, h + u);
    ctx.fillStyle = '#7e5232'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#c08c52'; ctx.fillRect(x, y, w, Math.round(h * 0.4));
    ctx.fillStyle = '#4a5164'; ctx.fillRect(x, y + Math.round(h * 0.4), w, u);
    ctx.fillStyle = '#aab3c5'; ctx.fillRect(x + Math.round(w / 2) - u, y + Math.round(h * 0.4) - u, 2 * u, 3 * u);
    ctx.fillStyle = '#3a2220'; ctx.fillRect(x, b - u, w, u);
  }
  function drawElevator(camX, camY, s, vw) {
    const el = mine.elevator;
    if (!el || el.x + 6 < camX || el.x - 6 > camX + vw) return;
    drawStation(el, camX, camY, s, false);
    drawCabin(el, camX, camY, s);
  }
  function drawTree(t, i, camX, camY, s) {
    if (!art.trees[i]) art.trees[i] = t.kind ? bakePlant(t.kind, hash32(17, t.x, i)) : bakeTree(hash32(17, t.x, i), look.leaf);
    const tr = art.trees[i];
    blitT(tr.cv, t.x, t.y, -tr.ox, -tr.oy, camX, camY, s);
  }
  function drawStump(t, camX, camY, s) {
    const T = s / TX, X = Math.round((t.x - camX) * s - 4 * T), Y = Math.round((t.y - camY) * s);
    const cols = t.kind ? ['#6aa84e', '#4f8a3c', '#4f8a3c', '#34602a'] : ['#a0703f', '#7e5232', '#7e5232', '#5c3826'];
    for (let c = 0; c < 8; c++) { ctx.fillStyle = cols[Math.min(3, c >> 1)]; ctx.fillRect(X + Math.round(c * T), Y - Math.round(6 * T), Math.ceil(T), Math.round(6 * T)); }
    ctx.fillStyle = t.kind ? '#8cc86a' : '#c08c52'; ctx.fillRect(X, Y - Math.round(7 * T), Math.round(8 * T), Math.ceil(T));
    ctx.fillStyle = '#1c1424'; ctx.fillRect(X - Math.ceil(T), Y - Math.round(8 * T), Math.round(10 * T), Math.ceil(T));
  }

  // ---- hero: pose from movement and digging; the tool is held in the right hand (behind the body when facing right)
  /** rt: where the player's tool timing lives (the mine itself for the active / local player, body.rt for another player, see model/players.js). */
  function drawHero(state, p, camX, camY, s, rt = mine) {
    const armUp = !!p.hook || p.hookFire > 0;                  // the hook arm is up: no tool in the hands
    const item = armUp ? null : state && state.player.hotbar[state.player.sel];
    const isCharge = item === 'dynamite';
    const isHold = HOLD_TOOLS.includes(item) || isCharge;      // the stick is held in front of the body like a hold tool
    const isTool = item === 'pickaxe' || item === 'shovel' || item === 'axe' || item === 'wedge';
    let pose = 'idle';
    if (isTool && p.swing > 0.09) pose = 'strike';
    else if (isTool && rt.lastUse && (rt.digCd || 0) < 0.14) pose = 'windup';
    let body = art.hero[pose === 'strike' ? 'strike' : pose === 'windup' ? 'windup' : 'idle'];
    if (pose === 'idle' && p.onGround && Math.abs(p.vx) > 1) {
      const f = reduced ? 0 : Math.floor(time / 0.11) & 3;
      body = f === 1 ? art.hero.walkA : f === 3 ? art.hero.walkB : art.hero.idle;
    }
    if (armUp) body = art.hero.windup;                          // the near arm is drawn separately, raised toward the rope
    const flip = p.facing < 0, wx = p.x - 2.5, wy = p.y - 8;
    const T = s / TX, X0 = Math.round((wx - camX) * s), Y0 = Math.round((wy - camY) * s);
    ctx.save();
    if (flip) { ctx.translate(X0 + Math.round(20 * T), Y0); ctx.scale(-1, 1); } else ctx.translate(X0, Y0);
    let tp = null, tcv = null;
    if (isTool) { tp = TOOL_POSE[item][pose]; tcv = art.tools[item][pose]; }
    else if (isCharge) { tp = TOOL_POSE.dynamite.idle; tcv = art.dynamite.idle; }
    else if (isHold) {                            // aim pose from the aim angle (+ = down); 1 texel shake every 2 frames while cutting (not with reduced motion)
      const ang = p.aimAng || 0, k = ang > 0.6 ? 'down' : ang < -0.6 ? 'up' : 'aim';
      tp = TOOL_POSE[item][k]; tcv = art.tools[item][k];
      if (p.holding && !p.jam && !reduced) {      // jitter from the sim clock (playMs), not the frame count: same shake at every frame rate
        const j = (Math.floor(((state.stats && state.stats.playMs) || 0) / 33) & 1) ? 1 : -1, dx = k === 'aim' ? 0 : j, dy = k === 'aim' ? j : 0;
        tp = { ...tp, x: tp.x + dx, y: tp.y + dy, glove: tp.glove && { x: tp.glove.x + dx, y: tp.glove.y + dy } };
      }
    }
    const drawTool = () => { if (tp) ctx.drawImage(tcv, Math.round(tp.x * T), Math.round(tp.y * T), Math.round(tcv.width * T), Math.round(tcv.height * T)); };
    if (!flip && !isHold) drawTool();            // right hand is the far hand when facing right
    ctx.drawImage(body, 0, 0, Math.round(20 * T), Math.round(32 * T));
    if (flip || isHold) drawTool();              // mirrored: right hand is the near hand; hold tools are always in front of the body
    if (tp && tp.glove) ctx.drawImage(art.glove, Math.round(tp.glove.x * T), Math.round(tp.glove.y * T), Math.round(4 * T), Math.round(4 * T));
    ctx.restore();
    if (armUp) drawHookArm(p, camX, camY, s);
    drawEnergy(state, p, camX, camY, s);
  }

  // (q.look: a multiplayer guest's stand-in { player: { hotbar, sel }, stats } for a body whose per-player state it does not hold, js/net/guest.js)
  // Other players (multiplayer placeholder): a coloured tag with the player's name (body.name, else its id) over the head, and a tint bar at the feet.
  const TAG_COL = ['#ffd75e', '#6ee0ff', '#ff8ad0', '#9dff7a'];
  function drawNameTags(local, camX, camY, s) {
    const fs = Math.max(9, Math.round(s * 2)); ctx.font = `bold ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    mine.players.forEach((q, i) => {
      if (q === local) return;
      const col = TAG_COL[i % TAG_COL.length], X = Math.round((q.x - camX) * s), Y = Math.round((q.y - 8 - camY) * s) - Math.round(1.5 * s);
      ctx.fillStyle = col; ctx.fillRect(Math.round((q.x - 1.5 - camX) * s), Math.round((q.y - camY) * s), Math.round(3 * s), Math.max(2, Math.round(s / 2)));
      const txt = String(q.name || q.id).slice(0, 16);
      ctx.lineWidth = Math.max(2, Math.round(fs / 5)); ctx.strokeStyle = '#1c1424'; ctx.strokeText(txt, X, Y);
      ctx.fillStyle = col; ctx.fillText(txt, X, Y);
    });
  }

  // Heat (drill) and air (jackhammer) bar above the head, only while not at rest: heat > 0, air < full. Jam: the bar flashes red.
  const HEAT_COL = (v) => (v < 0.5 ? '#7be08f' : v < 0.8 ? '#ffd75a' : '#ff5a4a');
  function drawEnergy(state, p, camX, camY, s) {
    const simMs = (state && state.stats && state.stats.playMs) || 0, blink = (Math.floor(simMs / 125) & 1) === 1;   // flash on the sim clock
    const empty = (p.air == null ? 1 : p.air) <= 0 || !!p.sputter;
    const heat = p.heat || 0, air = p.air == null ? 1 : p.air;
    const bars = [];
    if (heat > 0.01) bars.push({ v: heat, col: p.jam ? ((reduced || blink) ? '#ff3b30' : '#ffffff') : HEAT_COL(heat) });
    if (air < 0.995) bars.push({ v: air, col: air > 0.25 ? '#6ec6ff' : '#ff8a5a' });
    if (!bars.length) return;
    const bw = Math.round(10 * s), bh = Math.max(4, Math.round(s * 0.9)), o = Math.max(1, Math.round(s * 0.25));
    const X = Math.round((p.x - 5 - camX) * s), Y0 = Math.round((p.y - 8 - camY) * s) - Math.round(2.5 * s);
    bars.forEach((b, i) => {
      const Y = Y0 - i * (bh + 2 * o + 1);
      ctx.fillStyle = '#1c1424'; ctx.fillRect(X - o, Y - o, bw + 2 * o, bh + 2 * o);
      ctx.fillStyle = '#4a3a56'; ctx.fillRect(X, Y, bw, bh);
      ctx.fillStyle = b.col; ctx.fillRect(X, Y, Math.max(1, Math.round(bw * Math.min(1, b.v))), bh);
    });
    if (empty && air < 0.995) {                    // empty tank: tell the player how to get air back (small text over the air bar)
      const fs = Math.max(9, Math.round(s * 2.2)), Y = Y0 - (bars.length - 1) * (bh + 2 * o + 1) - o - 3, txt = t('mine.releaseToRefill');
      ctx.font = `bold ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const cx = X + bw / 2;
      ctx.lineWidth = Math.max(2, Math.round(fs / 5)); ctx.strokeStyle = '#1c1424'; ctx.strokeText(txt, cx, Y);
      ctx.fillStyle = '#ffe9c0'; ctx.fillText(txt, cx, Y);
    }
  }

  // ---- depth darkness + helmet lamp, sparkles and glow on silver / quartz / gold / garnet
  // Perf (0.43): the layer is rebuilt only when something it shows moved (camera row, lamp position in 1/8 dark px, reach, size); a still or sideways-scrolling
  // frame just draws it again. The 7 gradient stops are built only on a rebuild (they were 7 new strings and a new gradient every frame).
  let dark = null, dctx = null, darkKey = '';
  const ambAt = (depthM) => depthM <= 5 ? 1 : Math.max(0.32, 1 - 0.045 * (depthM - 5) / 10);
  function drawLight(p, camX, camY, s, vw, vh, reach = 28) {
    const viewDepth = (camY + vh - SURFACE_ROW) / 4;
    if (viewDepth <= 3) return;
    const DW = Math.max(8, Math.ceil(vw / 2)), DH = Math.max(8, Math.ceil(vh / 2));     // 1 px = 2 cells, smoothed when scaled
    if (!dark || dark.width !== DW || dark.height !== DH) {
      dark = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(DW, DH) : Object.assign(document.createElement('canvas'), { width: DW, height: DH });
      dctx = dark.getContext('2d'); darkKey = '';
    }
    const cy = Math.round(camY * 8) / 8;                                 // 1/8 cell: well under a device pixel at every zoom
    const lx = Math.round((p.x + p.facing * 3 - camX) * 4) / 8, ly = Math.round((p.y - 7 - camY) * 4) / 8;   // lamp centre in dark px (1/8 px steps)
    const LR = 34 * reach / 28;                     // Valokeila (chunk 10): the lit hole grows with the lamp's ray reach (34 cells at the base 28)
    const key = cy + '|' + vh + '|' + lx + '|' + ly + '|' + LR;
    if (key !== darkKey) {
      darkKey = key;
      dctx.globalCompositeOperation = 'source-over';
      dctx.clearRect(0, 0, DW, DH);
      const g = dctx.createLinearGradient(0, 0, 0, DH);
      for (let k = 0; k <= 6; k++) {
        const wy = cy + vh * k / 6, dm = (wy - SURFACE_ROW) / 4;
        const a = dm <= 0 ? 0 : 1 - ambAt(dm), cool = Math.min(0.3, 0.02 * Math.max(0, dm) / 10);
        g.addColorStop(k / 6, `rgba(${Math.round(10 + 20 * cool)},${Math.round(8 + 26 * cool)},${Math.round(20 + 36 * cool)},${(a + cool * 0.5).toFixed(3)})`);
      }
      dctx.fillStyle = g; dctx.fillRect(0, 0, DW, DH);
      // lamp: cut a soft hole in the darkness, pushed a little in the facing direction
      const lg = dctx.createRadialGradient(lx, ly, 0, lx, ly, LR / 2);
      lg.addColorStop(0, 'rgba(0,0,0,1)'); lg.addColorStop(14 / 34, 'rgba(0,0,0,0.92)'); lg.addColorStop(1, 'rgba(0,0,0,0)');
      dctx.globalCompositeOperation = 'destination-out';
      dctx.fillStyle = lg; dctx.fillRect(0, 0, DW, DH);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(dark, 0, 0, DW, DH, 0, 0, DW * 2 * s, DH * 2 * s);
    ctx.imageSmoothingEnabled = false;
    // warm lamp light where it is dark enough to notice
    const pd = (p.y - SURFACE_ROW) / 4;
    if (pd > 4) {
      const X = (p.x + p.facing * 3 - camX) * s, Y = (p.y - 7 - camY) * s, R = 14 * s;
      const wg = ctx.createRadialGradient(X, Y, 0, X, Y, R);
      wg.addColorStop(0, 'rgba(255,230,176,0.16)'); wg.addColorStop(1, 'rgba(255,230,176,0)');
      ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = wg; ctx.fillRect(X - R, Y - R, 2 * R, 2 * R);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  // ---- fog of reveal: after the terrain and the buildings, before the glows, the hero and the darkness. Unseen blocks are black; an 18x18 alpha tile per chunk (16x16 blocks, 1 block = 2 cells,
  // plus a 1-block apron copied from the neighbouring chunks, outside the mask = the nearest edge block) is drawn scaled with smoothing, which gives the soft 2-cell edge, also across chunk borders.
  // A tile is made again only when its chunk's mask or a neighbour's border row/column changed (f.ver). Chunks (and their 8 neighbours) with nothing seen are one rect, fully seen ones are skipped.
  let fogImg = null, fogU32 = null;
  const FOG_A = (255 << 24) >>> 0;
  function fogTileOf(f, k) {
    let cv = fogTile[k];
    if (!cv) { cv = fogTile[k] = makeCanvas(18); fogSeen[k] = 0; }
    if (fogSeen[k] === f.ver[k] + 1) return cv;
    if (!fogImg) { fogImg = new ImageData(18, 18); fogU32 = new Uint32Array(fogImg.data.buffer); }
    const cx = k % f.cx, cy = (k / f.cx) | 0, fw = f.fw, fh = f.fh;
    for (let j = 0; j < 18; j++) {
      const by = Math.max(0, Math.min(fh - 1, cy * 16 + j - 1));
      for (let i = 0; i < 18; i++) { const bx = Math.max(0, Math.min(fw - 1, cx * 16 + i - 1)); fogU32[j * 18 + i] = f.m[by * fw + bx] ? 0 : FOG_A; }   // black, opaque where unseen
    }
    cv.getContext('2d').putImageData(fogImg, 0, 0);
    fogSeen[k] = f.ver[k] + 1;
    return cv;
  }
  // 1 = every chunk around k (itself and the 8 neighbours, the world's edge counts as the chunk itself) is fully seen, -1 = none has anything seen, 0 = mixed
  function fogAround(f, cx, cy) {
    let full = true, empty = true;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = Math.max(0, Math.min(f.cx - 1, cx + dx)), y = Math.max(0, Math.min(f.cy - 1, cy + dy)), k = y * f.cx + x, n = f.cnt[k];
      if (n < chunkCells(f, k)) full = false;
      if (n) empty = false;
      if (!full && !empty) return 0;
    }
    return full ? 1 : -1;
  }
  function drawFog(a, b, c0, d0, camX, camY, s) {
    const f = mine.fog; if (!f) return;
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = '#000';
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) {
      const k = cy * mine.cx + cx, st = fogAround(f, cx, cy);
      if (st > 0) continue;
      const l = Math.round((cx * CH - camX) * s), t = Math.round((cy * CH - camY) * s), wd = Math.round(((cx + 1) * CH - camX) * s) - l, ht = Math.round(((cy + 1) * CH - camY) * s) - t;
      if (st < 0) { ctx.fillRect(l, t, wd, ht); continue; }
      ctx.drawImage(fogTileOf(f, k), 1, 1, 16, 16, l, t, wd, ht);
    }
    ctx.imageSmoothingEnabled = false;
  }
  let glowCv = null;
  function glowSprite() {
    if (glowCv) return glowCv;
    glowCv = makeCanvas(32); const g = glowCv.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    return glowCv;
  }
  function drawSparkles(a, b, c0, d0, p, camX, camY, s) {
    const w = mine.w, mat = mine.mat, T = s / TX;
    let shown = 0;
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) {
      const list = sparks[cy * mine.cx + cx]; if (!list) continue;
      for (const i of list) {
        const m = mat[i]; if (!m) continue;
        const x = i % w, y = (i / w) | 0;
        if (!isSeen(mine, x, y)) continue;                 // no glints from unseen ore
        if (Math.abs(x - p.x) > 40 || Math.abs(y - p.y) > 40) continue;
        const sid = MATERIALS[m].id, silver = sid === 'silver' || sid === 'opal', warm = sid === 'gold' || sid === 'amber', red = sid === 'garnet', cool = sid === 'diamond' || sid === 'topaz' || sid === 'sapphire';
        const X = (x + 0.5 - camX) * s, Y = (y + 0.5 - camY) * s;
        // soft glow
        const ga = (sid === 'diamond' ? 0.4 : 0.22) + (reduced ? 0 : 0.06 * Math.sin(time * Math.PI + i));
        const R = 2.5 * s;
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = ga;
        ctx.drawImage(glowSprite(), X - R, Y - R, 2 * R, 2 * R);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        if (reduced || shown >= 6) continue;
        const period = 2.4 + (hash32(5, x, y) % 160) / 100, ph = ((time + (hash32(6, x, y) % 1000) / 250) % period);
        if (ph > (sid === 'diamond' ? 0.4 : 0.18)) continue;
        shown++;
        const sx = Math.round(X + ((hash32(8, x, y) & 3) - 1.5) * T), sy = Math.round(Y + (((hash32(8, x, y) >> 2) & 3) - 1.5) * T), t1 = Math.ceil(T);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(sx, sy, t1, t1);
        if (ph > 0.06 && ph < 0.12) {
          ctx.fillStyle = silver ? 'rgba(255,255,255,0.6)' : warm ? 'rgba(255,224,120,0.75)' : red ? 'rgba(255,140,150,0.7)' : cool ? 'rgba(160,232,255,0.8)' : 'rgba(217,200,255,0.75)';
          ctx.fillRect(sx - t1, sy, t1, t1); ctx.fillRect(sx + t1, sy, t1, t1); ctx.fillRect(sx, sy - t1, t1, t1); ctx.fillRect(sx, sy + t1, t1, t1);
        }
      }
    }
  }

  // Tool hit area under the aim: light tint = will be dug, red tint = too hard (whole area red + X when the hit bounces).
  // Outline on the area's border so it reads on light and dark ground alike.
  const inPrev = new Set();
  function drawAimPreview(pv, camX, camY, s) {
    if (!pv) return;
    if (pv.tree >= 0) {
      const t = mine.trees[pv.tree]; if (!t) return;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1, Math.round(s / 3));
      const th = t.kind ? treeH(t) : 14;
      ctx.strokeRect(Math.round((t.x - 4 - camX) * s), Math.round((t.y - th - camY) * s), Math.round(8 * s), Math.round(th * s));
      return;
    }
    if (!pv.cells.length) return;
    const w = mine.w; inPrev.clear();
    for (const c of pv.cells) inPrev.add(c.i);
    for (const c of pv.cells) {
      const x = c.i % w, y = (c.i / w) | 0;
      ctx.fillStyle = c.hard ? 'rgba(255,70,70,0.5)' : 'rgba(255,255,255,0.45)';
      const l = Math.round((x - camX) * s), tp = Math.round((y - camY) * s);
      ctx.fillRect(l, tp, Math.round((x + 1 - camX) * s) - l, Math.round((y + 1 - camY) * s) - tp);
    }
    const lw = Math.max(1, Math.round(s / 4));
    ctx.fillStyle = pv.bounce ? 'rgba(255,90,90,0.95)' : 'rgba(255,255,255,0.95)';
    for (const c of pv.cells) {
      const x = c.i % w, y = (c.i / w) | 0;
      const l = Math.round((x - camX) * s), tp = Math.round((y - camY) * s), r = Math.round((x + 1 - camX) * s), b = Math.round((y + 1 - camY) * s);
      if (!inPrev.has(c.i - w)) ctx.fillRect(l, tp, r - l, lw);
      if (!inPrev.has(c.i + w)) ctx.fillRect(l, b - lw, r - l, lw);
      if (x === 0 || !inPrev.has(c.i - 1)) ctx.fillRect(l, tp, lw, b - tp);
      if (x === w - 1 || !inPrev.has(c.i + 1)) ctx.fillRect(r - lw, tp, lw, b - tp);
    }
    if (pv.assist && !pv.bounce) {      // aim assist: a small diamond marker on the locked mineral cell
      const cx = (pv.cx + 0.5 - camX) * s, cy = (pv.cy + 0.5 - camY) * s, k = s * 1.3;
      ctx.lineWidth = Math.max(1, s / 3); ctx.strokeStyle = 'rgba(255,230,90,0.95)';
      ctx.beginPath(); ctx.moveTo(cx, cy - k); ctx.lineTo(cx + k, cy); ctx.lineTo(cx, cy + k); ctx.lineTo(cx - k, cy); ctx.closePath(); ctx.stroke();
    }
    if (pv.bounce) {          // X on the centre cell: "too hard" without relying on colour
      const cx = (pv.cx + 0.5 - camX) * s, cy = (pv.cy + 0.5 - camY) * s, k = s * 1.6;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, s / 2);
      ctx.beginPath(); ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k); ctx.moveTo(cx + k, cy - k); ctx.lineTo(cx - k, cy + k); ctx.stroke();
    }
    if (pv.wedge && pv.wedge.ok) {   // Kiila ja lekka: one pip per blow the split needs, filled for the blows already struck
      const need = pv.wedge.need, q = Math.max(2, Math.round(s * 0.9)), gap = Math.max(1, Math.round(s / 2)), x0 = Math.round((pv.cx + 0.5 - camX) * s - (need * q + (need - 1) * gap) / 2), y0 = Math.round((pv.cy - 1.6 - camY) * s);
      for (let j = 0; j < need; j++) {
        ctx.fillStyle = 'rgba(20,14,30,0.85)'; ctx.fillRect(x0 + j * (q + gap) - 1, y0 - 1, q + 2, q + 2);
        ctx.fillStyle = j < pv.wedge.n ? 'rgba(255,230,90,0.95)' : 'rgba(255,255,255,0.35)'; ctx.fillRect(x0 + j * (q + gap), y0, q, q);
      }
    }
  }

  function draw(state, cam = mine.cam) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60; last = now; time += dt;
    reduced = !!(state && state.settings && state.settings.reducedMotion);
    chestOwned = !!(state && state.player && state.player.elevator && state.player.elevator.chest === 1);
    cellPx = viewPx(state && state.settings, tuning.cellPx);
    if (lean && leanPx !== cellPx) resize();     // zoom / cell size changed: pick the lean scale again
    const s = dpr * cellPx, cw = canvas.width, chh = canvas.height;
    const vw = canvas.clientWidth / cellPx, vh = canvas.clientHeight / cellPx;
    const p = localPlayer(mine);                   // the camera follows the local player (mine.localIndex; the single player)

    // camera follow (smooth), clamped to the world
    if (!cam.free) {
      const tx = vw >= mine.w ? (mine.w - vw) / 2 : Math.max(0, Math.min(mine.w - vw, p.x - vw / 2));
      const ty = Math.max(0, Math.min(p.y - 5 - vh * 0.5, mine.h - vh));   // (a mine shorter than the view: its bottom edge sits at the screen's bottom, no void below)      // top: surface view as at start; deeper: player stays vertically centred
      if (mine.cam.snap || last === now && !cam.init) { cam.x = tx; cam.y = ty; cam.init = true; mine.cam.snap = false; }
      else { const k = 1 - Math.exp(-dt * 8); cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k; }
    }
    // snap to whole device pixels so every cell edge is crisp
    const snap = Number.isInteger(s / TX) ? TX : s;         // whole texels when a texel is whole device px, else device px
    cams.x = Math.round(cam.x * snap) / snap; cams.y = Math.round(cam.y * snap) / snap;
    const pl = mine.player;
    if (!reduced && mine.climLocal > 0 && (pl.heatE || 0) > 0.3 && particles.count < 40 && (time * 7 % 1) < dt * 7) particles.emitSpark(pl.x + (Math.random() - 0.5) * 8, pl.y - 4 + (Math.random() - 0.5) * 6, 1, false);   // hot zone: a rare ember spark near ember rock / magma (capped, off with reduced motion)
    particles.update(dt, reduced); flashCool = Math.max(0, flashCool - dt);
    particles.shakeOffset(shk);
    const camX = cams.x + Math.round(shk.x * snap) / snap, camY = cams.y + Math.round(shk.y * snap) / snap;
    if (!art) bake();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    // the sky shows only above the highest surface cell (sky cells are transparent in the chunks; everything below is opaque rock / back wall / edge ground)
    if (skyOf !== mine.surface) { skyOf = mine.surface; skyRow = 0; for (let i = 0; i < mine.surface.length; i++) skyRow = Math.max(skyRow, mine.surface[i]); }
    const skyH = Math.min(chh, Math.max(0, Math.ceil((skyRow + 2 - camY) * s)));
    if (skyH > 0) {                                  // (the gradient only when the sky shows: deep in the mine it was a wasted object per frame)
      const sg = ctx.createLinearGradient(0, Math.round((-camY) * s), 0, Math.round((SURFACE_ROW - camY) * s));
      sg.addColorStop(0, look.sky[0]); sg.addColorStop(1, look.sky[1]);
      ctx.fillStyle = sg; ctx.fillRect(0, 0, cw, skyH);
    }

    if (camY + vh > mine.h) {      // below the bedrock floor: fade to black
      const t = Math.round((mine.h - camY) * s), bg = ctx.createLinearGradient(0, t, 0, t + 12 * s);
      bg.addColorStop(0, '#241e2c'); bg.addColorStop(1, '#07050a');
      ctx.fillStyle = bg; ctx.fillRect(0, t, cw, chh - t);
    }
    if (camX < 0 || camX + vw > mine.w) {
      const top = Math.round((0 - camY) * s), hgt = Math.round((mine.h - camY) * s) - top, er = edgeRows();
      const strip = (side, l, wd) => {
        if (er >= mine.h) { ctx.drawImage(edge(side), l, top, wd, hgt); return; }
        // tall mine: the edge canvas covers the first `er` rows; below that only its rock part (from row s0 on) repeats, so no sky / soil band reappears
        const s0 = Math.min(er - 1, mine.surface[side ? mine.w - 1 : 0] + 11), rr = er - s0, cv = edge(side);
        const seg = (r0, src, rows) => { const t = Math.round((r0 - camY) * s), b = Math.round((r0 + rows - camY) * s); ctx.drawImage(cv, 0, src * TX, CH * TX, rows * TX, l, t, wd, b - t); };
        seg(0, 0, Math.min(er, mine.h));
        for (let r0 = er + Math.max(0, Math.floor((camY - er) / rr)) * rr; r0 < mine.h && r0 < camY + vh; r0 += rr) seg(r0, s0, Math.min(rr, mine.h - r0));
      };
      for (let tx = -CH; tx + CH > camX; tx -= CH) { const l = Math.round((tx - camX) * s); strip(0, l, Math.round((tx + CH - camX) * s) - l); }
      for (let tx = mine.w; tx < camX + vw; tx += CH) { const l = Math.round((tx - camX) * s); strip(1, l, Math.round((tx + CH - camX) * s) - l); }
    }
    const a = Math.max(0, Math.floor(camX / CH)), b = Math.min(mine.cx - 1, Math.floor((camX + vw) / CH));
    const c0 = Math.max(0, Math.floor(camY / CH)), d0 = Math.min(mine.cy - 1, Math.floor((camY + vh) / CH));
    // raster within a time budget: missing chunks first (closest to the player first), then dirty ones
    cache.setVisible((b - a + 1) * (d0 - c0 + 1)); syncSize(); for (const k of cache.beginFrame()) { have[k] = 0; sparks[k] = null; fogTile[k] = null; }
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) cache.touch(cy * mine.cx + cx);   // everything in view is safe from eviction this frame
    const t0 = performance.now(), firstMs = 10, dirtyMs = 3;
    let budget = tuning.rasterBudget;
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) {
      const k = cy * mine.cx + cx;
      if (!have[k] && (performance.now() - t0 < firstMs || Math.abs(cx * CH + CH / 2 - p.x) < CH && Math.abs(cy * CH + CH / 2 - p.y) < CH)) raster(k);
    }
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) {
      const k = cy * mine.cx + cx;
      if (have[k] && mine.dirtyChunk[k] && budget > 0 && performance.now() - t0 < dirtyMs) { raster(k); budget--; }
    }
    for (let cy = c0; cy <= d0; cy++) for (let cx = a; cx <= b; cx++) {
      const k = cy * mine.cx + cx;
      if (!have[k]) { ctx.fillStyle = '#1c1520'; ctx.fillRect(Math.round((cx * CH - camX) * s), Math.round((Math.max(cy * CH, SURFACE_ROW) - camY) * s), Math.ceil(CH * s), Math.ceil(CH * s)); continue; }
      const l = Math.round((cx * CH - camX) * s), t = Math.round((cy * CH - camY) * s);
      ctx.drawImage(cache.get(k), l, t, Math.round(((cx + 1) * CH - camX) * s) - l, Math.round(((cy + 1) * CH - camY) * s) - t);
    }

    if (mine.kind === 'abandoned') {                                // level scene: headframe, warning sign and the vault's chest instead of shop, storage chest, museum and trees
      const hf = mine.layout.headframe.x, en = mine.entrance;
      blitT(art.headframe, hf - 5, SURFACE_ROW - HEADFRAME.length, -1, -1, camX, camY, s);
      blitT(art.sign, Math.round(en.x) - 3, SURFACE_ROW - SIGN.length, -1, -1, camX, camY, s);
      const vc = mine.vault && mine.vault.chest;
      if (vc && vc.x1 > camX - 2 && vc.x0 < camX + vw + 2) {
        const opened = !!mine.vault.opened;
        blitT(opened ? art.tchestOpen : art.tchest, vc.x0, vc.y0, -1, -1, camX, camY, s);
        if (!opened && state.level && mine.vault.tier === undefined) { const info = state.level, d = Math.max(Math.abs(info.q), Math.abs(info.r), Math.abs(info.q + info.r)); mine.vault.tier = chestTier('vault', state.seed, d, info.q, info.r); }   // the vault's quality comes from its hex (pinned once on the mine)
        if (!opened && mine.vault.tier) drawChestFrame(vc, mine.vault.tier, camX, camY, s);
        if (!opened) { ctx.globalAlpha = reduced ? 0.25 : 0.18 + 0.14 * Math.sin(time * 3); ctx.fillStyle = '#3ce0c8'; ctx.fillRect(Math.round((vc.x0 + 2 - camX) * s), Math.round((vc.y0 + 1 - camY) * s), Math.round(2 * s), Math.round(s)); ctx.globalAlpha = 1; }
      }
    } else if (mine.kind === 'event') {                             // event level (chunk 11): the event shop's hut on the surface and the prize chest (tier frame, pulse) near the floor
      const sh = mine.shop;
      blitT(art.hut, sh.x0, sh.y - HUT.length, -1, -1, camX, camY, s);
      const vc = mine.vault && mine.vault.chest;
      if (vc && vc.x1 > camX - 2 && vc.x0 < camX + vw + 2) {
        const opened = !!mine.vault.opened;
        blitT(opened ? art.tchestOpen : art.tchest, vc.x0, vc.y0, -1, -1, camX, camY, s);
        if (!opened && mine.vault.tier) drawChestFrame(vc, mine.vault.tier, camX, camY, s);
        if (!opened) { ctx.globalAlpha = reduced ? 0.25 : 0.18 + 0.14 * Math.sin(time * 3); ctx.fillStyle = '#ffd75e'; ctx.fillRect(Math.round((vc.x0 + 2 - camX) * s), Math.round((vc.y0 + 1 - camY) * s), Math.round(2 * s), Math.round(s)); ctx.globalAlpha = 1; }
      }
    } else if (mine.kind === 'hoard') {                             // a mineral cache (chunk 11b): a bare start ledge, nothing on the surface
    } else {
    // surface props: museum (trees on its facade behind it), other trees, shop hut + sign, chest
    const msite = mine.museumSite || (mine.museumSite = museumSite(mine));   // trees on the facade (x in [x0-1, x1+1)) go BEHIND the building, the rest in front of it
    const onFacade = (t) => t.x >= msite.x0 - 1 && t.x < msite.x1 + 1;
    const drawTrees = (facade) => mine.trees.forEach((t, i) => { if (!t.gone && onFacade(t) === facade && t.x > camX - 8 && t.x < camX + vw + 8) { if (t.cut) drawStump(t, camX, camY, s); else drawTree(t, i, camX, camY, s); } });
    drawTrees(true);
    drawMuseum(camX, camY, s, vw);
    drawTrees(false);
    const sh = mine.shop;
    blitT(art.hut, sh.x0, sh.y - HUT.length, -1, -1, camX, camY, s);
    blitT(art.chest, mine.chest.x - 3, mine.chest.y - CHEST.length, -1, -1, camX, camY, s);
    const tr = mine.treasure;                                     // the chamber's treasure chest (render-only sprite on its protected footprint)
    if (tr && tr.chest.x1 > camX - 2 && tr.chest.x0 < camX + vw + 2) {
      const opened = !!(state.mine.chamber && state.mine.chamber.opened);
      blitT(opened ? art.tchestOpen : art.tchest, tr.chest.x0, tr.chest.y0, -1, -1, camX, camY, s);
      if (!opened && state.mine.chamber && state.mine.chamber.tier > 0) drawChestFrame(tr.chest, state.mine.chamber.tier, camX, camY, s);   // the chest's pinned quality: a frame in the tier colour and one pip per tier
      if (!opened) {                                              // a faint teal pulse over the rune stone, still when reduced motion is on
        ctx.globalAlpha = reduced ? 0.25 : 0.18 + 0.14 * Math.sin(time * 3); ctx.fillStyle = '#3ce0c8';
        ctx.fillRect(Math.round((tr.chest.x0 + 2 - camX) * s), Math.round((tr.chest.y0 + 1 - camY) * s), Math.round(2 * s), Math.round(s)); ctx.globalAlpha = 1;
      }
    }
    }

    drawFog(a, b, c0, d0, camX, camY, s);          // after the terrain and the trees / buildings, before the glows, shaft, hero and particles

    // beacon glow
    for (const bc of mine.beacons || []) {
      const pulse = reduced ? 0.7 : 0.6 + 0.4 * Math.sin(time * 3);
      ctx.globalAlpha = 0.22 * pulse; ctx.fillStyle = '#ffe27a';
      ctx.fillRect(Math.round((bc.x - 5 - camX) * s), Math.round((bc.y - 8 - camY) * s), Math.round(10 * s), Math.round(9 * s));
      ctx.globalAlpha = 1;
    }

    drawElevator(camX, camY, s, vw);
    const others = mine.players && mine.players.length > 1;
    if (others) for (const q of mine.players) if (q !== p) { drawHero(q.look || playerCtx(state, q.id).state, q, camX, camY, s, q.rt || {}); drawHookRope(q, camX, camY, s); }   // the other players behind the local one
    drawHero(state, p, camX, camY, s);
    if (chestOwned && mine.elevator) drawCabinChest(mine.elevator, camX, camY, s);   // in front of the hero: he stands in the middle of the cabin and would hide it
    particles.draw(ctx, camX, camY, s);
    if (mine.kind !== 'hoard') drawLight(p, camX, camY, s, vw, vh, beamLen(state));   // a mineral cache (chunk 11b) is fully lit
    drawCharges(state, camX, camY, s);              // after the darkness: a live charge and its warning ring must stay visible in the dark
    drawSparkles(a, b, c0, d0, p, camX, camY, s);
    if (mine.glint && mine.glint.length) drawGlints(ctx, mine.glint, { camX, camY, s, time, reduced, w: cw, h: chh });   // Kimallus: through the fog and the darkness
    drawAimPreview(mine.aimPreview, camX, camY, s);   // on top of the darkness so the aim always reads
    drawBuildGhost(mine.buildPreview, camX, camY, s);
    drawChargePreview(mine.chargePreview, camX, camY, s);
    drawThrowPreview(mine.throwPreview, camX, camY, s);
    drawHookFx(state, p, camX, camY, s);
    drawScan(state, p, camX, camY, s, vw, vh);
    if (others) drawNameTags(p, camX, camY, s);    // over the darkness: friends are always findable
    if (flashT > 0) { ctx.globalAlpha = flashA * flashT / FLASH_S; ctx.fillStyle = '#fff3d0'; ctx.fillRect(0, 0, cw, chh); ctx.globalAlpha = 1; flashT = Math.max(0, flashT - dt); }
  }

  // Placed charges: the 3x2-cell bundle blinks (faster as the fuse runs down, driven by the sim's tick count, not the wall clock), a spark flickers on the fuse,
  // and a ring shows the blast radius (it pulses in the last second).
  function ring(cx, cy, r, s, col, alpha) {
    ctx.strokeStyle = `rgba(${col},${alpha})`; ctx.lineWidth = Math.max(1, Math.round(s / 3));
    ctx.setLineDash([Math.max(2, s * 1.5), Math.max(2, s * 1.5)]);
    ctx.beginPath(); ctx.arc(cx, cy, r * s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  function drawCharges(state, camX, camY, s) {
    const list = mine.charges; if (!list || !list.length) return;
    const R = blastRadius(state), T = s / TX;
    for (const c of list) {
      const per = c.fuse > 120 ? 30 : c.fuse > 60 ? 15 : c.fuse > 20 ? 8 : 4, lit = (Math.floor(c.fuse / per) & 1) === 1, cv = lit ? art.chargeLit : art.charge;
      // pose: a flying stick tumbles around its position; a stuck one lies on its face (sprite "up" = the face normal, base on the hit point); a bare charge sits as before
      let mx, my, ang = 0;
      if (c.fly) { mx = c.fly.x; my = c.fly.y; ang = c.fly.age * 0.45 * Math.sign(c.fly.vx || 1); }
      else if (c.nx !== undefined && c.hx !== undefined) { mx = c.hx + c.nx; my = c.hy + c.ny; ang = Math.atan2(c.nx, -c.ny); }
      else { mx = c.x + 0.5; my = c.y; }
      const px = (mx - camX) * s, py = (my - camY) * s, wpx = Math.round(cv.width * T), hpx = Math.round(cv.height * T);
      ctx.save(); ctx.translate(Math.round(px), Math.round(py)); ctx.rotate(ang);
      ctx.drawImage(cv, -Math.round(wpx / 2), -Math.round(hpx / 2), wpx, hpx);
      const sx = Math.round(-wpx / 2 + 6 * T), sy = Math.round(-hpx / 2 - (c.fuse & 2 ? 1 : 0) * T);
      ctx.fillStyle = (c.fuse >> 1) & 1 ? '#fff6c0' : '#ffb030'; ctx.fillRect(sx, sy, Math.ceil(2 * T), Math.ceil(2 * T));
      ctx.restore();
      if (c.fly) continue;
      const urgent = c.fuse < 60 && (reduced || (c.fuse >> 2) & 1);
      ring((c.x + 0.5 - camX) * s, (c.y + 0.5 - camY) * s, R, s, urgent ? '255,90,70' : '255,200,90', urgent ? 0.8 : 0.4);
    }
  }
  // Throw preview while charging (B1): a dot every few ticks along the real flight path, a marker on the face it would stick to and the blast ring tinted by confinement
  // (warm = tight space, strong; cool = open space, weak) with a text hint; red = cannot throw (no sticks / three live).
  function drawThrowPreview(g, camX, camY, s) {
    if (!g) return;
    const n = g.pts.length / 2;
    for (let i = 0; i < n; i++) {
      const X = (g.pts[2 * i] - camX) * s, Y = (g.pts[2 * i + 1] - camY) * s, last = i === n - 1;
      const d = Math.max(3, Math.round(s * (last ? 0.9 : 0.6)));
      ctx.fillStyle = g.ok ? `rgba(28,20,36,0.55)` : 'rgba(28,20,36,0.55)'; ctx.fillRect(Math.round(X - d / 2) - 1, Math.round(Y - d / 2) - 1, d + 2, d + 2);
      ctx.fillStyle = g.ok ? `rgba(255,246,192,${last ? 1 : 0.55 + 0.4 * (1 - i / n)})` : 'rgba(255,95,95,0.9)';
      ctx.fillRect(Math.round(X - d / 2), Math.round(Y - d / 2), d, d);
    }
    const rg = g.ring; if (!rg) return;
    const kind = rg.kind || (rg.H >= 0.62 ? 'tight' : rg.H >= 0.345 ? 'tunnel' : 'open'), col = !g.ok ? '255,95,95' : kind === 'tight' ? '255,150,70' : kind === 'tunnel' ? '255,220,120' : '150,200,255';
    ring((rg.x + 0.5 - camX) * s, (rg.y + 0.5 - camY) * s, rg.r, s, col, 0.7);
    if (g.ok) {
      const txt = t(kind === 'tight' ? 'mine.throwTight' : kind === 'tunnel' ? 'mine.throwTunnel' : 'mine.throwOpen'), fs = Math.max(9, Math.round(s * 2.2)), X = (rg.x + 0.5 - camX) * s, Y = (rg.y - camY) * s - s * 2;
      ctx.font = `bold ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.lineWidth = Math.max(2, Math.round(fs / 5)); ctx.strokeStyle = '#1c1424'; ctx.strokeText(txt, X, Y); ctx.fillStyle = `rgb(${col})`; ctx.fillText(txt, X, Y);
    }
  }
  // Ghost while the kit is in hand: the radius ring around the spot a press would use (green = a charge can go there, red = no sticks / three already live).
  function drawChargePreview(g, camX, camY, s) {
    if (!g) return;
    const col = g.ok ? '160,255,180' : '255,95,95', T = s / TX;
    ring((g.x + 0.5 - camX) * s, (g.y + 0.5 - camY) * s, g.r, s, col, 0.7);
    ctx.fillStyle = `rgba(${col},0.55)`; ctx.fillRect(Math.round((g.x - 1 - camX) * s), Math.round((g.y - 1 - camY) * s), Math.round(3 * s), Math.round(2 * s));
  }

  // ---- grappling hook: raised arm, rope (1 px), head at the anchor, flick of a miss, aim ghost
  const handOf = (p) => {           // shoulder -> hand, 2.6 cells along the rope (or toward a missed shot / the facing)
    const sx = p.x + p.facing * 1.5, sy = p.y - 4.5;
    const tx = p.hook ? p.hook.ax : p.hookMiss ? p.hookMiss.x1 : sx + p.facing * 10, ty = p.hook ? p.hook.ay : p.hookMiss ? p.hookMiss.y1 : sy - 4;
    const d = Math.hypot(tx - sx, ty - sy) || 1;
    return { sx, sy, hx: sx + (tx - sx) / d * 2.6, hy: sy + (ty - sy) / d * 2.6 };
  };
  function drawHookArm(p, camX, camY, s) {
    const h = handOf(p), T = s / TX, X = (v) => (v - camX) * s, Y = (v) => (v - camY) * s;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#1c1424'; ctx.lineWidth = Math.max(2, Math.round(3 * T)); ctx.beginPath(); ctx.moveTo(X(h.sx), Y(h.sy)); ctx.lineTo(X(h.hx), Y(h.hy)); ctx.stroke();
    ctx.strokeStyle = '#e0503c'; ctx.lineWidth = Math.max(1, Math.round(1.6 * T)); ctx.beginPath(); ctx.moveTo(X(h.sx), Y(h.sy)); ctx.lineTo(X(h.hx), Y(h.hy)); ctx.stroke();
    ctx.drawImage(art.glove, Math.round(X(h.hx) - 2 * T), Math.round(Y(h.hy) - 2 * T), Math.round(4 * T), Math.round(4 * T));
  }
  function drawRope(x0, y0, x1, y1, slack, alpha, s, camX, camY) {
    const X = (v) => (v - camX) * s, Y = (v) => (v - camY) * s, w = Math.max(1, Math.round(dpr));          // the rope is a 1 px line
    ctx.globalAlpha = alpha; ctx.lineCap = 'round';
    for (const [col, lw] of [['rgba(28,20,36,0.55)', w * 3], ['#e8cf7a', w]]) {
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(X(x0), Y(y0));
      if (slack > 0.3) ctx.quadraticCurveTo(X((x0 + x1) / 2), Y((y0 + y1) / 2 + slack), X(x1), Y(y1)); else ctx.lineTo(X(x1), Y(y1));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function drawHookHead(x, y, ang, alpha, s, camX, camY) {
    const T = s / TX, cv = art.hook;
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(Math.round((x - camX) * s), Math.round((y - camY) * s)); ctx.rotate(ang);
    ctx.drawImage(cv, Math.round(-8 * T), Math.round(-6 * T), Math.round(12 * T), Math.round(12 * T));     // the tip (texel 11) lands on the anchor point, the ring trails behind
    ctx.restore();
  }
  function drawHookFx(state, p, camX, camY, s) {
    drawHookRope(p, camX, camY, s);
    const pv = mine.hookPreview;                           // aim ghost with the hook in hand: ring on the cell that would be caught, X where the rope falls short
    if (pv) {
      const cx = (pv.x - camX) * s, cy = (pv.y - camY) * s, k = Math.max(2, s * 0.9), pulse = reduced ? 1 : 0.8 + 0.2 * Math.sin(time * 8);
      ctx.lineWidth = Math.max(2, s / 3);
      if (pv.ok === null) { ctx.strokeStyle = 'rgba(28,20,36,0.8)'; ctx.beginPath(); ctx.arc(cx, cy, k * 1.5 * pulse, 0, 7); ctx.stroke(); ctx.strokeStyle = 'rgba(200,200,210,0.9)'; ctx.lineWidth = Math.max(1, s / 5); ctx.beginPath(); ctx.arc(cx, cy, k * 1.5 * pulse, 0, 7); ctx.stroke(); }   // unseen ground: neutral, tells nothing
      else if (pv.ok) { ctx.strokeStyle = 'rgba(28,20,36,0.8)'; ctx.beginPath(); ctx.arc(cx, cy, k * 1.5 * pulse, 0, 7); ctx.stroke(); ctx.strokeStyle = 'rgba(160,255,180,0.95)'; ctx.lineWidth = Math.max(1, s / 5); ctx.beginPath(); ctx.arc(cx, cy, k * 1.5 * pulse, 0, 7); ctx.stroke(); }
      else { ctx.strokeStyle = 'rgba(255,95,95,0.9)'; ctx.beginPath(); ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k); ctx.moveTo(cx + k, cy - k); ctx.lineTo(cx - k, cy + k); ctx.stroke(); }
    }
  }
  /** A body's rope (hooked) or the fading flick of a missed shot. */
  function drawHookRope(p, camX, camY, s) {
    const hk = p.hook, mis = p.hookMiss;
    if (hk) {
      const h = handOf(p), d = Math.hypot(hk.ax - h.hx, hk.ay - h.hy), slack = Math.max(0, hk.len - Math.hypot(p.x - hk.ax, p.y - 5 - hk.ay));
      drawRope(h.hx, h.hy, hk.ax, hk.ay, slack > 0.3 ? Math.min(8, Math.sqrt(slack * Math.max(d, 1)) * 0.6) : 0, 1, s, camX, camY);
      drawHookHead(hk.ax, hk.ay, Math.atan2(hk.ay - h.hy, hk.ax - h.hx), 1, s, camX, camY);
    } else if (mis) {
      const h = handOf(p), k = Math.max(0, mis.t) / (TOOLS.hook.hook.flick), e = 1 - k * k;          // a quick flick out, fading
      const x1 = h.hx + (mis.x1 - h.hx) * e, y1 = h.hy + (mis.y1 - h.hy) * e;
      drawRope(h.hx, h.hy, x1, y1, 0, 0.35 + 0.65 * k, s, camX, camY);
      drawHookHead(x1, y1, Math.atan2(mis.y1 - h.hy, mis.x1 - h.hx), 0.35 + 0.65 * k, s, camX, camY);
    }
  }

  // ---- scanner: pulsing outlines over the rock (shape + number + name, never colour alone), edge arrows for markers off screen, an expanding ping ring
  function drawScan(state, p, camX, camY, s, vw, vh) {
    const sc = mine.scan; if (!sc || !sc.markers.length) return;
    const W = canvas.width, H = canvas.height, fade = Math.min(1, sc.show / 0.6), fs = Math.round(Math.min(15, Math.max(11, cellPx * 2.2)) * dpr);
    ctx.save();
    if (!reduced && sc.age < 1.0) {                        // the ping itself: a ring that runs out to the range and fades
      const r = (sc.range || SCAN.range) * Math.min(1, sc.age / 0.9);
      ctx.strokeStyle = `rgba(150,255,210,${(0.7 * (1 - sc.age)).toFixed(3)})`; ctx.lineWidth = Math.max(2, s / 2);
      ctx.beginPath(); ctx.arc((sc.ox - camX) * s, (sc.oy - camY) * s, r * s, 0, 7); ctx.stroke();
    }
    ctx.font = `bold ${fs}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    const lh = fs * 1.25, placed = [];                       // labels already drawn: a new one that would overlap is pushed up / down until it is free
    const freeY = (txt, x, y) => {
      const w = ctx.measureText(txt).width;
      for (let k = 0; k < 8; k++) for (const sg of k ? [-1, 1] : [1]) {
        const yy = y + sg * k * lh;
        if (!placed.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - yy) < lh)) { placed.push({ x, y: yy, w }); return yy; }
      }
      placed.push({ x, y, w }); return y;
    };
    const outlineText = (txt, x, y) => { y = freeY(txt, x, y); ctx.lineWidth = Math.max(3, Math.round(fs / 4)); ctx.strokeStyle = '#1c1424'; ctx.strokeText(txt, x, y); ctx.fillStyle = '#ffffff'; ctx.fillText(txt, x, y); };
    for (const mk of sc.markers) {
      const mat = MATERIALS[mk.mat], name = mk.treasure ? t('mine.treasure.scan') : t('mat.' + mat.id), cx = (mk.x - camX) * s, cy = (mk.y - camY) * s;
      const pulse = reduced ? 1 : 1 + 0.12 * Math.sin(time * 6 + mk.rank);
      const m = fs * 1.2;
      if (cx < m || cy < m || cx > W - m || cy > H - m) {   // off screen: an arrow on the edge towards it, with the rank, name and distance
        const mx = W / 2, my = H / 2, ang = Math.atan2(cy - my, cx - mx), k = Math.min((W / 2 - m) / Math.max(1e-6, Math.abs(Math.cos(ang))), (H / 2 - m) / Math.max(1e-6, Math.abs(Math.sin(ang))));
        const ax = mx + Math.cos(ang) * k, ay = my + Math.sin(ang) * k, a = fs * 0.9;
        ctx.save(); ctx.translate(ax, ay); ctx.rotate(ang);
        ctx.fillStyle = mat.color; ctx.strokeStyle = '#1c1424'; ctx.lineWidth = Math.max(2, fs / 5);
        ctx.beginPath(); ctx.moveTo(a, 0); ctx.lineTo(-a * 0.6, -a * 0.8); ctx.lineTo(-a * 0.2, 0); ctx.lineTo(-a * 0.6, a * 0.8); ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
        const dm = Math.round(Math.hypot(mk.x - p.x, mk.y - (p.y - 5)) / 4), tx = Math.max(fs * 3, Math.min(W - fs * 3, ax - Math.cos(ang) * fs * 2.2)), ty = Math.max(fs * 1.5, Math.min(H - fs, ay - Math.sin(ang) * fs * 1.6 + fs * 0.35));
        outlineText(`${mk.rank} ${name} ${t('ui.scan.m', { n: dm })}`, tx, ty);
        continue;
      }
      const r = s * 2.1 * pulse;
      ctx.beginPath();
      if (mat.rarity === 'Legendary') { for (let k = 0; k < 8; k++) { const a = -Math.PI / 2 + k * Math.PI / 4, rr = (k & 1 ? 0.62 : 1.45) * r; if (k) ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); else ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } ctx.closePath(); }   // Legendary: 4-point star (shape cue, not only colour)
      else if (mat.cls === 'gem') { ctx.moveTo(cx, cy - r * 1.15); ctx.lineTo(cx + r * 1.15, cy); ctx.lineTo(cx, cy + r * 1.15); ctx.lineTo(cx - r * 1.15, cy); ctx.closePath(); }   // gems: diamond
      else if (mat.cls === 'ore') ctx.rect(cx - r, cy - r, 2 * r, 2 * r);                                                                                                 // ore: square
      else ctx.arc(cx, cy, r, 0, Math.PI * 2);                                                                                                                             // stone: circle
      ctx.globalAlpha = 0.28 * fade; ctx.fillStyle = mat.color; ctx.fill(); ctx.globalAlpha = fade;
      ctx.lineWidth = Math.max(3, s * 0.75); ctx.strokeStyle = '#1c1424'; ctx.stroke();
      ctx.lineWidth = Math.max(1.5, s * 0.3); ctx.strokeStyle = '#ffffff'; ctx.stroke();
      outlineText(`${mk.rank} ${name}`, cx, cy - r - fs * 0.35);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Ghost of the next build: the structure's shape, green-white when it can go there, red when it can't (or no materials).
  function drawBuildGhost(g, camX, camY, s) {
    if (!g) return;
    const px = (v, c) => Math.round((v - c) * s);
    const good = g.ok && g.afford;
    const col = good ? '140,255,170' : '255,95,95';
    if (g.kind === 'elevator' && !g.extend && (g.reason === 'hole' || g.reason === 'surface')) {   // red 5 x 8 outline of the hole that is needed, with a hint
      const x0 = g.cx - 2, y0 = g.top, lw = Math.max(1, Math.round(s / 4));
      ctx.fillStyle = 'rgba(255,95,95,0.14)'; ctx.fillRect(px(x0, camX), px(y0, camY), px(x0 + 5, camX) - px(x0, camX), px(y0 + 8, camY) - px(y0, camY));
      ctx.strokeStyle = 'rgba(255,95,95,0.95)'; ctx.lineWidth = lw; ctx.setLineDash([Math.max(2, s), Math.max(2, s)]);
      ctx.strokeRect(px(x0, camX) + lw / 2, px(y0, camY) + lw / 2, px(x0 + 5, camX) - px(x0, camX) - lw, px(y0 + 8, camY) - px(y0, camY) - lw);
      ctx.setLineDash([]);
      const fsz = Math.max(11, Math.round(s * 2.4)); ctx.font = `bold ${fsz}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const tx = px(g.cx + 0.5, camX), ty = px(y0, camY) - fsz * 0.5, txt = t('mine.elevatorHoleHint');
      ctx.lineWidth = Math.max(3, Math.round(fsz / 4)); ctx.strokeStyle = '#1c1424'; ctx.strokeText(txt, tx, ty); ctx.fillStyle = '#ffb0b0'; ctx.fillText(txt, tx, ty);
      return;
    }
    if (!g.ok) {                                   // nowhere to snap: X on the aimed cell
      const cx = (g.ax + 0.5 - camX) * s, cy = (g.ay + 0.5 - camY) * s, k = s * 1.2;
      ctx.strokeStyle = `rgba(${col},0.95)`; ctx.lineWidth = Math.max(2, s / 2);
      ctx.beginPath(); ctx.moveTo(cx - k, cy - k); ctx.lineTo(cx + k, cy + k); ctx.moveTo(cx + k, cy - k); ctx.lineTo(cx - k, cy + k); ctx.stroke();
      return;
    }
    const c = g.cells; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let n = 0; n < c.length; n += 2) { x0 = Math.min(x0, c[n]); x1 = Math.max(x1, c[n]); y0 = Math.min(y0, c[n + 1]); y1 = Math.max(y1, c[n + 1]); }
    const t = reduced ? 0.5 : 0.5 + 0.5 * Math.sin(performance.now() / 260);
    ctx.fillStyle = `rgba(${col},${0.16 + 0.08 * t})`;
    ctx.fillRect(px(x0, camX), px(y0, camY), px(x1 + 1, camX) - px(x0, camX), px(y1 + 1, camY) - px(y0, camY));
    ctx.fillStyle = `rgba(${col},${0.6 + 0.25 * t})`;
    const u = s / 4;                                // one texel
    for (let n = 0; n < c.length; n += 2) {
      const x = c[n], y = c[n + 1], l = px(x, camX), tp = px(y, camY), r = px(x + 1, camX), b = px(y + 1, camY);
      if (g.kind === 'ladder') { ctx.fillRect(l, tp, Math.max(1, Math.round(u)), b - tp); ctx.fillRect(r - Math.max(1, Math.round(u)), tp, Math.max(1, Math.round(u)), b - tp); ctx.fillRect(l, tp + Math.round(u), r - l, Math.max(1, Math.round(u))); }
      else if (g.kind === 'platform') ctx.fillRect(l, tp, r - l, Math.max(1, Math.round(2 * u)));
      else if (g.kind === 'rope') ctx.fillRect(l + Math.round(1.5 * u), tp, Math.max(1, Math.round(u)), b - tp);
    }
    if (g.kind === 'elevator' && !g.extend) drawStation({ x: g.cx, top: g.top }, camX, camY, s, true);   // where the winch frame will stand
    const lw = Math.max(1, Math.round(s / 4));         // outline of the whole footprint
    ctx.strokeStyle = `rgba(${col},0.95)`; ctx.lineWidth = lw;
    ctx.setLineDash([Math.max(2, s), Math.max(2, s)]);
    ctx.strokeRect(px(x0, camX) + lw / 2, px(y0, camY) + lw / 2, px(x1 + 1, camX) - px(x0, camX) - lw, px(y1 + 1, camY) - px(y0, camY) - lw);
    ctx.setLineDash([]);
  }

  let resolution = 'auto', lean = false, skyOf = null, skyRow = 0;
  let leanPx = 0;                               // desktop auto: the view px the lean scale was picked for (0 = full dpr, phones)
  function resize(res, opts) {
    if (res) resolution = res;
    if (opts && 'lean' in opts) lean = !!opts.lean;
    leanPx = lean ? cellPx : 0;
    dpr = renderScale(resolution, canvas.clientWidth, (typeof devicePixelRatio !== 'undefined' && devicePixelRatio) || 1, leanPx);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  }
  resize();

  return {
    draw, resize,
    invalidateAll() { have.fill(0); mine.dirtyChunk.fill(1); },
    chunkCanvases() { return cache.count; },
    worldToScreen(x, y) { return { x: (x - cams.x) * cellPx, y: (y - cams.y) * cellPx }; },
    screenToWorld(x, y) { return { x: cams.x + x / cellPx, y: cams.y + y / cellPx }; },
    destroy() {
      offs.forEach(f => f());
      for (const c of [...cache.clear(), ...edgeCv, dark, glowCv]) if (c) { c.width = 0; c.height = 0; }   // iOS frees canvas memory late
      art = null;
    },
  };
}

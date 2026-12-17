// Detailed sprites at 4 texels per cell: miner (20x32 texels = 5x8 cells), pickaxe/shovel (12x12), trees, hut, chest.
// Rows are text, 1 char = 1 texel. Baking to canvases happens on first use (DOM only inside bake*).
import { hash32 } from '../../shared/rng.js';

// Museum (16 x 12 cells, 1 char = 1 cell): slate pediment with a gold medallion, a stone frieze with the gold sign plate, four columns around a dark arched door, steps.
// It stands on posts (drawn by the renderer) because the ground under it is whatever the mine has.
export const MUSEUM = [
  '......BBBB......', '....BBBBBBBB....', '..BBBBBYYYYBBB..', '.BBBBBBYYYYBBBB.',
  'SSSSSYYYYYYSSSSS', '.CwCwwwDDwwwCwC.', '.CwCwwDDDDwwCwC.', '.CwCwwDDDDwwCwC.',
  '.CwCwwDDDDwwCwC.', '.CwCwwDDDDwwCwC.', 'SSSSSSSSSSSSSSSS', '.TTTTTTTTTTTTTT.',
];
export const MUSEUM_PAL = { B: '#5b6f94', Y: '#e8b83a', S: '#d9d2bf', C: '#f1ecdd', w: '#6e6a7a', D: '#3a2a3e', T: '#a79f8c' };
// Elevator station (winch frame), 9 cells wide x 10 tall, standing on the ground above the shaft (shaft columns are 2..6, posts at 1 and 7).
export const STATION = [
  '...HHH...',
  '..HGWGH..',
  '..HWYWH..',
  '..HGWGH..',
  '.HHHHHHH.',
  'RBBBBBBBR',
  '.PbBBBbP.',
  '.P.....P.',
  '.P.....P.',
  '.P.....P.',
];
export const STATION_PAL = { H: '#7a8499', G: '#4a5164', W: '#d4dae6', Y: '#f2c230', R: '#e0503c', B: '#a0703f', b: '#c08c52', P: '#7e5232' };
export const HERO_PAL = {
  K: '#1c1424', H: '#f5c542', h: '#c27b2a', L: '#fff6b0', l: '#ffe680', S: '#f4bf94', s: '#c98262', n: '#6b3e26',
  R: '#e0503c', r: '#9a2f3a', O: '#4a7fd6', o: '#2e4f99', G: '#8a5a36', g: '#5e3a26', T: '#5a3a28', Y: '#ffd75a',
  B: '#7a4a30', b: '#4a2c20', W: '#a8724a', w: '#6e4630', M: '#d8dde6', m: '#8a93a6', D: '#b8c0cc', X: '#3a3f52',
};
export const HERO_IDLE = [
  '......KKKKKKK.......', '....KKHHHHHHHKK.....', '...KHHHHHHHHHHHK....', '...KhHHHHHHHHHHLK...',
  '...KhhHHHHHHHHLLLK..', '..KKhhhhhhhhhhhllKK.', '...KKKKKKKKKKKKKKK..', '....KnnSSSSSSSSK....',
  '....KnsSSSSSSKSK....', '....KnsSSSSSSKSSK...', '....KnSsSSSSSSSSK...', '....KnsSSSSSSSSK....',
  '.....KssSSnnnSK.....', '......KKsSSSSK......', '.....KRRrKRRRRK.....', '....KRRrRRKRROOK....',
  '....KRrKRRRKoOOK....', '....KoKrRRRKoOOK....', '....KoKrRRrKoOOKKK..', '....KoKKsSKOoOOKGgK.',
  '....KooKsSKOoOOKGgK.', '....KooKGGgKoOOKKK..', '....KTTKGGgKYTTK....', '....KoooKKKoOOOK....',
  '....KoooOK.KoOOK....', '....KoooOK.KoOOK....', '....KoooOK.KoOOK....', '....KoooOK.KoOOK....',
  '....KbBBBK.KBBBK....', '...KbbBBBK.KBBBBBK..', '...KbbbbbK.KbbbbbK..', '...KKKKKKK.KKKKKKK..',
];
const LEGS_A = [
  '....KoooKKKoOOK.....', '...KoooK..KoOOK.....', '...KoooK...KoOOK....', '..KoooK....KoOOK....', '..KoooK.....KoOOK...',
  '..KbBBK.....KBBBBK..', '.KbbBBK.....KBBBBBK.', '.KbbbbK.....KbbbbbK.', '.KKKKKK.....KKKKKKK.',
];
const LEGS_B = [
  '....KoooKKoOOK......', '.....KoooKoOOK......', '.....KoooKoOOK......', '.....KoooKKOOK......', '......KooKOOK.......',
  '......KbBKBBK.......', '.....KbbBKBBBBK.....', '.....KbbbKbbbbK.....', '.....KKKKKKKKKK.....',
];
const STRIKE_BODY = [
  '.....KRRrKRRRRK.....', '....KRRrRRKRROOK....', '....KRRRrRRKoOOK....', '....KoKRRRrrKOOK....', '....KoKKRRRRsSSKK...',
  '....KoooKKKKsSGGgK..', '....KooKOoOOKKGGgK..', '....KooKOoOOK.KKK...', '....KTTKKYTTK.......',
];
export const PICKAXE = [
  '...KKKK.....', '..KDMMMKK...', '...KKmMMMK..', '.....KwmMMK.', '....KwWKmMK.', '...KwWK.KmMK',
  '..KwWK...KDK', '.KwWK.....K.', '.KwK........', 'KwWK........', 'KwK.........', 'KK..........',
];
export const SHOVEL = [
  '.....KKKK...', '....KwWWwK..', '....KK..KK..', '.....KwWK...', '.....KwWK...', '.....KwWK...',
  '....KmMMmK..', '...KmMDDMmK.', '...KmMDDMmK.', '...KmMDDMmK.', '....KmMMmK..', '......KK....',
];
export const AXE = [
  '......KKKK..', '.....KmMMMK.', '....KmMMMDDK', '...KwKMMMDK.', '...KwWKMDK..', '..KwWK.KK...',
  '..KwWK......', '.KwWK.......', '.KwK........', 'KwWK........', 'KwK.........', 'KK..........',
];
// Sledge (Kiila ja lekka, chunk 12): a short handle and a heavy square steel head, held like the axe; a steel wedge sits on the head's back.
export const SLEDGE = [
  '.....KKKKK..', '....KMMMMDK.', '...KKMMMMmK.', '..KwKmMMmmK.', '..KwWKKKKKK.', '..KwWK.KDK..',
  '.KwWK...K...', '.KwWK.......', '.KwK........', 'KwWK........', 'KwK.........', 'KK..........',
];
// Hold tools. Own palette: every part has its own dark outline (yellow drill body Q, steel bit X, orange jackhammer N, grips + glove K), a lit top edge
// (L / P / M) and a bright tip texel (B). The drill (12x12) points right and the jackhammer (8x16) points down; the other aim poses are rotations / flips.
export const HOLD_PAL = {
  K: '#1c1424', Q: '#7a4a12', Y: '#ffd75a', y: '#d9962a', L: '#fff2a8',          // drill body: outline, fill, shade, lit edge
  C: '#4a4f5e', c: '#6a7186',                                                       // chuck (dark grey)
  X: '#3a3f52', M: '#e4e9f2', m: '#8a93a6', B: '#ffffff',                           // steel bit / chisel: outline, lit, shade, tip texel
  N: '#7a3a04', O: '#ff8c1a', o: '#c25e08', P: '#ffc27a',                           // jackhammer body: outline, fill, shade, lit edge
  E: '#2a2a30', e: '#454550',                                                       // grips
  D: '#6a140c', R: '#e0503c', S: '#a8301f', T: '#ffb09a', F: '#e8cf7a', W: '#fff6c0', // dynamite: outline, red fill, shade, lit edge, twine / fuse, spark
};
// Dynamite. The stick in the hand (12x12, points right, fuse on top) and the placed charge (12x8 texels = 3x2 cells: three taped sticks, fuse in the middle).
export const DYNAMITE = [
  '...........Y', '..........F.', '..DDDDDDDF..', '.DTTTTTTTD..', '.DRRRRRRRD..', '.DRRFFFRRD..', '.DSSSSSSSD..', '..DDDDDDD...',
  '............', '............', '............', '............',
];
export const CHARGE = [
  '......Y.....', '......F.....', '.DDDDDDDDDD.', 'DTTTTTTTTTTD', 'DRRRFRRFRRRD', 'DSSSFSSFSSSD', '.DDDDDDDDDD.', '............',
];
/** Same charge when the blink is on: the reds go pale / white. */
export const LIT_PAL = { T: '#ffffff', R: '#ffd9c8', S: '#ff9a80', D: '#8a2418' };
export const DRILL = [
  '............', '.QQQQQQQ....', 'QLLLLLYQCC..', 'QYYYYYyQCCXX', 'QYYYYYyQCMMB', 'QyyyyyyQCmmX',
  '.QQQQQQQCCXX', '..QEEQ......', '..QEeQ......', '..QEeQ......', '..QQQQ......', '............',
];
export const JACKHAMMER = [
  '.KKKKKK.', 'KEeEEeEK', '.KKKKKK.', '..NNNN..', '.NPPOON.', '.NPOOoN.', '.NOOOoN.', '.NOOOoN.',
  '.NOOooN.', '.NNNNNN.', '..XCCX..', '..XMmX..', '..XMmX..', '..XMmX..', '..XmmX..', '...BB...',
];
// Grappling hook (12x12, prongs point right, the ring for the rope on the left): hotbar / shop icon and the head drawn at the anchor, turned along the rope.
export const HOOK = [
  '............', '.....KK.....', '....KMMK....', '.KKK.KMmK...', 'KFFFKKMmmK..', 'KF.FXMMmmmKB',
  'KFFFKKMmmK..', '.KKK.KMmK...', '....KMMK....', '.....KK.....', '............', '............',
];
const GLOVE = ['.KK.', 'KggK', 'KggK', '.KK.'];

const flipH = (rows) => rows.map(r => [...r].reverse().join(''));
const rotCW = (rows) => { const n = rows.length, w = rows[0].length, out = []; for (let x = 0; x < w; x++) { let s = ''; for (let y = n - 1; y >= 0; y--) s += rows[y][x]; out.push(s); } return out; };
const rotCCW = (rows) => { const n = rows.length, w = rows[0].length, out = []; for (let x = w - 1; x >= 0; x--) { let s = ''; for (let y = 0; y < n; y++) s += rows[y][x]; out.push(s); } return out; };

/** Body frames (rows) and tool placement per pose. Tool position = top-left texel in sprite space; behind = drawn before body when facing right. */
export function heroFrames() {
  const idle = HERO_IDLE;
  const shift = (legs) => ['....................', ...idle.slice(0, 22), ...legs].slice(0, 32);
  const walkA = shift(LEGS_A), walkB = shift(LEGS_B);
  const windup = idle.map((r, y) => (y >= 18 && y <= 21) ? r.slice(0, 15) + '.....' : r);
  const strike = [...idle.slice(0, 14), ...STRIKE_BODY, ...idle.slice(23)];
  return { idle, walkA, walkB, windup, strike };
}
export const TOOL_POSE = {
  pickaxe: {
    idle: { rows: PICKAXE, x: 17, y: 9 },
    windup: { rows: flipH(PICKAXE), x: -5, y: -3, glove: { x: 5, y: 7 } },
    strike: { rows: rotCW(PICKAXE), x: 16, y: 19 },
  },
  axe: {
    idle: { rows: AXE, x: 17, y: 9 },
    windup: { rows: flipH(AXE), x: -5, y: -3, glove: { x: 5, y: 7 } },
    strike: { rows: rotCW(AXE), x: 16, y: 19 },
  },
  wedge: {
    idle: { rows: SLEDGE, x: 17, y: 9 },
    windup: { rows: flipH(SLEDGE), x: -5, y: -3, glove: { x: 5, y: 7 } },
    strike: { rows: rotCW(SLEDGE), x: 16, y: 19 },
  },
  shovel: {
    idle: { rows: SHOVEL, x: 11, y: 19 },
    windup: { rows: SHOVEL, x: 11, y: 16 },
    strike: { rows: rotCCW(SHOVEL), x: 13, y: 9 },
  },
  // hold tools: three aim poses instead of windup / strike (aim: horizontal, down, up); the renderer shakes them by 1 texel while cutting.
  // glove = top-left texel of the glove on the grip (the hero's hand is at about texel 16,18); x / y are chosen so the grip lands there.
  drill: {
    aim: { rows: DRILL, x: 14, y: 11, glove: { x: 16, y: 18 } },
    down: { rows: rotCW(DRILL), x: 15, y: 16, glove: { x: 16, y: 18 } },
    up: { rows: flipH(rotCCW(DRILL)), x: 15, y: 12, glove: { x: 16, y: 18 } },
  },
  jackhammer: {
    aim: { rows: rotCCW(JACKHAMMER), x: 15, y: 16, glove: { x: 16, y: 18 } },
    down: { rows: JACKHAMMER, x: 14, y: 18, glove: { x: 16, y: 18 } },
    up: { rows: JACKHAMMER.slice().reverse(), x: 14, y: 6, glove: { x: 16, y: 18 } },
  },
  dynamite: { idle: { rows: DYNAMITE, x: 13, y: 14, glove: { x: 16, y: 18 } } },
  glove: GLOVE,
};
export const HOLD_TOOLS = ['drill', 'jackhammer'];
export const CHARGE_TOOLS = ['dynamite'];

// ---------- baking ----------
function canvasOf(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
/** Text rows -> canvas, 1 texel per char. */
export function bakeRows(rows, pal) {
  const h = rows.length, w = Math.max(...rows.map(r => r.length));
  const cv = canvasOf(w, h), g = cv.getContext('2d'), im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < rows[y].length; x++) {
    const ch = rows[y][x]; if (ch === '.' || !pal[ch]) continue;
    const c = pal[ch], o = (y * w + x) * 4;
    im.data[o] = parseInt(c.slice(1, 3), 16); im.data[o + 1] = parseInt(c.slice(3, 5), 16); im.data[o + 2] = parseInt(c.slice(5, 7), 16); im.data[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return cv;
}

const hx = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/**
 * Cell-resolution pixel art (1 char = 1 cell) -> 4 texels per cell with top-left light, bottom-right shade,
 * slight per-texel grain and a 1-texel dark outline against transparency.
 */
export function bakeShaded(rows, pal, seed = 1) {
  const T = 4, h = rows.length, w = Math.max(...rows.map(r => r.length)), W = w * T + 2, H = h * T + 2;
  const cv = canvasOf(W, H), g = cv.getContext('2d'), im = g.createImageData(W, H), d = im.data;
  const at = (x, y) => (y >= 0 && y < h && x >= 0 && x < rows[y].length) ? rows[y][x] : '.';
  const filled = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ch = at(x, y); if (ch === '.') continue;
    const base = hx(pal[ch]);
    const up = at(x, y - 1) !== ch, dn = at(x, y + 1) !== ch, lf = at(x - 1, y) !== ch, rt = at(x + 1, y) !== ch;
    for (let ty = 0; ty < T; ty++) for (let tx = 0; tx < T; tx++) {
      let k = 0.96 + ((hash32(seed, x * T + tx, y * T + ty) & 15) / 15) * 0.08;
      if (up && ty === 0) k *= 1.18; if (lf && tx === 0) k *= 1.08;
      if (dn && ty === T - 1) k *= 0.72; if (rt && tx === T - 1) k *= 0.86;
      const X = 1 + x * T + tx, Y = 1 + y * T + ty, o = (Y * W + X) * 4;
      d[o] = Math.min(255, base[0] * k); d[o + 1] = Math.min(255, base[1] * k); d[o + 2] = Math.min(255, base[2] * k); d[o + 3] = 255;
      filled[Y * W + X] = 1;
    }
  }
  for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {     // outline
    if (filled[Y * W + X]) continue;
    if ((X > 0 && filled[Y * W + X - 1]) || (X < W - 1 && filled[Y * W + X + 1]) || (Y > 0 && filled[(Y - 1) * W + X]) || (Y < H - 1 && filled[(Y + 1) * W + X])) {
      const o = (Y * W + X) * 4; d[o] = 20; d[o + 1] = 14; d[o + 2] = 24; d[o + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
  return cv;
}

const BARK = ['#3a2220', '#5c3826', '#7e5232', '#a0703f', '#c08c52'].map(hx);
const LEAF_HOME = ['#1e3a2e', '#2c5e2a', '#4f9a3a', '#6fb444', '#9ccf5a'].map(hx);
/** Tree: 12 cells wide x 13 tall, trunk 2 cells. Returns { cv, ox, oy } with offsets in texels from the trunk base centre. */
export function bakeTree(seed, leafHex) {
  const LEAF = leafHex ? leafHex.map(hx) : LEAF_HOME;
  const T = 4, W = 12 * T, H = 13 * T, cv = canvasOf(W + 2, H + 2), g = cv.getContext('2d'), im = g.createImageData(W + 2, H + 2), d = im.data;
  const put = (x, y, c) => { const o = ((y + 1) * (W + 2) + x + 1) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; };
  const filled = new Uint8Array((W + 2) * (H + 2)), mark = (x, y) => { filled[(y + 1) * (W + 2) + x + 1] = 1; };
  // trunk: 8 texels wide, bottom 7 cells, centred
  const t0 = W / 2 - 4, trunkTop = H - 7 * T;
  for (let y = trunkTop; y < H; y++) for (let x = t0 - (y >= H - 2 ? 1 : 0); x < t0 + 8 + (y >= H - 2 ? 1 : 0); x++) {
    const cx = x - t0, r = hash32(seed, x, y) & 255;
    let i = cx <= 1 ? 3 : cx >= 6 ? 1 : 2;
    if ((cx === 2 || cx === 5) && r >= 50) i = 0;
    put(x, y, BARK[i]); mark(x, y);
  }
  // crown: union of circles, shaded by normal towards the top-left light
  const circles = [];
  for (let c = 0; c < 4; c++) {
    const h1 = hash32(seed, c, 7);
    circles.push({ x: W / 2 + ((h1 & 15) - 7.5) * 1.3, y: 6.5 * T - 4 + (((h1 >>> 4) & 15) - 7.5) * 0.6 - (c === 0 ? 6 : 0), r: (3 + ((h1 >>> 8) & 3) * 0.35) * T });
  }
  const crownBottom = Math.max(...circles.map(c => c.y + c.r));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let best = null, bd = 1;
    for (const c of circles) { const q = Math.hypot(x - c.x, y - c.y) / c.r; if (q < bd) { bd = q; best = c; } }
    if (!best) continue;
    // leaf clusters of ~4x3 texels (rows offset), each shaded as one lump: lit top-left texel, shaded bottom-right
    const row = Math.floor(y / 3), cxo = x + (row & 1) * 2, col = Math.floor(cxo / 4);
    const lx = cxo - col * 4, ly = y - row * 3;
    const ccx = col * 4 + 2 - (row & 1) * 2, ccy = row * 3 + 1.5;
    const nx = (ccx - best.x) / best.r, ny = (ccy - best.y) / best.r;
    let i = Math.max(0, Math.min(4, Math.round(2 + 1.8 * (nx * -0.6 + ny * -0.8) + ((hash32(seed, col, row) & 3) - 1.5) * 0.3)));
    if (ly === 0 && lx <= 1) i = Math.min(4, i + 1);
    else if (ly === 2 || lx === 3) i = Math.max(0, i - 1);
    if (y > crownBottom - 3) i = Math.min(i, 1);
    put(x, y, LEAF[i]); mark(x, y);
  }
  for (let Y = 0; Y < H + 2; Y++) for (let X = 0; X < W + 2; X++) {
    if (filled[Y * (W + 2) + X]) continue;
    const n = (dx, dy) => { const a = X + dx, b = Y + dy; return a >= 0 && b >= 0 && a < W + 2 && b < H + 2 && filled[b * (W + 2) + a]; };
    if (n(1, 0) || n(-1, 0) || n(0, 1) || n(0, -1)) { const o = (Y * (W + 2) + X) * 4; d[o] = 20; d[o + 1] = 42; d[o + 2] = 36; d[o + 3] = 255; }
  }
  g.putImageData(im, 0, 0);
  return { cv, ox: W / 2 + 1, oy: H + 1 };
}

// ---- desert plants (the trees slot of the desert): cell-resolution pixel art baked with bakeShaded; origin = bottom centre
const CACTUS = [
  ['....GG....', '....GG....', '.GG.GG.GG.', '.GG.GG.GG.', '.GG.GGGGG.', '.GGGGGGGG.', '....GG....', '....GG....', '....GG....', '....GG....'],
  ['...GG.....', '...GG.....', '.GGGG.GG..', '.GGGG.GG..', '.GG.GGGG..', '.GG.GG....', '.GGGGG....', '...GG.....', '...GG.....', '...GG.....'],
];
const CACTUSP = { G: '#4f8a3c' };
const SHRUB = ['B...B..B', '.B..B.B.', '..B.BB..', '...BB...', '...BB...'];
const SHRUBP = { B: '#8a6a44' };
// dead tree of the volcanic biome: a charred bare trunk with a few bent branches (two shapes)
const DEADTREE = [
  ['..B.......B.', '..B..B...B..', '...B.BB.BB..', '...BBBB.B...', '....BBBB....', '.....BB.....', '.....BB.....', '.....BB.....', '.....BB.....', '....BBB.....', '....BBB.....', '...BBBBB....', '...BBBBB....'],
  ['B.........B.', '.B...B...B..', '.BB..B..BB..', '..BB.BBBB...', '...BBBBB....', '....BBB.....', '.....BB.....', '.....BB.....', '.....BB.....', '.....BBB....', '....BBBB....', '....BBBBB...', '...BBBBBB...'],
];
const DEADTREEP = { B: '#4a3c3a' };
/** Cactus (2 shapes by seed) or dead shrub. Returns { cv, ox, oy } like bakeTree (texel offsets of the base centre). */
export function bakePlant(kind, seed) {
  const cv = kind === 'deadtree' ? bakeShaded(DEADTREE[seed & 1], DEADTREEP, seed & 255) : kind === 'shrub' ? bakeShaded(SHRUB, SHRUBP, seed & 255) : bakeShaded(CACTUS[seed & 1], CACTUSP, seed & 255);
  return { cv, ox: cv.width / 2, oy: cv.height - 1 };
}

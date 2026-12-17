// Terrain texels: every cell is a 4x4 texel micro-tile (TX). Pure module (no DOM): rasterChunk() fills a Uint32Array
// (RGBA little-endian, as an ImageData buffer) for one 32x32-cell chunk. Patterns come from world texel position so they
// run across cell borders and never tile. Spec: grafiikkatarkastaja 2026-12-07 (ramps dark->light, light from top-left).
import { MATERIALS, MAT_INDEX } from '../data/materials.js';
import { noise2 } from '../../shared/rng.js';
import { faultsOn, faultBits } from '../model/faults.js';

export const TX = 4;                       // texels per cell edge

const hex = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const pack = ([r, g, b], a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
const mixc = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const mul = (c, k) => c.map(v => Math.max(0, Math.min(255, Math.round(v * k))));

const RAMPS = {
  soil: ['#3d2228', '#5e3428', '#8a5a34', '#a8743f', '#c79a5c'],
  sand: ['#9a7044', '#c49a58', '#e8cf7a', '#f4e29a', '#fff4c8'],
  clay: ['#5a2a2e', '#84443a', '#b8744a', '#d0905c', '#e6b07c'],
  gravel: ['#45424e', '#6a6870', '#9c9a92', '#bdb9ac', '#dedad0'],
  limestone: ['#7a6e6a', '#a39888', '#cfc6b0', '#e3dcc8', '#f6f2e4'],
  granite: ['#3e3848', '#5f5868', '#8d8794', '#ada6b2', '#d2ccd4'],
  coal: ['#141419', '#1b1c22', '#22232a', '#3a3d4a', '#8a93a8'],
  bedrock: ['#16121c', '#241e2c', '#3a3542', '#4d465a', '#625a72'],
  iron: ['#5c2420', '#8e3c2c', '#c06a3e', '#e08f5a', '#ffc08a'],
  copper: ['#6a3418', '#a85a26', '#d9813a', '#f2a860', '#ffe0a0'],
  tin: ['#3e4652', '#5c6672', '#7c8796', '#9aa4b0', '#b8c0ca'],
  silver: ['#7a8498', '#b4bfd0', '#eef3fb', '#f8fbff', '#ffffff'],
  quartz: ['#2a2238', '#c8b4f0', '#f6eaff', '#ffffff', '#ffffff'],
  gold: ['#6b4a0a', '#b07a10', '#f2c230', '#ffe066', '#fff6b8'],
  garnet: ['#3a0a16', '#6e1226', '#c4223f', '#d03a50', '#f58a94'],
  soapstone: ['#48554f', '#63746b', '#7f8f84', '#a9b8aa', '#c6d4c8'],
  slate: ['#1c212b', '#2c3442', '#3f4a5c', '#56637a', '#7586a0'],
  malachite: ['#0c3a24', '#13613c', '#1f9a5c', '#58c98a', '#a8f0c4'],
  chalk: ['#b9b6ae', '#d6d3ca', '#eceae2', '#f6f5f0', '#ffffff'],
  schist: ['#3a3630', '#57524a', '#7a756a', '#9c968a', '#c8c2b4'],
  // phase 2 (biomes)
  mud: ['#1a1612', '#2c261e', '#463a2c', '#62523e', '#9fb0a8'],
  peat: ['#1c120c', '#2e1c12', '#44281a', '#5f3b26', '#8c6040'],
  bogiron: ['#3a1608', '#6a2a14', '#9a4020', '#c05a2a', '#e08048'],
  amber: ['#5a1e06', '#9a4210', '#d8701c', '#f4a040', '#ffe0a0'],
  bogoak: ['#08070a', '#15110e', '#231a14', '#6a5038', '#b08a5c'],
  marble: ['#5a5c6e', '#9a9cb0', '#dcdde8', '#eff0f6', '#ffffff'],
  lead: ['#1e2024', '#3a3d44', '#5a5e66', '#8c929c', '#e4e8ee'],
  zinc: ['#120c08', '#2e1e12', '#5a3a1c', '#8a5a26', '#d89a40'],
  fluorite: ['#2e1650', '#52299a', '#8450d6', '#b48cf0', '#e8d4ff'],
  fossil: ['#3a2e24', '#7c6a52', '#a89474', '#cdbb96', '#efe3c4'],
  redsand: ['#5e2216', '#94402a', '#b4543a', '#c86848', '#e8a07a'],
  sandstone: ['#7a4c28', '#a8703c', '#d29c5c', '#e8bc80', '#f8dcaa'],
  opal: ['#8a8cb0', '#c4c6e0', '#eceaf6', '#fbf8ff', '#ffffff'],
  // phase 4 (genVersion 5)
  ash: ['#4e5058', '#727480', '#9a9aa6', '#b8b8c4', '#dedee6'],
  basalt: ['#1c1b24', '#383646', '#5a586c', '#7e7c94', '#b4b2cc'],
  kimberlite: ['#222e2a', '#33463f', '#4d6a62', '#6e9086', '#9ab8ac'],
  ember: ['#150e10', '#2c1a18', '#52291f', '#f0561e', '#ffc86a'],
  chalcedony: ['#668a86', '#88b4ac', '#9fd0c8', '#cdeae4', '#f4fcff'],
  amethyst: ['#2a0e3c', '#5a1f84', '#a43cc8', '#d27af0', '#f8dcff'],
  obsidian: ['#0a0810', '#181422', '#2a2540', '#4e4878', '#a8b0f0'],
  ancient: ['#2e2616', '#524330', '#85764e', '#b6a476', '#e4d6a6'],
  topaz: ['#0c3466', '#1d68b2', '#38a6ee', '#8ad6ff', '#ecfbff'],
  diamond: ['#3a6e88', '#78c2dc', '#c6f0fa', '#f0feff', '#ffffff'],
  magma: ['#2a0c08', '#7a1c0c', '#d63a10', '#ff8a1c', '#fff0a0'],
  // phase 5 (fells)
  snow: ['#7d93b6', '#a6bbd8', '#dbe8f6', '#f1f8ff', '#ffffff'],
  glacierIce: ['#27628f', '#4f9cc8', '#8fcdee', '#c4e8f9', '#f2fcff'],
  scheelite: ['#5a4a22', '#a08a48', '#e8c870', '#fff2b8', '#ffffff'],
  // phase 5 chunk 9 (river / crater)
  breccia: ['#2a201f', '#4a3a36', '#7c6a62', '#a08c80', '#cdbcae'],
  nickel: ['#223a30', '#4a7160', '#9bb5a2', '#cfe2d2', '#f4fff6'],
  petrifiedWood: ['#33241a', '#684a32', '#a8825c', '#d0ac7e', '#f2dcb0'],
  cobalt: ['#0c1844', '#1c3680', '#3a5ea8', '#6f96dc', '#c4d8ff'],
  jade: ['#0c3626', '#1c6648', '#3fae7c', '#7edcaa', '#d2ffe8'],
  platinum: ['#3c4452', '#7e8a9c', '#c9d2de', '#e8eef6', '#ffffff'],
  meteoricIron: ['#15101a', '#2a222f', '#4a3f4c', '#8a7f8c', '#dcd4e0'],
  sapphire: ['#081250', '#18309a', '#2a4fd6', '#6a8cf6', '#dce6ff'],
};
// ores / gems drawn as a nugget on a host-rock texture (oreCell); everything else is a full-cell pattern
const ORES = new Set(['iron', 'copper', 'tin', 'silver', 'quartz', 'gold', 'garnet', 'bogiron', 'amber', 'lead', 'zinc', 'fluorite', 'opal', 'amethyst', 'topaz', 'diamond', 'scheelite', 'nickel', 'cobalt', 'jade', 'platinum', 'sapphire']);
const SPARKLY = new Set(['silver', 'quartz', 'gold', 'garnet', 'amber', 'fluorite', 'opal', 'amethyst', 'topaz', 'diamond', 'scheelite', 'platinum', 'sapphire']);
const HOSTS = { bogiron: 'mud', amber: 'peat', fluorite: 'limestone', opal: 'sandstone', amethyst: 'chalcedony', topaz: 'chalcedony', diamond: 'kimberlite', nickel: 'breccia', cobalt: 'breccia', platinum: 'breccia', sapphire: 'clay' };   // host texture of a nugget (default granite)
const EXTRA = { granite: '#a8888e', copper: '#3cc4aa', schist: '#dfe6ee', chalk: '#3a3a44', fluorite: '#3cc890', opal: '#ff7ac8', diamond: '#7ae8ff', ancient: '#3ce0c8', kimberlite: '#9a3050', scheelite: '#5ae0ff', breccia: '#c4b8c0', nickel: '#5fd89a', cobalt: '#e0508a', meteoricIron: '#ff8a2a', petrifiedWood: '#6adcc8' };   // palette index 10: feldspar / verdigris / silver mica / flint / green fluorite / opal pink
const EXTRA2 = { chalk: '#6a6a78', fluorite: '#b8ffe6', opal: '#5ae8ff', diamond: '#ff9ae8', ancient: '#17806f', kimberlite: '#c4d0c0', breccia: '#a2543a' };                                                        // palette index 11: flint highlight / green highlight / opal cyan
const EXTRA3 = { fluorite: '#1a7050', opal: '#ffe45a' };                                                                           // palette index 12: green shadow / opal yellow
const EXTRA4 = { opal: '#7dff9a' };                                                                                                // palette index 13: opal green

// Palette per material: 0-4 own ramp, 5-9 host ramp (granite, for ores), 10 extra colour.
const N_MAT = MATERIALS.length;
const PAL = [], PALRGB = [];
for (let m = 0; m < N_MAT; m++) {
  const id = MATERIALS[m].id;
  const own = (RAMPS[id] || [MATERIALS[m].color || '#000000', MATERIALS[m].color || '#000000', MATERIALS[m].color || '#000000', MATERIALS[m].color || '#000000', MATERIALS[m].color || '#000000']).map(hex);
  const host = RAMPS[HOSTS[id] || 'granite'].map(hex).map((c, i, a) => a[Math.max(0, i - 1)]);   // host rock one step darker
  const extra = hex(EXTRA[id] || '#ff00ff'), extra2 = hex(EXTRA2[id] || '#ff00ff'), extra3 = hex(EXTRA3[id] || '#ff00ff'), extra4 = hex(EXTRA4[id] || '#ff00ff');
  const rgb = [...own, ...host, extra, extra2, extra3, extra4];
  PALRGB[m] = rgb; PAL[m] = new Uint32Array(rgb.map(c => pack(c)));
}
const up = (i) => (i >= 10 ? i : Math.min((i < 5 ? 4 : 9), i + 1));
const dn = (i) => (i >= 10 ? i : Math.max((i < 5 ? 0 : 5), i - 1));
const top = (i) => (i >= 10 ? i : i < 5 ? 4 : 9);
const bot = (i) => (i >= 10 ? i : i < 5 ? 0 : 5);

const OUTLINE = pack(hex('#140e18'));
const MORTAR = hex('#1c1520');
const WALL_BASE = hex('#2e2734');
// back wall colours: darkened ramp of the layer material at that depth (5 shades + mortar), by wall kind 0 soil, 1 clay, 2 granite
// kinds 3 and 4: the volcanic mine (ash above 8 m, basalt below)
const VOLC_WALL_BASE = hex('#2c1612');   // volcanic back wall: darker and warmer (brown-red) than the cold grey-violet basalt in front of it
// kinds 5, 6, 7: the hollow of a geode (and any cave pocket right next to a crystal / agate): the back wall takes a glow of the crystal, lighter than a plain wall
const WALLS = ['soil', 'clay', 'granite', 'ash', 'basalt', 'amethyst', 'topaz', 'chalcedony', 'glacierIce'].map((id, k) => RAMPS[id].map(hex).map(c => (k >= 5 ? mixc(mul(c, 0.5), WALL_BASE, 0.38) : k >= 3 ? mixc(mul(c, 0.3), VOLC_WALL_BASE, 0.7) : mixc(mul(c, 0.42), WALL_BASE, 0.55))));
const GLOW_KIND = new Int8Array(MATERIALS.length); GLOW_KIND[MAT_INDEX.amethyst] = 5; GLOW_KIND[MAT_INDEX.topaz] = 6; GLOW_KIND[MAT_INDEX.chalcedony] = 7; GLOW_KIND[MAT_INDEX.glacierIce] = 8; GLOW_KIND[MAT_INDEX.snow] = 8;   // kind 8: the cold blue-grey wall around ice and snow
const AO = [0, 0.5, 0.62, 0.74, 0.84, 0.92, 0.97];   // multiplier by distance (texels) to solid, fading over 6 texels
// packed wall colours [kind][shade 0..4 | 5 = mortar][d 0..6][floor 0/1]
const WALLAO = WALLS.map(ramp => [...ramp, MORTAR].map(c => AO.map((a, d) => [0, 1].map(fl => pack(mul(c, d === 0 ? 1 : Math.min(1, a * (fl ? 1.08 : 1))))))));
// damaged cells: palette darkened in 8 steps (0.55..1)
const DMG = 8;
const HOARD_HOST = MAT_INDEX.clay;
const PALDK = PALRGB.map(rgb => Array.from({ length: DMG }, (_, l) => new Uint32Array(rgb.map(c => pack(mul(c, 0.55 + 0.45 * l / (DMG - 1)))))));

// build layer colours (1 ladder, 2 platform, 3 rope, 4 beacon)
const C = (h) => pack(hex(h));
const WOOD = ['#3a2220', '#5c3826', '#7e5232', '#a0703f', '#c08c52'].map(C);
// abandoned mine: weathered grey-brown timber (worn ladders, supports)
const OLDW = ['#241c1e', '#3b302d', '#54453a', '#6e5b49', '#87745d'].map(C);
const ROPE2 = [C('#e0cf9a'), C('#b9a56b'), C('#7d6c40')];
const STONE = [C('#4a4458'), C('#6b6578'), C('#8a8399')];
const LAMP = [C('#ffe27a'), C('#fff6c8')];
const IRON = [C('#3a3f52'), C('#6b7388'), C('#aab3c5')];

const BED = MAT_INDEX.bedrock;
const PIBUF = new Int8Array(16);
function h32(x, y) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + 0x51f1) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Ramp/palette index (0..10) of texel (tx,ty) of a solid cell of material id at world texel (wx,wy). ch = cell hash. */
function pattern(id, wx, wy, tx, ty, ch) {
  const r = h32(wx, wy) & 255;
  switch (id) {
    case 'soil': {
      let i = 2;
      if (noise2(91, wx, wy, 5) > 0.65 || r < 20) i = 1; else if (r > 250) i = 4; else if (r > 235) i = 3;
      return i;
    }
    case 'sand': {
      let i = 3;
      if (r < 40 || ((wx + 2 * wy) % 5 === 0 && r < 128)) i = 2; else if (r > 220) i = 4;
      return i;
    }
    case 'clay': {
      if ((((wy + Math.round(2 * Math.sin(wx * 0.25))) % 6) + 6) % 6 === 0) return 1;
      return r > 240 ? 3 : 2;
    }
    case 'gravel': {
      // two 2x2 pebbles per cell at hashed positions
      for (let p = 0; p < 2; p++) {
        const px = (ch >>> (p * 4)) % 3, py = (ch >>> (p * 4 + 2)) % 3;
        const dx = tx - px, dy = ty - py;
        if (dx >= 0 && dx < 2 && dy >= 0 && dy < 2) return dx === 0 && dy === 0 ? 4 : dx + dy === 1 ? 3 : 2;
      }
      return r < 14 ? 0 : 1;   // calm ground between the pebbles (no per-texel snow)
    }
    case 'limestone': {
      if ((((wy + Math.round(1.5 * Math.sin(wx * 0.15))) % 8) + 8) % 8 === 7) return 2;   // continuous bedding line
      return r < 10 ? 2 : r > 246 ? 4 : 3;
    }
    case 'granite': return granite(r);
    case 'coal': {           // matte dark with 1-2 glossy facet highlights per cell
      const hx1 = ch & 3, hy1 = (ch >>> 2) & 3;
      if (tx === hx1 && ty === hy1) return 4;
      if ((tx === hx1 + 1 && ty === hy1) || (tx === hx1 && ty === hy1 + 1)) return 3;
      if ((ch & 48) === 0 && tx === ((ch >>> 6) & 3) && ty === ((ch >>> 8) & 3)) return 4;
      return r < 40 ? 1 : 2;
    }
    case 'soapstone': {      // smooth soft stone, subtle large mottling, almost no grain
      const n = noise2(61, wx, wy, 6);
      return r < 6 ? 1 : n > 0.66 ? 3 : n < 0.3 ? 1 : 2;
    }
    case 'slate': {          // flat layers that run straight across cells: dark seams between 2-texel plates of varied tone
      if (wy % 7 === 6) return 0;
      const k = h32(3, Math.floor(wy / 2)) % 5;
      return k === 0 ? 3 : k < 3 ? 2 : 1;
    }
    case 'malachite': {      // concentric bands: contours of a smooth noise field, thin dark line between light and mid bands
      const f = noise2(41, wx, wy, 10) * 15, k = Math.floor(f), fr = f - k;
      if (fr < 0.16) return 0;
      return [2, 3, 4, 3, 2, 1][k % 6];
    }
    case 'chalk': {          // flat white with big soft lighter patches (no speckle) and now and then a dark flint nodule
      if ((ch >>> 14) % 12 === 0) {
        const fx = tx - (ch % 3), fy = ty - ((ch >>> 3) % 3);
        if (fx >= 0 && fx < 2 && fy >= 0 && fy < 2) return fx === 0 && fy === 0 ? 11 : 10;
      }
      return noise2(53, wx, wy, 9) > 0.6 ? 3 : 2;
    }
    case 'schist': {         // wavy foliation lines with glittering mica flecks
      const ph = wy + Math.round(2.2 * Math.sin(wx * 0.32 + Math.floor(wy / 6) * 1.7));
      const line = ((ph % 5) + 5) % 5;
      if (r > 246) return 4;
      if (r > 238) return 10;
      return line === 0 ? 1 : line === 2 ? 3 : 2;
    }
    case 'mud': {            // wet dark brown: smooth mottling and short bright wet glints (2 texels wide, a darker one under them)
      if ((ch >>> 5) % 2 === 0) {
        const gx = ch & 1, gy = (ch >>> 2) & 1;
        if (ty === gy && tx >= gx && tx <= gx + 2) return tx === gx ? 3 : 4;
        if (ty === gy + 1 && tx >= gx + 1 && tx <= gx + 2) return 0;
      }
      const n = noise2(23, wx, wy, 7);
      return r < 14 ? 0 : n > 0.64 ? 3 : n < 0.3 ? 1 : 2;
    }
    case 'peat': {           // fibrous: wavy strands running sideways in 3-texel rows, dark gaps and the odd light fibre
      const ph = wy + Math.round(1.3 * Math.sin(wx * 0.55 + Math.floor(wy / 3) * 2.3)), f = ((ph % 3) + 3) % 3;
      if (r > 247) return 4;
      if (r < 16) return 0;
      return f === 0 ? 3 : f === 1 ? 2 : 1;
    }
    case 'redsand': {        // calm dune sand: soft mottling, a wavy wind-ripple line every 6 texels, hardly any single-texel noise
      if (((wy + Math.round(1.6 * Math.sin(wx * 0.21)) + 60) % 6) === 0) return 3;
      if (r < 14) return 1;
      if (r > 242) return 3;
      return noise2(47, wx, wy, 8) > 0.62 ? 3 : 2;
    }
    case 'sandstone': {      // bedding: wavy bands 3 texels thick, each its own tan-orange tone, dark seams between some of them
      const ph = wy + Math.round(1.6 * Math.sin(wx * 0.11 + Math.floor(wy / 9) * 1.3)), band = Math.floor(ph / 3), k = h32(band, 77) % 6;
      if (((ph % 3) + 3) % 3 === 2 && h32(band, 5) % 3 === 0) return 0;
      let i = [1, 2, 2, 3, 3, 2][k];
      if (r < 22) i--; else if (r > 238) i++;
      return Math.max(0, Math.min(4, i));
    }
    case 'marble': {         // white stone with soft grey veins that run across cells
      const n = noise2(37, wx, wy, 12) * 0.75 + noise2(39, wx, wy, 5) * 0.25, dv = Math.abs(n - 0.5);
      if (dv < 0.03) return 0;
      if (dv < 0.055) return 1;
      if (Math.abs(noise2(41, wx + 50, wy, 9) - 0.5) < 0.012) return 1;
      return r > 249 ? 4 : noise2(53, wx, wy, 9) > 0.58 ? 3 : 2;
    }
    case 'bogoak': {         // black wood: long grain lines, a dark knot now and then, a few brown highlights
      const ph = wy + Math.round(2 * Math.sin(wx * 0.09 + Math.floor(wy / 10) * 2.1) + 1.2 * Math.sin(wx * 0.31)), l = ((ph % 3) + 3) % 3;
      const kn = noise2(29, wx, wy, 11);
      if (kn > 0.72 && Math.floor(kn * 45) % 2) return 0;
      if (r > 248) return 4;
      if (r < 20) return 0;
      return l === 0 && h32(Math.floor(wx / 9), Math.floor(ph / 3)) % 5 !== 0 ? 3 : l === 2 ? 1 : 2;
    }
    case 'fossil': {         // ammonite spirals (rib / groove) in a tan matrix; the nearest of the spirals around this texel wins
      const P = 12, gx0 = Math.floor(wx / P), gy0 = Math.floor(wy / P);
      let best = 99, bdx = 0, bdy = 0;
      for (let gy = gy0 - 1; gy <= gy0 + 1; gy++) for (let gx = gx0 - 1; gx <= gx0 + 1; gx++) {
        const hh = h32(gx * 3 + 1, gy * 5 + 2);
        if ((hh >>> 7) % 10 < 4) continue;                                   // ~40 % of the grid points have no fossil
        const dx = wx + 0.5 - (gx * P + 6 + (hh % 5) - 2), dy = wy + 0.5 - (gy * P + 6 + ((hh >>> 3) % 5) - 2), d = Math.hypot(dx, dy);   // centre jittered +-2 texels
        if (d < best) { best = d; bdx = dx; bdy = dy; }
      }
      if (best <= 5.4) {
        if (best < 1.1) return 4;
        const ph = best / 2.7 - Math.atan2(bdy, bdx) / (2 * Math.PI);   // one arm winding twice round the centre
        return ph - Math.floor(ph) < 0.55 ? 3 : 0;
      }
      if (best <= 6.2) return 1;
      return r < 30 ? 1 : r > 236 ? 3 : 2;
    }
    case 'ash': {            // soft grey volcanic ash: calm mottling, a few pale flecks and darker clinker crumbs
      if (r > 238) return 4;
      if (r < 26) return 1;
      return noise2(97, wx, wy, 6) > 0.62 ? 3 : noise2(99, wx, wy, 5) < 0.3 ? 1 : 2;
    }
    case 'basalt': {         // dark columns: straight vertical cracks 7 texels apart (jittered per 12-texel row), a lit left edge on every column, small vesicle pits
      const row = Math.floor(wy / 12), jx = h32(row, 41) % 7, rel = ((wx + jx) % 7 + 7) % 7;
      if (rel === 0) return 0;
      if (wy % 12 === 11 && h32(Math.floor((wx + jx) / 7), row) % 3 === 0) return 0;   // a cross joint now and then
      if (r > 248) return 0;
      if (rel === 1) return 4;   // bright lit left edge of every column
      if (rel === 2) return 3;
      return r < 28 ? 1 : r > 226 ? 3 : 2;
    }
    case 'kimberlite': {     // blue-green matrix with paler rounded xenoliths (2x2 and 3x2) and a rare red pyrope speck
      const hx = (ch >>> 4) % 2, hy = (ch >>> 6) % 2;
      if ((ch >>> 10) % 5 < 2) { const dx = tx - hx, dy = ty - hy; if (dx >= 0 && dx < 3 && dy >= 0 && dy < 2 && !(dx === 2 && dy === 1)) return dx === 0 && dy === 0 ? 11 : 3; }
      if ((ch >>> 16) % 9 === 0 && tx === ((ch >>> 3) & 3) && ty === ((ch >>> 7) & 3)) return 10;
      return r < 30 ? 1 : r > 244 ? 3 : noise2(103, wx, wy, 7) > 0.64 ? 3 : 2;
    }
    case 'ember': {          // dark rock cut by glowing cracks (contour lines of a smooth noise field): thin orange line with a pale-yellow core; static, no animation
      const n = noise2(107, wx, wy, 9) * 0.7 + noise2(109, wx, wy, 4) * 0.3, dv = Math.abs(n - 0.5);
      if (dv < 0.022) return 4;
      if (dv < 0.06) return 3;
      return r < 40 ? 1 : r > 236 ? 3 : noise2(111, wx, wy, 7) > 0.6 ? 2 : 1;
    }
    case 'magma': {          // molten rock behind a dark crust: bright orange with yellow-white veins and a few dark crust flecks; static, no animation (the rock is a hazard, the pattern also marks it for colour-blind players)
      const n = noise2(131, wx, wy, 8) * 0.7 + noise2(133, wx, wy, 3) * 0.3, dv = Math.abs(n - 0.5);
      if (dv < 0.03) return 4;
      if (dv < 0.09) return 3;
      return noise2(137, wx, wy, 5) > 0.66 || r < 24 ? 0 : r > 228 ? 3 : 2;
    }
    case 'chalcedony': {     // waxy agate: pale concentric bands with thin darker lines between them and a soft light centre
      const f = noise2(113, wx, wy, 10) * 22, k = Math.floor(f), fr = f - k;
      if (fr < 0.2) return 1;
      return r > 250 ? 4 : [2, 3, 2, 4, 3, 2][k % 6];
    }
    case 'obsidian': {       // volcanic glass: near-black and smooth, long curved sheen lines, a bright glint only now and then
      const v = noise2(117, wx, wy, 16) * 0.8 + noise2(119, wx, wy, 6) * 0.2, dv = Math.abs(v - 0.5);
      if (dv < 0.012) return 4;
      if (dv < 0.07) return 3;   // broad violet sheen so the glass reads as a solid, not a hole
      return r < 18 ? 0 : r > 250 ? 3 : noise2(121, wx, wy, 9) > 0.6 ? 2 : 1;
    }
    case 'ancient': {        // dressed blocks 8 x 4 texels, laid in running bond: dark mortar, bevelled top, and a teal rune on every 6th block
      const row = Math.floor(wy / 4), off = (row & 1) * 4, bx = Math.floor((wx + off) / 8), lx = ((wx + off) % 8 + 8) % 8, ly = ((wy % 4) + 4) % 4;
      if (ly === 0 || lx === 0) return 0;
      if (h32(bx, row + 500) % 6 === 0) {
        if ((ly === 2 && (lx === 3 || lx === 4)) || (ly === 3 && lx === 4) || (ly === 1 && lx === 3)) return 10;
        if (ly === 3 && lx === 3) return 11;
      }
      if (ly === 1) return 3;
      return r < 40 ? 1 : r > 236 ? 3 : 2;
    }
    case 'snow': {           // calm drifts: soft blue-grey shadow patches, the odd pale glitter cross (a 3-texel plus: bright centre, light arms); no per-texel noise
      const gx = ch & 3, gy = (ch >>> 2) & 3;
      if ((ch >>> 8) % 9 === 0) { if (tx === gx && ty === gy) return 4; if ((tx === gx - 1 || tx === gx + 1) && ty === gy) return 3; if (tx === gx && (ty === gy - 1 || ty === gy + 1)) return 3; }
      const n = noise2(151, wx, wy, 9), n2 = noise2(153, wx, wy, 4);
      if (n < 0.27 && n2 < 0.5) return 1;
      return n > 0.62 ? 3 : n < 0.4 ? 2 : (n2 > 0.7 ? 3 : 2);
    }
    case 'glacierIce': {     // translucent blue ice: deep blue where the noise is low, pale where it is high, long light sheen streaks at a slant, thin dark fractures and tiny air bubbles
      const f = noise2(157, wx, wy, 12) * 0.75 + noise2(159, wx, wy, 5) * 0.25;
      if (Math.abs(noise2(161, wx + 30, wy, 8) - 0.5) < 0.014) return 0;          // a hairline fracture
      if ((((wx + 2 * wy) % 17) + 17) % 17 === 0 && f > 0.3) return 4;             // slanted sheen streak
      if (r < 6) return 4;                                                         // a bubble glint
      return f > 0.64 ? 3 : f < 0.36 ? 1 : 2;
    }
    case 'breccia': {        // impact breccia: angular clasts (nearest-point polygons of a jittered 7-texel grid, so they never line up in rows) in a dark matrix: pale granite, rust and grey clasts, thin dark joints where two clasts meet
      const P = 7, gx0 = Math.floor(wx / P), gy0 = Math.floor(wy / P);
      let b1 = 99, b2 = 99, bh = 0;
      for (let gy = gy0 - 1; gy <= gy0 + 1; gy++) for (let gx = gx0 - 1; gx <= gx0 + 1; gx++) {
        const hh = h32(gx * 5 + 3, gy * 7 + 11), dx = wx + 0.5 - (gx * P + 1 + (hh % 5)), dy = wy + 0.5 - (gy * P + 1 + ((hh >>> 4) % 5)), d = Math.hypot(dx, dy * 1.25);
        if (d < b1) { b2 = b1; b1 = d; bh = hh; } else if (d < b2) b2 = d;
      }
      if (b2 - b1 < 0.85) return 0;                                                // joint between two clasts
      const k = (bh >>> 9) % 8;
      if (k === 0) return (r > 200 ? 4 : 10);                                      // pale granite clast
      if (k === 1) return 11;                                                      // rust clast
      if (k === 2 || k === 3) return 1;                                            // dark matrix-coloured clast
      return r > 246 ? 4 : k < 6 ? 2 : 3;
    }
    case 'petrifiedWood': {  // a petrified log: long wavy growth rings that run along the trunk (the pocket is stretched 4:1), dark bark seams, agate-teal flecks where the wood turned to quartz
      const ph = wy + Math.round(1.6 * Math.sin(wx * 0.17 + Math.floor(wy / 8) * 1.9) + 1.1 * Math.sin(wx * 0.43)), ring = ((ph % 4) + 4) % 4;
      if (r > 246) return 10;
      if (ring === 3 && h32(Math.floor(ph / 4), 31) % 3 === 0) return 0;          // a dark ring seam
      if (noise2(173, wx, wy, 11) > 0.76 && ring === 1) return 4;                  // a bright quartz-replaced patch
      return ring === 0 ? 3 : ring === 1 ? 2 : ring === 2 ? 1 : 2;
    }
    case 'meteoricIron': {   // Widmanstaetten pattern: two crossing families of thin light bars on a dark metal ground (kamacite plates), a dull grey sheen on the bars, and the odd orange fusion fleck
      const a = (((wx + wy) % 7) + 7) % 7, b = (((wx - wy) % 9) + 9) % 9;
      if (r < 5) return 10;
      if (a === 0 || b === 0) return 4;                                            // bright kamacite bars
      if (a === 1 || b === 1) return 3;                                            // soft shoulder under / right of a bar
      return r < 40 ? 1 : 2;
    }
    case 'bedrock': {
      if (Math.abs(noise2(77, wx, wy, 7) - 0.5) < 0.06) return 0;
      return r > 245 ? 3 : 2;
    }
    default: return 2;
  }
}
function granite(r) { return r < 34 ? 1 : r < 42 ? 10 : r > 238 ? 3 : 2; }

/** Ore cell into pi[16]: host rock (palette 5..9) + 1-texel drop shadows + nugget shape (0..4, 10 = verdigris). */
const SHAPE = [];
function oreCell(id, x, y, ch, pi) {
  const hostId = HOSTS[id];
  if (hostId) for (let t = 0; t < 16; t++) { const g = pattern(hostId, x * TX + (t & 3), y * TX + (t >> 2), t & 3, t >> 2, h32(x * 7 + 3, y * 13 + 5)); pi[t] = g >= 10 ? 6 : 5 + g; }
  else for (let t = 0; t < 16; t++) { const g = granite(h32(x * TX + (t & 3), y * TX + (t >> 2)) & 255); pi[t] = g === 10 ? 6 : 5 + g; }
  const ox = ch % 3, oy = (ch >>> 3) % 3;
  SHAPE.length = 0;
  const flip = (ch & 128) !== 0 && (id === 'gold' || id === 'garnet');   // mirrored half of the nuggets: less lattice-like
  const add = (sx, sy, v) => { if (flip) sx = TX - 1 - sx; if (sx >= 0 && sx < TX && sy >= 0 && sy < TX) SHAPE.push(sx, sy, v); };
  switch (id) {
    case 'iron': add(ox, oy, (ch & 64) ? 4 : 3); add(ox + 1, oy, 3); add(ox, oy + 1, 2); add(ox + 1, oy + 1, 1); add((ox + 2) % 4, (oy + 2) % 4, 2); break;
    case 'copper': add(ox, oy, 3); add(ox, oy + 1, 2); add(ox + 1, oy + 1, 4); { const vx = (ox + 2) % 3, vy = (oy + 2) % 3; add(vx, vy, 10); add(vx + 1, vy, 10); add(vx, vy + 1, 10); add(vx + 1, vy + 1, 10); } break;
    case 'tin': { const sy = (ch >>> 3) & 3, sx = ch % 2; add(sx, sy, 2); add(sx + 1, sy, 4); add(sx + 2, sy, 3); add((sx + 3) % 4, (sy + 2) % 4, 2); break; }
    case 'silver': { const a = ox % 2, b = oy % 2; add(a, b, 2); add(a + 1, b + 1, 3); add(a + 2, b + 2, 4); add(a + 2, b + 1, 1); break; }
    case 'gold': {           // 70 % of the cells carry a nugget: a small blob or a thin 3-texel vein; the rest is plain host rock
      if ((ch >>> 9) % 10 < 3) break;
      const gx = ch % 2, gy = (ch >>> 3) % 2;
      if ((ch >>> 13) & 1) { add(gx, gy + 1, 3); add(gx + 1, gy + 1, 4); add(gx + 1, gy, 3); add(gx + 2, gy + 1, 2); add(gx + 1, gy + 2, 1); add(3 - gx, 3 - gy, 4); }
      else { add(gx, gy + 2, 2); add(gx + 1, gy + 1, 4); add(gx + 2, gy, 3); }
      break;
    }
    case 'garnet': {         // 3x3 rhombus crystal, highlight top-left, shadow bottom-right
      if ((ch >>> 9) % 10 < 3) break;
      const rx = ch % 2, ry = (ch >>> 3) % 2;
      add(rx + 1, ry, 4); add(rx, ry + 1, 3); add(rx + 1, ry + 1, 2); add(rx + 2, ry + 1, 1); add(rx + 1, ry + 2, 1);
      break;
    }
    case 'bogiron': {        // round rusty nodules in the mud: a 3x3 blob with a lit top-left and a second small one now and then
      if ((ch >>> 9) % 10 < 2) break;
      const bx = ch % 2, by = (ch >>> 3) % 2;
      add(bx + 1, by, 4); add(bx, by + 1, 3); add(bx + 1, by + 1, 3); add(bx + 2, by + 1, 2); add(bx + 1, by + 2, 1);
      if (ch & 64) add((bx + 3) % 4, (by + 3) % 4, 2);
      break;
    }
    case 'amber': {          // honey drops in the peat: a lit rim top-left, glowing middle, darker rim bottom-right
      if ((ch >>> 9) % 10 < 3) break;
      const bx = ch % 2, by = (ch >>> 3) % 2;
      const drop = [2, 4, 2, 2, 2, 2, 1, 1, 0];                 // 3x3 dark honey body, one highlight texel top-centre, shaded bottom-right
      for (let k = 0; k < 9; k++) add(bx + (k % 3), by + ((k / 3) | 0), drop[k]);
      if (ch & 64) { add(3 - bx, 3 - by, 2); add(3 - bx, 2 - by, 1); }
      break;
    }
    case 'lead': {           // dull cubic galena: bevelled 3x3 cube, light top and left face, dark right and bottom
      if ((ch >>> 9) % 10 < 3) break;
      const cx0 = ch % 2, cy0 = (ch >>> 3) % 2;
      const cube = [4, 3, 2, 3, 2, 1, 2, 1, 1];
      for (let k = 0; k < 9; k++) add(cx0 + (k % 3), cy0 + ((k / 3) | 0), cube[k]);
      break;
    }
    case 'zinc': {           // sphalerite: pointed resinous crystals, a tall one with a short slanted one beside it
      if ((ch >>> 9) % 10 < 2) break;
      const a = ch % 2, b = (ch >>> 3) % 2;
      add(a + 1, b, 3); add(a, b + 1, 4); add(a + 1, b + 1, 3); add(a, b + 2, 3); add(a + 1, b + 2, 2); add(a + 2, b + 2, 2); add(a + 2, b + 3, 1);
      break;
    }
    case 'fluorite': {       // purple and green cubes with a bright facet (the renderer adds the sparkle)
      if ((ch >>> 9) % 10 < 3) break;
      const GREEN = [12, 12, 10, 10, 11], cube = [4, 3, 3, 3, 2, 2, 2, 1, 1];
      const cx0 = ch % 2, cy0 = (ch >>> 3) % 2, green = (ch >>> 6) & 1;
      for (let k = 0; k < 9; k++) add(cx0 + (k % 3), cy0 + ((k / 3) | 0), green ? GREEN[cube[k]] : cube[k]);
      if (ch & 128) { const o = 2 - cx0, p = 2 - cy0; add(o + 1, p + 1, green ? 4 : 11); add(o + 2, p + 1, green ? 3 : 10); add(o + 1, p + 2, green ? 2 : 12); add(o + 2, p + 2, green ? 1 : 12); }
      break;
    }
    case 'opal': {           // milky stone: a dark-rimmed nodule with a 2x2 rainbow fleck in the middle
      if ((ch >>> 9) % 10 < 2) break;
      const f = 10 + ((ch >>> 6) & 3);
      for (let k = 0; k < 16; k++) {
        const nx = k & 3, ny = k >> 2;
        if (nx >= 1 && nx <= 2 && ny >= 1 && ny <= 2) add(nx, ny, 10 + ((f - 10 + (nx - 1) + 2 * (ny - 1)) & 3));   // the four rainbow colours
        else add(nx, ny, nx === 0 && ny === 0 ? 3 : (nx === 3 || ny === 3) ? 0 : 1);                               // lit corner, dark rim
      }
      break;
    }
    case 'amethyst': {       // a cluster of three violet crystal points growing out of the chalcedony: tall middle prism, two short ones, lit top-left faces
      if ((ch >>> 9) % 10 < 2) break;
      const ax = ch % 2, ay = (ch >>> 3) % 2, mir = (ch & 64) !== 0;
      const put = (x, y, v) => add(mir ? 3 - x : x, y, v);
      put(ax + 1, ay, 4); put(ax + 1, ay + 1, 3); put(ax + 2, ay + 1, 2); put(ax + 1, ay + 2, 2); put(ax + 2, ay + 2, 1);
      put(ax, ay + 2, 3); put(ax, ay + 3, 2);
      break;
    }
    case 'topaz': {          // a faceted blue rhombus: bright top-left facet, mid body, dark lower-right facets, a white glint
      if ((ch >>> 9) % 10 < 2) break;
      const tx0 = ch % 2, ty0 = (ch >>> 3) % 2;
      add(tx0 + 1, ty0, 4); add(tx0, ty0 + 1, 3); add(tx0 + 1, ty0 + 1, 2); add(tx0 + 2, ty0 + 1, 1); add(tx0 + 1, ty0 + 2, 1); add(tx0 + 2, ty0 + 2, 0);
      break;
    }
    case 'diamond': {        // brilliant cut: wide pale crown, narrow pavilion, one rainbow fire texel (cyan or pink) beside it. Every cell carries a stone (they come in 2-3 cell pockets).
      add(0, 0, 0); add(1, 0, 4); add(2, 0, 3); add(3, 0, 0); add(0, 1, 3); add(1, 1, 4); add(2, 1, 2); add(3, 1, 2); add(1, 2, 2); add(2, 2, 1); add(0, 2, 0); add(3, 2, 0); add(1, 3, 0); add(2, 3, 0);   // dark rim (index 0) around the stone so pockets read against kimberlite
      add(ch & 1 ? 3 : 0, 2 + ((ch >>> 4) & 1), ((ch >>> 7) & 1) ? 10 : 11);
      break;
    }
    case 'scheelite': {      // dull cream tetragonal bipyramids (diamond shaped: lit top-left, shaded bottom-right) with a two-texel cyan UV fleck beside them, on granite
      if ((ch >>> 9) % 10 < 2) break;
      const sx = ch % 2, sy = (ch >>> 3) % 2;
      const fx = sx ? 0 : 3, fy = sy ? 0 : 3; add(fx, fy, 10); add(fx, fy ? 2 : 1, 10);   // two-texel UV fleck in the free corner
      add(sx + 1, sy, 4); add(sx, sy + 1, 3); add(sx + 1, sy + 1, 3); add(sx + 2, sy + 1, 2); add(sx + 1, sy + 2, 2); add(sx + 2, sy + 2, 1);
      break;
    }
    case 'nickel': {         // pale green-silver grains in a loose cluster with an apple-green bloom (annabergite) in the corner
      if ((ch >>> 9) % 10 < 2) break;
      const nx = ch % 2, ny = (ch >>> 3) % 2;
      add(nx, ny, 3); add(nx + 1, ny, 4); add(nx + 1, ny + 1, 2); add(nx + 2, ny + 1, 3); add(nx, ny + 2, 2); add(nx + 2, ny + 2, 1);
      add(nx ? 0 : 3, ny ? 0 : 3, 10);
      break;
    }
    case 'cobalt': {         // deep blue crust with a pink bloom (erythrite): an irregular four-cell blue lump and two pink texels beside it
      if ((ch >>> 9) % 10 < 2) break;
      const cx0 = ch % 2, cy0 = (ch >>> 3) % 2;
      add(cx0, cy0, 3); add(cx0 + 1, cy0, 2); add(cx0, cy0 + 1, 2); add(cx0 + 1, cy0 + 1, 1); add(cx0 + 2, cy0 + 1, 3); add(cx0 + 1, cy0 + 2, 1);
      add(cx0 ? 0 : 3, cy0 ? 0 : 3, 10); add(cx0 ? 0 : 3, cy0 ? 1 : 2, 10);
      break;
    }
    case 'platinum': {       // bright bar-shaped flakes: a 3 x 2 block with a white lit top edge, dark rim, and a second small flake (square, not the silver's diagonal)
      if ((ch >>> 9) % 10 < 2) break;
      const px = ch % 2, py = (ch >>> 3) % 2;
      add(px, py, 4); add(px + 1, py, 4); add(px + 2, py, 3); add(px, py + 1, 3); add(px + 1, py + 1, 2); add(px + 2, py + 1, 1);
      add(px ? 0 : 3, py ? 2 : 3, 3);
      break;
    }
    case 'jade': {           // waxy green: a rounded 3 x 3 lump (soft light centre, no hard glint) with a pale vein across it
      if ((ch >>> 9) % 10 < 2) break;
      const jx = ch % 2, jy = (ch >>> 3) % 2;
      add(jx + 1, jy, 2); add(jx, jy + 1, 2); add(jx + 1, jy + 1, 3); add(jx + 2, jy + 1, 2); add(jx, jy + 2, 1); add(jx + 1, jy + 2, 2); add(jx + 2, jy + 2, 1); add(jx + 1, jy + 3, 0);
      if (ch & 64) add(jx + 2, jy, 4);
      break;
    }
    case 'sapphire': {       // a hexagonal blue stone: flat top, lit upper-left facet, mid body, dark lower-right facets, one white glint; sits in clay / granite
      if ((ch >>> 9) % 10 < 1) break;
      const sx = ch % 2, sy = (ch >>> 3) % 2;
      add(sx + 1, sy, 3); add(sx + 2, sy, 2); add(sx, sy + 1, 3); add(sx + 1, sy + 1, 4); add(sx + 2, sy + 1, 2); add(sx + 3, sy + 1, 1); add(sx, sy + 2, 2); add(sx + 1, sy + 2, 2); add(sx + 2, sy + 2, 1); add(sx + 1, sy + 3, 1); add(sx + 2, sy + 3, 0);
      break;
    }
    case 'quartz': { const qy = (ch >>> 3) % 2; add(ox, qy, 3); add(ox, qy + 1, 2); add(ox, qy + 2, 1); add(ox + 1, qy, 0); add(ox + 1, qy + 1, 0); add(ox + 1, qy + 2, 0); break; }
  }
  for (let j = 0; j < SHAPE.length; j += 3) if (SHAPE[j + 2] < 10 && SHAPE[j + 2] !== 0) {       // drop shadows first, nuggets on top
    const sx = SHAPE[j], sy = SHAPE[j + 1];
    if (sy + 1 < TX) pi[(sy + 1) * TX + sx] = 5;
    if (sx + 1 < TX) pi[sy * TX + sx + 1] = 5;
  }
  for (let j = 0; j < SHAPE.length; j += 3) pi[SHAPE[j + 1] * TX + SHAPE[j]] = SHAPE[j + 2];
}

/**
 * Rasterize chunk k of the mine into out (Uint32Array of (CH*TX)^2 texels). Returns the list of exposed
 * sparkle cells as cell indices: SPARKLY materials (silver, quartz, gold, garnet) with at least one side open to air.
 * Schist's mica flecks are painted into the texels only and never sparkle; chalk, slate, soapstone and malachite have no sparkle.
 */
export function rasterChunk(mine, k, CH, out) {
  const { w, h, mat, den, build, surface: surf } = mine;
  const cx = k % mine.cx, cy = (k / mine.cx) | 0, x0 = cx * CH, y0 = cy * CH, S = CH * TX;
  const sparks = [], vol = mine.biome === 'volcanic', old = mine.kind === 'abandoned', deco = old ? mine.deco : null;
  const hoardHost = mine.kind === 'hoard' ? HOARD_HOST : -1;   // a mineral cache (chunk 11b): its host rock (kätkökivi, clay) is drawn darker so copper and amber read against it
  out.fill(0);
  const fb = faultsOn(mine) ? faultBits(mine, k) : null;     // fault seams (chunk 12): drawn as dark cracks over the rock
  const PI = PIBUF;
  const solid = (x, y) => (x < 0 || x >= w || y >= h) ? true : y < 0 ? false : mat[y * w + x] !== 0;
  for (let ly = 0; ly < CH; ly++) {
    const y = y0 + ly; if (y >= h) break;
    for (let lx = 0; lx < CH; lx++) {
      const x = x0 + lx; if (x >= w) break;
      const i = y * w + x, m = mat[i], b = build[i];
      const base = ly * TX * S + lx * TX;
      if (!m) {
        if (b) {
          if (y > surf[x]) wallTexels(out, base, S, x, y, surf, solid, vol, glowAt(mat, w, h, x, y));
          buildTexels(out, base, S, b, y > 0 ? build[i - w] : 0, x, y, x > 0 ? build[i - 1] : 0, x < w - 1 ? build[i + 1] : 0, old);
          continue;
        }
        if (y <= surf[x]) continue;                                   // sky stays transparent
        wallTexels(out, base, S, x, y, surf, solid, vol, glowAt(mat, w, h, x, y));
        if (deco && deco[i]) decoTexels(out, base, S, deco[i], x, y);
        continue;
      }
      const id = MATERIALS[m].id, ch = h32(x * 7 + 3, y * 13 + 5);
      const aU = !solid(x, y - 1), aD = !solid(x, y + 1), aL = !solid(x - 1, y), aR = !solid(x + 1, y);
      const seam = !aU && y > 0 && mat[i - w] !== m && mat[i - w] !== 0;
      const pal = m === hoardHost ? PALDK[m][0] : PAL[m];
      if (SPARKLY.has(id) && (aU || aD || aL || aR)) sparks.push(i);
      const dk = den[i] < 200 ? 0.55 + den[i] / 200 * 0.45 : 1;
      if (ORES.has(id)) oreCell(id, x, y, ch, PI);
      else for (let t = 0; t < 16; t++) PI[t] = pattern(id, x * TX + (t & 3), y * TX + (t >> 2), t & 3, t >> 2, ch);
      for (let ty = 0; ty < TX; ty++) for (let tx = 0; tx < TX; tx++) {
        let p = PI[ty * TX + tx];
        if (aU && ty === 0) p = top(p); else if (aU && ty === 1) p = up(up(p));
        else if (seam && ty === 0) p = p >= 5 ? 6 : 1;
        if (aD && ty >= TX - 2) p = bot(p);
        if (aL && tx === 0) p = up(p);
        if (aR && tx === TX - 1) p = dn(p);
        let col = pal[p];
        if (m === BED && (aU || aD || aL || aR) && ((aU && ty === 0) || (aD && ty === TX - 1) || (aL && tx === 0) || (aR && tx === TX - 1))) col = OUTLINE;
        if (dk < 1 && col !== OUTLINE) col = PALDK[m][Math.min(DMG - 1, Math.round((dk - 0.55) / 0.45 * (DMG - 1)))][p];
        out[base + ty * S + tx] = col;
      }
      if (fb && m !== BED) { const o = ly * CH + lx; if (fb[o >> 3] & (1 << (o & 7))) seamTexels(out, base, S, x, y); }
    }
  }
  return sparks;
}

/** A fault seam cell: the rock's own texels darkened (x0.55), with a darker crack line (x0.3) zig-zagging through it. */
const shade = (c, f) => (c & 0xff000000) | (Math.round(((c >>> 16) & 255) * f) << 16) | (Math.round(((c >>> 8) & 255) * f) << 8) | Math.round((c & 255) * f);
function seamTexels(out, base, S, x, y) {
  const off = h32(x * 5 + 17, y * 11 + 3) & 1;
  for (let ty = 0; ty < TX; ty++) {
    const cx = 1 + ((ty + off) >> 1 & 1);
    for (let tx = 0; tx < TX; tx++) { const j = base + ty * S + tx, c = out[j]; if (c) out[j] = shade(c, tx === cx ? 0.3 : 0.55) >>> 0; }
  }
}
/** Dug space: darkened layer-coloured blocks with mortar, ambient occlusion and a 1-texel outline next to rock. */
/** Wall kind (5 amethyst, 6 topaz, 7 chalcedony) when a crystal cell is within 3 cells (nearest wins), else 0. */
function glowAt(mat, w, h, x, y) {
  let best = 0, bd = 99;
  for (let dy = -3; dy <= 3; dy++) {
    const yy = y + dy; if (yy < 0 || yy >= h) continue;
    for (let dx = -3; dx <= 3; dx++) {
      const xx = x + dx; if (xx < 0 || xx >= w) continue;
      const k = GLOW_KIND[mat[yy * w + xx]];
      if (k && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = k; }
    }
  }
  return best;
}
function wallTexels(out, base, S, x, y, surf, solid, vol = false, glow = 0) {
  const depthM = (y - surf[x]) / 4;
  const kind = glow ? glow : vol ? (depthM < 8 ? 3 : 4) : depthM < 8 ? 0 : depthM < 15 ? 1 : 2;
  const sU = solid(x, y - 1), sD = solid(x, y + 1), sL = solid(x - 1, y), sR = solid(x + 1, y);
  const sUL = solid(x - 1, y - 1), sUR = solid(x + 1, y - 1), sDL = solid(x - 1, y + 1), sDR = solid(x + 1, y + 1);
  const sU2 = solid(x, y - 2), sD2 = solid(x, y + 2), sL2 = solid(x - 2, y), sR2 = solid(x + 2, y);
  for (let ty = 0; ty < TX; ty++) for (let tx = 0; tx < TX; tx++) {
    const wx = x * TX + tx, wy = y * TX + ty, r = h32(wx + 911, wy) & 255;
    // distance (texels) to the nearest solid neighbour edge
    let d = 9;
    if (sU) d = Math.min(d, ty + 1); if (sD) d = Math.min(d, TX - ty);
    if (sL) d = Math.min(d, tx + 1); if (sR) d = Math.min(d, TX - tx);
    if (sUL) d = Math.min(d, Math.max(tx + 1, ty + 1)); if (sUR) d = Math.min(d, Math.max(TX - tx, ty + 1));
    if (sDL) d = Math.min(d, Math.max(tx + 1, TX - ty)); if (sDR) d = Math.min(d, Math.max(TX - tx, TX - ty));
    if (sU2) d = Math.min(d, ty + 1 + TX); if (sD2) d = Math.min(d, 2 * TX - ty);
    if (sL2) d = Math.min(d, tx + 1 + TX); if (sR2) d = Math.min(d, 2 * TX - tx);
    const cardinal1 = (sU && ty === 0) || (sD && ty === TX - 1) || (sL && tx === 0) || (sR && tx === TX - 1);
    if (cardinal1) { out[base + ty * S + tx] = OUTLINE; continue; }
    const row = Math.floor(wy / 4), off = (row & 1) * 4;
    const mortar = (((wx + off) % 8 === 0) || wy % 4 === 0) && r >= 40;
    const shade = mortar ? 5 : r < 70 ? 1 : r > 200 ? 3 : 2;
    out[base + ty * S + tx] = WALLAO[kind][shade][d > 6 ? 0 : d][sD && !sU ? 1 : 0];
  }
}

/** Render-only timber supports of the abandoned mine (mine.deco): a post (2 texels wide), a cap beam under the drift ceiling, a rotted stub. Drawn over the back wall only. */
function decoTexels(out, base, S, kind, x, y) {
  for (let ty = 0; ty < TX; ty++) for (let tx = 0; tx < TX; tx++) {
    const wx = x * TX + tx, wy = y * TX + ty;
    let c = 0;
    if (kind === 2) {            // beam: 3 texel rows, light on top, shadow below, a nail
      if (ty === 0) c = OLDW[4]; else if (ty === 1) c = (wx & 7) === 3 ? OLDW[1] : OLDW[3]; else if (ty === 2) c = OLDW[1];
    } else if (kind === 1 || kind === 3) {   // post / stub (3 cells hanging from the cap beam): two texels wide, lit left, dark right, a crack now and then
      if (tx === 1) c = (h32(wx, wy >> 1) & 7) === 0 ? OLDW[1] : OLDW[4]; else if (tx === 2) c = OLDW[2];
      else if (tx === 0 && ty === 0) c = OLDW[0];
    }
    if (c) out[base + ty * S + tx] = c;
  }
}

/** Ladders, platforms, rope and beacons drawn over the back wall. */
function buildTexels(out, base, S, b, above, x, y, left = 0, right = 0, old = false) {
  const W = old ? OLDW : WOOD, ch = old ? h32(x * 5 + 1, y * 3 + 7) : 0;
  for (let ty = 0; ty < TX; ty++) for (let tx = 0; tx < TX; tx++) {
    const wx = x * TX + tx, wy = y * TX + ty;
    let c = 0;
    if (b === 1) {               // ladder: rails at the cell sides, a rung every cell. Worn (abandoned mine): grey timber, a rung missing here and there, a rail splintered off now and then
      if (tx === 0) c = (old && (ch & 15) === 0 && ty > 1) ? 0 : W[3]; else if (tx === TX - 1) c = (old && ((ch >> 4) & 15) === 0 && ty < 2) ? 0 : W[1];
      else if (ty === 1) c = (old && ((ch >> 8) & 7) === 0) ? 0 : W[4]; else if (ty === 2) c = (old && ((ch >> 8) & 7) === 0) ? 0 : W[0];
    } else if (b === 2) {        // platform: two-row plank with board joints
      if (ty === 0) c = wx % 8 === 0 ? WOOD[1] : WOOD[4];
      else if (ty === 1) c = wx % 8 === 0 ? WOOD[0] : WOOD[2];
      else if (ty === 2 && !above) c = WOOD[0];
    } else if (b === 3) {        // rope: twisted strand
      const s = (wy >> 1) & 1;
      if (tx === 1 + s) c = ROPE2[0]; else if (tx === 2 - s) c = ROPE2[1];
    } else if (b === 5) {        // elevator shaft: a timber post (2 texels) on each outer side with an iron guide strip, a cross beam every 8 rows, open in between
      const lp = left !== 5, rp = right !== 5;
      if (lp && tx <= 1) c = tx === 0 ? IRON[2] : WOOD[3];
      else if (rp && tx >= TX - 2) c = tx === TX - 1 ? IRON[0] : WOOD[2];
      else if (ty === 0 && y % 8 === 0) c = (lp || rp) && (wx & 1) ? WOOD[3] : WOOD[1];
      else if (ty === 1 && y % 8 === 0) c = WOOD[0];
      else if ((lp || rp) && ty === 2 && y % 4 === 0) c = WOOD[1];            // brace stub every 4 rows, so the shaft reads as timbered at any zoom
    } else {                     // beacon: stone body, lamp on top
      if (above !== 4) c = ty < 2 ? LAMP[(tx + ty) & 1] : (tx === 0 || tx === TX - 1) ? STONE[0] : LAMP[0];
      else c = (wy % 4 === 0 || (wx + ((wy >> 2) & 1) * 2) % 4 === 0) ? STONE[0] : STONE[(tx + ty) & 1 ? 1 : 2];
    }
    if (c) out[base + ty * S + tx] = c;
  }
}

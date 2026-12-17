// F3 / triple-tap top-left corner debug panel. ctx = {
//   state, getMine(), regenerate(seed), setSpeed(n), getCam() , cellPx() }
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { BIOME_IDS, zoneKinds, deepKindOf } from '../../mine/data/biomes.js';
import { createZonePlan, zoneMap, zoneVer } from '../../mine/model/zones.js';

// Kartta 2 (K3 / K4): a throwaway new game on map code 3 (Manner v2) or 2 (Saaristo v2) while the menu still starts code 1 (until K6). The flag lives in sessionStorage: the next "Uusi peli" from the menu uses
// that map and its slot name says so; the panel buttons set the flag and reload to the menu. One-shot: the next "Uusi peli" consumes the flag (consumeDevMapCode), so later games are classic again. Delete the slot afterwards.
// The flag holds the map code ('2' | '3'; '1' = the K3 flag = code 3).
const DEV_MAP_KEY = 'kaivos:devMap3';
/** The pending dev map code: 2, 3 or 0 (none). */
export const devMapCode = () => { try { const v = sessionStorage.getItem(DEV_MAP_KEY); return v === '2' ? 2 : v === '3' || v === '1' ? 3 : 0; } catch (e) { return 0; } };
/** Reads the flag and clears it (the next new game takes it, once). */
export const consumeDevMapCode = () => { const c = devMapCode(); if (c) setDevMapCode(0); return c; };
/** `code`: 2 | 3 sets the flag, anything falsy (0 / false) clears it; `true` = 3 (the K3 call). */
export const setDevMapCode = (code) => { try { const c = code === true ? 3 : code; if (c === 2 || c === 3) sessionStorage.setItem(DEV_MAP_KEY, String(c)); else sessionStorage.removeItem(DEV_MAP_KEY); } catch (e) { /* no storage: no toggle */ } };

export function createDebug(root, ctx) {
  let el = null, graph = null, grid = null, speed = 1, showChunks = false, showZones = false, zgrid = null, zkey = '';
  const zonePick = new Set(['bog', 'karst', 'volcanic']);     // zones of the next v6 dev mine
  const frames = new Float32Array(120); let fi = 0, acc = 0, nAcc = 0, fpsText = null, seedText = null;

  // 44x44 hot corner: triple tap opens the panel
  const corner = h('div', { class: 'dev-corner', 'aria-hidden': 'true' });
  let taps = [];
  corner.addEventListener('pointerdown', (e) => {
    const now = performance.now(); taps = taps.filter((x) => now - x < 700); taps.push(now);
    if (taps.length >= 3) { taps = []; api.toggle(); }
    e.stopPropagation();
  });
  root.append(corner);

  const add = (obj, n) => { for (const k of Object.keys(obj)) obj[k] = Math.round((obj[k] + n) * 100) / 100; };
  const btn = (key, fn, vars) => h('button', { class: 'btn small', type: 'button', text: t(key, vars), onclick: fn });

  function build() {
    const st = ctx.state;
    seedText = h('p', { class: 'muted' });
    fpsText = h('p', { class: 'muted' });
    graph = h('canvas', { width: 240, height: 48, class: 'fps-graph' });
    const depth = h('input', { type: 'number', min: 0, max: 1000, value: 20, 'aria-label': t('ui.dbg.depth') });
    const seedIn = h('input', { type: 'number', 'aria-label': t('ui.dbg.seed'), value: st.mine.seed });
    el = h('div', { class: 'dev-panel panel', role: 'dialog', 'aria-label': t('ui.dbg.title') },
      h('h3', { text: t('ui.dbg.title') }), seedText, fpsText, graph,
      h('div', { class: 'row' }, seedIn, btn('ui.dbg.regen', () => ctx.regenerate(+seedIn.value >>> 0)), btn('ui.dbg.regenRandom', () => ctx.regenerate((Math.random() * 2 ** 32) >>> 0))),
      h('p', { class: 'muted', text: t('ui.dbg.biome') }),
      h('div', { class: 'row' }, BIOME_IDS.map((b) => h('button', { class: 'btn small', type: 'button', 'data-biome': b, text: t('mine.biome.' + b), onclick: () => ctx.regenerate((Math.random() * 2 ** 32) >>> 0, { biome: b, all: true }) }))),
      h('div', { class: 'row' }, btn('ui.dbg.deep', () => {   // debug: 150 m mine (ten fake drill sites), every mineral unlocked, a fresh v5 mine
        const d = st.map.drills || (st.map.drills = []); for (let i = d.length; i < 10; i++) d.push('dbg' + i);
        ctx.regenerate((Math.random() * 2 ** 32) >>> 0, { biome: st.mine.biome || 'home', all: true });
      })),
      h('p', { class: 'muted', text: t('ui.dbg.zones') }),
      h('div', { class: 'row dbg-legend' }, zoneKinds().flatMap((b) => [b, deepKindOf(b)]).filter(Boolean).map((k) => h('span', { 'data-legend': k, style: 'border-left:10px solid ' + ZCOL[k] + ';padding:0 6px 0 3px;font-size:11px', text: t('mine.biome.' + k) }))),
      h('div', { class: 'row' }, zoneKinds().map((b) => h('button', { class: 'btn small' + (zonePick.has(b) ? ' on' : ''), type: 'button', 'data-zone': b, 'aria-pressed': String(zonePick.has(b)), text: t('mine.biome.' + b),
        onclick: (e) => { if (zonePick.has(b)) zonePick.delete(b); else zonePick.add(b); e.currentTarget.classList.toggle('on', zonePick.has(b)); e.currentTarget.setAttribute('aria-pressed', String(zonePick.has(b))); } }))),
      h('div', { class: 'row' }, btn('ui.dbg.deep6', () => {   // debug: v6 dev mine (row-local generator, uncapped depth): 600 m, wide, with the picked zones
        const d = st.map.drills || (st.map.drills = []); for (let i = d.length; i < 55; i++) d.push('dbg' + i);
        ctx.regenerate((Math.random() * 2 ** 32) >>> 0, { biome: 'home', all: true, dev6: true, zones: zoneKinds().filter((b) => zonePick.has(b)) });
      }), btn('ui.dbg.zoneOutline', () => { showZones = !showZones; if (!showZones) clearZones(); })),
      h('div', { class: 'row' }, [3, 2].map((code) => h('button', { class: 'btn small' + (devMapCode() === code ? ' on' : ''), type: 'button', 'data-dev-map': String(code), 'aria-pressed': String(devMapCode() === code), text: t('ui.dbg.map' + code),
        onclick: (e) => { const on = devMapCode() !== code; setDevMapCode(on ? code : 0); for (const b of e.currentTarget.parentNode.querySelectorAll('[data-dev-map]')) { const o = devMapCode() === +b.dataset.devMap; b.classList.toggle('on', o); b.setAttribute('aria-pressed', String(o)); } } })),
        [3, 2].map((code) => btn('ui.dbg.map' + code + 'New', () => { setDevMapCode(code); location.reload(); }))),
      h('div', { class: 'row' }, btn('ui.dbg.x1', () => { speed = 1; ctx.setSpeed(1); }), btn('ui.dbg.x4', () => { speed = 4; ctx.setSpeed(4); })),
      h('div', { class: 'row' }, btn('ui.dbg.money', () => { st.money += 1000; }), btn('ui.dbg.minerals', () => { MATERIALS.forEach((m, i) => { if (i === 0 || !m.cls || m.cls === 'base' || m.id === 'bedrock') return; const k = String(i); st.backpack.items[k] = (st.backpack.items[k] || 0) + 20; }); }), btn('ui.dbg.wood', () => { st.backpack.items.wood = (st.backpack.items.wood || 0) + 20; })),
      h('div', { class: 'row' }, depth, btn('ui.dbg.jump', () => {
        const m = ctx.getMine(); if (!m) return;
        const x = Math.round(m.player.x); m.player.y = (m.surface ? m.surface[x] : 0) + Math.max(0, +depth.value) * 4; m.player.vx = m.player.vy = 0;
      })),
      ctx.multiplayer ? h('p', { class: 'muted', text: t('net.dbg.title') }) : null,
      ctx.multiplayer ? h('div', { class: 'row' }, btn('net.dbg.host', () => { if (ctx.multiplayer.host()) api.toggle(false); })) : null,   // js/net over BroadcastChannel: a second tab joins with ?mp=join
      ctx.multiplayer ? h('p', { class: 'muted', text: t('net.dbg.hostNote') }) : null,
      h('div', { class: 'row' }, btn('ui.dbg.chunks', () => { showChunks = !showChunks; if (!showChunks) clearGrid(); }), btn('ui.close', () => api.toggle(false))));
    root.append(el);
  }
  function clearGrid() { if (grid) { grid.remove(); grid = null; } }
  function clearZones() { if (zgrid) { zgrid.remove(); zgrid = null; } zkey = ''; }
  const ZCOL = { bog: '#7a5cff', karst: '#41d3ff', desert: '#ffb02e', volcanic: '#ff4f3d', fells: '#9fe8ff', river: '#2f9cff', crater: '#ff8a3d', riverDeep: '#0a3d8f', craterDeep: '#a33c00', bogDeep: '#c026d3', karstDeep: '#0b5fff', desertDeep: '#7a4a00', fellsDeep: '#2ee6a6' };   // deep variants (v7): distinct, darker / saturated

  // zone outlines of a zoned v6 mine: the cells whose zone differs from their right / lower neighbour, drawn over the visible rows (redrawn when the camera moves a cell)
  function drawZones() {
    const m = ctx.getMine(); if (!m || !m.zones || !m.zones.length) { clearZones(); return; }
    const w = window.innerWidth, hh = window.innerHeight, cp = ctx.cellPx(), cam = m.cam || { x: 0, y: 0 };
    const key = [Math.floor(cam.x), Math.floor(cam.y), w, hh, cp, m.h, m.seed].join();
    if (key === zkey && zgrid) return;
    zkey = key;
    if (!zgrid) { zgrid = h('canvas', { class: 'dev-grid' }); root.append(zgrid); }
    if (zgrid.width !== w || zgrid.height !== hh) { zgrid.width = w; zgrid.height = hh; }
    const c = zgrid.getContext('2d'); c.clearRect(0, 0, w, hh);
    const pk = [m.seed >>> 0, m.w, m.zones.join(), zoneVer(m.genVersion)].join();
    if (!m.zplan || m.zplanKey !== pk) { m.zplan = createZonePlan(m.seed, m.w, m.zones, zoneVer(m.genVersion)); m.zplanKey = pk; }
    const y0 = Math.max(0, Math.floor(cam.y) - 1), y1 = Math.min(m.h, Math.ceil(cam.y + hh / cp) + 2), x0 = Math.max(0, Math.floor(cam.x) - 1), x1 = Math.min(m.w, Math.ceil(cam.x + w / cp) + 2);
    const zm = m.zplan && zoneMap(m.zplan, y0, y1, x0, x1);
    for (let y = y0; y < y1 - 1; y++) for (let x = x0; x < x1 - 1; x++) {
      const i = (y - y0) * m.w + x, a = zm.code[i];
      if (a === zm.code[i + 1] && a === zm.code[i + m.w]) continue;
      c.fillStyle = ZCOL[m.zplan.kinds[(a || zm.code[i + 1] || zm.code[i + m.w]) - 1]] || '#fff';
      c.fillRect((x - cam.x) * cp, (y - cam.y) * cp, cp, cp);
    }
  }

  function drawGrid() {
    const m = ctx.getMine(); if (!m) return;
    if (!grid) { grid = h('canvas', { class: 'dev-grid' }); root.append(grid); }
    const w = window.innerWidth, hh = window.innerHeight;
    if (grid.width !== w || grid.height !== hh) { grid.width = w; grid.height = hh; }
    const c = grid.getContext('2d'); c.clearRect(0, 0, w, hh);
    const cp = ctx.cellPx(), cam = m.cam || { x: 0, y: 0 };
    c.strokeStyle = 'rgba(255,79,163,.8)'; c.lineWidth = 1; c.fillStyle = '#fff'; c.font = '10px monospace';
    for (let cx = 0; cx * 32 < m.w; cx++) for (let cy = 0; cy * 32 < m.h; cy++) {
      const x = (cx * 32 - cam.x) * cp, y = (cy * 32 - cam.y) * cp;
      if (x > w || y > hh || x + 32 * cp < 0 || y + 32 * cp < 0) continue;
      c.strokeRect(Math.round(x) + .5, Math.round(y) + .5, 32 * cp, 32 * cp);
      if (m.dirtyChunk && m.dirtyChunk[cy * Math.ceil(m.w / 32) + cx]) { c.fillStyle = 'rgba(255,79,163,.25)'; c.fillRect(x, y, 32 * cp, 32 * cp); c.fillStyle = '#fff'; }
    }
  }

  const api = {
    toggle(on) {
      const want = on === undefined ? !el : on;
      if (want && !el) build(); else if (!want && el) { el.remove(); el = null; clearGrid(); }
    },
    get open() { return !!el; },
    // call once per rendered frame with the frame time in ms
    frame(dtMs) {
      frames[fi++ % frames.length] = dtMs; acc += dtMs; nAcc++;
      if (showChunks) drawGrid();
      if (showZones) drawZones();
      if (!el) return;
      if (acc > 500) {
        const fps = Math.round(1000 * nAcc / acc); acc = 0; nAcc = 0;
        fpsText.textContent = t('ui.dbg.fps', { fps, speed });
        seedText.textContent = t('ui.dbg.seedLine', { seed: ctx.state.mine.seed }) + ' · ' + t('ui.dbg.biomeNow', { biome: t('mine.biome.' + (ctx.state.mine.biome || 'home')) }) + ' · ' + t('ui.dbg.widthNow', { w: (ctx.getMine() && ctx.getMine().w) || ctx.state.mine.width || 160 });
      }
      const c = graph.getContext('2d'); c.fillStyle = '#241a22'; c.fillRect(0, 0, 240, 48);
      c.fillStyle = '#ff4fa3';
      for (let i = 0; i < frames.length; i++) {
        const v = frames[(fi + i) % frames.length]; const hgt = Math.min(48, v * 1.5);
        c.fillRect(i * 2, 48 - hgt, 2, hgt);
      }
      c.fillStyle = '#6ec6ff'; c.fillRect(0, 48 - 16.7 * 1.5, 240, 1);
    },
  };
  return api;
}

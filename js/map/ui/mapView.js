// Hex map view: own canvas + DOM bottom bar and info card. Text via t(), values via textContent.
import { t } from '../../shared/i18n.js';
import { MATERIALS, matBiome } from '../../mine/data/materials.js';
import { TERRAIN } from '../data/terrain.js';
import { MAT_CODE, SPECIAL_CODE, ABANDONED_CODE, CACHE_CODE } from '../data/codes.js';
import { RELICS } from '../data/relics.js';
import { toPixel, fromPixel, within, key, distance } from '../model/hex.js';
import { hexOf as hexAt, passableOf, codeOf } from '../model/mapApi.js';
import { bridgesVersion, reachedIslands, frontierCells, sitesAtPier, siteOf, canBuild, buildBridge, silhouetteOf, cellInfoOf, islandList, bridgePrice, bridgeKeyOf } from '../model/bridges.js';
import { mapCharacter } from '../model/character.js';
import { isleLabels } from './isleLabels.js';
import { path as findPath, stepTo, reveal } from '../model/travel.js';
import { createNextMine, newMineDepthText } from './nextMine.js';
import { claimCache, isCacheClaimed, gearQuality, gearHeld } from '../model/gear.js';
import { claimWorkshop, isWorkshopClaimed, nextWorkshopLine, workshopsOf } from '../model/workshop.js';
import { GEAR } from '../../mine/data/heat.js';
import { claimAncientMap, ancientMapsHeld, isAncientTaken, claimBiome, isBiomeClaimed, claimSpecial, isSpecialClaimed, specialSummary } from '../model/claims.js';
import { claim, isClaimed, boostDelta, boostsFor, isUnlocked, claimDrill, isDrilled, mineDepth, geodeRate, drillCount, NEXT_MINE_GV } from '../model/claims.js';
import { GEN_VERSION } from '../../mine/model/gen.js';
import { DEPTH, UNCAPPED_GV, depthFor } from '../../mine/data/depth.js';
import { FEATURES, CHAMBER } from '../../mine/data/features.js';
const fx1 = (x) => String(x).replace('.', ',');   // Finnish decimal comma
import { STEP_PRICE } from '../../shop/model/economy.js';
import { wandererAt } from '../model/wanderer.js';
import { openWanderer } from './wandererView.js';
import { bus } from '../../shared/bus.js';
import { canEnter, visitRecord } from '../../mine/model/level.js';
import { activeEvents, eventAt, timeLeft, eventRecord, pinEvents } from '../model/events.js';
import { canEnterEvent } from '../../mine/model/eventLevel.js';
import { canEnterHoard } from '../../mine/model/hoard.js';
import { hoardTier, hoardRecord, isHoardUsed } from '../model/hoardMap.js';
import { EVENT_KINDS, eventScale } from '../data/events.js';
import { qualityAt, claimTier, claimAffixes, affixesAt, activeDeposits } from '../model/quality.js';
import { QUALITY_COLOR, hoardOf } from '../data/quality.js';
import { qualityShown, qualityPending, tierLabel, tierName, depositName, affixLine, drawTierFrame, drawTierPips } from './qualityUi.js';
import { prefersReducedMotion } from '../../shared/device.js';

// biome regions: tint + pattern (colour-blind safe) + legend glyph
const BIOME_LOOK = { bog: { color: '#7fae6b', tint: 'rgba(70,110,60,.42)', ink: 'rgba(20,50,30,.55)', glyph: '≈' }, karst: { color: '#d2d6e6', tint: 'rgba(210,214,230,.38)', ink: 'rgba(60,60,90,.5)', glyph: '▲' }, desert: { color: '#ebaa46', tint: 'rgba(235,170,70,.42)', ink: 'rgba(120,70,10,.55)', glyph: '∴' },
  volcanic: { color: '#e8553a', tint: 'rgba(200,52,36,.46)', ink: 'rgba(40,6,6,.7)', glyph: '✕' },
  fells: { color: '#bfe3f7', tint: 'rgba(150,205,240,.46)', ink: 'rgba(20,50,90,.6)', glyph: '❄' },
  river: { color: '#5aa8e8', tint: 'rgba(60,140,220,.42)', ink: 'rgba(10,40,90,.6)', glyph: '〰' },      // map v2 only (chunk 9): a river along a lake shore
  crater: { color: '#b0684a', tint: 'rgba(170,96,64,.46)', ink: 'rgba(60,24,10,.65)', glyph: '◎' } };   // map v2 only: a round impact crater
const SIZE = 28; // hex circumradius: pointy-top width = 28*sqrt(3) ~ 48 px
const STEP_MS = 150;
const CSS = `
.mpv{position:fixed;inset:0;z-index:40;background:#10141f;font-family:system-ui,sans-serif;color:#eee;touch-action:none;user-select:none}
.mpv canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.mpv-top{position:absolute;left:0;right:0;top:0;z-index:2;display:flex;gap:8px;align-items:flex-start;padding:8px;pointer-events:none}
.mpv-top>*{pointer-events:auto}
.mpv-legend{font-size:12px;line-height:1.3;color:#cfd6e6;background:rgba(20,24,36,.7);border-radius:8px;padding:4px 8px;min-width:0}
.mpv-side{position:absolute;z-index:1;right:8px;top:60px;width:260px;max-height:calc(100% - 230px);overflow:auto;background:rgba(20,24,36,.92);border-radius:10px;padding:8px 10px;font-size:13px;touch-action:pan-y}
.mpv-side h3{margin:0 0 4px;font-size:14px;color:#ffd75e}
.mpv-side .note{color:#aab3c6;font-size:12px;margin:4px 0}
.mpv-side .row{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid rgba(255,255,255,.08)}
.mpv-side .sw{width:12px;height:12px;border-radius:3px;border:1px solid #000;flex:0 0 auto}
.mpv-side .nm{flex:1;min-width:0}
.mpv-side .nm small{display:block;color:#aab3c6}
.mpv-side .tg{min-width:64px;min-height:44px;border:0;border-radius:8px;font-weight:700;cursor:pointer}
.mpv-side .tg.on{background:#2f9e5b;color:#fff}.mpv-side .tg.off{background:#4a5470;color:#ccd}
.mpv-side.hide{display:none}
.mpv-pop{position:absolute;left:50%;top:50%;transform:translate(-50%,-60%);width:min(92vw,340px);background:#1d2232;border:3px solid #ffd75e;border-radius:14px;padding:14px 16px;box-shadow:0 10px 40px rgba(0,0,0,.6);z-index:5;cursor:pointer}
.mpv-pop h2{margin:0 0 2px;font-size:20px}
.mpv-pop .kind{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#aab3c6}
.mpv-pop .big{display:flex;align-items:center;gap:10px;margin:8px 0}
.mpv-pop .sw{width:28px;height:28px;border-radius:6px;border:2px solid #000}
.mpv-pop ul{margin:6px 0;padding-left:18px;font-size:14px;line-height:1.5}
.mpv-pop .new{color:#7dffa8;font-weight:700}
.mpv-pop .grp{list-style:none;margin-left:-18px;margin-top:6px;font-size:12px;letter-spacing:.04em;color:#aab3c6;text-transform:uppercase}
.mpv-pop .note{color:#aab3c6;font-size:12px}
.mpv-pop .ok{margin-top:8px;width:100%;min-height:44px;border:0;border-radius:8px;background:#3d7bd9;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
@media (max-width:760px){.mpv-legend{display:none}}
.mpv-chip{background:rgba(20,24,36,.85);border-radius:8px;padding:0 12px;min-height:44px;display:flex;align-items:center;font-weight:700}
.mpv-bar{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:6px;padding:8px;background:rgba(20,24,36,.92)}
.mpv-row{display:flex;gap:8px;align-items:center}
.mpv-btn{flex:1;min-height:44px;min-width:44px;border:0;border-radius:8px;background:#3d7bd9;color:#fff;font-size:14px;cursor:pointer;padding:4px 8px}
.mpv-btn:disabled{background:#444b5e;color:#889}
.mpv-btn.alt{background:#4a5470}.mpv-btn.go{background:#2f9e5b}
.mpv-card{font-size:13px;line-height:1.35;max-height:38vh;overflow:auto}
.mpv-card b{font-size:14px}
.mpv-bridge{margin:6px 0;padding:6px 8px;border:1px solid rgba(255,215,94,.45);border-radius:8px;background:rgba(255,215,94,.07)}
.mpv-bridge .mpv-btn{margin-top:6px;width:100%}
.mpv-side .isle{width:100%;min-height:44px;text-align:left;border:0;border-top:1px solid rgba(255,255,255,.08);background:none;color:#eee;padding:5px 0;cursor:pointer;font:inherit}
.mpv-side .isle small{display:block;color:#aab3c6}
.mpv-side .isle.far{color:#aab3c6}
.mpv-msg{position:absolute;left:0;right:0;top:60px;text-align:center;pointer-events:none}
.mpv-msg span{display:inline-block;background:rgba(20,24,36,.9);padding:6px 12px;border-radius:8px;font-size:14px;color:#ffd75e}
`;
function injectCss() {
  if (document.getElementById('mpv-css')) return;
  const s = document.createElement('style'); s.id = 'mpv-css'; s.textContent = CSS; document.head.appendChild(s);
}
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const letter = (matId) => MAT_CODE[MATERIALS[matId].id] || '?';
const matName = (id) => t('mat.' + MATERIALS[id].id);
const mmssMs = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };   // play time left of an event
const relicName = (id) => { const r = RELICS.find((x) => x.id === id); return r ? t(r.name) : id; };

function hexPath(ctx, x, y, s) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    const px = x + s * Math.cos(a), py = y + s * Math.sin(a);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function openMap(root, ctx) {
  injectCss();
  const state = ctx.state;
  reveal(state, state.map.pos.q, state.map.pos.r);

  const wrap = el('div', 'mpv');
  const canvas = el('canvas');
  wrap.appendChild(canvas);
  const top = el('div', 'mpv-top');
  const stepsChip = el('div', 'mpv-chip');
  const closeBtn = el('button', 'mpv-btn alt', t('map.close')); closeBtn.type = 'button'; closeBtn.style.flex = '0 0 auto';
  closeBtn.addEventListener('click', () => ctx.actions.close && ctx.actions.close());
  const legend = el('div', 'mpv-legend', t('map.legend'));
  top.append(stepsChip, legend, closeBtn);
  legend.style.flex = '1';
  const msgBox = el('div', 'mpv-msg');
  const bar = el('div', 'mpv-bar');
  const card = el('div', 'mpv-card');
  const row = el('div', 'mpv-row');
  const claimBtn = el('button', 'mpv-btn go', t('map.claim')); claimBtn.type = 'button';
  let claimKind = null;
  const buyBtn = el('button', 'mpv-btn', t('map.buySteps')); buyBtn.type = 'button';
  const homeBtn = el('button', 'mpv-btn alt', t('map.home')); homeBtn.type = 'button';
  const wBtn = el('button', 'mpv-btn go', t('map.wanderer.open')); wBtn.type = 'button'; wBtn.style.display = 'none';
  row.append(buyBtn, homeBtn);
  bar.append(card, claimBtn, wBtn, row);
  // ---- side panel: what the next mine gets from the map, with on/off per mineral
  const side = el('div', 'mpv-side');
  const sideBtn = el('button', 'mpv-btn alt', t('map.side.btn')); sideBtn.type = 'button'; sideBtn.style.flex = '0 0 auto';
  const narrowMap = () => wrap.clientWidth < 700;
  let sideOpen = null;
  sideBtn.addEventListener('click', () => { sideOpen = side.classList.contains('hide'); renderSide(); });
  top.insertBefore(sideBtn, closeBtn);
  const pcs = (v) => Math.round((v || 0) * 100);
  // the side panel sits below the measured top bar (its height changes with the layout) and above the bottom bar
  function placeSide() {
    const topH = top.offsetHeight, botH = bar.offsetHeight, H = wrap.clientHeight;
    side.style.top = (topH + 4) + 'px';
    if (H) side.style.maxHeight = Math.max(120, H - topH - botH - 16) + 'px';
  }
  const nextMine = createNextMine(state, { onChange: () => { if (ctx.actions.save) ctx.actions.save(); dirty = true; } });   // one instance: its open rows survive a rebuild of the panel
  let lastSideKey = '';
  /** K6 "Kartan luonne": the theme, hidden until 150 hexes are explored (not on the classic map). */
  function characterSection() {
    const ch = mapCharacter(state); if (!ch) return;
    side.appendChild(el('h3', '', t('map.character.title')));
    const line = el('div', ch.revealed ? '' : 'note', ch.revealed ? (ch.name || t('map.character.plain')) : t('map.character.hidden', { n: ch.n, need: ch.need }));
    line.dataset.character = ch.revealed ? 'revealed' : 'hidden'; side.appendChild(line);
  }
  let charHidden = (() => { const c = mapCharacter(state); return !!c && !c.revealed; })();   // one-time toast when the count crosses 150 while the map is open
  /** Island maps: the "Sillat" section (built bridges and the next price) and the "Saaret" list (tap = centre the map on the island). */
  function islandSections() {
    const list = state.map.bridges || [], n = list.length;
    side.appendChild(el('h3', '', t('bridge.side.title')));
    if (!n) side.appendChild(el('div', 'note', t('bridge.side.none')));
    const builtCells = new Set(); for (const key of list) { const site = siteOf(state, key); if (site) site.cells.forEach((c) => builtCells.add(c)); }
    const bl = isleLabels(state, [...builtCells]);            // K6: same-named islands get "(taso 2, koillinen)"
    for (const key of list) {
      const site = siteOf(state, key); if (!site) continue;
      const [ca, cb] = site.cells.slice().sort((x, y) => (silOf(x) || { ring: 0 }).ring - (silOf(y) || { ring: 0 }).ring);   // the nearer island first
      const row = el('div', 'row'), nm = el('div', 'nm', t('bridge.side.row', { a: bl.get(ca), b: bl.get(cb) }));
      nm.appendChild(el('small', '', t('bridge.side.len', { len: site.length })));
      row.appendChild(nm); side.appendChild(row);
    }
    side.appendChild(el('div', 'note', t('bridge.side.next', { price: fmt(bridgePrice(n, 7)) })));
    side.appendChild(el('h3', '', t('isles.title')));
    const claimsBy = new Map(); for (const c of state.map.claims) { const hx = hexOf(c.q, c.r); if (hx.island) claimsBy.set(hx.island, (claimsBy.get(hx.island) || 0) + 1); }
    const freeBy = new Map();
    for (const k of state.map.explored) {
      const [q, r] = k.split(',').map(Number), hx = hexOf(q, r), d = hx.disc;
      if (!hx.island || !d || (q === 0 && r === 0) || takenOf(d, q, r, k)) continue;
      freeBy.set(hx.island, (freeBy.get(hx.island) || 0) + 1);
    }
    side.appendChild(el('div', 'note', '\u2691 ' + t('isle.flag')));
    const il = islandList(state), ll = isleLabels(state, il.map((x) => x.cell), { ring: false });   // the row says the ring itself
    for (const { cell, reached } of il) {
      const sil = silOf(cell); if (!sil) continue;
      const b = el('button', 'isle' + (reached ? '' : ' far'), ll.get(cell) + ' · ' + t('isle.size.' + sil.sizeClass) + ' · ' + t('isle.ring', { ring: sil.ring }) + (sil.landmark && cell !== '0,0' ? ' ⚑' : '')); b.type = 'button';
      b.appendChild(el('small', '', cell === '0,0' ? t('isles.row.home') + ' · ' + t('isles.row.reached', { c: claimsBy.get(cell) || 0, f: freeBy.get(cell) || 0 }) : reached ? t('isles.row.reached', { c: claimsBy.get(cell) || 0, f: freeBy.get(cell) || 0 }) : t('isles.row.far')));
      b.addEventListener('click', () => { const ci = cellInfoOf(state, cell); if (ci) { cam = toPixel(ci.cq, ci.cr, SIZE); dirty = true; } });
      side.appendChild(b);
    }
  }
  /** Chunk 11: the running events (name, tier, time left in play time, distance); a tap centres the map on the event. */
  function eventSection() {
    const evs = activeEvents(state); if (!evs.length) return;
    side.appendChild(el('h3', '', t('map.event.side.title')));
    for (const ev of evs) {
      const rec = eventRecord(state, ev.key), b = el('button', 'isle' + (rec ? ' far' : ''), t('map.event.name.' + ev.theme) + ' · ' + tierName(ev.tier)); b.type = 'button';
      b.style.borderLeft = '4px solid ' + QUALITY_COLOR[ev.tier]; b.style.paddingLeft = '6px';
      b.appendChild(el('small', '', rec ? t('map.event.side.visited') : t('map.event.side.row', { t: mmssMs(timeLeft(state, ev)), d: distance(ev, { q: 0, r: 0 }), n: distance(ev, state.map.pos) })));
      b.addEventListener('click', () => { cam = toPixel(ev.q, ev.r, SIZE); dirty = true; });
      side.appendChild(b);
    }
    side.appendChild(el('div', 'note', t('map.event.side.note')));
  }
  function renderSide() {
    const open = sideOpen === null ? !narrowMap() : sideOpen;
    side.classList.toggle('hide', !open);
    sideBtn.setAttribute('aria-expanded', String(open));
    placeSide();
    const chNow = mapCharacter(state);
    if (charHidden && chNow && chNow.revealed) { charHidden = false; toast(t('map.character.toast', { name: chNow.name || t('map.character.plain') })); }
    // rebuild only when what it shows changed (it was rebuilt on every animation step, which also reset the picker's scroll and focus)
    const sk = JSON.stringify([open, state.map.claims.length, state.map.off, state.map.biomes, state.map.special, state.map.caches, state.map.workshops, state.map.ancientMaps, state.mine.chamber, state.mine.features, state.map.zonesOff, state.map.useAncient, state.map.active, state.map.mythic, state.map.claims.map((c) => c.tier), state.mine.deposits, mineDepth(state), state.mine.biome, state.mine.unlocked, state.mine.boosts, isIsl ? [bridgesVersion(state), state.map.explored.length, Math.round(state.money)] : 0, chNow ? (chNow.revealed ? 'r' : chNow.n) : 0, activeEvents(state).map((e) => e.key + (eventRecord(state, e.key) ? 'v' : '') + Math.ceil(timeLeft(state, e) / 1000)), state.map.pos]);
    if (sk === lastSideKey) return;
    lastSideKey = sk;
    side.replaceChildren(el('h3', '', t('map.side.title')),
      el('div', 'note', newMineDepthText(state)));
    if (!state.map.claims.length && !specialSummary(state).length && !ancientMapsHeld(state)) side.appendChild(el('div', 'note', t('map.side.empty')));
    nextMine.refresh(); side.appendChild(nextMine.el);   // zone toggles, rows per mineral (quality, collection bonus, Vaihda), pipes, ancient map
    characterSection();
    eventSection();
    if (isIsl) islandSections();
    side.appendChild(el('div', 'note', t('map.side.note')));
    side.appendChild(el('div', 'note', t('map.legend')));
  }
  ['pointerdown', 'wheel', 'touchstart'].forEach((ev) => side.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));
  wrap.append(top, msgBox, bar, side);
  root.appendChild(wrap);

  const g = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  let cam = toPixel(state.map.pos.q, state.map.pos.r, SIZE); // world px at screen centre
  let sel = null;          // selected target {q,r}
  let selPath = [];
  let anim = null;         // { hexes, i, t0, from }
  let piece = null;        // animated piece world pos
  let msgTimer = 0;
  let raf = 0, dirty = true, closed = false;

  function toast(text) {
    msgBox.textContent = ''; msgBox.appendChild(el('span', '', text));
    clearTimeout(msgTimer); msgTimer = setTimeout(() => { msgBox.textContent = ''; }, 2500);
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = wrap.clientWidth; H = wrap.clientHeight;
    placeSide(); buildPatterns();
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    dirty = true;
  }
  const isKnown = (q, r) => state.map.explored.includes(key(q, r));
  const w2s = (x, y) => ({ x: (x - cam.x) + W / 2, y: (y - cam.y) + (H - 120) / 2 + 20 });

  // ---- islands (map code 2, K5): names, silhouettes, ghost bridges, planks
  const isIsl = codeOf(state) === 2;
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const silMemo = new Map();
  const silOf = (cell) => { let x = silMemo.get(cell); if (!x) { x = silhouetteOf(state, cell); silMemo.set(cell, x); } return x; };
  const isleName = (cell) => { const x = silOf(cell); return t('isle.' + (cell === '0,0' ? 'home' : x && x.biome !== 'home' ? x.biome : 'plain')); };
  const nkey = (q, r) => (q + 4096) * 8192 + (r + 4096);
  const LAT = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  let decks = [], overVer = '', ghosts = [], ghostAt = new Map(), builtAt = new Map(), silMap = new Map(), silList = [];
  let buildAnim = null;      // { key, t0, rev }: the planks of a bridge that has just been built appear over 1.5 s
  function islandOverlayData() {          // derived from state.map.bridges + the explored hexes (memoised on both); nothing of it is saved
    const v = bridgesVersion(state) + ':' + state.map.explored.length;
    if (v === overVer) return;
    overVer = v; decks = []; ghosts = []; ghostAt = new Map(); builtAt = new Map(); silMap = new Map(); silList = [];
    if (!isIsl) return;
    const ex = new Set(state.map.explored), reached = reachedIslands(state), seen = new Set(), built = new Set(state.map.bridges || []);
    for (const c of reached) {
      const [a, b] = c.split(',').map(Number);
      for (const [da, db] of LAT) {
        const n = (a + da) + ',' + (b + db), key = bridgeKeyOf(c, n), site = key && siteOf(state, key);
        if (!site || seen.has(key)) continue;
        seen.add(key);
        const stands = site.ends.filter((e, i) => reached.has(site.cells[i]) && ex.has(key2(e.q, e.r)));   // the ends the player can walk to (a reached island's laituri he has seen)
        if (built.has(key)) continue;
        if (!stands.length) continue;
        const gh = { site, stands }; ghosts.push(gh);
        for (const h of site.hexes) ghostAt.set(nkey(h.q, h.r), gh);
      }
    }
    for (const key of built) {
      const site = siteOf(state, key); if (!site) continue;
      site.hexes.forEach((h, i) => builtAt.set(nkey(h.q, h.r), { i, n: site.hexes.length, key }));
      decks.push({ key, n: site.hexes.length, pts: [site.ends[0], ...site.hexes, site.ends[1]].map((e) => toPixel(e.q, e.r, SIZE)) });
    }
    for (const cell of frontierCells(state)) {
      const sil = silOf(cell); if (!sil) continue;
      const set = new Set(); for (const h of sil.hexes) { set.add(nkey(h.q, h.r)); silMap.set(nkey(h.q, h.r), sil); }
      silList.push({ cell, sil, set });
    }
  }
  const key2 = key;
  function bridgeRow(site, to, name = isleName(to)) {
    const sil = silOf(to), c = canBuild(state, site.key), box = el('div', 'mpv-bridge');
    if (c.reason === 'built') { box.appendChild(el('div', '', t('bridge.built', { name }))); return box; }
    box.appendChild(el('div', '', t('bridge.line', { name, ring: sil ? sil.ring : '?', size: sil ? t('isle.size.' + sil.sizeClass) : '', len: site.length, price: fmt(c.price) })));
    if (c.shortcut) box.appendChild(el('div', 'note', t('bridge.shortcut')));
    if (c.reason === 'money') box.appendChild(el('div', 'note', t('bridge.needMoney', { n: fmt(Math.ceil(c.price - state.money)) })));
    const btn = el('button', 'mpv-btn go', t('bridge.build')); btn.type = 'button'; btn.disabled = !c.ok || !!anim || !!buildAnim;
    btn.addEventListener('click', () => {
      pinEvents(state);                          // the running events keep the land they were placed on (a bridge never moves them)
      const pos = state.map.pos, res = buildBridge(state, site.key);
      if (!res.ok) { updateUi(); return; }
      bus.emit('sfx', { id: 'bridge' });
      if (ctx.actions.save) ctx.actions.save();
      if (still) toast(t('bridge.done'));
      else buildAnim = { key: site.key, t0: performance.now(), rev: site.ends[1].q === pos.q && site.ends[1].r === pos.r };
      updateUi(); dirty = true; if (wPanel) wPanel.refresh();
    });
    box.appendChild(btn);
    return box;
  }
  /** The bridge cards of the pier (q, r); islands of the same name at one pier are told apart by their direction. */
  function pierRows(q, r) {
    const ps = sitesAtPier(state, q, r), nl = isleLabels(state, ps.map((x) => x.to), { ring: false });
    return ps.map((x) => bridgeRow(x.site, x.to, nl.get(x.to)));
  }
  /** Tap on the sea or a ghost bridge: select the nearest bridge site of a reached island and plan the walk to its laituri. */
  function selectBridgeSite(h) {
    islandOverlayData();
    const near = ghostAt.get(nkey(h.q, h.r)) || ghosts.map((gh) => ({ gh, d: Math.min(...gh.site.hexes.map((x) => distance(x, h))) })).sort((a, b) => a.d - b.d)[0]?.gh;
    if (!near) { sel = null; selPath = []; toast(t('bridge.noGhost')); updateUi(); dirty = true; return; }
    const pos = state.map.pos;
    let best = null;
    for (const e of near.stands) { if (e.q === pos.q && e.r === pos.r) { best = { e, p: [] , here: true }; break; } const p = findPath(state, pos, e); if (p.length && (!best || p.length < best.p.length)) best = { e, p }; }
    if (!best) { sel = near.stands[0]; selPath = []; toast(t('map.noRoute')); updateUi(); dirty = true; return; }
    if (best.here) { sel = null; selPath = []; toast(t('bridge.atPier')); updateUi(); dirty = true; return; }
    sel = { q: best.e.q, r: best.e.r }; selPath = best.p; toast(t('bridge.goPier', { n: best.p.length })); updateUi(); dirty = true;
  }

  function updateUi() {
    renderSide();
    stepsChip.textContent = t('map.steps', { n: state.player.steps });
    buyBtn.disabled = state.money < STEP_PRICE * 5 || !!anim;
    const p = state.map.pos;
    const h = hexAt(state, p.q, p.r);
    card.textContent = '';
    let showClaim = false; claimKind = null;
    const title = el('b', '', p.q === 0 && p.r === 0 ? t('map.homeHex') : t('map.terrain.' + (h.terrain === 'sea' ? 'bridge' : h.terrain)) + (h.biome && h.biome !== 'home' ? ' · ' + t('map.biome.' + h.biome) : ''));   // (standing on a sea hex means a built bridge)
    card.appendChild(title);
    if (h.island) card.appendChild(el('div', 'note', t('map.island', { ring: h.ring }) + (h.laituri ? ' · ' + t('map.laituri') : '')));   // map code 2: the island's ring (taso) and a pier
    if (isIsl && h.laituri) for (const row of pierRows(p.q, p.r)) card.appendChild(row);   // K5: "Silta → Suosaari (taso 2, keskikokoinen) · 7 ruutua merta · 5 750 $ · [Rakenna silta]"
    if (h.disc && h.disc.type === 'deposit') {
      const claimed = isClaimed(state, p.q, p.r);
      const cl = claimed ? state.map.claims.find((c) => c.q === p.q && c.r === p.r) : null;
      const tier = cl ? claimTier(state, cl) : qualityAt(state, p.q, p.r), affixes = cl ? claimAffixes(state, cl) : affixesAt(state.seed, p.q, p.r, tier, h.disc.mat);
      if (qualityShown()) {
        const ln = el('div', '', t('quality.card.title', { name: matName(h.disc.mat), rarity: t('rarity.' + MATERIALS[h.disc.mat].rarity).toLowerCase(), deposit: depositName(tier) }));
        ln.style.borderLeft = '4px solid ' + QUALITY_COLOR[tier]; ln.style.paddingLeft = '6px';
        card.appendChild(ln);
        card.appendChild(el('div', '', t('quality.card.line', { tier: tierLabel(tier) }) + (claimed ? ' · ' + t('map.depositClaimed', { name: matName(h.disc.mat) }) : '')));
        if (affixes.length) { card.appendChild(el('div', 'note', t(qualityPending() ? 'quality.group.future' : 'quality.group.affixes'))); const ul = el('ul'); ul.style.cssText = 'margin:2px 0;padding-left:18px'; for (const id of affixes) ul.appendChild(el('li', '', affixLine(id, tier))); card.appendChild(ul); } else if (tier === 0) card.appendChild(el('div', 'note', t('quality.card.none')));
        if (qualityPending()) card.appendChild(el('div', 'note', t('quality.card.note')));
      } else card.appendChild(el('div', '', t(claimed ? 'map.depositClaimed' : 'map.deposit', { name: matName(h.disc.mat) })));
      if (!claimed) {
        if (!isUnlocked(state, h.disc.mat)) card.appendChild(el('div', '', t('map.unlockNew', { name: matName(h.disc.mat) })));
        const d = boostDelta(state.map.claims, h.disc.mat, h.disc.w, NEXT_MINE_GV, tier, state);
        const pc = (x) => Math.round(x * 100);
        if (qualityShown() && qualityPending()) card.appendChild(el('div', 'note', t('quality.group.now')));
        if (NEXT_MINE_GV >= 6) { const a = (boostsFor(state.map.claims, NEXT_MINE_GV, state)[h.disc.mat] || { freq: 0 }).freq; card.appendChild(el('div', '', t('map.hexCollection', { a: pc(a), b: pc(a + d.freq) }))); }   // v6: the collection bonus before and after this deposit
        else card.appendChild(el('div', '', [t('map.boostFreq', { n: pc(d.freq) }), t('map.boostYield', { n: pc(d.yield) }), t('map.boostDepth', { n: pc(d.depthShift) })].join(' · ')));
        card.appendChild(el('div', '', t('map.boostNote')));
        showClaim = true; claimKind = 'deposit';
      }
    } else if (h.disc && h.disc.type === 'biome') {
      const nm = t('mine.biome.' + h.disc.biome);
      card.appendChild(el('div', '', t('map.biomeSite', { name: nm })));
      if (isBiomeClaimed(state, h.disc.biome)) {
        card.appendChild(el('div', '', t('map.biomeSiteDone', { name: nm })));
        card.appendChild(el('div', '', t('map.biomeSiteInfo')));
      } else {
        card.appendChild(el('div', '', t('map.biomeSiteTake')));
        showClaim = true; claimKind = 'biome';
      }
    } else if (h.disc && h.disc.type === 'special') {
      const nm = t('map.special.' + h.disc.kind);
      card.appendChild(el('div', '', nm));
      const pipe6 = h.disc.kind === 'pipe' && NEXT_MINE_GV >= 6, geodeVars = { base: fx1(geodeRate(0)), max: fx1(geodeRate(FEATURES.MAX_GEODES)) };
      card.appendChild(el('div', '', t(pipe6 ? 'map.special.pipeInfo6' : 'map.special.' + h.disc.kind + 'Info', geodeVars)));
      if (isSpecialClaimed(state, p.q, p.r)) {
        const sr = specialSummary(state).find((x) => x.kind === h.disc.kind);
        card.appendChild(el('div', '', pipe6 ? t('map.special.done6', { name: nm }) : h.disc.kind === 'geode' ? t('map.special.doneGeode', { name: nm, x: fx1(geodeRate(sr.next)) }) : t(sr.next === 1 && h.disc.kind === 'pipe' ? 'map.special.done1' : 'map.special.done', { name: nm, n: sr.next })));
        const capN = h.disc.kind === 'geode' ? FEATURES.MAX_GEODES : FEATURES.MAX_PIPES;
        if (sr.count >= (h.disc.kind === 'geode' ? capN - FEATURES.FIRST_GEODES + 1 : capN)) card.appendChild(el('div', 'note', t('map.special.maxed')));
      }
      else { card.appendChild(el('div', '', t('map.special.take'))); showClaim = true; claimKind = 'special'; }
    } else if (h.disc && h.disc.type === 'ancientMap') {
      card.appendChild(el('div', '', t('map.ancient')));
      card.appendChild(el('div', '', t('map.ancientInfo')));
      if (isAncientTaken(state, p.q, p.r)) card.appendChild(el('div', '', t('map.ancientDone', { n: ancientMapsHeld(state) })));
      else if (ancientMapsHeld(state) >= CHAMBER.MAX_HELD) card.appendChild(el('div', 'note', t('map.ancientFull', { n: CHAMBER.MAX_HELD })));
      else { card.appendChild(el('div', '', t('map.special.take'))); showClaim = true; claimKind = 'ancient'; }
    } else if (h.disc && h.disc.type === 'cache') {
      const kind = h.disc.kind, q = gearQuality(2);
      card.appendChild(el('div', '', t('map.cache') + ' · ' + t('map.cache.' + kind)));
      const tierLine = el('div', 'note', t('quality.tier.' + q)); tierLine.style.color = QUALITY_COLOR[q]; card.appendChild(tierLine);
      if (isCacheClaimed(state, p.q, p.r)) card.appendChild(el('div', '', t('map.cacheDone')));
      else { card.appendChild(el('div', '', t('map.cacheInfo', { kind: t('gear.kind.' + kind) }))); card.appendChild(el('div', '', t('map.cacheOpen'))); showClaim = true; claimKind = 'cache'; }
    } else if (h.disc && h.disc.type === 'abandoned') {
      const rec = visitRecord(state, p.q, p.r);
      card.appendChild(el('div', '', t('map.abandoned')));
      card.appendChild(el('div', '', t('map.abandonedInfo')));
      if (rec) card.appendChild(el('div', rec.opened ? '' : 'note', t(rec.opened ? 'map.abandonedDone' : 'map.abandonedGone')));    // looted: "Tyhjennetty"; visited without the chest: the shafts have collapsed
      else if (canEnter(state, p.q, p.r).ok && ctx.actions.enterLevel) { card.appendChild(el('div', '', t('map.abandonedOnce'))); showClaim = true; claimKind = 'abandoned'; }
    } else if (h.disc && h.disc.type === 'workshop') {   // Mestaripaja (chunk 10): each claim opens the next workshop line in the shop
      card.appendChild(el('div', '', t('map.workshop')));
      card.appendChild(el('div', '', t('map.workshopInfo')));
      const nx = nextWorkshopLine(state);
      if (isWorkshopClaimed(state, p.q, p.r)) { const c = workshopsOf(state).find((x) => x.q === p.q && x.r === p.r); card.appendChild(el('div', '', c && c.line ? t('map.workshopDone', { line: t('up.' + c.line) }) : t('map.workshopDoneAll'))); }
      else { card.appendChild(el('div', '', nx ? t('map.workshopNext', { line: t('up.' + nx) }) : t('map.workshopAll'))); showClaim = true; claimKind = 'workshop'; }
    } else if (h.disc && h.disc.type === 'mineralCache') {   // Mineraalikätkö (chunk 11b): "Avaa kätkö" opens "Täytä kätkö" (one visit)
      const tier = hoardTierOf(p.q, p.r), H = hoardOf(tier), rec = hoardRecord(state, p.q, p.r);
      const ln = el('div', '', t('map.hoard.card', { tier: tierLabel(tier), pts: H.points, slots: H.slots, t: mmssMs(H.secs * 1000) })); ln.style.borderLeft = '4px solid ' + QUALITY_COLOR[tier]; ln.style.paddingLeft = '6px';
      card.appendChild(ln);
      card.appendChild(el('div', '', t('map.hoard.info', { cap: t('rarity.' + H.cap).toLowerCase() })));
      if (rec) card.appendChild(el('div', 'note', t(rec.res ? 'map.hoard.done' : 'map.hoard.used')));
      else {
        const ce = canEnterHoard(state, p.q, p.r);
        card.appendChild(el('div', 'note', t(ce.ok ? 'map.hoard.once' : 'map.hoard.' + ce.reason)));
        if (ce.ok && ctx.actions.openHoard) { showClaim = true; claimKind = 'hoard'; }
      }
    } else if (h.disc && h.disc.type === 'drill') {
      const depth = mineDepth(state);
      card.appendChild(el('div', '', t('map.drill')));
      if (isDrilled(state, p.q, p.r)) card.appendChild(el('div', '', t('map.drillDone', { n: depth })));
      else {
        const oldMine = (state.mine.genVersion | 0) < UNCAPPED_GV;
        if (oldMine && depth >= DEPTH.MAX_M) card.appendChild(el('div', '', t(GEN_VERSION >= UNCAPPED_GV ? 'map.drillMax' : 'map.drillBanked', { max: DEPTH.MAX_M })));   // the claim still counts (banked); the 'deeper new mine' wording only once v6 is the current generator
        else card.appendChild(el('div', '', t('map.drillInfo', { step: DEPTH.STEP_M, from: depth, to: depthFor(drillCount(state) + 1, state.mine.genVersion) })));
        showClaim = true; claimKind = 'drill';
      }
    }
    const evHere = eventAt(state, p.q, p.r);
    if (evHere) {                                    // chunk 11: a running event on this hex (never on a find)
      const K = EVENT_KINDS[evHere.theme], rec = eventRecord(state, evHere.key);
      const ln = el('div', '', t('map.event.card.title', { name: t('map.event.name.' + K.id), tier: tierLabel(evHere.tier) })); ln.style.borderLeft = '4px solid ' + QUALITY_COLOR[evHere.tier]; ln.style.paddingLeft = '6px';
      card.appendChild(ln);
      card.appendChild(el('div', '', t('map.event.card.mats', { list: K.mats.map((m) => matName(MATERIALS.findIndex((x) => x.id === m.id))).join(', '), p: Math.round(evHere.bonus * 100) })));
      card.appendChild(el('div', '', t('map.event.card.left', { t: mmssMs(timeLeft(state, evHere)) })));
      if (!rec && eventScale(evHere.slot) < 1) card.appendChild(el('div', 'note', t('map.event.card.small', { p: Math.round(eventScale(evHere.slot) * 100) })));
      if (rec) card.appendChild(el('div', 'note', t(rec.prize ? 'map.event.card.doneprize' : 'map.event.card.done')));
      else {
        const ce = canEnterEvent(state, p.q, p.r);
        card.appendChild(el('div', 'note', t(ce.ok ? 'map.event.card.once' : 'map.event.card.' + ce.reason)));
        if (ce.ok && ctx.actions.enterLevel) { showClaim = true; claimKind = 'event'; }
      }
    }
    const meet = wandererAt(state, p.q, p.r);
    if (meet) card.appendChild(el('div', '', t('map.wanderer.here')));
    wBtn.style.display = meet ? '' : 'none'; wBtn.disabled = !!anim;
    const atCap = claimKind === 'drill' && (state.mine.genVersion | 0) < UNCAPPED_GV && mineDepth(state) >= DEPTH.MAX_M;
    claimBtn.textContent = t(claimKind === 'drill' ? (atCap ? 'map.drillBank' : 'map.drillClaim') : claimKind === 'biome' ? 'map.biomeClaim' : claimKind === 'ancient' ? 'map.ancient.claim' : claimKind === 'special' ? 'map.special.claim' : claimKind === 'abandoned' ? 'map.abandoned.enter' : claimKind === 'event' ? 'map.event.enter' : claimKind === 'cache' ? 'map.cache.claim' : claimKind === 'workshop' ? 'map.workshop.claim' : claimKind === 'hoard' ? 'map.hoard.open' : 'map.claim');
    claimBtn.style.display = showClaim ? '' : 'none';
    claimBtn.disabled = !!anim;
    homeBtn.disabled = !!anim;
    if (sel && selPath.length) {
      card.appendChild(el('div', '', t('map.routeTap', { n: selPath.length })));
    } else if (sel) {
      card.appendChild(el('div', '', t('map.noRoute')));
    }
  }

  // ---- drawing
  const still = prefersReducedMotion();
  let wantShimmer = false;
  function drawIcon(kind, x, y, mat, tier = 0, faded = false) {
    g.save(); g.translate(x, y);
    if (kind === 'deposit') {
      const c = MATERIALS[mat].color;
      if (qualityShown() && tier > 0 && drawTierFrame(g, tier, Date.now(), still || faded)) wantShimmer = true;       // frame behind the gem (Eeppinen and up), pips below it (Tavallinen..Harvinainen)
      g.fillStyle = c; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, -11); g.lineTo(10, -2); g.lineTo(6, 9); g.lineTo(-6, 9); g.lineTo(-10, -2); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText(letter(mat), 0, 1); g.fillText(letter(mat), 0, 1);
      if (qualityShown() && tier > 0) drawTierPips(g, tier);
    } else if (kind === 'pin') {           // the active deposit of a mineral: a gold map pin (shape, not only colour) at the lower left of the hex
      g.translate(-12, -9);
      g.fillStyle = '#ffd75e'; g.strokeStyle = '#000'; g.lineWidth = 2; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(0, 9); g.bezierCurveTo(-8, -1, -6, -9, 0, -9); g.bezierCurveTo(6, -9, 8, -1, 0, 9); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#000'; g.beginPath(); g.arc(0, -3, 2.2, 0, 6.3); g.fill();
    } else if (kind === 'claimed') {       // taken: green badge with a check mark (shape, not only colour)
      g.translate(10, -10);
      g.fillStyle = '#2fb35a'; g.strokeStyle = '#0b1a10'; g.lineWidth = 2;
      g.beginPath(); g.arc(0, 0, 7, 0, 6.3); g.fill(); g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(-3.5, 0); g.lineTo(-1, 2.8); g.lineTo(3.8, -2.8); g.stroke();
    } else if (kind === 'open') {          // not taken yet: dashed gold ring = "something to get here"
      g.strokeStyle = '#ffd75e'; g.lineWidth = 2; g.setLineDash([4, 3]); g.beginPath(); g.arc(0, 0, 15, 0, 6.3); g.stroke(); g.setLineDash([]);
    } else if (kind === 'steps') {         // footprints on hexes the player has walked
      g.fillStyle = 'rgba(255,255,255,.55)';
      for (const [dx, dy, a] of [[-6, 13, -0.3], [-1, 9, -0.3], [4, 13, 0.3], [9, 9, 0.3]]) { g.save(); g.translate(dx, dy); g.rotate(a); g.beginPath(); g.ellipse(0, 0, 1.6, 2.6, 0, 0, 6.3); g.fill(); g.restore(); }
    } else if (kind === 'relic') {
      g.fillStyle = '#b8782f'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.fillRect(-9, -3, 18, 12); g.strokeRect(-9, -3, 18, 12);
      g.beginPath(); g.arc(0, -3, 9, Math.PI, 0); g.fill(); g.stroke();
      g.fillStyle = '#ffd75e'; g.fillRect(-2, 1, 4, 5);
    } else if (kind === 'tower') {
      g.fillStyle = '#8a8f9c'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-6, 10); g.lineTo(-5, -6); g.lineTo(-8, -6); g.lineTo(-8, -11); g.lineTo(-3, -11); g.lineTo(-3, -8); g.lineTo(3, -8); g.lineTo(3, -11); g.lineTo(8, -11); g.lineTo(8, -6); g.lineTo(5, -6); g.lineTo(6, 10); g.closePath(); g.fill(); g.stroke();
    } else if (kind === 'drill') {          // drill rig: frame + bit
      g.fillStyle = '#5b6170'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-9, 9); g.lineTo(0, -12); g.lineTo(9, 9); g.closePath(); g.stroke();
      g.fillRect(-2, -8, 4, 14); g.strokeRect(-2, -8, 4, 14);
      g.fillStyle = '#ffd75e'; g.beginPath(); g.moveTo(-3, 6); g.lineTo(3, 6); g.lineTo(0, 12); g.closePath(); g.fill(); g.stroke();
    } else if (kind === 'biome') {         // biome site: a round plaque with the biome's own mark (reed / stalactites / cactus)
      g.fillStyle = '#f4efe0'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.beginPath(); g.arc(0, 0, 12, 0, 6.3); g.fill(); g.stroke();
      g.strokeStyle = '#222'; g.fillStyle = '#222'; g.lineWidth = 2; g.lineCap = 'round';
      if (mat === 'bog') { for (const dx of [-5, 0, 5]) { g.beginPath(); g.moveTo(dx, 7); g.lineTo(dx, -3); g.stroke(); g.beginPath(); g.ellipse(dx, -5, 1.6, 3, 0, 0, 6.3); g.fill(); } }
      else if (mat === 'karst') { g.beginPath(); g.moveTo(-8, -7); g.lineTo(8, -7); g.lineTo(5, -7); g.lineTo(3, 2); g.lineTo(0, -7); g.lineTo(-3, 6); g.lineTo(-5, -7); g.closePath(); g.fill(); }
      else if (mat === 'volcanic') { g.beginPath(); g.moveTo(-9, 8); g.lineTo(-3, -4); g.lineTo(-5, -7); g.lineTo(5, -7); g.lineTo(3, -4); g.lineTo(9, 8); g.closePath(); g.fill(); g.fillStyle = '#e8553a'; g.beginPath(); g.moveTo(-1.5, -9); g.lineTo(0, -12); g.lineTo(1.5, -9); g.closePath(); g.fill(); }
      else if (mat === 'river') { g.lineWidth = 2; for (const dy of [-3, 3]) { g.beginPath(); g.moveTo(-8, dy); g.quadraticCurveTo(-4, dy - 4, 0, dy); g.quadraticCurveTo(4, dy + 4, 8, dy); g.stroke(); } }   // two waves (map v2)
      else if (mat === 'crater') { g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 7, 0, 6.3); g.stroke(); g.beginPath(); g.arc(0, 0, 2.5, 0, 6.3); g.fill(); }   // a ring with a core (map v2)
      else if (mat === 'fells') { g.lineWidth = 2; for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3 + Math.PI / 2, cx = Math.cos(a) * 8, cy = Math.sin(a) * 8; g.beginPath(); g.moveTo(-cx, -cy); g.lineTo(cx, cy); g.stroke(); } g.beginPath(); g.arc(0, 0, 2, 0, 6.3); g.fill(); }   // snowflake
      else { g.beginPath(); g.moveTo(0, 8); g.lineTo(0, -7); g.stroke(); g.beginPath(); g.moveTo(0, 1); g.lineTo(-5, 1); g.lineTo(-5, -4); g.stroke(); g.beginPath(); g.moveTo(0, -1); g.lineTo(5, -1); g.lineTo(5, -6); g.stroke(); }
    } else if (kind === 'special') {       // geode field: a round geode cut open (shell ring, pale crystal points inside); pipe: a dark column with a diamond. Both carry a two-letter code.
      const code = SPECIAL_CODE[mat];
      g.strokeStyle = '#111'; g.lineWidth = 2;
      if (mat === 'geode') {
        g.fillStyle = '#9fd0c8'; g.beginPath(); g.arc(0, 0, 12, 0, 6.3); g.fill(); g.stroke();
        g.fillStyle = '#3a1450'; g.beginPath(); g.arc(0, 0, 8, 0, 6.3); g.fill();
        g.fillStyle = '#d27af0'; for (const [a, b] of [[-5, 4], [-1, 5], [4, 3], [6, -1], [-6, -2]]) { g.beginPath(); g.moveTo(a - 2, b + 2); g.lineTo(a, b - 4); g.lineTo(a + 2, b + 2); g.closePath(); g.fill(); }
      } else {
        g.fillStyle = '#4d6a62'; g.beginPath(); g.moveTo(-8, 12); g.lineTo(-6, -12); g.lineTo(6, -12); g.lineTo(8, 12); g.closePath(); g.fill(); g.stroke();
        g.fillStyle = '#e4fbff'; g.beginPath(); g.moveTo(0, -9); g.lineTo(5, -3); g.lineTo(0, 3); g.lineTo(-5, -3); g.closePath(); g.fill(); g.stroke();
      }
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText(code, 0, mat === 'geode' ? 1 : 8); g.fillText(code, 0, mat === 'geode' ? 1 : 8);
    } else if (kind === 'cache') {         // gear cache: a strapped crate in the fixed gear colour (T2 = Harvinainen blue, a 3-pip row), a flame (heat) or a snowflake (cold) on it, code 'Va'
      g.strokeStyle = '#111'; g.lineWidth = 2; g.fillStyle = '#8a5a2b';
      g.fillRect(-10, -6, 20, 15); g.strokeRect(-10, -6, 20, 15);
      g.fillStyle = '#6b4220'; g.fillRect(-10, -6, 20, 4); g.strokeRect(-10, -6, 20, 4);
      g.strokeStyle = '#d8c28a'; g.lineWidth = 2; g.beginPath(); g.moveTo(-3, -2); g.lineTo(-3, 9); g.moveTo(3, -2); g.lineTo(3, 9); g.stroke();
      if (mat === 'heat') { g.fillStyle = '#ff7a3a'; g.strokeStyle = '#111'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -17); g.quadraticCurveTo(7, -10, 3, -5); g.lineTo(-3, -5); g.quadraticCurveTo(-7, -10, 0, -17); g.closePath(); g.fill(); g.stroke(); }
      else { g.strokeStyle = '#bfe9ff'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); for (const a of [0, 1.047, 2.094]) { g.moveTo(Math.cos(a) * 6, -11 + Math.sin(a) * 6); g.lineTo(-Math.cos(a) * 6, -11 - Math.sin(a) * 6); } g.stroke(); }
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText(CACHE_CODE, 0, 22); g.fillText(CACHE_CODE, 0, 22);
      drawTierPips(g, tier);
    } else if (kind === 'abandoned') {     // mine entrance: a timber portal (two posts and a lintel) over a dark opening, a pick leaning on it, code 'Hy'
      g.strokeStyle = '#111'; g.lineWidth = 2;
      g.fillStyle = '#2a2230'; g.beginPath(); g.moveTo(-9, 11); g.lineTo(-9, -3); g.lineTo(0, -10); g.lineTo(9, -3); g.lineTo(9, 11); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#a0703f'; g.fillRect(-11, -5, 5, 16); g.strokeRect(-11, -5, 5, 16); g.fillRect(6, -5, 5, 16); g.strokeRect(6, -5, 5, 16);
      g.fillRect(-12, -9, 24, 5); g.strokeRect(-12, -9, 24, 5);
      g.strokeStyle = '#c9ccd6'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(-2, 9); g.lineTo(4, -2); g.moveTo(1, -5); g.quadraticCurveTo(6, -4, 8, 0); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText(ABANDONED_CODE, 0, 4); g.fillText(ABANDONED_CODE, 0, 4);
    } else if (kind === 'workshop') {      // Mestaripaja: a dark anvil on a block with a raised hammer and a spark (silhouette reads in greyscale: anvil horn + hammer), code 'Pa'
      g.strokeStyle = '#111'; g.lineWidth = 2; g.lineJoin = 'round';
      g.fillStyle = '#3d4350'; g.beginPath(); g.moveTo(-13, -3); g.lineTo(9, -3); g.lineTo(9, 1); g.lineTo(4, 3); g.lineTo(4, 6); g.lineTo(8, 10); g.lineTo(-8, 10); g.lineTo(-4, 6); g.lineTo(-4, 3); g.quadraticCurveTo(-11, 2, -13, -3); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#c9ccd6'; g.fillRect(-6, -3, 15, 2);                                       // the bright working face
      g.save(); g.translate(6, -9); g.rotate(-0.6);                                               // the hammer, raised
      g.fillStyle = '#a0703f'; g.fillRect(-1.2, -1, 2.4, 11); g.strokeRect(-1.2, -1, 2.4, 11);
      g.fillStyle = '#8a8f9c'; g.fillRect(-5, -4, 10, 5); g.strokeRect(-5, -4, 10, 5);
      g.restore();
      g.fillStyle = '#ffd75e'; g.strokeStyle = '#111'; g.lineWidth = 1.2;                         // a four-point spark over the face
      g.beginPath(); g.moveTo(-6, -14); g.lineTo(-4.6, -10.4); g.lineTo(-1, -9); g.lineTo(-4.6, -7.6); g.lineTo(-6, -4); g.lineTo(-7.4, -7.6); g.lineTo(-11, -9); g.lineTo(-7.4, -10.4); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeStyle = '#000'; g.lineWidth = 3;
      g.strokeText('Pa', 0, 20); g.fillText('Pa', 0, 20);
    } else if (kind === 'mineralCache') {  // Mineraalikätkö (chunk 11b): three crystals in a rounded square (the shape carries it, not the colour), the quality frame / pips like a deposit; used: grey
      if (tier > 0 && !faded && drawTierFrame(g, tier, Date.now(), still)) wantShimmer = true;
      g.strokeStyle = '#111'; g.lineWidth = 2; g.lineJoin = 'round';
      g.fillStyle = faded ? '#6c7180' : '#3a3150'; g.beginPath(); if (g.roundRect) g.roundRect(-11, -11, 22, 21, 5); else g.rect(-11, -11, 22, 21); g.fill(); g.stroke();
      const crystal = (cx, by, hw, hh, col) => { g.fillStyle = faded ? '#b8bcc6' : col; g.beginPath(); g.moveTo(cx - hw, by); g.lineTo(cx - hw, by - hh * 0.6); g.lineTo(cx, by - hh); g.lineTo(cx + hw, by - hh * 0.6); g.lineTo(cx + hw, by); g.closePath(); g.fill(); g.stroke(); };
      g.lineWidth = 1.4;
      crystal(-5.5, 7, 3, 11, '#7fd0e8'); crystal(5.5, 7, 3, 12, '#c58cff'); crystal(0, 8, 3.6, 16, '#9af0a8');
      if (tier > 0 && !faded) drawTierPips(g, tier);
    } else if (kind === 'ancientMap') {    // rolled parchment with a red cross and the code 'Mk' (shape + text, not colour alone)
      g.fillStyle = '#e8d29a'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-11, -8); g.lineTo(11, -10); g.lineTo(10, 9); g.lineTo(-10, 10); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = '#7a4a1c'; g.lineWidth = 1.5; g.setLineDash([2, 2]); g.beginPath(); g.moveTo(-7, 4); g.lineTo(-2, -2); g.lineTo(3, 3); g.lineTo(7, -3); g.stroke(); g.setLineDash([]);
      g.strokeStyle = '#c0302a'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(3, -7); g.lineTo(9, -1); g.moveTo(9, -7); g.lineTo(3, -1); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeText('Mk', 0, 9); g.fillText('Mk', 0, 9);
    } else if (kind === 'event') {         // event (chunk 11): an 8-point sunburst (no other icon has rays) with the theme code; the tier frame / pips like a deposit; the time in a pill below
      if (tier > 0 && drawTierFrame(g, tier, Date.now(), still || faded)) wantShimmer = true;
      g.fillStyle = '#ffb347'; g.strokeStyle = '#111'; g.lineWidth = 2; g.lineJoin = 'round';
      g.beginPath(); for (let i = 0; i < 16; i++) { const a = -Math.PI / 2 + i * Math.PI / 8, rr = i % 2 ? 6.5 : 13; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#2a1d10'; g.beginPath(); g.arc(0, 0, 6.5, 0, 6.3); g.fill();
      g.fillStyle = '#fff'; g.font = 'bold 9px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(EVENT_KINDS[mat] ? EVENT_KINDS[mat].code : '', 0, 0.5);
      if (tier > 0) drawTierPips(g, tier);
    } else if (kind === 'wanderer') {      // travelling merchant: violet diamond with a coin mark + text label (shape and text, not only colour)
      g.fillStyle = '#7a4fd0'; g.strokeStyle = '#fff'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(0, -13); g.lineTo(12, 0); g.lineTo(0, 13); g.lineTo(-12, 0); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 14px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 0, 1);
      g.font = 'bold 10px system-ui'; g.lineWidth = 3; g.strokeStyle = '#10141f'; const lab = t('map.wanderer.label');
      g.strokeText(lab, 0, 21); g.fillText(lab, 0, 21);
    } else if (kind === 'home') {
      g.fillStyle = '#e8d5b0'; g.strokeStyle = '#111'; g.lineWidth = 2;
      g.fillRect(-9, -1, 18, 11); g.strokeRect(-9, -1, 18, 11);
      g.fillStyle = '#c0453a'; g.beginPath(); g.moveTo(-12, -1); g.lineTo(0, -12); g.lineTo(12, -1); g.closePath(); g.fill(); g.stroke();
    }
    g.restore();
  }
  function drawPiece(x, y) {
    g.save(); g.translate(x, y);
    g.fillStyle = '#ff4f6d'; g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.arc(0, -4, 8, 0, 6.3); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(-8, 10); g.lineTo(0, -2); g.lineTo(8, 10); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  // One small tile per biome, drawn once (per dpr) and used as a canvas pattern: a tinted hex is one path, one tint fill and one pattern fill.
  const patterns = {};
  const TILES = {
    bog: { w: 22, h: 10, draw(c) { c.beginPath(); c.moveTo(0, 5); c.quadraticCurveTo(5.5, 1, 11, 5); c.quadraticCurveTo(16.5, 9, 22, 5); c.stroke(); } },        // wavy reed lines
    karst: { w: 26, h: 28, draw(c) { for (const [dx, dy] of [[3, 3], [16, 17]]) { c.beginPath(); c.moveTo(dx, dy + 8); c.lineTo(dx + 5, dy - 2); c.lineTo(dx + 10, dy + 8); c.closePath(); c.stroke(); } } },   // rock teeth
    volcanic: { w: 14, h: 14, draw(c) { for (const [dx, dy] of [[4, 4], [11, 11]]) { c.beginPath(); c.moveTo(dx - 2.5, dy - 2.5); c.lineTo(dx + 2.5, dy + 2.5); c.moveTo(dx + 2.5, dy - 2.5); c.lineTo(dx - 2.5, dy + 2.5); c.stroke(); } } },    // ember crosses
    fells: { w: 20, h: 18, draw(c) { for (const [dx, dy] of [[5, 5], [15, 14]]) for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3 + Math.PI / 2, ux = Math.cos(a) * 3, uy = Math.sin(a) * 3; c.beginPath(); c.moveTo(dx - ux, dy - uy); c.lineTo(dx + ux, dy + uy); c.stroke(); } } },    // snowflakes
    river: { w: 24, h: 12, draw(c) { for (const dy of [3, 9]) { c.beginPath(); c.moveTo(0, dy); c.quadraticCurveTo(6, dy - 3, 12, dy); c.quadraticCurveTo(18, dy + 3, 24, dy); c.stroke(); } } },    // two wavy water lines
    crater: { w: 18, h: 18, draw(c) { c.beginPath(); c.arc(9, 9, 6, 0, 6.3); c.stroke(); c.beginPath(); c.arc(9, 9, 2, 0, 6.3); c.fill(); } },    // a ring with a dot
    desert: { w: 8, h: 16, draw(c) { for (const [dx, dy] of [[2, 4], [6, 12]]) { c.beginPath(); c.arc(dx, dy, 1.3, 0, 6.3); c.fill(); } } },    // sand dots
  };
  function buildPatterns() {
    for (const b of Object.keys(TILES)) {
      const tl = TILES[b], lk = BIOME_LOOK[b], cv = document.createElement('canvas');
      cv.width = Math.round(tl.w * dpr); cv.height = Math.round(tl.h * dpr);
      const c = cv.getContext('2d'); c.scale(dpr, dpr);
      c.strokeStyle = lk.ink; c.fillStyle = lk.ink; c.lineWidth = 1.5; c.lineCap = 'round';
      tl.draw(c);
      patterns[b] = { pat: g.createPattern(cv, 'repeat'), w: tl.w, h: tl.h };
    }
  }
  const mod = (a, n) => ((a % n) + n) % n;
  function anchorPatterns() {              // the pattern moves with the map (world-anchored), not with the screen
    const ox = W / 2 - cam.x, oy = (H - 120) / 2 + 20 - cam.y;
    for (const b of Object.keys(patterns)) {
      const p = patterns[b];
      if (p.pat.setTransform && typeof DOMMatrix !== 'undefined') p.pat.setTransform(new DOMMatrix().translateSelf(mod(ox, p.w), mod(oy, p.h)).scaleSelf(1 / dpr));
    }
  }
  function drawBiome(b, x, y) {          // translucent tint plus a pattern per biome, so it reads without colour
    const lk = BIOME_LOOK[b], p = patterns[b]; if (!lk || !p) return;
    hexPath(g, x, y, SIZE - 1); g.fillStyle = lk.tint; g.fill(); g.fillStyle = p.pat; g.fill();
  }
  function drawSea(x, y, q, r) {          // slow wave tint: two short arcs per sea hex, static (no animation, so reduced motion needs nothing)
    const o = ((q * 7 + r * 13) & 3) * 2;
    g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(x - 7 + o, y - 4, 5, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
    g.beginPath(); g.arc(x + 6 - o, y + 7, 5, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
  }
  function plankShown(bp) {               // a bridge being built shows its planks hex by hex, from the end the player stands on
    if (!buildAnim || buildAnim.key !== bp.key) return true;
    const p = Math.min(1, (performance.now() - buildAnim.t0) / 1500), i = buildAnim.rev ? bp.n - 1 - bp.i : bp.i;
    return i < p * bp.n;
  }
  const DECK_W = 34;                       // the deck is nearly as wide as the hex (48 px)
  function drawDecks() {                   // K6: a built bridge is one continuous deck, each piece running from its hex centre to the centres of the neighbours (half way each side), so sideways steps stay joined
    if (!decks.length) return;
    const pieces = [];
    for (const d of decks) {
      for (let i = 0; i < d.n; i++) {
        if (!plankShown({ key: d.key, i, n: d.n })) continue;
        const P = (j) => { const p = w2s(d.pts[j].x, d.pts[j].y); return p; }, a = P(i), c = P(i + 1), b = P(i + 2);
        if (c.x < -60 || c.x > W + 60 || c.y < -60 || c.y > H + 60) continue;
        pieces.push({ c, segs: [[{ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, c], [c, { x: (c.x + b.x) / 2, y: (c.y + b.y) / 2 }]] });
      }
    }
    if (!pieces.length) return;
    g.save(); g.lineCap = 'butt';
    for (const pass of [0, 1]) {          // 0: the dark outline under everything, 1: the planks on top (so no seam shows an edge)
      for (const pc of pieces) {
        g.fillStyle = pass ? '#9a6a35' : '#3b2610'; const w = DECK_W + (pass ? 0 : 3);
        g.beginPath(); g.arc(pc.c.x, pc.c.y, w / 2, 0, Math.PI * 2); g.fill();
        for (const [p, q] of pc.segs) {
          const len = Math.hypot(q.x - p.x, q.y - p.y), ang = Math.atan2(q.y - p.y, q.x - p.x);
          g.save(); g.translate(p.x, p.y); g.rotate(ang);
          g.fillRect(-0.5, -w / 2, len + 1, w);
          if (pass) { g.strokeStyle = '#5a3a18'; g.lineWidth = 1.5; for (let u = 5; u < len; u += 7) { g.beginPath(); g.moveTo(u, -w / 2 + 1); g.lineTo(u, w / 2 - 1); g.stroke(); } }
          g.restore();
        }
      }
    }
    g.restore();
  }
  function drawPier(x, y) {               // planks across the hex: the shape tells it from a plain hex without colour
    g.fillStyle = '#8a5a2b'; g.strokeStyle = '#3b2610'; g.lineWidth = 1;
    for (let i = -2; i <= 2; i++) { g.fillRect(x - 15, y + i * 5 - 1.5, 30, 3); g.strokeRect(x - 15, y + i * 5 - 1.5, 30, 3); }
  }
  const EDGE_DIR = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];   // the neighbour each edge i (corners i and i + 1 of hexPath) faces
  function pill(text, x, y, color, size = 12, whole = false) {   // whole: draw only when the pill fits on the canvas (no clipped "o 1" fragments at the edge)
    g.font = 'bold ' + size + 'px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const w = g.measureText(text).width + 12;
    if (whole && (x - w / 2 < 0 || x + w / 2 > W || y - size / 2 - 3 < 0 || y + size / 2 + 3 > H)) return false;
    g.fillStyle = 'rgba(16,20,31,.82)'; g.fillRect(x - w / 2, y - size / 2 - 3, w, size + 6);
    g.fillStyle = color; g.fillText(text, x, y);
    return true;
  }
  /** Island maps (K5): dashed ghost bridges over the sea, the outlines and labels of the lattice neighbours of reached islands, and small names on the reached ones. */
  function drawIslandOverlay() {
    if (!isIsl) return;
    for (const gh of ghosts) {          // a ghost bridge: a dashed line from laituri to laituri over the sea
      const pts = [gh.site.ends[0], ...gh.site.hexes, gh.site.ends[1]].map((e) => { const p = toPixel(e.q, e.r, SIZE); return w2s(p.x, p.y); });
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.strokeStyle = 'rgba(16,20,31,.55)'; g.lineWidth = 9; g.setLineDash([]); g.stroke();
      g.strokeStyle = 'rgba(255,225,150,.92)'; g.lineWidth = 5; g.setLineDash([9, 9]); g.stroke();
      g.restore();
    }
    for (const { cell, sil, set } of silList) {
      g.save(); g.strokeStyle = 'rgba(240,228,190,.8)'; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath();
      for (const hh of sil.hexes) {
        const p = toPixel(hh.q, hh.r, SIZE), s = w2s(p.x, p.y);
        if (s.x < -40 || s.x > W + 40 || s.y < -40 || s.y > H + 40) continue;
        for (let i = 0; i < 6; i++) {
          if (set.has(nkey(hh.q + EDGE_DIR[i][0], hh.r + EDGE_DIR[i][1]))) continue;
          const a0 = Math.PI / 180 * (60 * i - 30), a1 = Math.PI / 180 * (60 * i + 30);
          g.moveTo(s.x + (SIZE - 1) * Math.cos(a0), s.y + (SIZE - 1) * Math.sin(a0)); g.lineTo(s.x + (SIZE - 1) * Math.cos(a1), s.y + (SIZE - 1) * Math.sin(a1));
        }
      }
      g.stroke(); g.restore();
      const ci = cellInfoOf(state, cell); if (!ci) continue;
      const p = toPixel(ci.cq, ci.cr, SIZE), s = w2s(p.x, p.y);
      if (s.x < -80 || s.x > W + 80 || s.y < -40 || s.y > H + 40) continue;
      if (pill(t('isle.label', { name: isleName(cell), ring: sil.ring }), s.x, s.y - 8, '#ffe9a8', 12, true))
        pill(t('isle.size.' + sil.sizeClass) + (sil.landmark ? ' · ⚑' : ''), s.x, s.y + 12, sil.landmark ? '#ffd75e' : '#cfd6e6', 11);   // a flag only on the islands that hold a guarantee
    }
    for (const c of reachedIslands(state)) {     // reached islands: a small name above the island
      const ci = cellInfoOf(state, c); if (!ci) continue;
      const p = toPixel(ci.cq, ci.cr, SIZE), s = w2s(p.x, p.y - (ci.radius + 1.4) * 1.5 * SIZE);   // straight above the centre (r - k in axial also shifts x to the left)
      if (s.x < -80 || s.x > W + 80 || s.y < -40 || s.y > H + 40) continue;
      const sil = silOf(c);
      pill(t('isle.label', { name: isleName(c), ring: sil ? sil.ring : ci.ring }), s.x, s.y, 'rgba(235,240,250,.85)', 11, true);
    }
  }
  function takenOf(d, q, r, k) {          // has this find been taken already?
    return d.type === 'deposit' ? isClaimed(state, q, r) : d.type === 'drill' ? isDrilled(state, q, r) : d.type === 'biome' ? isBiomeClaimed(state, d.biome) : d.type === 'special' ? isSpecialClaimed(state, q, r) : d.type === 'ancientMap' ? state.map.used.includes(k) : d.type === 'abandoned' ? !!visitRecord(state, q, r) : d.type === 'cache' ? isCacheClaimed(state, q, r) : d.type === 'workshop' ? isWorkshopClaimed(state, q, r) : d.type === 'mineralCache' ? isHoardUsed(state, q, r) : state.map.used.includes(k);
  }
  const hexMemo = new Map();               // hexAt is pure per seed: memoise per hex (the map redraws every frame while panning)
  function hexOf(q, r) {
    const k = (q + 4096) * 8192 + (r + 4096);
    let h = hexMemo.get(k);
    if (!h) { if (hexMemo.size > 30000) hexMemo.clear(); h = hexAt(state, q, r); hexMemo.set(k, h); }
    return h;
  }
  const hoardMemo = new Map();             // Mineraalikätkö tiers (pure per world)
  function hoardTierOf(q, r) { const k = (q + 4096) * 8192 + (r + 4096); let tr = hoardMemo.get(k); if (tr === undefined) { if (hoardMemo.size > 5000) hoardMemo.clear(); tr = hoardTier(state, q, r); hoardMemo.set(k, tr); } return tr; }
  const tierMemo = new Map();              // qualityAt per hex (pure per seed; the claim's stored tier wins once it is claimed)
  function tierOf(q, r) {
    const c = state.map.claims.find((x) => x.q === q && x.r === r);
    if (c && c.tier != null) return claimTier(state, c);
    const k = (q + 4096) * 8192 + (r + 4096);
    let tr = tierMemo.get(k);
    if (tr === undefined) { if (tierMemo.size > 30000) tierMemo.clear(); tr = qualityAt(state, q, r); tierMemo.set(k, tr); }
    return tr;
  }
  /** Chunk 11: the running events, drawn over the hexes (also over fog: an event is announced to the whole map) with a countdown pill. */
  function drawEvents() {
    for (const ev of activeEvents(state)) {
      const p = toPixel(ev.q, ev.r, SIZE), s = w2s(p.x, p.y);
      if (s.x < -40 || s.x > W + 40 || s.y < -40 || s.y > H + 40) continue;
      const done = !!eventRecord(state, ev.key);
      if (done) g.globalAlpha = 0.45;
      drawIcon('event', s.x, s.y - 2, ev.theme, ev.tier, done);
      g.globalAlpha = 1;
      if (done) drawIcon('claimed', s.x, s.y);
      pill(mmssMs(timeLeft(state, ev)), s.x, s.y + 19, done ? '#aab3c6' : '#ffd75e', 10, false);
    }
  }
  function draw() {
    wantShimmer = false;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#10141f'; g.fillRect(0, 0, W, H);
    const c = fromPixel(cam.x, cam.y - 0, SIZE);
    const rq = Math.ceil(W / (SIZE * 1.73)) + 2, rr = Math.ceil(H / (SIZE * 1.5)) + 2;
    const R = Math.max(rq, rr);
    anchorPatterns();
    islandOverlayData();
    const explored = new Set(state.map.explored), visited = new Set(state.map.visited || []);
    const routeSet = new Set(selPath.map((h) => key(h.q, h.r)));
    const activeKeys = new Set(Object.values(activeDeposits(state)).map((a) => a.k));   // the active deposit of every mineral wears a pin
    let wpos = null;
    for (const h of within(c.q, c.r, R)) {
      const p = toPixel(h.q, h.r, SIZE), s = w2s(p.x, p.y);
      if (s.x < -40 || s.x > W + 40 || s.y < -40 || s.y > H + 40) continue;
      const k = key(h.q, h.r);
      hexPath(g, s.x, s.y, SIZE - 1);
      if (!explored.has(k)) {
        g.fillStyle = '#1a1f2e'; g.fill();
        const sl = isIsl ? silMap.get(nkey(h.q, h.r)) : null;
        if (sl) { g.fillStyle = 'rgba(215,222,235,.24)'; g.fill(); if (sl.biome !== 'home' && BIOME_LOOK[sl.biome]) { g.globalAlpha = 0.28; g.fillStyle = BIOME_LOOK[sl.biome].color; g.fill(); g.globalAlpha = 1; } }   // the silhouette of a neighbour island: lighter than claimed land
        continue;
      }
      const hx = hexOf(h.q, h.r);
      g.fillStyle = TERRAIN[hx.terrain].color; g.fill();
      if (hx.terrain === 'sea') { drawSea(s.x, s.y, h.q, h.r); const bp = builtAt.get(nkey(h.q, h.r)); if (!bp && !visited.has(k)) { hexPath(g, s.x, s.y, SIZE - 1); g.fillStyle = 'rgba(8,10,20,.30)'; g.fill(); } if (routeSet.has(k)) { hexPath(g, s.x, s.y, SIZE - 4); g.fillStyle = 'rgba(255,215,94,.35)'; g.fill(); } continue; }   // map code 2: sea hexes carry waves, no hatch, no finds
      g.strokeStyle = hx.coast ? 'rgba(245,232,190,.85)' : 'rgba(0,0,0,.25)'; g.lineWidth = hx.coast ? 2 : 1; g.stroke();   // a shore line on island coast hexes
      if (hx.biome && hx.biome !== 'home') drawBiome(hx.biome, s.x, s.y);
      if (hx.laituri) drawPier(s.x, s.y);                      // laituri: a bridge site's pier hex (K5 builds the bridge)
      if (!hx.passable) { // hatch for colour-blind safety
        g.save(); hexPath(g, s.x, s.y, SIZE - 1); g.clip();
        g.strokeStyle = 'rgba(0,0,0,.3)'; g.lineWidth = 2;
        for (let o = -SIZE; o < SIZE; o += 8) { g.beginPath(); g.moveTo(s.x + o - 10, s.y + 14); g.lineTo(s.x + o + 10, s.y - 14); g.stroke(); }
        g.restore();
      }
      if (!visited.has(k)) {                       // seen but not walked: dimmer, so the travelled route stands out
        hexPath(g, s.x, s.y, SIZE - 1); g.fillStyle = 'rgba(8,10,20,.38)'; g.fill();
      } else drawIcon('steps', s.x, s.y);
      if (h.q === 0 && h.r === 0) drawIcon('home', s.x, s.y);
      else if (hx.disc) {
        const d = hx.disc;
        const taken = takenOf(d, h.q, h.r, k);
        if (taken) g.globalAlpha = 0.45;            // taken: faded icon + check badge
        if (d.type === 'deposit') drawIcon('deposit', s.x, s.y, d.mat, tierOf(h.q, h.r), taken);
        else if (d.type === 'relic') drawIcon('relic', s.x, s.y);
        else if (d.type === 'tower') drawIcon('tower', s.x, s.y);
        else if (d.type === 'drill') drawIcon('drill', s.x, s.y);
        else if (d.type === 'biome') drawIcon('biome', s.x, s.y, d.biome);
        else if (d.type === 'special') drawIcon('special', s.x, s.y, d.kind);
        else if (d.type === 'ancientMap') drawIcon('ancientMap', s.x, s.y);
        else if (d.type === 'abandoned') drawIcon('abandoned', s.x, s.y);
        else if (d.type === 'cache') drawIcon('cache', s.x, s.y, d.kind, gearQuality(2), taken);
        else if (d.type === 'workshop') drawIcon('workshop', s.x, s.y);
        else if (d.type === 'mineralCache') { g.globalAlpha = 1; drawIcon(d.type, s.x, s.y - 1, null, hoardTierOf(h.q, h.r), taken); }   // used: grey crystals + the check
        g.globalAlpha = 1;
        drawIcon(taken ? 'claimed' : 'open', s.x, s.y);
        if (d.type === 'deposit' && taken && activeKeys.has(k)) drawIcon('pin', s.x, s.y);
      }
      if (wandererAt(state, h.q, h.r)) wpos = { x: s.x, y: s.y - 3 };   // drawn after the hex loop so no neighbour hex covers its label
      if (routeSet.has(k)) {
        hexPath(g, s.x, s.y, SIZE - 4); g.fillStyle = 'rgba(255,215,94,.35)'; g.fill();
      }
    }
    drawDecks();
    drawEvents();
    for (const h of selPath) if (builtAt.has(nkey(h.q, h.r))) {   // the route over a bridge: drawn again on top of the deck (the sea hex drew it under)
      const pb = toPixel(h.q, h.r, SIZE), sb = w2s(pb.x, pb.y);
      hexPath(g, sb.x, sb.y, SIZE - 4); g.fillStyle = 'rgba(255,215,94,.35)'; g.fill();
    }
    drawIslandOverlay();
    if (wpos) drawIcon('wanderer', wpos.x, wpos.y);
    if (sel) {
      const p = toPixel(sel.q, sel.r, SIZE), s = w2s(p.x, p.y);
      hexPath(g, s.x, s.y, SIZE - 2); g.strokeStyle = '#ffd75e'; g.lineWidth = 3; g.stroke();
      if (selPath.length) {
        g.font = 'bold 13px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
        const label = t('map.route', { n: selPath.length });
        const wlab = g.measureText(label).width + 14;
        g.fillStyle = 'rgba(20,24,36,.92)'; g.fillRect(s.x - wlab / 2, s.y - SIZE - 22, wlab, 20);
        g.fillStyle = '#ffd75e'; g.fillText(label, s.x, s.y - SIZE - 12);
      }
    }
    const pp = piece || toPixel(state.map.pos.q, state.map.pos.r, SIZE);
    const ps = w2s(pp.x, pp.y);
    drawPiece(ps.x, ps.y);
  }

  // ---- interaction
  function tapAt(sx, sy) {
    if (anim) return;
    const wx = sx - W / 2 + cam.x, wy = sy - ((H - 120) / 2 + 20) + cam.y;
    const h = fromPixel(wx, wy, SIZE);
    const pos = state.map.pos;
    if (h.q === pos.q && h.r === pos.r) { sel = null; selPath = []; updateUi(); dirty = true; return; }
    if (isIsl) { islandOverlayData(); if (ghostAt.has(nkey(h.q, h.r)) && !passableOf(state, h.q, h.r)) { selectBridgeSite(h); return; } }   // a ghost bridge counts even over fog
    if (!isKnown(h.q, h.r) && !eventAt(state, h.q, h.r)) { sel = null; selPath = []; toast(t('map.unknown')); updateUi(); dirty = true; return; }   // an event hex may be picked through the fog
    const hx = hexOf(h.q, h.r);
    if (isIsl && hx.terrain === 'sea' && !passableOf(state, h.q, h.r)) { selectBridgeSite(h); return; }   // the open sea: the nearest bridge site
    if (!passableOf(state, h.q, h.r)) { sel = h; selPath = []; toast(t('map.terrain.' + hx.terrain)); updateUi(); dirty = true; return; }
    if (sel && sel.q === h.q && sel.r === h.r && selPath.length) { startTravel(); return; }
    sel = h; selPath = findPath(state, pos, h);
    if (!selPath.length) toast(t('map.noRoute'));
    updateUi(); dirty = true;
  }
  function startTravel() {
    if (state.player.steps < 1) { toast(t('map.noSteps')); return; }
    const hexes = selPath.slice(0, state.player.steps);
    if (hexes.length < selPath.length) toast(t('map.noSteps'));
    anim = { hexes, i: 0, t0: performance.now(), from: toPixel(state.map.pos.q, state.map.pos.r, SIZE) };
    updateUi();
  }
  // ---- finds are taken automatically on entering the hex; a card tells clearly what was gained (queued, tap to close)
  const popQueue = [];
  let popEl = null;
  function showNextPop() {
    if (popEl || !popQueue.length) return;
    const p = popQueue.shift();
    popEl = el('div', 'mpv-pop'); popEl.setAttribute('role', 'dialog'); popEl.setAttribute('aria-live', 'polite');
    popEl.style.borderColor = p.border || p.color || '#ffd75e';
    popEl.appendChild(el('div', 'kind', p.kind));
    const big = el('div', 'big');
    if (p.color) { const sw = el('span', 'sw'); sw.style.background = p.color; big.appendChild(sw); }
    big.appendChild(el('h2', '', p.title));
    popEl.appendChild(big);
    if (p.lines.length) { const ul = el('ul'); for (const l of p.lines) ul.appendChild(el('li', l.cls || '', l.text)); popEl.appendChild(ul); }
    if (p.note) popEl.appendChild(el('div', 'note', p.note));
    const ok = el('button', 'ok', t('map.pop.ok')); ok.type = 'button'; popEl.appendChild(ok);
    const close = () => { if (!popEl) return; popEl.remove(); popEl = null; clearTimeout(popT); showNextPop(); };
    popEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    popEl.addEventListener('click', close);
    const popT = setTimeout(close, 6000);
    wrap.appendChild(popEl);
  }
  const pc1 = (v) => Math.round((v || 0) * 100);
  let wPanel = null;
  function closeWanderer(refocus = true) {
    if (!wPanel) return;
    const p = wPanel; wPanel = null; p.close(); updateUi(); dirty = true;
    if (refocus && wBtn.style.display !== 'none') wBtn.focus({ preventScroll: true });   // keyboard users land back on the button that opened it
  }
  function openWandererPanel() {
    if (wPanel) return;
    wPanel = openWanderer(wrap, { state, onClose: () => closeWanderer(), save: () => ctx.actions.save && ctx.actions.save(), onChange: () => { updateUi(); dirty = true; },
      extra: () => {       // the window covers the bottom card: a pier's bridge cards ride along in it (K6)
        const p = state.map.pos; if (!isIsl || !hexAt(state, p.q, p.r).laituri) return null;
        const rows = pierRows(p.q, p.r); if (!rows.length) return null;
        const box = el('div'); box.appendChild(el('div', 'wnd-h', t('bridge.wnd'))); rows.forEach((r) => box.appendChild(r)); return box;
      } });
  }
  function handleEvents(ev) {
    let saved = false, meet = false;
    for (const e of ev) {
      if (e.type === 'wandererMoved') { closeWanderer(false); toast(t('map.wanderer.moved')); dirty = true; }
      else if (e.type === 'wanderer') { meet = true; }
      else if (e.type === 'relic') {
        const r = RELICS.find((x) => x.id === e.id);
        popQueue.push({ kind: t('map.pop.relic'), title: relicName(e.id), color: '#b8782f', lines: r ? [{ text: t(r.desc) }] : [], note: t('map.pop.relicNote') });
      } else if (e.type === 'tower') {
        popQueue.push({ kind: t('map.pop.tower'), title: t('map.tower'), color: '#8a8f9c', lines: [{ text: t('map.pop.towerInfo', { n: e.radius }) }] });
      } else if (e.type === 'drill') {
        const from = mineDepth(state), res = claimDrill(state, e.q, e.r);
        if (res.ok) bus.emit('sfx', { id: 'claim' });
        if (res.ok && res.depth > from) popQueue.push({ kind: t('map.pop.drill'), title: t('map.drill'), color: '#ffd75e', lines: [{ text: t('map.pop.drillInfo', { from, to: res.depth }), cls: 'new' }], note: t('map.pop.drillNote') });
        else if (res.ok) popQueue.push({ kind: t('map.pop.drill'), title: t('map.drill'), color: '#5b6170', lines: [{ text: t(GEN_VERSION >= UNCAPPED_GV ? 'map.drillMax' : 'map.drillBanked', { max: DEPTH.MAX_M }) }] });   // an old mine at its cap: the site is still counted (banked)
        else popQueue.push({ kind: t('map.pop.drill'), title: t('map.drill'), color: '#5b6170', lines: [{ text: t(res.reason === 'notHere' ? 'map.drillNotHere' : 'map.drillDone', { n: from }) }] });
        saved = saved || res.ok;
      } else if (e.type === 'biome') {
        const res = claimBiome(state, e.q, e.r);
        if (!res.ok) continue;
        const nm = t('mine.biome.' + res.biome);
        popQueue.push({ kind: t('map.pop.biome'), title: nm, color: (BIOME_LOOK[res.biome] && BIOME_LOOK[res.biome].color) || '#ffd75e', lines: [{ text: t('map.pop.biomeUnlock', { name: nm }), cls: 'new' }, { text: t('biome.desc.' + res.biome) }], note: t('map.pop.biomeNote') });
        saved = true;
      } else if (e.type === 'ancientMap') {
        const res = claimAncientMap(state, e.q, e.r);
        if (res.ok) { popQueue.push({ kind: t('map.pop.ancient'), title: t('map.ancient'), color: '#c9a45a', lines: [{ text: t('map.pop.ancientInfo', { n: res.held }), cls: 'new' }, { text: t('map.ancientInfo') }], note: t('map.pop.ancientNote') }); saved = true; }
        else if (res.reason === 'full') popQueue.push({ kind: t('map.pop.ancient'), title: t('map.ancient'), color: '#8a7a54', lines: [{ text: t('map.ancientFull', { n: CHAMBER.MAX_HELD }) }] });
      } else if (e.type === 'cache') {
        const res = claimCache(state, e.q, e.r);
        if (!res.ok) continue;
        bus.emit('sfx', { id: res.upgraded ? 'upgrade' : 'claim' });
        const nm = t(GEAR[res.kind][res.tier - 1]);
        popQueue.push({ kind: t('map.pop.cache'), title: t('map.cache') + ' · ' + t('map.cache.' + res.kind), color: QUALITY_COLOR[gearQuality(res.tier)], lines: [{ text: t(res.upgraded ? 'map.pop.cacheGot' : 'map.pop.cacheHave', { name: nm, n: res.tier }), cls: res.upgraded ? 'new' : '' }].concat(res.upgraded ? [{ text: t('map.cacheInfo', { kind: t('gear.kind.' + res.kind) }) }] : []), note: t('map.pop.cacheNote') });
        if (res.upgraded) toast(t('map.cache.toast', { name: nm }));
        saved = true;
      } else if (e.type === 'workshop') {          // Mestaripaja: opens the next line of the shop's Mestaripaja shelf
        const res = claimWorkshop(state, e.q, e.r);
        if (!res.ok) continue;
        bus.emit('sfx', { id: 'claim' });
        const ln = res.line ? t('up.' + res.line) : '';
        popQueue.push({ kind: t('map.pop.workshop'), title: t('map.workshop'), color: '#ffd75e', lines: res.line ? [{ text: t('map.pop.workshopOpen', { line: ln }), cls: 'new' }, { text: t('up.desc.' + res.line) }] : [{ text: t('map.workshopAll') }], note: t('map.pop.workshopNote') });
        if (res.line) toast(t('map.workshop.toast', { line: ln }));
        saved = true;
      } else if (e.type === 'mineralCache') {      // Mineraalikätkö: a find, not a claim: the card holds "Avaa kätkö" (one visit only)
        const tier = hoardTierOf(e.q, e.r), H = hoardOf(tier);
        popQueue.push({ kind: t('map.pop.hoard'), title: t('map.mineralCache') + ' · ' + tierName(tier), color: QUALITY_COLOR[tier], lines: [{ text: t('map.hoard.card', { tier: tierLabel(tier), pts: H.points, slots: H.slots, t: mmssMs(H.secs * 1000) }) }, { text: t('map.hoard.once'), cls: 'new' }], note: t('map.pop.hoardNote') });
      } else if (e.type === 'abandoned') {         // a find, not a claim: the card holds the button (one visit only)
        popQueue.push({ kind: t('map.pop.abandoned'), title: t('map.abandoned'), color: '#8a7a54', lines: [{ text: t('map.abandonedInfo') }, { text: t('map.abandonedOnce'), cls: 'new' }], note: t('map.pop.abandonedNote') });
      } else if (e.type === 'special') {
        const res = claimSpecial(state, e.q, e.r);
        if (!res.ok) continue;
        const nm = t('map.special.' + res.kind), n = res.kind === 'geode' ? res.geodes : res.pipes;
        popQueue.push({ kind: t('map.pop.special'), title: nm, color: res.kind === 'geode' ? '#a43cc8' : '#6e9086', lines: [{ text: t(res.kind === 'geode' ? 'map.pop.specialGeode' : NEXT_MINE_GV >= 6 ? 'map.pop.specialPipe6' : (n === 1 ? 'map.pop.specialPipe1' : 'map.pop.specialPipe'), { n, x: fx1(geodeRate(res.geodes)) }), cls: 'new' }, { text: t(res.kind === 'pipe' && NEXT_MINE_GV >= 6 ? 'map.special.pipeInfo6' : 'map.special.' + res.kind + 'Info', { base: fx1(geodeRate(0)), max: fx1(geodeRate(FEATURES.MAX_GEODES)) }) }].concat(res.capped ? [{ text: t('map.special.maxed') }] : []), note: t('map.pop.specialNote') });
        saved = true;
      } else if (e.type === 'deposit') {
        const newUnlock = !isUnlocked(state, e.mat);
        const res = claim(state, e.q, e.r);
        if (!res.ok) continue;
        bus.emit('sfx', { id: 'claim' });
        const d = boostDelta(state.map.claims.filter((c) => c !== res.claim), e.mat, e.w, NEXT_MINE_GV, res.tier, state), tot = boostsFor(state.map.claims, NEXT_MINE_GV, state)[e.mat] || {};
        const m = MATERIALS[e.mat];
        const q = qualityShown(), pend = qualityPending(), lines = [];
        if (q) {
          lines.push({ text: t('quality.card.line', { tier: tierLabel(res.tier) }) });
          lines.push({ text: res.replaced ? t('quality.newBest') : res.becameActive ? t('quality.first') : t('quality.reserve'), cls: res.becameActive ? 'new' : '' });
          if (res.affixes.length) { lines.push({ text: t(pend ? 'quality.group.future' : 'quality.group.affixes'), cls: 'grp' }); lines.push(...res.affixes.map((id) => ({ text: affixLine(id, res.tier) }))); }
          if (pend) lines.push({ text: t('quality.group.now'), cls: 'grp' });
        }
        if (newUnlock) lines.push({ text: t('map.pop.unlock', { name: matName(e.mat) }), cls: 'new' });
        if (NEXT_MINE_GV >= 6) lines.push({ text: t('map.hexCollection', { a: pc1((tot.freq || 0) - d.freq), b: pc1(tot.freq || 0) }) });
        else {
          lines.push({ text: t('map.pop.freq', { n: pc1(d.freq), tot: pc1(tot.freq) }) });
          lines.push({ text: t('map.pop.yield', { n: pc1(d.yield), tot: pc1(tot.yield) }) });
          lines.push({ text: t('map.pop.depth', { n: pc1(d.depthShift), tot: pc1(tot.depthShift) }) });
        }
        popQueue.push({ kind: (q ? t('quality.claimed', { deposit: depositName(res.tier) }) : t('map.pop.deposit', { rarity: t('rarity.' + m.rarity) })) + (e.w > 1 ? ' · ' + t('map.pop.size', { n: e.w }) : ''), title: matName(e.mat), color: m.color, border: q && res.tier > 0 ? QUALITY_COLOR[res.tier] : null, lines, note: q && pend ? t('quality.card.note') + ' ' + t('map.boostNote') : t('map.boostNote') });
        saved = true;
      }
    }
    if (saved && ctx.actions.save) ctx.actions.save();
    showNextPop(); renderSide(); dirty = true;
    if (meet) openWandererPanel();
    return meet;
  }
  function tickAnim(now) {
    if (!anim) return;
    const target = anim.hexes[anim.i];
    const tp = toPixel(target.q, target.r, SIZE);
    const k = Math.min(1, (now - anim.t0) / STEP_MS);
    piece = { x: anim.from.x + (tp.x - anim.from.x) * k, y: anim.from.y + (tp.y - anim.from.y) * k };
    cam.x += (piece.x - cam.x) * 0.15; cam.y += (piece.y - cam.y) * 0.15;
    dirty = true;
    if (k >= 1) {
      const ev = stepTo(state, target);
      if (!ev) { anim = null; piece = null; sel = null; selPath = []; updateUi(); return; }
      const meet = handleEvents(ev);
      anim.from = tp; anim.i++; anim.t0 = now;
      if (meet) {          // the merchant's window opens: the walk stops on his hex
        anim = null; piece = null; sel = null; selPath = []; updateUi(); return;
      }
      if (anim.i >= anim.hexes.length) {
        anim = null; piece = null;
        if (sel && sel.q === state.map.pos.q && sel.r === state.map.pos.r) { sel = null; }
        selPath = sel ? findPath(state, state.map.pos, sel) : [];
        if (!selPath.length) sel = null;
      }
      updateUi();
    }
  }
  let lastShimmer = 0;
  function loop(now) {
    if (closed) return;
    tickAnim(now);
    if (buildAnim) { dirty = true; if (now - buildAnim.t0 >= 1500) { buildAnim = null; toast(t('bridge.done')); updateUi(); if (wPanel) wPanel.refresh(); } }   // the plank animation (1.5 s); the merchant window is redrawn (a second site at the same pier was disabled during it)
    if (wantShimmer && now - lastShimmer > 250) { lastShimmer = now; dirty = true; }     // Myyttinen frames glimmer slowly (no shimmer with reduced motion)
    if (dirty) { dirty = false; draw(); }
    raf = requestAnimationFrame(loop);
  }

  // pointer: drag to pan, tap to select
  let ptr = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    ptr = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!ptr) return;
    const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
    if (!ptr.moved && Math.hypot(dx, dy) > 6) ptr.moved = true;
    if (ptr.moved && !anim) { cam.x = ptr.cx - dx; cam.y = ptr.cy - dy; dirty = true; }
  });
  const end = (e) => {
    if (!ptr) return;
    const p = ptr; ptr = null;
    if (!p.moved && e.type === 'pointerup') {
      const r = canvas.getBoundingClientRect();
      tapAt(e.clientX - r.left, e.clientY - r.top);
    }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  claimBtn.addEventListener('click', () => {
    const p = state.map.pos;
    if (claimKind === 'drill') {
      const before = mineDepth(state), res = claimDrill(state, p.q, p.r);
      if (res.ok) bus.emit('sfx', { id: 'claim' });
      if (res.ok) { toast(res.depth > before ? t('map.drilled', { n: res.depth }) : t(GEN_VERSION >= UNCAPPED_GV ? 'map.drillMax' : 'map.drillBanked', { max: DEPTH.MAX_M })); ctx.actions.save && ctx.actions.save(); }
    } else if (claimKind === 'ancient') {
      const h = hexOf(p.q, p.r);
      if (h.disc && h.disc.type === 'ancientMap') handleEvents([{ type: 'ancientMap', q: p.q, r: p.r }]);
    } else if (claimKind === 'abandoned') {
      if (canEnter(state, p.q, p.r).ok && ctx.actions.enterLevel) ctx.actions.enterLevel(p.q, p.r);   // main.js builds the level, closes the map and drops the player in
    } else if (claimKind === 'hoard') {
      if (canEnterHoard(state, p.q, p.r).ok && ctx.actions.openHoard) ctx.actions.openHoard(p.q, p.r);   // main.js opens "Täytä kätkö"; only its "Aloita" uses the cache
    } else if (claimKind === 'event') {
      if (canEnterEvent(state, p.q, p.r).ok && ctx.actions.enterLevel) ctx.actions.enterLevel(p.q, p.r, 'event');   // the event level (chunk 11)
    } else if (claimKind === 'cache') {
      const h = hexOf(p.q, p.r);
      if (h.disc && h.disc.type === 'cache') handleEvents([{ type: 'cache', q: p.q, r: p.r, kind: h.disc.kind }]);   // same popup and save as stepping onto it
    } else if (claimKind === 'workshop') {
      const h = hexOf(p.q, p.r);
      if (h.disc && h.disc.type === 'workshop') handleEvents([{ type: 'workshop', q: p.q, r: p.r }]);   // same popup and save as stepping onto it
    } else if (claimKind === 'special') {
      const h = hexOf(p.q, p.r);
      if (h.disc && h.disc.type === 'special') handleEvents([{ type: 'special', q: p.q, r: p.r, kind: h.disc.kind }]);   // same popup and save as stepping onto it
    } else if (claimKind === 'biome') {
      const h = hexOf(p.q, p.r);
      if (h.disc && h.disc.type === 'biome') handleEvents([{ type: 'biome', q: p.q, r: p.r, biome: h.disc.biome }]);   // same popup and save as stepping onto it
    } else {
      const res = claim(state, p.q, p.r);
      if (res.ok) bus.emit('sfx', { id: 'claim' });
      if (res.ok) toast(qualityShown() ? t('quality.toast', { deposit: depositName(res.tier) }) : t('map.claimed'));
    }
    updateUi(); dirty = true;
  });
  buyBtn.addEventListener('click', () => {
    const r = ctx.actions.buySteps && ctx.actions.buySteps();
    if (r && r.ok === false) toast(t('map.noMoney'));
    updateUi();
  });
  homeBtn.addEventListener('click', () => ctx.actions.goHomeMine());
  wBtn.addEventListener('click', openWandererPanel);
  const offMoved = bus.on('wanderer:moved', () => { closeWanderer(false); toast(t('map.wanderer.moved')); updateUi(); dirty = true; });
  const onKey = (e) => { if (e.key === 'Escape' && ctx.actions.close) ctx.actions.close(); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', resize);

  resize(); updateUi(); placeSide();
  raf = requestAnimationFrame(loop);
  return {
    refresh() { updateUi(); dirty = true; },
    close() {
      closed = true; offMoved(); closeWanderer(false); cancelAnimationFrame(raf); clearTimeout(msgTimer);
      document.removeEventListener('keydown', onKey); window.removeEventListener('resize', resize);
      wrap.remove();
    },
  };
}

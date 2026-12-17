// HUD: money, backpack bar, depth, steps, hotbar, toasts, pickup popups, context button.
import { h, setText } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { bus, remoteActor } from '../../shared/bus.js';
import { MATERIALS, MAT_INDEX, ITEMS, RARITY_COLOR } from '../data/materials.js';
import { TOOLS } from '../data/tools.js';
import { RECIPE_INDEX } from '../data/recipes.js';
import { createPickupLog, pickupText, fmtPickupAmount, PICKUP_TTL_MS } from './pickupLog.js';
import { weight, capacity, pouchSize } from '../model/backpack.js';
import { HOOK, HOLD_PAL, SLEDGE, HERO_PAL } from '../art/sprites.js';
import { scanCooldownOf } from '../model/scanner.js';
import { resolveBindings, codeLabel } from '../../shared/input/bindings.js';
import { isTouch } from '../../shared/device.js';
import { HEAT, CLIMATE, GEAR } from '../data/heat.js';
import { QUALITY_COLOR } from '../../map/data/quality.js';
const TIER_GLYPH = ['', '●', '●●', '●●●', '◆', '✦', '✶'];
import { ownsGadget } from '../data/tools.js';
import { chamberHint } from '../model/treasure.js';
import { isLevelMine } from '../data/level.js';
const LODE_NAME = { gold: 'kultasuoni', soapstone: 'vuolukivisuoni', ancient: 'muinaiskivisuoni' };   // lode names that the generic 'name minus -malmi + suoni' rule would get wrong

// ---- pure helpers (no DOM) ----
// Backpack/storage keys may be string ids ('granite') or numeric matIds.
export function itemInfo(key) {
  let id = key;
  if (typeof key === 'number' || /^\d+$/.test(String(key))) id = (MATERIALS[+key] || {}).id || String(key);
  const mat = MATERIALS[MAT_INDEX[id]];
  if (mat && mat.id !== 'air') return { id, name: 'mat.' + id, weight: mat.weight, rarity: mat.rarity, color: RARITY_COLOR[mat.rarity] || '#fff', price: mat.price, isMat: true };
  const it = ITEMS[id];
  if (it) return { id, name: 'item.' + id, weight: it.weight, rarity: null, color: '#fff', price: it.price, isMat: false };
  return { id, name: 'item.' + id, weight: 1, rarity: null, color: '#fff', price: 0, isMat: false };
}
export function backpackStats(state) {
  return { weight: weight(state), max: capacity(state) };
}
export function depthM(mine) {
  if (!mine || !mine.player) return 0;
  const sx = Math.max(0, Math.min(mine.w - 1, Math.round(mine.player.x)));
  const surf = mine.surface ? mine.surface[sx] : 0;
  return Math.max(0, (mine.player.y - surf) / 4);
}
/** The depth text: exact with the depth gauge, otherwise rounded to CLIMATE.roundM metres ("~40 m"; "pinnalla" under half of that). */
export const depthText = (dm, gauge) => (gauge ? t('ui.depth', { n: Math.floor(dm) }) : dm < CLIMATE.roundM / 2 ? t('ui.depthSurface') : t('ui.depthApprox', { n: Math.round(dm / CLIMATE.roundM) * CLIMATE.roundM }));
export function fmtAmount(n) { return fmtPickupAmount(n); }
let moneyFmt = null;      // one shared formatter: toLocaleString builds a new one per call (it showed up in the per-frame profile)
export function fmtMoney(n) {
  if (!moneyFmt) { try { moneyFmt = new Intl.NumberFormat('fi-FI'); } catch (e) { moneyFmt = { format: (v) => String(v) }; } }
  return moneyFmt.format(Math.floor(n));
}

// ---- pixel icons drawn on small canvases ----
const ICONS = {
  pickaxe(c) { c.fillStyle = '#a0683a'; for (let i = 0; i < 9; i++) c.fillRect(2 + i, 10 - i, 1.4, 1.4); c.fillStyle = '#dfe6ef'; c.fillRect(2, 2, 7, 2); c.fillRect(8, 2, 2, 6); c.fillStyle = '#9aa6b5'; c.fillRect(3, 4, 4, 1); },
  axe(c) { c.fillStyle = '#a0683a'; for (let i = 0; i < 9; i++) c.fillRect(2 + i * 0.9, 11 - i * 1.1, 1.5, 1.5); c.fillStyle = '#dfe6ef'; c.fillRect(6, 1, 5, 5); c.fillRect(5, 2, 1, 3); c.fillStyle = '#9aa6b5'; c.fillRect(10, 1, 1, 5); },
  shovel(c) { c.fillStyle = '#a0683a'; for (let i = 0; i < 7; i++) c.fillRect(8 - i * 0.8, 1 + i, 1.5, 1.5); c.fillStyle = '#dfe6ef'; c.fillRect(1, 7, 5, 4); c.fillStyle = '#9aa6b5'; c.fillRect(1, 10, 5, 1); },
  drill(c) { c.fillStyle = '#f2c230'; c.fillRect(0, 3, 6, 6); c.fillStyle = '#c27b2a'; c.fillRect(0, 8, 6, 1); c.fillStyle = '#3a3f52'; c.fillRect(6, 4, 2, 4); c.fillStyle = '#b8c0cc'; c.fillRect(8, 5, 3, 2); c.fillRect(11, 6, 1, 1); c.fillStyle = '#8a93a6'; c.fillRect(8, 6, 3, 1); },
  jackhammer(c) { c.fillStyle = '#e0503c'; c.fillRect(2, 0, 8, 2); c.fillStyle = '#f2c230'; c.fillRect(4, 2, 4, 5); c.fillStyle = '#c27b2a'; c.fillRect(4, 6, 4, 1); c.fillStyle = '#3a3f52'; c.fillRect(5, 7, 2, 2); c.fillStyle = '#b8c0cc'; c.fillRect(5, 9, 2, 3); },
  dynamite(c) { c.fillStyle = '#6a140c'; c.fillRect(1, 4, 9, 6); c.fillStyle = '#e0503c'; c.fillRect(2, 5, 7, 4); c.fillStyle = '#ffb09a'; c.fillRect(2, 5, 7, 1); c.fillStyle = '#a8301f'; c.fillRect(2, 8, 7, 1); c.fillStyle = '#e8cf7a'; c.fillRect(4, 5, 2, 4); c.fillRect(9, 3, 1, 2); c.fillRect(10, 2, 1, 1); c.fillStyle = '#ffd75a'; c.fillRect(11, 0, 1, 2); },
  wedge(c) { SLEDGE.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const col = HERO_PAL[row[x]]; if (row[x] !== '.' && col) { c.fillStyle = col; c.fillRect(x, y, 1, 1); } } }); },
  hook(c) { HOOK.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const col = HOLD_PAL[row[x]]; if (row[x] !== '.' && col) { c.fillStyle = col; c.fillRect(x, y, 1, 1); } } }); },
  radar(c) {                                    // two rings, a centre dot and a sweep line: the scanner button
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
      const dx = x + 0.5 - 6, dy = y + 0.5 - 6, d = Math.hypot(dx, dy);
      if (Math.abs(d - 5) < 0.62 || Math.abs(d - 2.6) < 0.55) { c.fillStyle = '#9dffd0'; c.fillRect(x, y, 1, 1); }
      else if (d < 1) { c.fillStyle = '#ffffff'; c.fillRect(x, y, 1, 1); }
      else if (dx > 0 && dy < 0 && Math.abs(dx + dy) < 0.6 && d < 5) { c.fillStyle = '#ffffff'; c.fillRect(x, y, 1, 1); }
    }
  },
  ladder(c) { c.fillStyle = '#c98a4b'; c.fillRect(3, 0, 2, 12); c.fillRect(8, 0, 2, 12); c.fillStyle = '#8a5a34'; for (let y = 1; y < 12; y += 3) c.fillRect(3, y, 7, 1.5); },
  platform(c) { c.fillStyle = '#c98a4b'; c.fillRect(0, 4, 12, 4); c.fillStyle = '#8a5a34'; c.fillRect(0, 7, 12, 1.5); c.fillRect(3, 4, 1, 3); c.fillRect(8, 4, 1, 3); },
  rope(c) { c.fillStyle = '#e8cf7a'; for (let i = 0; i < 6; i++) { c.fillRect(2 + (i % 2) * 5, i * 2, 3, 1.6); c.fillRect(5, i * 2 + 1, 2, 1.6); } c.fillStyle = '#b8944a'; c.fillRect(5, 0, 2, 12); },
  elevator(c) {                                 // a cage on a cable: roof, two posts, floor, lamp
    c.fillStyle = '#c0c8d6'; c.fillRect(5, 0, 2, 3);
    c.fillStyle = '#e0503c'; c.fillRect(1, 2, 10, 2); c.fillStyle = '#6a140c'; c.fillRect(1, 3.4, 10, 0.6);
    c.fillStyle = '#8a93a6'; c.fillRect(1, 4, 1.6, 6); c.fillRect(9.4, 4, 1.6, 6); c.fillRect(1, 6.6, 10, 0.8);
    c.fillStyle = '#ffe27a'; c.fillRect(5, 4, 2, 1.4);
    c.fillStyle = '#c08c52'; c.fillRect(0, 10, 12, 2); c.fillStyle = '#5c3826'; c.fillRect(0, 11.2, 12, 0.8);
  },
  thermo(c) {                                   // a thermometer: glass tube, red column, bulb, two tick marks
    c.fillStyle = '#e8eef6'; c.fillRect(4, 0, 4, 8); c.fillRect(3, 7, 6, 5); c.fillStyle = '#3a2430'; c.fillRect(5, 1, 2, 7);
    c.fillStyle = '#ff5a3c'; c.fillRect(5, 4, 2, 4); c.fillRect(4, 8, 4, 3); c.fillStyle = '#ffd1c0'; c.fillRect(5, 9, 1, 1);
    c.fillStyle = '#e8eef6'; c.fillRect(9, 1, 2, 1); c.fillRect(9, 4, 2, 1);
  },
  snow(c) {                                     // a snowflake: three crossed arms, small barbs, a pale centre
    c.fillStyle = '#bfe6ff'; c.fillRect(5.2, 0, 1.6, 12); c.fillRect(0, 5.2, 12, 1.6);
    for (let i = 1; i < 5; i++) { c.fillRect(1 + i * 0.1 + i * 0.95 - 0.8, 1 + i * 0.95 - 0.5, 1.6, 1.6); c.fillRect(9.2 - i * 0.95 + 0.1, 1 + i * 0.95 - 0.5, 1.6, 1.6); c.fillRect(1 + i * 0.95 - 0.8, 9.2 - i * 0.95 + 0.4, 1.6, 1.6); c.fillRect(9.2 - i * 0.95 + 0.1, 9.2 - i * 0.95 + 0.4, 1.6, 1.6); }
    c.fillStyle = '#ffffff'; c.fillRect(4.6, 4.6, 2.8, 2.8);
  },
  beacon(c) { c.fillStyle = '#ff4fa3'; c.fillRect(5, 1, 2, 9); c.fillStyle = '#fff'; c.fillRect(3, 0, 6, 3); c.fillStyle = '#ffd1e8'; c.fillRect(4, 1, 4, 1); c.fillStyle = '#6b4a5e'; c.fillRect(2, 10, 8, 2); },
};
export function makeIcon(id) {
  const cv = h('canvas', { width: 12, height: 12, class: 'icon' });
  const c = cv.getContext('2d');
  if (c && ICONS[id]) ICONS[id](c);
  return cv;
}
export function slotName(id) {
  if (TOOLS[id]) return t(TOOLS[id].name);
  if (RECIPE_INDEX[id]) return t(RECIPE_INDEX[id].name);
  return t('item.' + id);
}

// ---- HUD ----
// ctx: { trigger(name, value), store() }  (input.trigger; store = put the backpack minerals into the elevator chest)
export function createHud(root, ctx) {
  const money = h('span', { class: 'hud-money' });
  const depth = h('span', { class: 'hud-depth' });
  const steps = h('span', { class: 'hud-steps' });
  const hint = h('span', { class: 'hud-hint', hidden: true, 'aria-live': 'off' });      // treasure chamber hint (ancient map): rounded depth + arrow side. Not a live region: the side flips as the player walks
  const barFill = h('div', { class: 'bar-fill' });
  const barText = h('span', { class: 'bar-text' });
  const barPouch = h('div', { class: 'bar-pouch', hidden: true }), barPouchFill = h('div', { class: 'bar-pouch-fill' });   // Jalokivitasku: the extra room only Rare+ minerals fill, drawn after the capacity mark
  barPouch.append(barPouchFill);
  const bar = h('div', { class: 'bar', role: 'progressbar', 'aria-label': t('ui.pack') }, barFill, barPouch, barText);
  const btn = (key, ev, cls) => h('button', { class: 'hud-btn ' + cls, type: 'button', 'aria-label': t(key), text: t(key), onclick: (e) => { ctx.trigger(ev); e.currentTarget.blur(); } });
  const buttons = h('div', { class: 'hud-buttons' }, btn('ui.btn.pack', 'inventory', 'b-pack'), btn('ui.btn.craft', 'craft', 'b-craft'), btn('ui.btn.menu', 'pause', 'b-menu'));
  // hot zone thermometer: icon + bar + percentage text (+ "Ylikuumentunut" with a striped bar), never colour alone. Shown within HEAT.barShowM above the zone top or while the body is warm.
  const heatFill = h('div', { class: 'heat-fill' });
  const heatText = h('span', { class: 'heat-text' });
  const heatBar = h('div', { class: 'heat-bar' }, heatFill, h('i', { class: 'heat-tick', 'aria-hidden': 'true' }));
  const heatIc = h('span', { class: 'heat-ic', 'aria-hidden': 'true' }, makeIcon('thermo')), coldIc = h('span', { class: 'heat-ic', 'aria-hidden': 'true', hidden: true }, makeIcon('snow'));
  const climText = h('span', { class: 'clim-text', hidden: true });         // thermometer only: level pips, effective level and the "Kuumenee" / "Kylmenee" warning
  const heatBox = h('div', { class: 'heat-box', hidden: true, role: 'progressbar', 'aria-label': t('mine.heat'), 'aria-valuemin': '0', 'aria-valuemax': '100' }, heatIc, coldIc, heatBar, heatText, climText);
  const vignette = h('div', { class: 'heat-vignette', 'aria-hidden': 'true' }), coldVig = h('div', { class: 'cold-vignette', 'aria-hidden': 'true' });
  const top = h('div', { class: 'hud-top' },
    h('div', { class: 'hud-stats panel' }, money, depth, steps, bar, hint, heatBox), buttons);
  const toasts = h('div', { class: 'toasts', 'aria-live': 'polite' });
  const popups = h('div', { class: 'popups' });
  const ctxBtn = h('button', { class: 'ctx-btn', type: 'button', hidden: true, onclick: (e) => { ctx.trigger('interact'); e.currentTarget.blur(); } });
  const storeBtn = h('button', { class: 'ctx-btn store-btn', type: 'button', hidden: true, text: t('ui.ctx.elevChest'), onclick: (e) => { if (ctx.store) ctx.store(); e.currentTarget.blur(); } });   // riding the cabin with the chest while E does something else (top station)
  const slots = [];
  const hotbar = h('div', { class: 'hotbar panel' });
  for (let i = 0; i < 10; i++) {
    const num = h('span', { class: 'slot-key', text: String((i + 1) % 10) });
    const count = h('span', { class: 'slot-count' });
    const iconBox = h('span', { class: 'slot-icon' });
    const b = h('button', { class: 'slot', type: 'button', onclick: (e) => { ctx.trigger('hotbar', i); e.currentTarget.blur(); } }, num, iconBox, count);
    slots.push({ b, iconBox, count, id: undefined });
    hotbar.append(b);
  }
  // grappling hook: a release button for phones (shown while hooked); scanner: ping button with a cooldown ring (shown once the scanner is bought)
  const touchDevice = isTouch();
  const relBtn = h('button', { class: 'ctx-btn hook-btn', type: 'button', hidden: true, text: t('ui.btn.release'), onclick: (e) => { ctx.trigger('hookRelease'); e.currentTarget.blur(); } });
  const scanKey = h('span', { class: 'scan-k' }), scanCd = h('span', { class: 'scan-t' });
  const scanBtn = h('button', { class: 'scan-btn', type: 'button', hidden: true, 'aria-label': t('ui.btn.scanAria'), title: t('ui.btn.scan'), onclick: (e) => { ctx.trigger('scan'); e.currentTarget.blur(); } }, h('span', { class: 'scan-ic' }, makeIcon('radar')), scanKey, scanCd);
  root.replaceChildren(vignette, coldVig, top, toasts, popups, ctxBtn, storeBtn, relBtn, scanBtn, hotbar);

  const last = { heat: '', heatVis: false, vig: '', cvig: '', money: '', moneyN: null, depth: '', steps: '', stepsN: null, bar: '', fill: '', ctx: '', sel: -1, narrow: null };
  const set = (key, el, v) => { if (last[key] !== v) { last[key] = v; el.textContent = v; } };

  // ---- toasts and pickup popups ----
  const offs = [];
  const addToast = (p) => {
    if (!p) return;
    const el = h('div', { class: 'toast', text: t(p.key, p.vars) });
    toasts.append(el);
    while (toasts.children.length > 3) toasts.firstChild.remove();
    setTimeout(() => el.remove(), 2600);
  };
  offs.push(bus.on('toast', (e) => { if (!remoteActor()) addToast(e); }));   // another player's toast is theirs (multiplayer)
  offs.push(bus.on('gear', (p) => { if (p && GEAR[p.kind]) addToast({ key: 'ui.toast.gear', vars: { name: t(GEAR[p.kind][p.tier - 1]) } }); }));   // a gear piece found in a chest (the map and the merchant show their own message)
  // first contact with a mother lode (v6): a big toast and a slow gold flash over the view (the flash is off with the reduced-motion setting)
  offs.push(bus.on('lode', (p) => {
    if (!p) return;
    const id = (MATERIALS[p.mat] || {}).id, name = LODE_NAME[id] || (t('mat.' + id) || '').toLowerCase().replace(/malmi$/, '') + 'suoni';
    const el = h('div', { class: 'toast toast-lode', role: 'status', text: p.core ? t('mine.lode.meteor', { name: t('mat.' + id) }) : t('mine.lode.first', { name }) });   // a meteorite core (chunk 9): its own big toast
    toasts.append(el);
    setTimeout(() => el.remove(), 5000);
    if (!document.documentElement.classList.contains('reduced')) { const fl = h('div', { class: 'lode-flash' }); root.append(fl); setTimeout(() => fl.remove(), 1600); }
  }));
  // chest loot card: the money, the gems and a relic that the opened treasure chest paid; stays 6 s (or until tapped)
  offs.push(bus.on('treasure', (p) => {
    if (!p || !p.loot) return;
    const L = p.loot, card = h('div', { class: 'treasure-pop panel', role: 'status' }, h('b', { text: t('mine.treasure.title') }));
    if (L.tier > 0) {   // a chest with a pinned quality: the tier colour as the card's frame, its name and glyph in text (colour is never alone)
      card.classList.add('tp-tier'); card.style.borderColor = card.style.color = QUALITY_COLOR[L.tier]; card.dataset.tier = L.tier;
      card.append(h('div', { class: 'tp-tiername', text: t('mine.treasure.tier', { tier: t('quality.tier.' + L.tier) + ' ' + TIER_GLYPH[L.tier] }) }));
    }
    card.append(h('div', { class: 'tp-money', text: t('mine.treasure.money', { n: fmtMoney(L.money) }) }));
    for (const g of L.gems) card.append(h('div', { class: 'tp-gem', text: '+' + g.n + ' ' + t('mat.' + (MATERIALS[g.mat] || {}).id) }));
    if (L.gear) card.append(h('div', { class: 'tp-gear', text: t(L.gearGot && !L.gearGot.upgraded ? 'mine.treasure.gearHave' : 'mine.treasure.gear', { name: t(GEAR[L.gear.kind][L.gear.tier - 1]) }), style: 'color:' + QUALITY_COLOR[L.gear.tier + 1] }));
    if (L.veinMap) card.append(h('div', { class: 'tp-vein', text: t('mine.treasure.veinMap', { name: t('mat.' + (MATERIALS[L.veinMap.mat] || {}).id), tier: t('quality.tier.' + L.veinMap.tier) }) }));
    else if (L.tier >= 5) card.append(h('div', { class: 'tp-vein', text: t('mine.treasure.veinNone') }));
    if (L.relic) card.append(h('div', { class: 'tp-relic', text: t('mine.treasure.relic', { name: t('relic.' + L.relic) }) }));
    card.addEventListener('click', () => card.remove());
    root.append(card); setTimeout(() => card.remove(), 6000);
  }));
  // refresh of an existing popup: 'popup-bump' keyframe (opaque start), restarted through the Web Animations API (no forced layout)
  const bumpPopup = (el) => {
    const anims = el.getAnimations ? el.getAnimations() : null;
    if (el.classList.contains('bump') && anims && anims.length) { for (const a of anims) { a.currentTime = 0; a.play(); } return; }
    if (el.classList.contains('bump')) { el.classList.remove('bump'); requestAnimationFrame(() => el.classList.add('bump')); return; }   // fallback without getAnimations
    el.classList.add('bump');
  };
  const live = new Map();      // material id -> { el, timer }; amounts aggregate in the pickup log
  const log = createPickupLog();
  const showPickup = (p, got, lost) => {
    const info = itemInfo(p.mat);
    const key = info.id;
    const entry = log.add(key, got, lost, performance.now());
    if (p.store) entry.store = true;                 // a cache level: "+0,6 Hopea → varasto"
    let e = live.get(key), fresh = false;
    if (!e) {
      fresh = true;
      const el = h('div', { class: 'popup', style: `color:${info.color}` });
      popups.append(el);
      while (popups.children.length > 5) { const f = popups.firstChild; for (const [k, v] of live) if (v.el === f) { clearTimeout(v.timer); live.delete(k); log.delete(k); } f.remove(); }
      e = { el, timer: 0 }; live.set(key, e);
    }
    e.el.textContent = pickupText(entry, t(info.name));
    e.el.classList.toggle('full', entry.n <= 0);
    if (!fresh) bumpPopup(e.el);
    clearTimeout(e.timer);
    e.timer = setTimeout(() => { e.el.remove(); live.delete(key); log.prune(performance.now()); }, PICKUP_TTL_MS);
  };
  offs.push(bus.on('pickup', (p) => { if (p && p.amount > 0 && !remoteActor()) showPickup(p, p.amount, p.lost || 0); }));
  offs.push(bus.on('pickupLost', (p) => { if (p && p.amount > 0 && !remoteActor()) showPickup(p, 0, p.amount); }));

  function layoutSlots() {
    const narrow = root.clientWidth < 10 * 48 + 24;
    hotbar.classList.toggle('narrow', narrow);
    last.narrow = narrow;
    slots.forEach((s, i) => { s.b.hidden = narrow && !s.id && i >= 6; });
  }
  window.addEventListener('resize', layoutSlots);

  return {
    // near: 'shop' | 'chest' | 'beacon' | 'museum' | 'elevator' | 'elevChest' | null
    update(state, mine, near, store) {
      const mn = Math.floor(state.money);
      if (last.moneyN !== mn) { last.moneyN = mn; set('money', money, t('ui.money', { n: fmtMoney(mn) })); }   // the text only when the sum changed
      const lvl = isLevelMine(mine), bio = (mine && mine.biome) || state.mine.biome;   // a level shows its own rock's biome
      const gauge = ownsGadget(state, 'depthGauge'), dm = depthM(mine);   // without the gauge the depth is rounded to 10 m: "~40 m"
      set('depth', depth, depthText(dm, gauge) + (lvl ? ' ⛏' : bio && bio !== 'home' ? ' · ' + t('mine.biome.' + bio) : ''));
      const hn = mine && mine.treasure ? chamberHint(state.mine.chamber, mine) : null, hk = hn ? (gauge ? hn.depth : 'v') + '|' + hn.side : '';
      if (last.hint !== hk) { last.hint = hk; hint.hidden = !hn; if (hn) { if (gauge) { hint.textContent = t(hn.side === 'west' ? 'mine.treasure.hintW' : hn.side === 'east' ? 'mine.treasure.hintE' : 'mine.treasure.hint', { n: hn.depth }); hint.title = t(hn.side === 'west' ? 'mine.treasure.hintWLong' : hn.side === 'east' ? 'mine.treasure.hintELong' : 'mine.treasure.hintLong', { n: hn.depth }); } else { hint.textContent = hint.title = t(hn.side === 'west' ? 'mine.treasure.hintVagueW' : hn.side === 'east' ? 'mine.treasure.hintVagueE' : 'mine.treasure.hintVague'); } hint.setAttribute('aria-label', hint.title); } }
      if (last.stepsN !== state.player.steps) { last.stepsN = state.player.steps; set('steps', steps, t('ui.steps', { n: state.player.steps })); }
      const bs = { ...backpackStats(state), pouch: pouchSize(state) };
      const nums = t('ui.packNums', { w: Math.round(bs.weight), max: Math.round(bs.max) }) + (bs.pouch > 0 ? ' ' + t('ui.packPouch', { n: Math.round(bs.pouch) }) : '');
      set('bar', barText, nums);
      const total = bs.max + bs.pouch, over = Math.max(0, bs.weight - bs.max);   // the bar spans capacity + pouch; the pouch segment is its right part
      const pct = Math.min(100, (Math.min(bs.weight, bs.max) / total) * 100).toFixed(1) + '%';
      const pk = bs.pouch > 0 ? (bs.max / total * 100).toFixed(1) + '|' + (bs.pouch / total * 100).toFixed(1) + '|' + Math.min(100, over / bs.pouch * 100).toFixed(0) : '';
      if (last.fill !== pct + pk + (bs.weight >= bs.max - 0.01)) {
        last.fill = pct + pk + (bs.weight >= bs.max - 0.01); barFill.style.width = pct; bar.classList.toggle('full', bs.weight >= bs.max - 0.01); bar.setAttribute('aria-valuenow', Math.round(Math.min(100, bs.weight / total * 100)));
        barPouch.hidden = !pk;
        if (pk) { const [l, w, f] = pk.split('|'); barPouch.style.left = l + '%'; barPouch.style.width = w + '%'; barPouchFill.style.width = f + '%'; }
      }
      const hb = state.player.hotbar;
      let changed = false;
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i], id = hb[i] || null;
        if (s.id !== id) {
          s.id = id; changed = true;
          s.iconBox.replaceChildren(id ? makeIcon(id) : '');
          s.b.setAttribute('aria-label', id ? slotName(id) : t('ui.slot.empty'));
          s.b.title = id ? slotName(id) : '';
        }
        let c = '';
        const st = lvl ? 0 : 1;                        // in a level the storage chest is out of reach: only the backpack counts
        if (id === 'rope') c = String(Math.floor(st * (state.storage.items.rope || 0) + (state.backpack.items.rope || 0)));
        else if (id === 'dynamite') c = String(Math.floor(st * (state.storage.items.dynamite || 0) + (state.backpack.items.dynamite || 0) + 1e-9));   // sticks left
        else if (id === 'beacon') c = lvl ? '0' : String(Math.max(0, state.player.beacons.owned - state.player.beacons.placed.length));
        else if (id === 'elevator') c = lvl ? '0' : String(Math.max(0, ((state.player.elevator && state.player.elevator.owned) || 0) - (state.mine.elevator ? 1 : 0)));
        else if (id === 'ladder' || id === 'platform') c = String(Math.floor(st * (state.storage.items.wood || 0) + (state.backpack.items.wood || 0)));
        const dim = !id || (lvl && (id === 'beacon' || id === 'elevator'));   // beacons and the elevator do not work in a level
        if (s.dim !== dim) { s.dim = dim; s.b.classList.toggle('empty', dim); }
        if (s.cnt !== c) { s.cnt = c; s.count.textContent = c; }
      }
      if (changed || last.narrow === null) layoutSlots();
      if (last.sel !== state.player.sel) {
        last.sel = state.player.sel;
        slots.forEach((s, i) => { s.b.classList.toggle('sel', i === last.sel); s.b.setAttribute('aria-pressed', String(i === last.sel)); });
      }
      // exposure: hot / cold bar (icon + bar + words, never colour alone) and edge vignettes (opacity = meter, one static gradient each, no per-frame drawing)
      const pp = mine && mine.player, hm = (pp && pp.heatE) || 0, cm = (pp && pp.coldE) || 0, mv = Math.max(hm, cm);
      const kind = mv > 0.005 || !pp ? (cm > hm ? 'cold' : 'heat') : ((pp.coldLvl || 0) > (pp.hotLvl || 0) || pp.climWarn === 'cold' ? 'cold' : 'heat');   // at an empty meter the level / warning picks the kind
      const th = ownsGadget(state, 'thermometer'), rawLvl = pp ? (kind === 'cold' ? pp.coldLvl : pp.hotLvl) || 0 : 0, effLvl = pp ? (kind === 'cold' ? pp.effCold : pp.effHot) || 0 : 0;
      const warnK = th && pp ? pp.climWarn || '' : '';
      const showHeat = !!mine && !!pp && (mv > 0.005 || th);   // the bought thermometer always shows the reading, small at level 0
      const calm = mv <= 0.005 && !rawLvl && !warnK;
      if (heatBox.hidden === showHeat) heatBox.hidden = !showHeat;
      if (showHeat) {
        const pc = Math.round(mv * 100), jam = !!pp.expJam && (pp.expJam === kind), temp = pp.temp == null ? 0 : Math.round(pp.temp);
        const key = [pc, kind, jam, th, rawLvl, effLvl, warnK, th ? temp : '', calm].join('|');
        if (last.heat !== key) {
          last.heat = key;
          heatFill.style.width = pc + '%'; heatBox.classList.toggle('calm', calm);
          heatBox.classList.toggle('cold', kind === 'cold'); heatBox.classList.toggle('jam', jam); heatBox.classList.toggle('warn', !jam && mv >= HEAT.warn);
          heatIc.hidden = kind === 'cold'; coldIc.hidden = kind !== 'cold';
          heatBox.setAttribute('aria-valuenow', String(pc)); heatBox.setAttribute('aria-label', t(kind === 'cold' ? 'mine.cold' : 'mine.heat'));
          const word = jam ? t(kind === 'cold' ? 'mine.coldJam' : 'mine.heatHot') : t(kind === 'cold' ? 'mine.stateCold' : 'mine.stateHot');
          heatText.textContent = (mv > 0.005 ? word + (th ? ' ' + pc + ' %' : '') : '') + (th ? (mv > 0.005 ? ' · ' : '') + t('ui.temp', { n: temp }) : '');
          const pips = '●'.repeat(effLvl) + '○'.repeat(Math.max(0, rawLvl - effLvl)), cl = th ? (pips ? pips + (effLvl ? ' ' + t('mine.level', { n: effLvl }) : '') : '') + (warnK ? (pips ? ' · ' : '') + '▲ ' + t(warnK === 'cold' ? 'mine.warnCold' : 'mine.warnHeat') : '') : '';
          climText.hidden = !cl; climText.textContent = cl;
        }
      }
      const vig = (Math.round(hm * 20) / 20).toFixed(2), cvg = (Math.round(cm * 20) / 20).toFixed(2);
      if (last.vig !== vig) { last.vig = vig; vignette.style.opacity = vig; }
      if (last.cvig !== cvg) { last.cvig = cvg; coldVig.style.opacity = cvg; }
      const hasScan = !!(state.player.gadgets && state.player.gadgets.scanner);
      if (scanBtn.hidden === hasScan) scanBtn.hidden = !hasScan;
      if (hasScan) {
        const cd = mine && mine.scan ? mine.scan.cd : 0, kl = touchDevice ? '' : codeLabel(resolveBindings(state.settings.bindings).scan[0]), cdt = cd > 0 ? String(Math.ceil(cd)) : '';
        const ang = (Math.max(0, cd) / ((mine && mine.scan && mine.scan.cdMax) || scanCooldownOf(state)) * 360).toFixed(0) + 'deg';
        if (last.scanAng !== ang) { last.scanAng = ang; scanBtn.style.setProperty('--cd', ang); scanBtn.classList.toggle('cooling', cd > 0); scanBtn.setAttribute('aria-disabled', String(cd > 0)); }
        set('scanKey', scanKey, kl); set('scanCd', scanCd, cdt);
      }
      const hooked = !!(mine && mine.player && mine.player.hook) && touchDevice;
      if (relBtn.hidden === hooked) relBtn.hidden = !hooked;
      const c = near ? t('ui.ctx.' + near) : '';
      if (last.ctx !== c) { last.ctx = c; ctxBtn.hidden = !c; ctxBtn.textContent = c; }
      if (storeBtn.hidden === !!store) storeBtn.hidden = !store;
    },
    setVisible(v) { root.hidden = !v; },
    destroy() { offs.forEach((o) => o()); window.removeEventListener('resize', layoutSlots); },
  };
}

// Desktop hover tooltip: which material / structure is under the mouse (pointerType 'mouse' only).
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { MATERIALS } from '../data/materials.js';
import { TOOLS, BOUNCE_LIMIT } from '../data/tools.js';
import { hitStrength, powerLevel, tipLevel, treeH } from '../model/dig.js';
import { isSeen } from '../model/fog.js';
import { unitPrice } from '../../shop/model/economy.js';

const STRUCT = { 1: 'ladder', 2: 'platform', 3: 'rope', 4: 'beacon', 5: 'shaft' };

/** Pure: what is at world cell (cx,cy)? -> null | { kind:'tree'|'struct'|'mat', name (text key), color, rarity, price, hard, tool } */
export function describeCell(state, mine, wx, wy) {
  if (!mine || !(wx >= 0 && wy >= 0 && wx < mine.w && wy < mine.h)) return null;
  const cx = Math.floor(wx), cy = Math.floor(wy), i = cy * mine.w + cx;
  if (!isSeen(mine, cx, cy)) return null;   // fog of reveal: nothing is told about an unseen block
  for (const tr of mine.trees || []) {
    if (!tr.cut && !tr.gone && wx >= tr.x - 1 && wx < tr.x + 1 && wy >= tr.y - treeH(tr) && wy < tr.y) return { kind: 'tree', name: tr.kind ? 'ui.hover.' + tr.kind : 'ui.hover.tree' };
  }
  const b = mine.build[i];
  if (b && STRUCT[b]) return { kind: 'struct', name: 'build.' + STRUCT[b] };
  const m = mine.mat[i];
  if (!m) return null;
  const mat = MATERIALS[m];
  if (!mat || !mat.cls) return null;
  const sel = state.player.hotbar[state.player.sel];
  const tool = TOOLS[sel] && !TOOLS[sel].treesOnly ? TOOLS[sel] : TOOLS.pickaxe;   // axe / building items: judge by the pickaxe
  const s = hitStrength(tool, m, (cy - mine.surface[cx]) / 4, powerLevel(state, tool), mine.genVersion, tipLevel(state, tool));
  let price = 0;
  const hostRock = !!mine.collect && !mine.collect.only.has(m);   // a mineral cache (chunk 11b): anything but the seeded minerals gives nothing (kätkökivi)
  if (mat.price > 0 && !hostRock) { try { price = unitPrice(state, m) || mat.price; } catch (e) { price = mat.price; } }
  return { kind: 'mat', name: hostRock && mat.id === 'clay' ? 'mine.hoard.host' : 'mat.' + mat.id, color: mat.color, rarity: mat.rarity, price, hard: s < BOUNCE_LIMIT, unbreakable: !isFinite(mat.hardness) || !!(mine.prot && mine.prot[i]), tool: tool.name, hazard: !!mat.hazard, cls: mat.cls };
}

const fmtPrice = (n) => (n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace('.', ',');

/**
 * getters: { canvas, state(), mine(), view() (renderer with screenToWorld), blocked() }
 * Cheap: runs one requestAnimationFrame loop only while the mouse is over the canvas and re-renders text only when the target changes.
 */
export function createHover(root, g) {
  const swatch = h('span', { class: 'hv-sw' }), nameEl = h('span', { class: 'hv-name' }), rarEl = h('span', { class: 'hv-rar' });
  const l1 = h('div', { class: 'hv-l1' }, swatch, nameEl), l2 = h('div', { class: 'hv-l2' });
  const tip = h('div', { class: 'hover-tip', role: 'tooltip', hidden: true }, l1, rarEl, l2);
  root.append(tip);
  const REST_MS = 250;
  const tipHard = h('div', { class: 'hv-hard', hidden: true }); tip.append(tipHard);
  let cx = 0, cy = 0, inside = false, raf = 0, lastKey = '', down = false;
  let cellKey = '', cellSince = 0, tw = 0, th = 0, rect = null;
  const hide = () => { if (!tip.hidden) tip.hidden = true; lastKey = ''; };
  const invalidateRect = () => { rect = null; };

  function tick(now) {
    raf = 0;
    if (!inside) return hide();
    raf = requestAnimationFrame(tick);
    const state = g.state(), mine = g.mine(), view = g.view();
    if (!state || !mine || !view || g.blocked() || down) return hide();
    const r = rect || (rect = g.canvas.getBoundingClientRect());
    const w = view.screenToWorld(cx - r.left, cy - r.top);
    const ck = Math.floor(w.x) + ',' + Math.floor(w.y);
    if (ck !== cellKey) { cellKey = ck; cellSince = now; }
    if (now - cellSince < REST_MS) return hide();
    const d = describeCell(state, mine, w.x, w.y);
    if (!d) return hide();
    const key = d.name + '|' + (d.hazard ? 1 : 0) + '|' + (d.hard ? 1 : 0) + '|' + (d.unbreakable ? 1 : 0) + '|' + (d.price ? Math.round(d.price * 100) : 0) + '|' + (d.tool || '');
    if (key !== lastKey) {
      lastKey = key;
      nameEl.textContent = t(d.name);
      swatch.style.background = d.color || 'transparent'; swatch.hidden = !d.color;
      if (d.kind === 'mat') {
        const noRar = d.unbreakable || d.cls === 'base';
        rarEl.textContent = noRar ? '' : t('shop.rarity.' + d.rarity);
        rarEl.hidden = noRar;
        l2.textContent = d.hazard ? t('ui.hover.hazard') : d.unbreakable ? t('ui.hover.unbreakable') : d.price > 0 ? t('ui.hover.price', { n: fmtPrice(d.price) }) : t('ui.hover.noPrice');
        const hard = d.hard && !d.unbreakable ? t('ui.hover.hard', { tool: t(d.tool) }) : '';
        tipHard.textContent = hard; tipHard.hidden = !hard;
      } else {
        rarEl.hidden = false;
        rarEl.textContent = d.kind === 'tree' ? t('ui.hover.treeHint') : t('ui.hover.struct');
        l2.textContent = ''; tipHard.textContent = ''; tipHard.hidden = true;
      }
      l2.hidden = !l2.textContent;
      tip.hidden = false;
      tw = tip.offsetWidth; th = tip.offsetHeight;      // measured once per content change
    }
    tip.hidden = false;
    const vw = innerWidth, vh = innerHeight;
    let x = cx + 16, y = cy + 18;
    if (x + tw > vw - 4) x = cx - tw - 12;
    if (y + th > vh - 4) y = cy - th - 12;
    tip.style.transform = `translate(${Math.max(4, Math.round(x))}px,${Math.max(4, Math.round(y))}px)`;
  }

  const move = (e) => { if (e.pointerType !== 'mouse') return; cx = e.clientX; cy = e.clientY; inside = true; down = !!(e.buttons & 1); if (!raf) raf = requestAnimationFrame(tick); };
  const leave = (e) => { if (e.pointerType !== 'mouse') return; inside = false; cellKey = ''; hide(); };
  const press = (e) => { if (e.pointerType === 'mouse') { down = !!(e.buttons & 1); if (down) hide(); } };
  g.canvas.addEventListener('pointerdown', press);
  g.canvas.addEventListener('pointerup', press);
  window.addEventListener('resize', invalidateRect);
  g.canvas.addEventListener('pointermove', move);
  g.canvas.addEventListener('pointerleave', leave);
  document.addEventListener('pointerleave', leave);
  return { destroy() { g.canvas.removeEventListener('pointerdown', press); g.canvas.removeEventListener('pointerup', press); window.removeEventListener('resize', invalidateRect); g.canvas.removeEventListener('pointermove', move); g.canvas.removeEventListener('pointerleave', leave); document.removeEventListener('pointerleave', leave); cancelAnimationFrame(raf); tip.remove(); }, tip };
}

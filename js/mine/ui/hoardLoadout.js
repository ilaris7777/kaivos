// "Täytä kätkö" (phase 5, chunk 11b): the loadout screen of a mineral cache, opened from the map card ("Avaa kätkö") while the player stands on the hex. In the shop frame
// (css/shop.css .shp-*; a full-height sheet on a phone): the tier badge, points / slots / clock, one row per found mineral (sorted by rarity, then price) with a stepper whose
// + shows the next portion's cost, and a sticky footer with the totals and "Ehdota" / "Tyhjennä" / "Aloita". "Peru" (and Esc) closes it and uses nothing: only "Aloita"
// consumes the cache. Values go in via textContent only; the rules live in mine/model/hoard.js.
// openHoardLoadout(root, { state, tier, onStart(alloc), onCancel() }) -> { close() }
import { t } from '../../shared/i18n.js';
import { MATERIALS } from '../data/materials.js';
import { MAX_PORTIONS } from '../data/hoard.js';
import { QUALITY_COLOR, hoardOf } from '../../map/data/quality.js';
import { tierLabel } from '../../map/ui/qualityUi.js';
import { hoardEligible, canAddPortion, addPortion, removePortion, suggestLoadout, validateLoadout, loadoutTotals, loadoutSlots } from '../model/hoard.js';
import { clockText } from './levelTimer.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const money = (n) => Math.round(n).toLocaleString('fi-FI');
const pct = (x) => Math.round(x * 100);
/** The lowest tier whose cap allows a rarity (for "Vaatii Legendaarisen kätkön"). */
const needTier = (rarity) => ({ Epic: 3, Legendary: 5 }[rarity] || 1);

export function openHoardLoadout(root, ctx) {
  const { state, tier } = ctx, T = hoardOf(tier);
  let alloc = {}, armed = false, closed = false;
  const wrap = el('div', 'shp hrd'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', t('mine.hoard.fill'));
  const box = el('div', 'shp-box wnd hrd-box');
  wrap.appendChild(box); root.appendChild(wrap);
  const rows = hoardEligible(state, tier);
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } };
  window.addEventListener('keydown', onKey, true);

  function btn(label, onClick, disabled, key, cls = '') {
    const b = el('button', 'shp-btn ' + cls, label); b.type = 'button'; b.disabled = !!disabled;
    if (key) b.dataset.key = key;
    b.addEventListener('click', onClick);
    return b;
  }
  function cancel() { if (closed) return; close(); if (ctx.onCancel) ctx.onCancel(); }
  function close() { closed = true; window.removeEventListener('keydown', onKey, true); wrap.remove(); }

  function render() {
    const fk = document.activeElement && box.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    const scroll = box.querySelector('.shp-body') ? box.querySelector('.shp-body').scrollTop : 0;
    box.replaceChildren();
    const v = validateLoadout(state, tier, alloc), cost = v.cost, left = T.points - cost, tot = loadoutTotals(state, alloc);
    // header: tier badge, points, slots, clock
    const head = el('div', 'shp-head'), ttl = el('div', 'shp-ttl');
    ttl.appendChild(el('h2', '', t('mine.hoard.fill')));
    const badge = el('div', 'shp-subtitle hrd-badge', t('mine.hoard.tierLine', { tier: tierLabel(tier) })); badge.style.color = QUALITY_COLOR[tier]; badge.style.borderLeft = '4px solid ' + QUALITY_COLOR[tier];
    ttl.appendChild(badge);
    head.append(ttl, btn(t('mine.hoard.cancel'), cancel, false, 'hrd:cancel', 'alt'));
    const stats = el('div', 'hrd-stats');
    stats.append(el('span', cost > T.points ? 'shp-bad' : '', t('mine.hoard.points', { n: cost, max: T.points })), el('span', '', t('mine.hoard.slots', { n: loadoutSlots(alloc), max: T.slots })), el('span', '', t('mine.hoard.time', { t: clockText(T.secs) })));
    const body = el('div', 'shp-body');
    body.appendChild(el('p', 'shp-p shp-sub', t('mine.hoard.help')));
    for (const r of rows) {
      const n = alloc[r.mat] | 0, d = MATERIALS[r.mat], row = el('div', 'shp-row hrd-row' + (r.ok ? '' : ' locked'));
      const sw = el('span', 'shp-sw hrd-sw pat-' + (d.pattern || 'none')); sw.style.background = d.color;
      const info = el('div', 'shp-grow');
      const nm = el('div', 'hrd-nm'); nm.append(sw, el('b', '', t('mat.' + r.id)), el('span', 'shp-sub', ' · ' + t('rarity.' + r.rarity).toLowerCase()));
      info.appendChild(nm);
      if (!r.ok) info.appendChild(el('div', 'shp-sub', t('mine.hoard.needs.' + needTier(r.rarity))));
      else {
        info.appendChild(el('div', 'shp-sub', t('mine.hoard.portion', { cells: r.cells, v: money(r.value) }) + (r.kokoelma > 0 ? ' · ' + t('mine.hoard.kokoelma', { p: pct(r.kokoelma) }) : '')));
        if (n) info.appendChild(el('div', 'shp-sub hrd-in', t('mine.hoard.inCache', { n, cells: r.cells * n, v: money(r.value * n) })));
      }
      row.appendChild(info);
      if (r.ok) {
        const add = canAddPortion(state, tier, alloc, r.mat), step = el('div', 'hrd-step');
        const minus = btn('−', () => { alloc = removePortion(alloc, r.mat); armed = false; render(); }, !n, 'hrd:-:' + r.id, 'alt');
        minus.setAttribute('aria-label', t('mine.hoard.minus', { name: t('mat.' + r.id) }));
        const cnt = el('span', 'hrd-n', String(n)); cnt.setAttribute('aria-label', t('mine.hoard.count', { n, max: MAX_PORTIONS }));
        const plus = btn(n >= MAX_PORTIONS ? t('mine.hoard.max') : t('mine.hoard.plus', { p: add.cost }), () => { alloc = addPortion(state, tier, alloc, r.mat); armed = false; render(); }, !add.ok, 'hrd:+:' + r.id);
        plus.setAttribute('aria-label', t('mine.hoard.plusAria', { name: t('mat.' + r.id), p: add.cost }));
        step.append(minus, cnt, plus);
        row.appendChild(step);
      }
      body.appendChild(row);
    }
    if (!rows.length) body.appendChild(el('p', 'shp-p', t('mine.hoard.none')));
    // sticky footer: totals and the actions
    const foot = el('div', 'hrd-foot');
    foot.appendChild(el('div', 'hrd-total', t('mine.hoard.total', { v: money(tot.value), cells: tot.cells })));
    const msg = el('div', 'shp-msg', armed && left > 0 ? t('mine.hoard.unspent', { n: left }) : ''); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    const acts = el('div', 'shp-line shp-acts');
    acts.append(
      btn(t('mine.hoard.suggest'), () => { alloc = suggestLoadout(state, tier); armed = false; render(); }, !rows.some((r) => r.ok), 'hrd:suggest', 'alt'),
      btn(t('mine.hoard.clear'), () => { alloc = {}; armed = false; render(); }, !loadoutSlots(alloc), 'hrd:clear', 'alt'),
      btn(t(armed && left > 0 ? 'mine.hoard.startSure' : 'mine.hoard.start'), () => {
        if (!validateLoadout(state, tier, alloc).ok) return;
        if (left > 0 && !armed) { armed = true; render(); return; }
        const a = alloc; close(); if (ctx.onStart) ctx.onStart(a);
      }, !v.ok, 'hrd:start', 'primary'));
    foot.append(msg, acts);
    box.append(head, stats, body, foot);
    body.scrollTop = scroll;
    const again = fk && [...box.querySelectorAll('[data-key]')].find((e) => e.dataset.key === fk && !e.disabled);
    const target = again || box.querySelector('[data-key="hrd:suggest"]') || box.querySelector('[data-key="hrd:cancel"]');
    if (target && !box.contains(document.activeElement)) target.focus({ preventScroll: true });
  }
  render();
  return { close, get alloc() { return alloc; } };
}

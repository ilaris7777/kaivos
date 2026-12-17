// "Kätkön saalis" (phase 5, chunk 11b): the end screen of a mineral cache, shown over the map (the same hex) when the run ends or after a reload cut it short.
// Time used, cells dug, "Tyhjennetty 78 %", per mineral the units, the share taken and the value at the current unit price, the totals "Arvo nyt" and "Myytynä kerralla"
// (the market's batch integral), the longest pickup streak and the per-save best cache. The numbers come from mine/model/hoard.js hoardResult; text via textContent only.
// openHoardResult(root, { state, key, onClose() }) -> { close() }
import { t } from '../../shared/i18n.js';
import { QUALITY_COLOR } from '../../map/data/quality.js';
import { tierLabel } from '../../map/ui/qualityUi.js';
import { MATERIALS } from '../data/materials.js';
import { hoardResult } from '../model/hoard.js';
import { clockText } from './levelTimer.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const money = (n) => Math.round(n).toLocaleString('fi-FI');
const units = (n) => (Math.round(n * 10) / 10).toLocaleString('fi-FI', { maximumFractionDigits: 1 });

export function openHoardResult(root, ctx) {
  const res = hoardResult(ctx.state, ctx.key);
  if (!res) { if (ctx.onClose) ctx.onClose(); return { close() {} }; }
  let closed = false;
  const wrap = el('div', 'shp hrd'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', t('mine.hoard.result'));
  const box = el('div', 'shp-box wnd hrd-box');
  wrap.appendChild(box); root.appendChild(wrap);
  const close = () => { if (closed) return; closed = true; window.removeEventListener('keydown', onKey, true); wrap.remove(); if (ctx.onClose) ctx.onClose(); };
  const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);

  const head = el('div', 'shp-head'), ttl = el('div', 'shp-ttl');
  ttl.appendChild(el('h2', '', t('mine.hoard.result')));
  const badge = el('div', 'shp-subtitle hrd-badge', t('mine.hoard.tierLine', { tier: tierLabel(res.tier) })); badge.style.color = QUALITY_COLOR[res.tier]; badge.style.borderLeft = '4px solid ' + QUALITY_COLOR[res.tier];
  ttl.appendChild(badge); head.appendChild(ttl);
  const body = el('div', 'shp-body');
  body.appendChild(el('p', 'shp-p hrd-reason', t('mine.hoard.end.' + (res.reason || 'quit'), { t: clockText(res.left) })));
  const facts = el('div', 'hrd-facts');
  facts.append(el('div', '', t('mine.hoard.used', { t: clockText(res.t), max: clockText(res.secs) })), el('div', '', t('mine.hoard.cellsDug', { n: res.mineralCells, host: res.hostCells })),
    el('div', 'hrd-big', t('mine.hoard.emptied', { p: Math.round(res.emptied * 100) })));
  body.appendChild(facts);
  body.appendChild(el('div', 'wnd-h', t('mine.hoard.perMineral')));
  for (const r of res.rows) {
    const row = el('div', 'shp-row'), info = el('div', 'shp-grow');
    row.style.borderLeft = '4px solid ' + MATERIALS[r.mat].color; row.style.paddingLeft = '8px';
    info.appendChild(el('div', '', t('mat.' + r.id) + ' · ' + t('mine.hoard.units', { n: units(r.units) })));
    info.appendChild(el('div', 'shp-sub', t('mine.hoard.share', { p: Math.round(r.share * 100) })));
    row.append(info, el('b', 'hrd-val', t('mine.hoard.money', { v: money(r.value) })));
    body.appendChild(row);
  }
  const tot = el('div', 'hrd-facts');
  tot.append(el('div', 'hrd-big', t('mine.hoard.valueNow', { v: money(res.now) })), el('div', '', t('mine.hoard.valueBatch', { v: money(res.batch) })),
    el('div', '', t('mine.hoard.streak', { n: res.best })), el('div', res.newBest ? 'shp-ok' : '', t(res.newBest ? 'mine.hoard.recordNew' : 'mine.hoard.record', { v: money(res.record) })));
  body.appendChild(tot);
  body.appendChild(el('p', 'shp-p shp-sub', t('mine.hoard.inStorage')));
  const foot = el('div', 'hrd-foot'), acts = el('div', 'shp-line shp-acts');
  const back = el('button', 'shp-btn primary', t('mine.hoard.back')); back.type = 'button'; back.dataset.key = 'hrd:back'; back.addEventListener('click', close);
  acts.appendChild(back); foot.appendChild(acts);
  box.append(head, body, foot);
  back.focus({ preventScroll: true });
  return { close };
}

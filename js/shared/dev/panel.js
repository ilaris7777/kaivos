// F4 tuning panel: a slider per key in `tuning`, values persisted in localStorage.
import { tuning, TUNING_RANGES, TUNING_VERSION } from './tuning.js';
import { h } from '../dom.js';
import { t } from '../i18n.js';

const LS_KEY = 'kaivos:tuning';

export function loadTuning(ls = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try {
    const saved = JSON.parse(ls.getItem(LS_KEY) || '{}');
    if (saved._v !== TUNING_VERSION) return;            // saved under older defaults: start from the new ones
    for (const k of Object.keys(tuning)) if (typeof saved[k] === 'number' && TUNING_RANGES[k]) tuning[k] = Math.max(TUNING_RANGES[k][0], Math.min(TUNING_RANGES[k][1], saved[k]));
  } catch (e) { /* ignore */ }
}
export function saveTuning(ls = localStorage) { try { ls.setItem(LS_KEY, JSON.stringify({ ...tuning, _v: TUNING_VERSION })); } catch (e) { /* ignore */ } }

export function createTuningPanel(root, { onChange } = {}) {
  let el = null;
  function build() {
    const rows = Object.keys(tuning).map((k) => {
      const [lo, hi] = TUNING_RANGES[k] || [0, tuning[k] * 2 || 1];
      const step = (hi - lo) > 50 ? 1 : 0.05;
      const val = h('span', { class: 'val', text: String(tuning[k]) });
      const input = h('input', { type: 'range', min: lo, max: hi, step, value: tuning[k], 'aria-label': k });
      input.addEventListener('input', () => { tuning[k] = +input.value; val.textContent = String(tuning[k]); saveTuning(); onChange && onChange(k, tuning[k]); });
      return h('label', { class: 'row' }, h('span', { class: 'k', text: k }), input, val);
    });
    const copy = h('button', { class: 'btn', type: 'button', text: t('ui.dev.copy'), onclick: () => copyText(JSON.stringify(tuning, null, 2), copy) });
    el = h('div', { class: 'dev-panel panel', role: 'dialog', 'aria-label': t('ui.dev.tuning') }, h('h3', { text: t('ui.dev.tuning') }), ...rows, copy,
      h('button', { class: 'btn', type: 'button', text: t('ui.close'), onclick: () => api.toggle(false) }));
    root.append(el);
  }
  const api = {
    toggle(on) {
      const want = on === undefined ? !el : on;
      if (want && !el) build();
      else if (!want && el) { el.remove(); el = null; }
    },
    get open() { return !!el; },
  };
  return api;
}

export async function copyText(text, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
    const ta = h('textarea', { style: 'position:fixed;opacity:0;left:0;top:0' }); ta.value = text; document.body.append(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ } ta.remove();
  }
  if (btn) { const old = btn.textContent; btn.textContent = t(ok ? 'ui.dev.copied' : 'ui.dev.copyFail'); setTimeout(() => { btn.textContent = old; }, 1400); }
  return ok;
}

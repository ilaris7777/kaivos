// Level clock HUD (phase 5, chunk 11; reused by the mineral cache of chunk 11b): a countdown "m:ss" with a label, top centre. The last TICK_LAST_S seconds turn red,
// tick once a second (a short click) and pulse; the pulse is off with reduced motion (html.reduced). The time always stands in text, never colour alone.
// createLevelTimer(root, { tickFrom = 10, sound = true }) -> { update(seconds | null, label), destroy() }. update(null) hides it.
import { h } from '../../shared/dom.js';
import { bus } from '../../shared/bus.js';

/** "m:ss" of a whole number of seconds (rounded up: 0:01 is shown until the clock really runs out). */
export const clockText = (sec) => { const s = Math.max(0, Math.ceil(sec)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

export function createLevelTimer(root, opts = {}) {
  const tickFrom = opts.tickFrom == null ? 10 : opts.tickFrom, sound = opts.sound !== false;
  const label = h('span', { class: 'lvl-timer-label' }), time = h('span', { class: 'lvl-timer-time' });
  const box = h('div', { class: 'lvl-timer panel', role: 'timer', 'aria-live': 'off', hidden: true }, label, time);
  root.append(box);
  let lastS = -1, lastLabel = '';
  return {
    update(sec, text = '') {
      if (sec == null) { if (!box.hidden) { box.hidden = true; box.classList.remove('last'); } lastS = -1; return; }
      if (box.hidden) box.hidden = false;
      if (text !== lastLabel) { lastLabel = text; label.textContent = text; label.hidden = !text; }
      const s = Math.max(0, Math.ceil(sec));
      if (s === lastS) return;
      const last = s <= tickFrom;
      if (sound && last && s > 0 && lastS > s) bus.emit('sfx', { id: 'click' });   // one tick per second in the last seconds (not on the first frame)
      lastS = s;
      time.textContent = clockText(s);
      box.classList.toggle('last', last);
      box.setAttribute('aria-label', (text ? text + ' ' : '') + clockText(s));
    },
    get el() { return box; },
    destroy() { box.remove(); },
  };
}

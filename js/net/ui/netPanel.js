// Multiplayer panel (DOM): who is in the game, the team's cash log, and the host's / guest's session buttons. Every name and log line is
// untrusted text from other players: shown with textContent only.
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { cashLog } from '../../shared/cashLog.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { MAX_PLAYERS } from '../protocol.js';

const COL = ['#ffd75e', '#6ee0ff', '#ff8ad0', '#9dff7a'];   // = the renderer's name-tag colours (by body order)
const money = (n) => Math.round(n).toLocaleString('fi-FI');
const tr = (key, fallback) => { const s = t(key); return s === key ? fallback : s; };

/** Finnish label of a cash log `what` id ('tool:drill', 'upgrade:pickPower', 'item:wood', 'beacon', ...). */
export function whatLabel(what) {
  const [kind, id] = String(what).split(':');
  if (kind === 'tool') return tr('tool.' + id, id);
  if (kind === 'upgrade') return tr('up.' + id, id);
  if (kind === 'gadget') return tr('gadget.' + id, id);
  if (kind === 'item') { const m = Number(id); return Number.isInteger(m) && MATERIALS[m] ? tr(MATERIALS[m].name, id) : tr('item.' + id, id); }
  if (kind === 'gear') return t('net.what.gear');
  if (kind === 'beacon') return t('build.beacon');
  if (kind === 'elevator') return t('build.elevator');
  if (['steps', 'bridge', 'contract', 'elevChest'].includes(kind)) return t('net.what.' + kind);
  return t('net.what.other');
}

/**
 * createNetPanel(root, { role: 'host' | 'guest', getState(), roster() -> [[id, name], ...], localId(), hint (host: the guest tab's URL), onStop(), where() -> text (guest: where the host is) }).
 * Returns { update(), destroy() }; update() redraws only when the roster or the log changed.
 */
export function createNetPanel(root, ctx) {
  const list = h('ul', { class: 'net-roster' }), log = h('ul', { class: 'net-log' }), head = h('p', { class: 'net-head' }), where = h('p', { class: 'muted net-where' });
  const btns = h('div', { class: 'row' });
  if (ctx.role === 'host' && ctx.hint) btns.append(h('button', { class: 'btn small', type: 'button', text: t('net.openGuest'), onclick: () => { try { window.open(ctx.hint, '_blank'); } catch (e) { /* blocked */ } } }));
  btns.append(h('button', { class: 'btn small', type: 'button', text: t(ctx.role === 'host' ? 'net.stop' : 'net.leave'), onclick: () => ctx.onStop() }));
  const el = h('div', { class: 'net-panel panel', role: 'region', 'aria-label': t('net.title') },
    h('h3', { text: t('net.title') }), head, where, list, h('p', { class: 'muted net-sub', text: t('net.cashLog') }), log, btns);
  root.append(el);
  let key = '';
  const nameOf = (id, ros) => { const r = ros.find((x) => x[0] === id); return r ? r[1] : id; };
  return {
    update() {
      const st = ctx.getState(), ros = ctx.roster() || [], lg = (st && cashLog(st)) || [];
      const wh = ctx.where ? ctx.where() : '';
      const k = JSON.stringify(ros) + '|' + lg.length + '|' + (lg.length ? lg[lg.length - 1].t + (lg[lg.length - 1].n || '') : 0) + '|' + ctx.localId() + '|' + wh;
      if (k === key) return;
      key = k;
      where.textContent = wh; where.hidden = !wh;
      head.textContent = t('net.players', { n: ros.length, max: MAX_PLAYERS });
      list.replaceChildren(...ros.map(([id, nm], i) => {
        const li = h('li', {}); li.style.borderLeft = '6px solid ' + COL[i % COL.length];
        li.textContent = nm + (id === ctx.localId() ? ' ' + t('net.you') : '') + (i === 0 ? ' · ' + t('net.host') : '');
        return li;
      }));
      const last = lg.slice(-5).reverse();
      log.replaceChildren(...(last.length ? last.map((e) => h('li', { text: t('net.bought', { name: e.n || nameOf(e.by, ros), what: whatLabel(e.what), money: money(e.amount) }) })) : [h('li', { class: 'muted', text: t('net.cashLogEmpty') })]));
    },
    destroy() { el.remove(); },
  };
}

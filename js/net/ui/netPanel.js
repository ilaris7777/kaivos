// Multiplayer panel (DOM): who is in the game (with the latency and, for the host, a kick button), the team's cash log, and the session controls.
// Host: the internet switch with the game code, a copy button and the shareable link, the world's password and the player cap. Guest: the link to the host.
// Every name and log line is untrusted text from other players: shown with textContent only. The inputs are built once (typing is never interrupted).
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { cashLog } from '../../shared/cashLog.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { MAX_PLAYERS, MIN_PLAYERS } from '../protocol.js';
import { PASSWORD_MAX, hasSubtle } from '../crypto.js';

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

/** Copy text to the clipboard (the async API, else a selected input and execCommand). Resolves true when it worked. */
async function copyText(text, input) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* not allowed: the fallback */ }
  try { if (input) { input.focus(); input.select(); return document.execCommand('copy'); } } catch (e) { /* no luck */ }
  return false;
}
const msText = (ms) => (ms == null ? '' : t('net.rtt', { ms: Math.round(ms) }));

/**
 * createNetPanel(root, ctx):
 *   role 'host' | 'guest', getState(), roster() -> [[id, name], ...], localId(), onStop(), where() (guest: where the host is), hint (host: the dev guest tab URL)
 *   host:  guests() -> [{ pid, name, peer }], kick(pid), rtt(peer) -> ms | null, online (net/online.js createOnlineHost) or null,
 *          lobby: { locked(), setPassword(pw) -> Promise<bool>, clearPassword(), max(), setMax(n) }
 *   guest: link() -> { status: 'open' | 'reconnecting' | 'local', rtt: ms | null }
 * Returns { update(), destroy() }; update() redraws only what changed.
 */
export function createNetPanel(root, ctx) {
  const host = ctx.role === 'host';
  const list = h('ul', { class: 'net-roster' }), log = h('ul', { class: 'net-log' }), head = h('p', { class: 'net-head' }), where = h('p', { class: 'muted net-where' });
  const linkLine = h('p', { class: 'net-link muted', 'aria-live': 'polite' });
  const body = h('div', { class: 'net-body' });
  const fold = h('button', { class: 'btn small net-fold', type: 'button', 'aria-expanded': 'true', text: '–', title: t('net.fold'), onclick: () => { body.hidden = !body.hidden; fold.textContent = body.hidden ? '+' : '–'; fold.setAttribute('aria-expanded', String(!body.hidden)); } });
  const btns = h('div', { class: 'row' });
  if (host && ctx.hint) btns.append(h('button', { class: 'btn small', type: 'button', text: t('net.openGuest'), title: t('net.openGuestTip'), onclick: () => { try { window.open(ctx.hint, '_blank'); } catch (e) { /* blocked */ } } }));
  btns.append(h('button', { class: 'btn small', type: 'button', 'data-act': 'net-stop', text: t(host ? 'net.stop' : 'net.leave'), onclick: () => ctx.onStop() }));

  // ---- host: internet, code, link, password, player cap
  let onlineBox = null, lockBox = null, refreshHost = () => '', afterKick = null;
  if (host) {
    const status = h('p', { class: 'net-status', 'aria-live': 'polite' });
    const code = h('output', { class: 'net-code', 'data-net': 'code' });
    const linkIn = h('input', { class: 'net-linkin', type: 'text', readonly: true, 'aria-label': t('net.on.link'), 'data-net': 'link' });
    const copied = h('span', { class: 'muted net-copied', 'aria-live': 'polite' });
    const flash = (ok) => { copied.textContent = ok ? t('net.on.copied') : t('net.on.copyFail'); setTimeout(() => { copied.textContent = ''; }, 2000); };
    const goBtn = h('button', { class: 'btn small pink', type: 'button', 'data-act': 'net-online', text: t('net.on.start'), onclick: () => ctx.online && ctx.online.start() });
    const offBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'net-offline', text: t('net.on.stop'), onclick: () => ctx.online && ctx.online.stop() });
    const shown = h('div', { class: 'net-shown' },
      h('div', { class: 'row net-coderow' }, h('span', { class: 'muted', text: t('net.on.code') }), code,
        h('button', { class: 'btn small', type: 'button', 'data-act': 'copy-code', text: t('net.on.copyCode'), onclick: async () => flash(await copyText(ctx.online.code || '', null)) })),
      h('div', { class: 'row' }, linkIn, h('button', { class: 'btn small', type: 'button', 'data-act': 'copy-link', text: t('net.on.copyLink'), onclick: async () => flash(await copyText(linkIn.value, linkIn)) })),
      copied);
    const offNote = h('p', { class: 'note net-note', text: t('net.on.note') });
    const natNote = h('p', { class: 'note net-note', text: t('net.on.nat') });
    onlineBox = h('div', { class: 'net-online' }, status, shown, h('div', { class: 'row' }, goBtn, offBtn), offNote, natNote);

    const lockState = h('p', { class: 'net-lockstate' });
    const pw = h('input', { class: 'net-pw', type: 'password', maxlength: String(PASSWORD_MAX), autocomplete: 'new-password', 'aria-label': t('net.lock.input'), placeholder: t('net.lock.input'), 'data-net': 'password' });
    const lockMsg = h('span', { class: 'muted', 'aria-live': 'polite' });
    const setBtn = h('button', { class: 'btn small', type: 'submit', 'data-act': 'set-password', text: t('net.lock.set') });
    const clearBtn = h('button', { class: 'btn small', type: 'button', 'data-act': 'clear-password', text: t('net.lock.clear'), onclick: () => { ctx.lobby.clearPassword(); lockMsg.textContent = t('net.lock.cleared'); refresh(true); } });
    const form = h('form', { class: 'row net-pwform', onsubmit: async (e) => {
      e.preventDefault();
      const v = pw.value;
      if (!hasSubtle()) { lockMsg.textContent = t('net.lock.insecure'); return; }
      if (v.length < 4) { lockMsg.textContent = t('net.lock.short'); return; }
      setBtn.disabled = true; lockMsg.textContent = t('net.lock.working');
      let ok = false; try { ok = await ctx.lobby.setPassword(v); } catch (err) { console.error(err); }
      setBtn.disabled = false; pw.value = '';
      lockMsg.textContent = ok ? t('net.lock.done') : t('net.lock.fail');
      refresh(true);
    } }, pw, setBtn, clearBtn);
    const max = h('select', { class: 'net-max', 'aria-label': t('net.max'), 'data-net': 'max', onchange: () => { ctx.lobby.setMax(Number(max.value)); refresh(true); } },
      ...Array.from({ length: MAX_PLAYERS - MIN_PLAYERS + 1 }, (_, i) => h('option', { value: String(MIN_PLAYERS + i), text: String(MIN_PLAYERS + i) })));
    lockBox = h('div', { class: 'net-lock' }, lockState, form, lockMsg, h('p', { class: 'note net-note', text: t('net.lock.note') }),
      h('label', { class: 'row net-maxrow' }, h('span', { text: t('net.max') }), max),
      h('p', { class: 'note net-note', text: t('net.noList') }));

    refreshHost = () => {
      const o = ctx.online, st = o ? o.status : 'off', locked = ctx.lobby.locked(), mx = ctx.lobby.max();
      status.textContent = st === 'error' ? t('net.rtc.err.' + (o.reason || 'signaling')) : t('net.on.st.' + st);
      status.classList.toggle('net-bad', st === 'error');
      shown.hidden = !(o && o.code);
      if (o && o.code) { code.textContent = o.code; if (linkIn.value !== o.link) linkIn.value = o.link; }
      goBtn.hidden = !(st === 'off' || st === 'error'); goBtn.textContent = t(st === 'error' ? 'net.on.retry' : 'net.on.start');
      offBtn.hidden = st === 'off' || st === 'error';
      offNote.hidden = goBtn.hidden;
      lockState.textContent = t(locked ? 'net.lock.on' : 'net.lock.off');
      setBtn.textContent = t(locked ? 'net.lock.change' : 'net.lock.set');
      clearBtn.hidden = !locked;
      if (document.activeElement !== max) max.value = String(mx);
      return [st, o && o.reason, o && o.code, locked, mx].join('|');
    };
    afterKick = (nm) => {                       // "Potkaise ja vaihda salasana": the kicked key is banned, a new password keeps out a new key too
      body.hidden = false; fold.textContent = '–'; fold.setAttribute('aria-expanded', 'true');
      lockMsg.textContent = t('net.lock.afterKick', { name: nm });
      try { pw.focus(); } catch (e) { /* not focusable */ }
    };
    body.append(onlineBox, lockBox);
  }
  body.append(where, linkLine, list, h('p', { class: 'muted net-sub', text: t('net.cashLog') }), log, btns);
  const el = h('div', { class: 'net-panel panel', role: 'region', 'aria-label': t('net.title') },
    h('div', { class: 'net-top' }, h('h3', { text: t('net.title') }), head, fold), body);
  root.append(el);

  let key = '';
  const nameOf = (id, ros) => { const r = ros.find((x) => x[0] === id); return r ? r[1] : id; };
  function refresh(force) {
    const st = ctx.getState(), ros = ctx.roster() || [], lg = (st && cashLog(st)) || [];
    const wh = ctx.where ? ctx.where() : '';
    const hk = refreshHost();
    const gl = host ? (ctx.guests ? ctx.guests() : []) : [];
    const rtts = host ? gl.map((g) => { const r = ctx.rtt ? ctx.rtt(g.peer) : null; return r == null ? '' : Math.round(r / 10); }) : [];
    const lk = !host && ctx.link ? ctx.link() : null;
    const k = JSON.stringify(ros) + '|' + lg.length + '|' + (lg.length ? lg[lg.length - 1].t + (lg[lg.length - 1].n || '') : 0) + '|' + ctx.localId() + '|' + wh + '|' + hk + '|' + rtts.join(',') + '|' + (lk ? lk.status + (lk.rtt == null ? 'n' : Math.round(lk.rtt / 10)) : '');
    if (k === key && !force) return;
    key = k;
    where.textContent = wh; where.hidden = !wh;
    head.textContent = host ? t('net.players', { n: ros.length, max: ctx.lobby.max() }) : t('net.playersN', { n: ros.length });
    linkLine.hidden = !lk;
    if (lk) linkLine.textContent = lk.status === 'reconnecting' ? t('net.link.reconnecting') : lk.status === 'local' ? t('net.link.local') : t('net.link.open', { rtt: lk.rtt == null ? '–' : Math.round(lk.rtt) });
    list.replaceChildren(...ros.map(([id, nm], i) => {
      const li = h('li', { class: 'net-who' }); li.style.borderLeft = '6px solid ' + COL[i % COL.length];
      const g = host ? gl.find((x) => x.pid === id) : null;
      const r = g && ctx.rtt ? ctx.rtt(g.peer) : null;
      li.append(h('span', { text: nm + (id === ctx.localId() ? ' ' + t('net.you') : '') + (i === 0 ? ' · ' + t('net.host') : '') + (r != null ? ' · ' + msText(r) : '') }));
      if (g && ctx.kick) li.append(h('button', { class: 'btn small net-kick', type: 'button', 'data-act': 'kick', 'data-pid': id, text: t('net.kick'), title: t('net.kickTip', { name: nm }), onclick: () => { ctx.kick(id); refresh(true); } }));
      if (g && ctx.kick && afterKick) li.append(h('button', { class: 'btn small net-kick', type: 'button', 'data-act': 'kick-pw', 'data-pid': id, text: t('net.kickPw'), title: t('net.kickPwTip', { name: nm }), onclick: () => { ctx.kick(id); refresh(true); afterKick(nm); } }));
      return li;
    }));
    const last = lg.slice(-5).reverse();
    log.replaceChildren(...(last.length ? last.map((e) => h('li', { text: t('net.bought', { name: e.n || nameOf(e.by, ros), what: whatLabel(e.what), money: money(e.amount) }) })) : [h('li', { class: 'muted', text: t('net.cashLogEmpty') })]));
  }
  return {
    update() { refresh(false); },
    destroy() { el.remove(); },
  };
}

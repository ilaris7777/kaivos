// Event shop window (phase 5, chunk 11): the small shop of an event level, in the shop frame (css/shop.css .shp-*, the merchant window's size). Values go in via
// textContent only. It buys the event's theme minerals from the backpack at market price x (1 + bonus) and sells steps, rope and wood (into the backpack), and it
// holds the way back to the map (two presses: the event cannot be entered again).
// openEventShop(root, { state, onClose, onLeave, save }) -> { close, refresh }
import { t } from '../../shared/i18n.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { EVENT_KINDS } from '../../map/data/events.js';
import { QUALITY_COLOR } from '../../map/data/quality.js';
import { bus } from '../../shared/bus.js';
import { eventShopRows, sellTheme, buyEventGood, EVENT_GOODS, levelSecondsLeft } from '../../mine/model/eventLevel.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const mmss = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
const FAIL = { money: 'shop.event.msg.money', full: 'shop.event.msg.full', none: 'shop.event.msg.none' };

export function openEventShop(root, ctx) {
  const state = ctx.state;
  let msg = '', leaveArmed = false;
  const wrap = el('div', 'shp'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', t('shop.event.title'));
  const box = el('div', 'shp-box wnd evs');
  wrap.appendChild(box); root.appendChild(wrap);

  function btn(label, onClick, disabled, key, cls = '') {
    const b = el('button', 'shp-btn ' + cls, label); b.type = 'button'; b.disabled = !!disabled;
    if (key) b.dataset.key = key;
    b.addEventListener('click', onClick);
    return b;
  }
  function render() {
    const lv = state.level, K = lv && EVENT_KINDS[lv.theme];
    const fk = document.activeElement && box.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    box.replaceChildren();
    const head = el('div', 'shp-head'), ttl = el('div', 'shp-ttl');
    ttl.appendChild(el('h2', '', K ? t('map.event.name.' + K.id) : t('shop.event.title')));
    if (K) { const sub = el('div', 'shp-subtitle', t('map.event.tierLine', { tier: t('quality.tier.' + lv.tier) }) + ' · ' + t('shop.event.left', { t: mmss(levelSecondsLeft(state) || 0) })); sub.style.color = QUALITY_COLOR[lv.tier]; ttl.appendChild(sub); }
    head.append(ttl, el('span', 'shp-money', t('wnd.money', { n: fmt(state.money) })));
    head.appendChild(btn(t('wnd.close'), () => ctx.onClose && ctx.onClose(), false, 'evs:close', 'alt'));
    const live = el('div', 'shp-msg', msg); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
    const body = el('div', 'shp-body');
    if (K) {
      body.appendChild(el('div', 'wnd-h', t('shop.event.buys', { p: Math.round(lv.bonus * 100) })));
      for (const r of eventShopRows(state)) {
        const row = el('div', 'shp-row'), info = el('div', 'shp-grow');
        row.style.borderLeft = '4px solid ' + MATERIALS[r.mat].color; row.style.paddingLeft = '8px';
        info.appendChild(el('div', '', t('mat.' + r.id) + ' · ' + t('shop.event.unit', { p: fmt(r.unit) })));
        info.appendChild(el('div', 'shp-sub', r.have > 0 ? t('shop.event.have', { n: fmt(r.have), d: fmt(r.dug), v: fmt(r.value) }) : t('shop.event.haveNone')));
        row.appendChild(info);
        row.appendChild(btn(t('shop.event.sell'), () => {
          const res = sellTheme(state, r.mat);
          if (res.sold > 0) { bus.emit('sfx', { id: 'sell' }); msg = t('shop.event.sold', { n: fmt(res.sold), name: t('mat.' + r.id), g: fmt(res.gained), b: fmt(res.bonus) }); if (ctx.save) ctx.save(); }
          else msg = t('shop.sell.nothing');
          render();
        }, !(r.have > 0), 'evs:sell:' + r.id));
        body.appendChild(row);
      }
      body.appendChild(el('div', 'wnd-h', t('shop.event.goods')));
      for (const g of EVENT_GOODS) {
        const row = el('div', 'shp-row'), info = el('div', 'shp-grow');
        info.appendChild(el('div', '', t('shop.event.good.' + g.key, { n: g.n })));
        info.appendChild(el('div', 'shp-sub', g.key === 'steps' ? t('wnd.stepsDesc', { n: state.player.steps }) : t('shop.event.toPack')));
        row.appendChild(info);
        row.appendChild(btn(t('wnd.buy', { p: fmt(g.price) }), () => {
          const res = buyEventGood(state, g.key);
          if (res.ok) { bus.emit('sfx', { id: 'buy' }); msg = t('shop.event.bought'); if (ctx.save) ctx.save(); } else msg = t(FAIL[res.reason] || 'shop.event.msg.none');
          render();
        }, state.money < g.price, 'evs:buy:' + g.key));
        body.appendChild(row);
      }
      body.appendChild(el('div', 'wnd-h', t('shop.event.leaveH')));
      body.appendChild(el('p', 'shp-p shp-sub', t(leaveArmed ? 'shop.event.leaveSure' : 'shop.event.leaveNote')));
      body.appendChild(btn(t(leaveArmed ? 'shop.event.leaveConfirm' : 'shop.event.leave'), () => { if (!leaveArmed) { leaveArmed = true; render(); return; } if (ctx.onLeave) ctx.onLeave(); }, false, 'evs:leave', leaveArmed ? 'danger wide' : 'alt wide'));
    }
    box.append(head, live, body);
    const again = fk && [...box.querySelectorAll('[data-key]')].find((e) => e.dataset.key === fk && !e.disabled);
    const target = again || box.querySelector('[data-key="evs:close"]');
    if (target && !box.contains(document.activeElement)) target.focus({ preventScroll: true });
  }
  render();
  return { refresh: render, close() { wrap.remove(); } };
}

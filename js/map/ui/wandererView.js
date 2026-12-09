// "Kiertävä kauppias" window (DOM, same look as the shop: css/shop.css .shp-*). Values go in via textContent only.
// openWanderer(root, { state, onClose, onChange, save }) -> { close, refresh }. The window is bound to the merchant's `moves` counter at opening:
// every trade passes it to the model, which refuses with 'gone' once he has moved (the map also closes the window on a move).
import { t } from '../../shared/i18n.js';
import { MATERIALS } from '../../mine/data/materials.js';
import * as W from '../model/wanderer.js';
import { MAX_ACTIVE } from '../../shop/model/contracts.js';
import { QUALITY_COLOR } from '../data/quality.js';
import { GEAR } from '../../mine/data/heat.js';
import { gearHeld } from '../model/gear.js';
import { WOOD_PRICE, ROPE_PRICE } from '../../shop/model/economy.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const mmss = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
const matName = (id) => t('mat.' + MATERIALS[id].id);
const FAIL = { owned: 'wnd.msg.owned', money: 'wnd.msg.money', max: 'wnd.msg.max', dup: 'wnd.msg.dup', full: 'wnd.msg.full', sold: 'wnd.msg.sold', gone: 'wnd.msg.gone', bad: 'wnd.msg.gone' };

export function openWanderer(root, ctx) {
  const state = ctx.state;
  const moves0 = W.ensureStock(state).moves;
  let msg = '';
  const wrap = el('div', 'shp'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', t('wnd.title'));
  const box = el('div', 'shp-box wnd');
  wrap.appendChild(box);
  root.appendChild(wrap);
  const stop = (e) => e.stopPropagation();
  ['pointerdown', 'pointerup', 'wheel', 'touchstart'].forEach((ev) => wrap.addEventListener(ev, stop, { passive: true }));
  let timer = 0, movesEl = null;
  const activeVars = (c) => ({ name: matName(c.mat), p: c.pct, n: Math.max(1, Math.ceil(c.unitsLeft - 1e-9)), t: mmss(Math.max(0, Math.ceil(c.left))) });
  const movesText = (w) => t('wnd.moves', { t: mmss(W.secondsToMove(state)), n: Math.max(1, W.STEPS_EVERY - w.stepsSince) });

  function btn(label, onClick, disabled, aria) {
    const b = el('button', 'shp-btn', label); b.type = 'button'; b.disabled = !!disabled;
    if (aria) b.setAttribute('aria-label', aria);
    b.addEventListener('click', onClick);
    return b;
  }
  const done = (res, okKey) => {
    msg = res.ok ? t(okKey) : t(FAIL[res.reason] || 'wnd.msg.gone');
    if (res.ok) { if (ctx.save) ctx.save(); if (ctx.onChange) ctx.onChange(); }
    render();
  };

  function render() {
    const w = W.ensureStock(state);
    clearInterval(timer);
    const fk = document.activeElement && box.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    const keepTop = box.querySelector('.shp-body');
    const top = keepTop ? keepTop.scrollTop : 0;
    box.replaceChildren();
    const head = el('div', 'shp-head');
    const ttl = el('div', 'shp-ttl'); ttl.appendChild(el('h2', '', t('wnd.title')));
    head.append(ttl, el('span', 'shp-money', t('wnd.money', { n: fmt(state.money) })));
    const close = btn(t('wnd.close'), () => ctx.onClose && ctx.onClose()); close.classList.add('alt'); close.dataset.key = 'wnd:close';
    head.appendChild(close);
    const live = el('div', 'shp-msg', msg); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
    const body = el('div', 'shp-body');

    body.appendChild(el('p', 'shp-p shp-sub', t('wnd.intro')));
    const extra = ctx.extra ? ctx.extra() : null; if (extra) body.appendChild(extra);   // the map adds a pier's bridge cards here (the window covers them)
    // ---- a) price contracts
    body.appendChild(el('div', 'wnd-h', t('wnd.contracts')));
    body.appendChild(el('p', 'shp-p shp-sub', t('wnd.contractsNote', { n: MAX_ACTIVE })));
    if (!w.offers.length) body.appendChild(el('p', 'shp-p', t('wnd.noOffers')));
    w.offers.forEach((o, i) => {
      const row = el('div', 'shp-row wnd-offer');
      const g = el('div', 'shp-grow wnd-txt', t('wnd.offer', { p: o.pct, name: matName(o.mat), m: o.mins, n: o.cap }));
      const ot = W.offerTier(o.pct);                       // coloured by size: +25-30 % Tavallinen .. +75 % Eeppinen (the tier name stands in text too)
      row.style.borderLeft = '4px solid ' + QUALITY_COLOR[ot]; row.style.paddingLeft = '8px'; row.dataset.tier = ot;
      g.appendChild(el('div', 'shp-sub wnd-tier', ot === 4 ? t('wnd.epic') : t('wnd.offerTier', { tier: t('quality.tier.' + ot) })));
      row.appendChild(g);
      if (w.soldOut['o' + i]) row.appendChild(el('span', 'wnd-sold', t('wnd.taken')));
      else {
        const block = W.offerBlock(state, i);
        const b = btn(t('wnd.accept', { fee: fmt(o.fee) }), () => done(W.acceptOffer(state, i, moves0), 'wnd.msg.accepted'), !!block,
          t('wnd.acceptAria', { name: matName(o.mat), p: o.pct, fee: fmt(o.fee) }));
        b.dataset.key = 'wnd:offer:' + i; row.appendChild(b);
        if (block) { const why = t('wnd.why.' + block); b.title = why; row.appendChild(el('div', 'shp-sub wnd-why', why)); }
      }
      body.appendChild(row);
    });
    body.appendChild(el('div', 'wnd-h', t('wnd.active')));
    const act = state.contracts || [];
    if (!act.length) body.appendChild(el('p', 'shp-p shp-sub', t('wnd.noActive')));
    for (const c of act) { const r = el('div', 'wnd-act', t('wnd.activeRow', activeVars(c))); r.dataset.cmat = c.mat; body.appendChild(r); }

    // ---- b) small shop (money only, -20 %)
    body.appendChild(el('div', 'wnd-h', t('wnd.shop')));
    body.appendChild(el('p', 'shp-p shp-sub', t('wnd.shopNote')));
    const shopRow = (name, desc, price, soldOut, onBuy, key, color, owned) => {
      const row = el('div', 'shp-row');
      if (color) { row.style.borderLeft = '4px solid ' + color; row.style.paddingLeft = '8px'; }
      const info = el('div', 'shp-grow'); info.appendChild(el('div', '', name)); info.appendChild(el('div', 'shp-sub', desc));
      row.appendChild(info);
      if (soldOut) row.appendChild(el('span', 'wnd-sold', t('wnd.sold')));
      else if (owned) { const o = el('span', 'wnd-sold', t('wnd.ownedBetter')); o.dataset.key = key; row.appendChild(o); }
      else { const b = btn(t('wnd.buy', { p: fmt(price) }), onBuy, state.money < price); b.dataset.key = key; row.appendChild(b); }
      body.appendChild(row);
    };
    shopRow(t('wnd.steps'), t('wnd.stepsDesc', { n: state.player.steps }), W.stepPackPrice(), !!w.soldOut.steps, () => done(W.buyStepPack(state, moves0), 'wnd.msg.bought'), 'wnd:steps');
    w.goods.forEach((g, i) => {
      if (W.isGearGood(g)) {   // the T1 gear piece: fixed gear colour (Epätavallinen green), its name and tier in text
        const gi = W.gearOf(g), q = 2;
        shopRow(t('wnd.good.gear', { name: t(GEAR[gi.kind][gi.tier - 1]) }), t('wnd.goodDescGear', { kind: t('gear.kind.' + gi.kind) }) + ' ' + t('wnd.offerTier', { tier: t('quality.tier.' + q) }), g.price, !!w.soldOut['g' + i], () => done(W.buyGood(state, i, moves0), 'wnd.msg.boughtGear'), 'wnd:good:' + i, QUALITY_COLOR[q], gearHeld(state, gi.kind) >= gi.tier);
        return;
      }
      const normal = g.n * (g.key === 'wood' ? WOOD_PRICE : ROPE_PRICE);
      shopRow(t('wnd.good.' + g.key, { n: g.n }), t('wnd.goodDesc', { p: fmt(normal) }), g.price, !!w.soldOut['g' + i], () => done(W.buyGood(state, i, moves0), 'wnd.msg.bought'), 'wnd:good:' + i);
    });
    movesEl = el('p', 'shp-p shp-sub', movesText(w)); body.appendChild(movesEl);
    box.append(head, live, body);
    body.scrollTop = top;
    // contract timers tick while the window is open (main.js advances the game time)
    timer = setInterval(() => {
      for (const e of body.querySelectorAll('[data-cmat]')) {
        const c = (state.contracts || []).find((x) => x.mat === Number(e.dataset.cmat));
        if (!c) { render(); return; }
        e.textContent = t('wnd.activeRow', activeVars(c));
      }
      if (movesEl) movesEl.textContent = movesText(W.ensureStock(state));
    }, 1000);
    const again = fk && [...box.querySelectorAll('[data-key]')].find((e) => e.dataset.key === fk && !e.disabled);
    const target = again || box.querySelector('[data-key="wnd:close"]');
    if (target && !box.contains(document.activeElement)) target.focus({ preventScroll: true });
  }

  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); ctx.onClose && ctx.onClose(); } };
  window.addEventListener('keydown', onKey, true);   // capture: the map must not see this Escape and close itself
  render();
  return {
    refresh: render,
    close() { clearInterval(timer); window.removeEventListener('keydown', onKey, true); wrap.remove(); },
  };
}

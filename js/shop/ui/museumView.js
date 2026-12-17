// Museum overlay (DOM). Same look as the shop (css/shop.css). Values are inserted with textContent only.
import { t } from '../../shared/i18n.js';
import { MATERIALS, RARITY_COLOR } from '../../mine/data/materials.js';
import { bus } from '../../shared/bus.js';
import { resolveBindings } from '../../shared/input/bindings.js';
import { uiGet, uiSet } from '../../shared/uiMemory.js';
import * as Mu from '../model/museum.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const fmtPct = (b) => (Math.round(b * 10000) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const matName = (id) => t('mat.' + MATERIALS[id].id);

/** ctx: { state, actions: { close, save }, econ? } (econ: a multiplayer guest's port, js/net/econPort.js: a donation is asked from the host). */
export function openMuseum(root, ctx) {
  const state = ctx.state, econ = ctx.econ || null;
  let waiting = false;
  if (!econ) Mu.payGrants(state);           // a hand-edited save with enough donations but no payment gets its grants once (a guest's museum is the host's)
  let msg = '', focusAfter = false, firstRender = true;
  const wrap = el('div', 'shp mus'), box = el('div', 'shp-box'), msgEl = el('div', 'shp-msg');
  msgEl.setAttribute('aria-live', 'polite'); msgEl.setAttribute('role', 'status');
  wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', t('shop.museum.title'));
  wrap.appendChild(box); root.appendChild(wrap);

  function donateClick(id) {
    if (econ) {                             // a guest: the host donates from the guest's backpack (the team's museum); the buttons wait for the answer
      if (waiting) return;
      waiting = true; for (const b of box.querySelectorAll('button')) if (!b.classList.contains('alt')) b.disabled = true;
      econ.donate(id).then((r) => { waiting = false; if (wrap.isConnected) donated(id, r); }, () => { waiting = false; });
      return;
    }
    donated(id, Mu.donate(state, id));
  }
  function donated(id, r) {
    if (!r || !r.ok) { msg = t(r && r.reason === 'done' ? 'shop.museum.done' : r && r.reason === 'notThere' ? 'net.notThere' : r && r.reason === 'timeout' ? 'net.actUnsure' : 'shop.museum.few'); render(); return; }
    msg = t('shop.museum.given', { name: matName(id), p: fmtPct(Mu.museumBonus(state)) });
    for (const g of Array.isArray(r.grants) ? r.grants : []) { msg += ' ' + t('shop.museum.grantMsg', { n: fmt(g.amount) }); bus.emit('toast', { key: 'shop.museum.grant', vars: { n: fmt(g.amount) } }); }
    if (ctx.actions && ctx.actions.save) ctx.actions.save();
    focusAfter = true; render();
  }

  function cell(id) {
    const m = MATERIALS[id], done = Mu.isDonated(state, id), known = Mu.isKnown(state, id), stock = Mu.stockOf(state, id), can = Mu.canDonate(state, id).ok;
    const c = el('div', 'mus-cell ' + (done ? 'done' : can ? 'can' : known ? 'known' : 'unk'));
    c.dataset.mat = String(id);
    if (!known) {
      const q = el('div', 'mus-plinth'); q.appendChild(el('div', 'mus-spec unk', '?'));
      c.append(q, el('div', 'mus-nm', '?'), el('div', 'mus-sub', t('shop.museum.unknown')));
      c.setAttribute('role', 'img'); c.setAttribute('aria-label', t('shop.museum.unknown'));
      return c;
    }
    const spec = el('div', 'mus-spec ' + m.cls); spec.style.setProperty('--c', m.color); if (!done) spec.classList.add('ghost');
    const plinth = el('div', 'mus-plinth'); plinth.appendChild(spec);
    const nm = el('div', 'mus-nm', matName(id));
    const rar = el('div', 'mus-rar', t('rarity.' + m.rarity)); rar.style.color = RARITY_COLOR[m.rarity];
    const bn = el('div', 'mus-bonus', '+' + fmtPct(Mu.bonusOf(id)) + ' %');
    c.title = t('shop.museum.rarityBonus', { rarity: t('rarity.' + m.rarity), p: fmtPct(Mu.bonusOf(id)) });
    c.append(plinth, nm, rar, bn);
    if (done) c.append(el('div', 'mus-ok', '✓ ' + t('shop.museum.donated')));
    else {
      const b = el('button', 'shp-btn mus-give', t('shop.museum.give')); b.type = 'button'; b.disabled = !can; b.dataset.key = 'give:' + id;
      b.setAttribute('aria-label', t('shop.museum.give') + ': ' + matName(id));
      b.addEventListener('click', () => donateClick(id));
      c.append(b);
      c.append(el('div', 'mus-sub', stock > 0 ? t('shop.museum.have', { n: fmt(stock) }) : t('shop.museum.need')));
    }
    return c;
  }

  function render(keepFocus) {
    const body0 = box.querySelector('.shp-body'), top = body0 ? body0.scrollTop : uiGet('museum.scroll', 0);
    const fk = keepFocus && document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : '';
    box.textContent = '';
    const list = Mu.specimensFor(state), n = Math.min(Mu.donatedCount(state), list.length), N = list.length, mb = Mu.museumBonus(state), nx = Mu.nextGrant(state);
    const head = el('div', 'shp-head'), ttl = el('div', 'shp-ttl');
    ttl.append(el('h2', '', t('shop.museum.title')), el('div', 'shp-subtitle', t('shop.museum.progress', { n, N })), el('div', 'shp-subtitle mus-bn', t(mb > 0 ? 'shop.museum.bonus' : 'shop.museum.bonusNone', { p: fmtPct(mb) })));
    const close = el('button', 'shp-btn alt', t('shop.close')); close.type = 'button'; close.dataset.key = 'close';
    close.addEventListener('click', () => ctx.actions.close());
    head.append(ttl, el('span', 'shp-money', t('shop.money', { n: fmt(state.money) })), close);
    box.append(head, msgEl);
    if (msgEl.textContent !== msg) msgEl.textContent = msg;
    const info = el('div', 'mus-info');
    const bar = el('div', 'shp-bar'), fill = el('i'); fill.style.width = Math.round(n / N * 100) + '%'; bar.appendChild(fill);
    info.append(el('div', 'mus-next', nx ? t('shop.museum.next', { m: fmt(nx.amount), at: nx.at, left: nx.left }) : t('shop.museum.allPaid')), bar);
    box.appendChild(info);
    const body = el('div', 'shp-body'), grid = el('div', 'mus-grid');
    for (const id of list) grid.appendChild(cell(id));
    body.append(grid, el('p', 'shp-sub mus-hint', t('shop.museum.hint'))); box.appendChild(body);
    body.scrollTop = top;
    if (focusAfter) {   // the donated cell lost its button: next enabled give button, else close
      focusAfter = false;
      const t2 = [...box.querySelectorAll('.mus-give')].find((x) => !x.disabled) || box.querySelector('[data-key="close"]');
      if (t2) t2.focus({ preventScroll: true });
    } else if (firstRender) { const t2 = box.querySelector('.mus-give:not(:disabled)') || box.querySelector('[data-key="close"]'); if (t2) t2.focus({ preventScroll: true }); }
    else if (fk) { const e = [...box.querySelectorAll('[data-key]')].find((x) => x.dataset.key === fk && !x.disabled); if (e) e.focus({ preventScroll: true }); }
  }
  render(); firstRender = false;
  requestAnimationFrame(() => { const b = box.querySelector('.shp-body'); if (b) b.scrollTop = uiGet('museum.scroll', 0); });
  const closeKeys = resolveBindings(state.settings && state.settings.bindings).interact;   // E toggles the panel shut, like the shop
  const onKey = (e) => {
    if (e.key === 'Escape' || (!e.repeat && closeKeys.includes(e.code))) { e.preventDefault(); e.stopPropagation(); ctx.actions.close(); }
  };
  document.addEventListener('keydown', onKey);
  return {
    refresh: render,
    close() {
      const b = box.querySelector('.shp-body'); if (b) uiSet('museum.scroll', b.scrollTop);
      document.removeEventListener('keydown', onKey); wrap.remove();
    },
  };
}

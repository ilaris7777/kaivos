// Shop overlay (DOM). Values are inserted with textContent only.
import { t } from '../../shared/i18n.js';
import { MATERIALS, MAT_INDEX, RARITY_COLOR } from '../../mine/data/materials.js';
import { TOOLS } from '../../mine/data/tools.js';
import { gearKeys } from '../../mine/data/heat.js';
import { LINES, TOOL_LINES, WORKSHOP_LINES, WORKSHOP_ORDER, MAX_LEVEL, MILESTONES, maxLevelOf, tierOf, effectOf, toolEffectOf, workshopEffectOf, lineDef } from '../data/upgrades.js';
import { PERKS, PERK_LEVELS, perkTier, perkTiers } from '../data/perks.js';
import { announcePerks } from '../model/perkToast.js';
import { originOf } from '../data/substitutes.js';
import { lineRow, pickChip, nextMark } from '../model/upgradeView.js';
import * as E from '../model/economy.js';
import { markSeen } from '../model/market.js';
import { museumBonus } from '../model/museum.js';
import * as O from '../model/orders.js';
import { bus } from '../../shared/bus.js';
import { resolveBindings, codeLabel } from '../../shared/input/bindings.js';
import { uiGet, uiSet } from '../../shared/uiMemory.js';
import { sellRows, applyView, shelvesOf, shelfStats, groupRows, SORTS, DEFAULT_DIR } from '../model/listModel.js';
import { createNextMine, newMineDepthText } from '../../map/ui/nextMine.js';
import { readView, searchBox, shelfChips, sortSelect, sortPills, ownToggle } from './shopControls.js';
import { localEconomy } from '../../net/econPort.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const fmtPct = (b) => (Math.round(b * 10000) / 100).toLocaleString('fi-FI', { maximumFractionDigits: 2 });
const mmss = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
const changeText = (c) => { const p = Math.round(Math.abs(c) * 100); return p === 0 ? t('shop.market.flat') : t(c > 0 ? 'shop.market.up' : 'shop.market.down', { p }); };
const SVGNS = 'http://www.w3.org/2000/svg';
/** Tiny price curve (inline SVG, 64x22). Scaled to its own min/max; a flat history is a middle line. */
function sparkline(hist) {
  const W = 64, H = 22, svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  if (hist.length < 2) return svg;
  const lo = Math.min(...hist), hi = Math.max(...hist), span = hi - lo || 1;
  const pts = hist.map((v, i) => (i / (hist.length - 1) * (W - 2) + 1).toFixed(1) + ',' + (hi === lo ? H / 2 : H - 2 - (v - lo) / span * (H - 4)).toFixed(1));
  const pl = document.createElementNS(SVGNS, 'polyline');
  pl.setAttribute('points', pts.join(' ')); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', '#9fc4ff'); pl.setAttribute('stroke-width', '1.6');
  pl.setAttribute('stroke-linejoin', 'round'); pl.setAttribute('stroke-linecap', 'round');
  svg.appendChild(pl);
  return svg;
}
const matName = (id) => t('mat.' + MATERIALS[id].id);

/** Why a guest's request failed (the host's answer, js/net/actions.js): shown in the shop's message line. */
const REMOTE_FAIL = { hostOnly: 'net.hostOnly', notThere: 'net.notThere', timeout: 'net.actUnsure', left: 'net.actFail', error: 'net.actFail', notReady: 'net.actFail', rate: 'net.actFail', gone: 'net.actFail', level: 'net.hostOnly', param: 'net.actFail', bad: 'net.actFail' };

/**
 * ctx: { state, mine, actions: { close, save, toMap?, teleportToBeacon(i), newMine? }, econ? }. econ: the economy port (js/net/econPort.js): the shop changes the
 * game only through it. Default: the local model on ctx.state (single player, host). A multiplayer guest passes remoteEconomy(client): every button asks the
 * host, the buttons stay disabled until the answer, and the screen follows the guest's copy of the state (team cash, shared market, own backpack). An action
 * missing from ctx.actions (toMap, newMine for a guest) is shown as host-only.
 */
export function openShop(root, ctx) {
  const state = ctx.state;
  const econ = ctx.econ || localEconomy(state), remote = !!econ.remote;
  let closed = false, busy = false;
  const keyVars = () => { const b = resolveBindings(state.settings && state.settings.bindings), k = (a) => codeLabel(b[a][0]); return { up: k('up'), down: k('crouch'), left: k('left'), right: k('right'), jump: b.jump[0] === 'Space' ? 'välilyönti' : k('jump'), scan: k('scan') }; };   // the current key labels in descriptions
  let tab = uiGet('shop.tab', 'sell');            // reopen on the tab (and scroll) the player left
  let msg = '';
  const msgEl = el('div', 'shp-msg'); msgEl.setAttribute('aria-live', 'polite'); msgEl.setAttribute('role', 'status');   // one persistent live region
  let focusAfter = null;   // set by an action: how to place focus once the card it used is gone
  let confirmNew = false;

  const wrap = el('div', 'shp');
  const box = el('div', 'shp-box');
  wrap.appendChild(box);
  root.appendChild(wrap);
  box.appendChild(msgEl);

  function btn(label, onClick, { cls = '', disabled = false, key = '', aria = '' } = {}) {
    const b = el('button', 'shp-btn ' + cls, label);
    b.type = 'button'; b.disabled = disabled;
    if (key) b.dataset.key = key;
    if (aria) b.setAttribute('aria-label', aria);
    b.addEventListener('click', onClick);
    return b;
  }
  function act(res, okKey, failKeys) {
    msg = res && res.ok === false ? t((res.reason === 'timeout' && REMOTE_FAIL.timeout) || failKeys[res.reason] || REMOTE_FAIL[res.reason] || 'shop.goods.noMoney') : okKey ? t(okKey) : '';   // a timeout is unsure: the host may have done it (the sync shows)
    if (okKey && !(res && res.ok === false)) bus.emit('sfx', { id: okKey === 'shop.up.bought' ? 'upgrade' : 'buy' });
    render();
  }
  /** A port call's result: at once (local), or when the host answers (remote: every button is disabled meanwhile, and the answer is also a toast). */
  function run(res, fn) {
    if (!res || typeof res.then !== 'function') { fn(res); return; }
    busy = true; setBusy();
    const done = (r) => {
      busy = false;
      if (closed) return;
      r = r && typeof r === 'object' ? r : { ok: false, reason: 'error' };
      fn(r); setBusy();
      if (msg) bus.emit('toast', { key: 'net.shopResult', vars: { msg } });
    };
    res.then(done, () => done(null));
  }
  function setBusy() {
    box.classList.toggle('busy', busy);
    for (const b of box.querySelectorAll('button')) {
      const k = b.dataset.key || '';
      if (k === 'close' || k.startsWith('tab:')) continue;
      if (busy) { if (!b.disabled) { b.disabled = true; b.dataset.wait = '1'; } } else if (b.dataset.wait) { b.disabled = false; delete b.dataset.wait; }
    }
  }

  // ---- market tab: ONE table. Rows show backpack (Määrä) and storage (Varastossa); "Myy kaikki" touches the backpack only.
  const scrollKey = () => 'shop.scroll.' + tab;
  let fillList = null;                         // redraws only the list (keeps focus in the search field)
  let renderedTick = -1;                       // market tick of the last list build: the live refresh skips unchanged markets
  // Elements are rebuilt on every redraw: remember the focused one by data-key and focus its twin afterwards.
  const focusKey = () => { const a = document.activeElement; return a && box.contains(a) && a.dataset ? a.dataset.key || '' : ''; };
  const refocus = (key) => {
    if (!key || (document.activeElement && document.activeElement !== document.body && box.contains(document.activeElement))) return;
    for (const e of box.querySelectorAll('[data-key]')) if (e.dataset.key === key && !e.disabled) { e.focus({ preventScroll: true }); break; }
  };
  const redrawList = () => {
    const b = box.querySelector('.shp-body'); if (!b || !fillList) return;
    const k = focusKey(), top = b.scrollTop;
    b.textContent = ''; fillList(b); b.scrollTop = top; refocus(k);
  };

  function doSold(res, name) {
    if (res && res.ok === false && !(res.sold > 0)) { act(res, '', {}); return; }
    if (res.sold > 0) bus.emit('sfx', { id: 'sell' });
    msg = res.sold > 0
      ? (name ? t('shop.sell.soldMsg', { n: fmt(res.sold), name, g: fmt(res.gained) }) : t('shop.sell.soldAny', { n: fmt(res.sold), g: fmt(res.gained) }))
      : t('shop.sell.nothing');
    render();
  }

  function renderSell(body, tools) {
    const P = 'shop.sell';
    const packValue = () => E.mineralStock(state, 'backpack').reduce((a, r) => a + r.value, 0);
    const hasPack = () => Object.keys(state.backpack.items).length > 0;

    const acts = el('div', 'shp-line shp-acts');
    const store = btn(t('shop.sell.storeAll'), () => run(econ.storeAll(), (r) => { if (r && r.ok === false) act(r, '', {}); else { msg = t('shop.sell.stored'); render(); } }), { cls: 'alt', key: 'act:store' });
    const all = btn('', () => { redrawList(); run(econ.sellAll('backpack'), (r) => doSold(r)); }, { cls: 'primary', key: 'act:all' });   // label/quote refreshed at click time
    all.title = t('shop.sell.packHint');
    acts.append(store, all);
    tools.appendChild(acts);

    let chips = el('div', 'shp-chips');
    const l1 = el('div', 'shp-line');
    l1.append(searchBox(P, redrawList), ownToggle(P, true, render));
    tools.append(l1, sortPills(P, SORTS, DEFAULT_DIR, 'rarity', render), chips);

    fillList = (b) => {
      renderedTick = state.market ? state.market.tick : 0;
      const v = readView(P, true, 'rarity');
      const rows = sellRows(state, matName);   // rebuilt on every redraw: prices move
      const list = applyView(rows, v);
      // keep the action row and chips in step with the live prices
      const pv = packValue();
      all.textContent = t('shop.sell.sellAll', { v: fmt(pv) }); all.disabled = pv <= 0; store.disabled = !hasPack();
      const stats = shelfStats(rows, v);
      const fresh = shelfChips(P, shelvesOf(rows).map((id) => ({ id, label: t('shop.group.' + id), count: (stats[id] || { count: 0 }).count, surge: !!(stats[id] && stats[id].surge), contract: !!(stats[id] && stats[id].contract) })), render, { count: stats[''].count, surge: stats[''].surge, contract: stats[''].contract });
      chips.replaceWith(fresh); chips = fresh;

      const th = el('div', 'shp-th');
      th.append(el('span', '', t('shop.col.item')), el('span', 'num', t('shop.col.price')), el('span', 'num', t('shop.col.change')), el('span', 'trend', t('shop.col.trend')),
        el('span', 'num', t('shop.col.amount') + ' ' + t('shop.col.packNote')), el('span', 'num', t('shop.col.stored')), el('span', 'num', t('shop.col.value')), el('span'));
      b.appendChild(th);
      if (!list.length) {
        const none = !v.query && !v.shelf && v.onlyOwned;
        b.appendChild(el('p', 'shp-p', t(none ? 'shop.sell.empty' : 'shop.list.noMatch')));
      }
      const grouped = v.sort === 'rarity' || !v.shelf;
      for (const g of grouped ? groupRows(list) : [{ id: '', rows: list }]) {
        if (g.id) b.appendChild(el('div', 'shp-grp', t('shop.group.' + g.id).toLocaleUpperCase('fi') + ' ' + g.rows.length));
        for (const r of g.rows) b.appendChild(marketRow(r));
      }
    };
    fillList(body);
  }

  function marketRow(r) {
    const row = el('div', 'shp-tr' + (r.amount > 0 || r.stored > 0 ? '' : ' zero'));
    const rc = RARITY_COLOR[r.rarity] || '#ccc', rname = t('shop.rarity.' + r.rarity);
    const nm = el('div', 'nm');
    const sw = el('span', 'shp-sw'); sw.style.background = r.color; sw.style.outline = '1px solid ' + rc;
    const nn = el('span', 'nn', r.name); nn.style.color = rc; nn.title = rname;
    nm.append(sw, nn, el('span', 'rar', rname));
    const need = state.orders.list.filter((o) => o.mat === r.matId).reduce((a, o) => a + Math.ceil(O.remaining(o)), 0);
    if (need > 0) { const tg = el('span', 'ord-tag', t('shop.orders.tag', { n: need })); tg.title = t('shop.tab.orders'); nm.appendChild(tg); }
    if (r.surge) { const sg = el('span', 'surge', t('shop.market.badge', { p: r.surge.pct })); sg.title = t('shop.market.surge', { p: r.surge.pct }) + ' · ' + t('shop.market.surgeLeft', { t: mmss(r.surge.left) }); nm.appendChild(sg); }
    if (r.contract) { const ct = el('span', 'contract', t('shop.contract.badge', { p: r.contract.pct, n: r.contract.units, t: mmss(r.contract.left) })); ct.title = t('shop.contract.title'); nm.appendChild(ct); }
    const pr = el('div', 'num pr', fmt(r.price) + ' $');
    { const mb = museumBonus(state); if (mb > 0) pr.title = t('shop.market.priceBonus', { p: fmtPct(mb) }); }
    const dirc = Math.round(r.change * 100) > 0 ? 'up' : Math.round(r.change * 100) < 0 ? 'down' : 'flat';
    const ch = el('div', 'num chg ' + dirc, changeText(r.change)); ch.title = t('shop.market.changeTitle');
    const tr = el('div', 'trend'); tr.appendChild(sparkline(r.hist));
    const hold = el('div', 'hold');
    const am = el('div', 'num am'), st = el('div', 'num st' + (r.stored > 0 ? '' : ' none'));
    am.append(el('span', 'lab', t('shop.sell.packLab') + ' '), document.createTextNode(fmt(r.amount)));
    st.append(el('span', 'lab', t('shop.sell.chestLab') + ' '), document.createTextNode(r.stored > 0 ? fmt(r.stored) : '–'));
    hold.append(am, st);
    const val = el('div', 'num val', fmt(r.value) + ' $');
    if (r.stored > 0) { const sv = el('div', 'sv', '+' + fmt(r.storedValue) + ' $'); sv.title = t('shop.sell.chestLab'); val.appendChild(sv); }
    const ac = el('div', 'acts');
    ac.append(
      btn(t('shop.sell.rowAll'), () => run(econ.sell('backpack', r.matId, Infinity), (res) => doSold(res, r.name)), { disabled: r.amount <= 0, cls: 'primary', key: 'row:' + r.matId + ':all', aria: t('shop.aria.sellAll', { name: r.name }) }),
      btn(t('shop.sell.rowStore'), () => run(econ.storeOne(r.matId), (res) => { if (res && res.ok === false) { act(res, '', {}); return; } const n = res.moved; msg = n > 0 ? t('shop.sell.storedOne', { n: fmt(n), name: r.name }) : t('shop.sell.nothing'); render(); }), { disabled: r.amount <= 0, cls: 'alt', key: 'row:' + r.matId + ':store', aria: t('shop.aria.store', { name: r.name }) }));
    if (r.stored > 0) ac.appendChild(btn(t('shop.sell.rowChest'), () => run(econ.sell('storage', r.matId, Infinity), (res) => doSold(res, r.name)), { cls: 'alt', key: 'row:' + r.matId + ':chest', aria: t('shop.aria.sellChest', { name: r.name }) }));
    row.append(nm, pr, ch, tr, hold, val, ac);
    return row;
  }

  // ---- upgrades tab (50-level ladder): one card per line, the bar with a tick every 10 levels (◆ perk tier, ★ money milestone), the key slots as a chip picker
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
  const FROM = ['bog', 'karst', 'desert', 'volcanic', 'fells', 'geode', 'chamber', 'pipe'];   // sources worth naming in a tooltip (deposit / rock minerals are everywhere)
  const choice = {};            // line -> [mineral id the player picked per key slot]: UI state only, kept for the next levels of the line while that mineral can pay
  const fmtPerk = (line, v) => {
    const u = PERKS[line].unit;
    if (u === 'pct') return (Math.round(v * 1000) / 10).toLocaleString('fi-FI', { maximumFractionDigits: 1 });
    if (u === 's') return v.toLocaleString('fi-FI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toLocaleString('fi-FI', { maximumFractionDigits: 2 });
  };
  const perkName = (line) => t('perk.' + PERKS[line].id + '.name');
  const perkDesc = (line, tier) => t('perk.' + PERKS[line].id + '.desc', { v: fmtPerk(line, PERKS[line].v[tier - 1]) });
  /** The ◆ badge: the perk the level has now (with a tooltip of what it does and the next tier), or the coming one dimmed. The effects live in the mine model (chunk U3). */
  function perkBadge(line, level) {
    if (!PERKS[line]) return null;
    const tier = perkTier(line, level), tiers = perkTiers(line), maxL = maxLevelOf(line);
    const b = el('span', 'up-perk' + (tier ? '' : ' soon'));
    if (!tier) { b.textContent = '◆ ' + t('shop.up.perkSoon', { lvl: PERK_LEVELS[0], name: perkName(line) }); b.title = perkDesc(line, 1); return b; }
    b.textContent = '◆ ' + t('shop.up.perk', { name: perkName(line), tier: ROMAN[tier] });
    let tip = perkDesc(line, tier);
    if (tier < tiers && PERK_LEVELS[tier] <= maxL) tip += '\n' + t('perk.next', { tier: ROMAN[tier + 1], lvl: PERK_LEVELS[tier], v: fmtPerk(line, PERKS[line].v[tier]) });
    b.title = tip;
    return b;
  }
  /** The bar: fill, a tick every 10 levels, and marks under it: ◆ where a perk tier arrives, ★ at the money milestones (20 / 30 / 40 / 50 of the long lines). */
  function levelBar(line, level, maxL) {
    const wrap = el('div', 'up-barwrap');
    const bar = el('div', 'shp-bar up-bar'); const fill = el('i'); fill.style.width = (level / maxL * 100) + '%'; bar.appendChild(fill);
    bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(maxL)); bar.setAttribute('aria-valuenow', String(level)); bar.setAttribute('aria-label', t(lineDef(line).name));
    const marks = el('div', 'up-marks');
    for (let m = 10; m <= maxL; m += 10) {
      const x = m / maxL * 100;
      if (m < maxL) { const tk = el('b', 'up-tick'); tk.style.left = x + '%'; bar.appendChild(tk); }
      const perk = PERKS[line] && perkTier(line, m) > perkTier(line, m - 1), star = maxL >= 30 && MILESTONES.includes(m);
      if (!perk && !star) continue;
      const mk = el('span', 'up-mk' + (level >= m ? ' got' : '') + (x > 96 ? ' end' : ''), (perk ? '◆' : '') + (star ? '★' : ''));
      mk.style.left = x + '%'; mk.title = t('shop.up.markTip', { lvl: m }) + (perk ? ' · ' + perkName(line) + ' ' + ROMAN[perkTier(line, m)] : '') + (star ? ' · ' + t('shop.up.starTip') : '');
      marks.appendChild(mk);
    }
    wrap.append(bar, marks);
    return wrap;
  }
  /** "★30 seuraava: Murtoisku III (4,5 %)": the next money milestone or perk level ahead on the line. */
  function nextHint(line, level) {
    const nm = nextMark(line, level);
    if (!nm) return '';
    const u = PERKS[line] ? PERKS[line].unit : '', tier = nm.perkTier;
    return (nm.star ? '★' : '◆') + nm.level + ' ' + t('shop.up.nextMark') + (tier ? ': ' + perkName(line) + ' ' + ROMAN[tier] + ' (' + fmtPerk(line, PERKS[line].v[tier - 1]) + (u === 'pct' ? ' %' : u === 'x' ? '×' : u === 's' ? ' s' : '') + ')' : '') + (nm.star ? ' · ' + t('shop.up.starTip') : '');
  }
  /** One key slot: label + chips. plan = planPicks result; the chip taken is filled and ticked, payable ones can be picked, the rest are dimmed. */
  function keyRow(line, R, j, accent) {
    const row = el('div', 'up-key' + (j ? ' legend' : '')); row.style.setProperty('--accent', accent);
    row.appendChild(el('span', 'up-keylab', j ? t('shop.up.legend') : t('shop.up.key')));
    const chips = el('span', 'up-chips');
    R.chips[j].forEach((c) => {
      const { taken, can, down, have } = c, mat = MATERIALS[c.id], name = matName(c.id);
      const chip = el('button', 'up-chip' + (taken ? ' taken' : '') + (can ? '' : ' no') + (down ? ' down' : ''));
      chip.type = 'button'; chip.dataset.key = 'upkey:' + line + ':' + j + ':' + c.k;
      const nm = el('span', 'cn', (down ? '↓' : '') + name + ' ' + c.n); nm.style.color = RARITY_COLOR[mat.rarity] || '#ccc';
      chip.append(taken ? el('span', 'ck', '✓') : document.createTextNode(''), nm, el('span', 'ch', '(' + fmt(Math.floor(have * 100) / 100) + ')'));
      if (taken) chip.appendChild(el('span', 'ct', down ? t('shop.up.taken') + ' · ' + t('shop.up.net') : t('shop.up.taken')));
      else if (down) chip.appendChild(el('span', 'ct', t('shop.up.net')));
      const org = originOf(c.id), src = FROM.includes(org) ? t('shop.up.from.' + org) : '';
      chip.title = name + ': ' + t('shop.up.chipTip', { n: c.n, have: fmt(have) }) + (down ? '\n' + t('shop.up.netTip') : '') + (src ? '\n' + src : '');
      chip.setAttribute('aria-pressed', String(taken));
      chip.setAttribute('aria-label', name + ' ' + c.n + ', ' + t('shop.up.have', { n: fmt(have) }) + (taken ? ', ' + t('shop.up.taken') : '') + (can ? '' : ', ' + t('shop.up.noMats')));
      if (can) chip.addEventListener('click', () => { if (pickChip(state, line, j, c.id, choice)) render(); });   // clicking the taken chip again returns to the default order
      else chip.setAttribute('aria-disabled', 'true');
      if (c.k === 1) chips.appendChild(el('span', 'up-or', t('shop.up.or')));
      chips.appendChild(chip);
    });
    row.appendChild(chips);
    return row;
  }
  const effNum = (e0, e1, line) => {   // whole numbers; one decimal when the step would otherwise read the same
    const dec = line === 'hookLen' || (e1 && Math.round(e0.value) === Math.round(e1.value));
    return (e) => (dec ? (line === 'hookLen' ? e.value * 0.08 : e.value) : Math.round(e.value)).toLocaleString('fi-FI', { minimumFractionDigits: dec ? 1 : 0, maximumFractionDigits: dec ? 1 : 0 });
  };
  /** The Mestaripaja shelf (chunk 10): a heading, how the lines open, then one row per line - open lines are ordinary upgrade rows, the locked ones say which workshop opens them. */
  function workshopShelf(body) {
    const open = E.workshopLinesOpen(state), n = (state.map.workshops || []).length;
    const head = el('h3', 'shp-grp ws-grp', '⚒ ' + t('shop.ws.title')); head.dataset.shelf = 'workshop'; body.appendChild(head);
    body.appendChild(el('p', 'shp-p shp-sub', t('shop.ws.intro', { n, max: WORKSHOP_ORDER.length })));
    WORKSHOP_ORDER.forEach((line, i) => {
      if (open.includes(line)) { upgradeRow(body, line); return; }
      const row = el('div', 'shp-row up-line ws-locked'); row.dataset.line = line;
      const info = el('div', 'shp-grow');
      info.appendChild(el('div', 'up-name', '🔒 ' + t(lineDef(line).name)));
      info.appendChild(el('div', 'shp-sub', t('up.desc.' + line)));
      info.appendChild(el('div', 'shp-sub shp-bad', t('shop.ws.lockedN', { n: i + 1 })));
      row.appendChild(info);
      body.appendChild(row);
    });
  }
  function renderUpgrades(body) {
    let group = '';
    for (const line of E.visibleLines(state)) {
      const tl = TOOL_LINES[line];
      if (tl && tl.tool !== group) { group = tl.tool; body.appendChild(el('h3', 'shp-grp', t('shop.up.group', { tool: t('tool.' + tl.tool) }))); }
      upgradeRow(body, line);
    }
    workshopShelf(body);
  }
  function upgradeRow(body, line) {
    {
      const tl = TOOL_LINES[line], ws = WORKSHOP_LINES[line], maxL = maxLevelOf(line);
      const level = state.player.upgrades[line] || 0;
      const R = lineRow(state, line, choice), cost = R.cost, plan = R.plan, check = R.check || {};
      const accent = cost && cost.slots.length ? RARITY_COLOR[MATERIALS[cost.slots[0].primary].rarity] || '#7fe08a' : '#7fe08a';
      const row = el('div', 'shp-row up-line' + (cost ? '' : ' maxed')); row.dataset.line = line;
      row.style.flexDirection = 'column'; row.style.alignItems = 'stretch'; row.style.setProperty('--accent', accent);
      const head = el('div', 'up-head');
      const info = el('div', 'shp-grow');
      const nameLine = el('div', 'up-name', t(lineDef(line).name));
      const pb = perkBadge(line, level); if (pb) nameLine.appendChild(pb);
      info.appendChild(nameLine);
      const lvlTxt = t('shop.up.level', { n: level, max: maxL });
      info.appendChild(el('div', 'shp-sub up-lvl', cost ? (tl || ws ? '' : t('shop.up.tier', { n: tierOf(level) + 1 }) + ' · ') + lvlTxt : lvlTxt + ' · ' + t('shop.up.max')));
      if (ws) info.appendChild(el('div', 'shp-sub', t('up.desc.' + line)));
      head.appendChild(info);
      const locked = check.reason === 'locked';
      if (cost) {
        const b = btn(locked ? t('shop.up.lockedBtn') : t('shop.up.buy', { n: fmt(cost.money) }), (ev) => {
          const prefer = choice[line] || [], before = level, shift = !!(ev && ev.shiftKey);
          run(shift ? econ.buyUpgradesMax(line, prefer) : econ.buyUpgrade(line, plan.picks), (res) => {
          const after = state.player.upgrades[line] || 0;   // a guest's copy: the host sends the new slice before its answer
          if (res.ok && PERKS[line] && perkTier(line, after) > perkTier(line, before)) announcePerks(state, (key, vars) => bus.emit('toast', { key, vars }));   // once per tier, remembered in uiMemory (perkToast.js)
          if (res.ok && shift) { bus.emit('sfx', { id: 'upgrade' }); msg = t('shop.up.boughtN', { n: res.bought }) + stopWhy(res) + '.'; render(); }
          else act(res, 'shop.up.bought', { money: 'shop.up.noMoney', mats: 'shop.up.noMats', locked: 'shop.up.locked', pick: 'shop.up.noMats', notOwned: 'shop.up.notOwned', workshop: 'shop.ws.locked' });
          });
        }, { disabled: !check.ok, key: 'up:' + line });
        b.title = t('shop.up.buyHint');
        head.appendChild(b);
      }
      row.appendChild(head);
      row.appendChild(levelBar(line, level, maxL));
      if (!cost) { body.appendChild(row); return; }       // a maxed line collapses to its head and bar
      const hint = nextHint(line, level);
      if (hint) row.appendChild(el('div', 'shp-sub up-next', hint));
      const eff = ws ? workshopEffectOf : tl ? toolEffectOf : effectOf;
      const e0 = eff(line, level), e1 = eff(line, level + 1), num = effNum(e0, e1, line);
      const d1 = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
      const vars = line === 'scanRange' ? { a: d1(e0.value), b: d1(e1.value), c: d1(e0.cooldown), d: d1(e1.cooldown) } : line === 'elevSpeed' ? { a: d1(e0.value), b: d1(e1.value) } : { a: num(e0), b: num(e1) };
      row.appendChild(el('div', 'shp-sub up-eff', t('shop.up.eff.' + line, vars)));
      const needs = el('div', 'shp-sub up-need');
      needs.appendChild(document.createTextNode(t('shop.up.need') + ': '));
      needs.appendChild(el('span', state.money >= cost.money ? 'shp-ok' : 'shp-bad', fmt(cost.money) + ' $'));
      for (const [id, n] of Object.entries(cost.mats)) {
        const have = E.haveItem(state, id);
        needs.appendChild(el('span', have >= n ? 'shp-ok' : 'shp-bad', ' · ' + matName(id) + ' ' + fmt(have) + '/' + n));
      }
      row.appendChild(needs);
      cost.slots.forEach((_, j) => row.appendChild(keyRow(line, R, j, accent)));
      if (locked) row.appendChild(el('div', 'shp-sub shp-bad up-lock', t('shop.up.locked')));
      body.appendChild(row);
    }
  }

  /** After a shift-buy: why the next level was not bought (" – Basalttia puuttuu 40"). */
  function stopWhy(res) {
    if (!res || !res.reason) return '';
    const sh = res.short, why = res.reason === 'max' ? t('shop.up.stopMax') : res.reason === 'locked' ? t('shop.up.stopLocked')
      : sh && sh.money ? t('shop.up.stopMoney', { n: fmt(sh.money) }) : sh && sh.id != null ? t('shop.up.stopMats', { mat: MATERIALS[sh.id] ? matName(sh.id) : String(sh.id), n: fmt(sh.n) }) : '';
    return why ? ' – ' + why : '';
  }

  function goodsRow(body, r) {
    const row = el('div', 'shp-row');
    const info = el('div', 'shp-grow');
    info.appendChild(el('div', '', r.name));
    info.appendChild(el('div', 'shp-sub', r.desc));
    row.appendChild(info);
    row.appendChild(btn(r.label, r.onClick, { disabled: r.disabled }));
    body.appendChild(row);
  }

  function renderGoods(body, tools) {
    const fail = { money: 'shop.goods.noMoney', max: 'shop.goods.beaconMax' };
    const max = E.maxBeacons(state), owned = state.player.beacons.owned;
    const packPrice = E.STEP_PRICE * E.STEPS_PER_PACK;
    const have = (k) => E.haveItem(state, k);
    const rows = [
      { shelf: 'build', name: t('shop.goods.wood'), desc: t('shop.goods.woodDesc'), price: E.WOOD_PRICE, amount: have('wood'),
        label: t('shop.goods.buy', { n: '×5', p: 5 * E.WOOD_PRICE }), disabled: state.money < 5 * E.WOOD_PRICE, onClick: () => run(econ.buyWood(5), (r) => act(r, 'shop.goods.bought', fail)) },
      { shelf: 'build', name: t('shop.goods.rope'), desc: t('shop.goods.ropeDesc'), price: E.ROPE_PRICE, amount: have('rope'),
        label: t('shop.goods.buy', { n: '×1', p: E.ROPE_PRICE }), disabled: state.money < E.ROPE_PRICE, onClick: () => run(econ.buyRope(1), (r) => act(r, 'shop.goods.bought', fail)) },
      { shelf: 'beacon', name: t('shop.goods.beacon'), desc: t('shop.goods.beaconDesc') + ' ' + t('shop.goods.beaconOwned', { n: owned, max }), price: E.BEACON_PRICE, amount: owned,
        label: t('shop.up.buy', { n: fmt(E.BEACON_PRICE) }), disabled: owned >= max || state.money < E.BEACON_PRICE, onClick: () => run(econ.buyBeacon(), (r) => act(r, 'shop.goods.bought', fail)) },
      { shelf: 'build', name: t('shop.goods.elevator'), amount: E.ownedElevators(state), price: E.ELEVATOR_PRICE.money,
        desc: t('shop.goods.elevatorDesc', { iron: E.ELEVATOR_PRICE.iron, copper: E.ELEVATOR_PRICE.copper, haveIron: Math.floor(have(MAT_INDEX.iron)), haveCopper: Math.floor(have(MAT_INDEX.copper)) }) + ' ' + t('shop.goods.elevatorOwned', { n: E.ownedElevators(state) }),
        label: t('shop.up.buy', { n: fmt(E.ELEVATOR_PRICE.money) }), disabled: !E.canBuyElevator(state).ok,
        onClick: () => run(econ.buyElevator(), (r) => act(r, 'shop.goods.bought', { ...fail, mats: 'shop.goods.noMats' })) },
      { shelf: 'build', name: t('shop.goods.elevChest'), amount: E.hasElevChest(state) ? 1 : 0, price: E.ELEV_CHEST_PRICE.money,
        desc: t('shop.goods.elevChestDesc', { iron: E.ELEV_CHEST_PRICE.iron, tin: E.ELEV_CHEST_PRICE.tin, silver: E.ELEV_CHEST_PRICE.silver, haveIron: Math.floor(have(MAT_INDEX.iron)), haveTin: Math.floor(have(MAT_INDEX.tin)), haveSilver: Math.floor(have(MAT_INDEX.silver)) }) + ' ' + (E.hasElevChest(state) ? t('shop.goods.elevChestOwned') : E.ownedElevators(state) < 1 ? t('shop.goods.elevChestNeedKit') : ''),
        label: E.hasElevChest(state) ? t('shop.tool.owned') : t('shop.up.buy', { n: fmt(E.ELEV_CHEST_PRICE.money) }), disabled: E.hasElevChest(state) || !E.canBuyElevChest(state).ok,
        onClick: () => run(econ.buyElevChest(), (r) => act(r, 'shop.goods.bought', { ...fail, mats: 'shop.goods.noMats', needKit: 'shop.goods.elevChestNeedKit' })) },
      { shelf: 'map', name: t('shop.goods.steps'), desc: t('shop.goods.stepsDesc', { n: state.player.steps }), price: packPrice, amount: state.player.steps,
        label: econ.can('buySteps') ? t('shop.goods.buySteps', { p: packPrice }) : t('net.hostOnlyBtn'), disabled: !econ.can('buySteps') || state.money < packPrice, onClick: () => run(econ.buySteps(1), (r) => act(r, 'shop.goods.bought', fail)) },
    ];
    // Työkalut shelf: bought once; the tool goes to the first free hotbar slot (else it waits in the inventory's tool list)
    for (const id of ['drill', 'jackhammer', 'dynamite', 'hook', 'wedge']) {
      const owned = E.ownsTool(state, id), gate = E.toolGateOpen(state, id), price = E.TOOL_PRICES[id];
      rows.push({ shelf: 'tools', name: t('tool.' + id), desc: t('shop.tool.' + id + 'Desc', { n: TOOLS.dynamite.blast.maxLive, ...keyVars() }) + (!gate ? ' ' + t('shop.tool.locked') : ''), price, amount: owned ? 1 : 0,
        label: owned ? t('shop.tool.owned') : !gate ? t('shop.tool.lockedBtn') : t('shop.up.buy', { n: fmt(price) }), disabled: owned || !gate || state.money < price,
        onClick: () => run(econ.buyTool(id), (r) => {
          if (r.ok) { bus.emit('sfx', { id: 'buy' }); msg = t('shop.tool.bought') + ' ' + (r.slot >= 0 ? t('shop.tool.inBar', { n: (r.slot + 1) % 10 }) : t('shop.tool.inInv')); render(); }
          else act(r, '', { money: 'shop.goods.noMoney', locked: 'shop.tool.locked' });
        }) });
    }
    // gadgets: no hotbar slot
    for (const id of ['scanner', 'depthGauge', 'thermometer']) {
      const owned = E.ownsGadget(state, id), price = E.GADGET_PRICES[id], need = E.GADGET_MATS[id] || {}, lead = need[MAT_INDEX.lead] || 0;
      const lacks = !owned && !E.canBuyGadget(state, id).ok && state.money >= price;
      rows.push({ shelf: 'tools', name: t('shop.gadget.' + id + 'Name'), desc: t('shop.gadget.' + id + 'Desc', { ...keyVars(), lead }) + (lacks && lead ? ' ' + t('shop.gadget.needMats', { n: lead }) : ''), price, amount: owned ? 1 : 0,
        label: owned ? t('shop.tool.owned') : t('shop.up.buy', { n: fmt(price) }), disabled: owned || !E.canBuyGadget(state, id).ok,
        onClick: () => run(econ.buyGadget(id), (r) => { if (r.ok) { bus.emit('sfx', { id: 'buy' }); msg = t('shop.tool.bought'); render(); } else act(r, '', { money: 'shop.goods.noMoney', mats: 'shop.goods.noMats' }); }) });
    }
    // owned gear (from the map): listed without a price, nothing to buy here
    for (const kind of ['heat', 'cold']) for (const [i, key] of gearKeys(kind, (state.player.gear || {})[kind]).entries()) {
      rows.push({ shelf: 'tools', name: t(key), desc: t('gear.shopDesc', { kind: t('gear.kind.' + kind), n: i + 1 }), price: 0, amount: 1, label: t('gear.owned'), disabled: true, onClick: () => {} });
    }
    // dynamite sticks: 30 $ each, 5-pack 150 $; they go to the chest like rope and cannot be sold
    const kit = E.ownsTool(state, 'dynamite'), sticks = E.stickCount(state);
    for (const n of [1, E.STICKS_PER_PACK]) {
      const price = E.STICK_PRICE * n;
      rows.push({ shelf: 'tools', name: t('shop.stick.name') + (n > 1 ? ' ×' + n : ''), desc: t('shop.stick.desc') + ' ' + t('shop.stick.owned', { n: sticks }), price, amount: sticks,
        label: !kit ? t('shop.stick.need') : t('shop.goods.buy', { n: '×' + n, p: price }), disabled: !kit || state.money < price,
        onClick: () => run(econ.buySticks(n), (r) => act(r, 'shop.goods.bought', { money: 'shop.goods.noMoney', noKit: 'shop.stick.noKit' })) });
    }
    const P = 'shop.goods';
    const shelves = [...new Set(rows.map((r) => r.shelf))].map((id) => ({ id, label: t('shop.shelf.' + id) }));
    const l1 = el('div', 'shp-line');
    l1.append(searchBox(P, redrawList), sortSelect(P, ['name', 'price', 'amount'], render));
    tools.append(l1, shelfChips(P, shelves, render));
    fillList = (b) => {
      const list = applyView(rows, readView(P, false));
      if (!list.length) b.appendChild(el('p', 'shp-p', t('shop.list.noMatch')));
      for (const r of list) goodsRow(b, r);
    };
    fillList(body);
  }

  function renderTravel(body) {
    if (ctx.actions.toMap) {
      body.appendChild(btn(t('shop.travel.map'), () => ctx.actions.toMap(), { cls: 'wide' }));
      body.appendChild(el('p', 'shp-p shp-sub', t('shop.travel.mapDesc')));
    } else body.appendChild(el('p', 'shp-p shp-sub', t('net.hostOnlyMap')));   // a guest: the map is the host's
    const placed = state.player.beacons.placed;
    if (!placed.length) body.appendChild(el('p', 'shp-p', t('shop.travel.noBeacon')));
    placed.forEach((_, i) => body.appendChild(btn(t('shop.travel.beacon', { n: i + 1 }), () => ctx.actions.teleportToBeacon(i), { cls: 'wide alt' })));
  }

  const nextMinePanel = ctx.actions.newMine ? createNextMine(state, { onChange: () => { if (ctx.actions.save) ctx.actions.save(); } }) : null;
  function renderNewMine(body) {
    if (!ctx.actions.newMine) { body.appendChild(el('h3', '', t('shop.new.title'))); body.appendChild(el('p', 'shp-p', t('net.hostOnlyNewMine'))); return; }   // a guest: Uusi kaivos is the host's
    const b = E.refundMoney(state);
    const w = Math.floor((state.mine.built || 0) / 2);
    body.appendChild(el('h3', '', t('shop.new.title')));
    body.appendChild(el('p', 'shp-p', t('shop.new.keep')));
    body.appendChild(el('p', 'shp-p', t('shop.new.lose')));
    body.appendChild(el('p', 'shp-p', t('shop.new.refund', { b: fmt(b), w })));
    const chm = state.mine.chamber;
    if (chm && !chm.opened) body.appendChild(el('p', 'shp-p shp-warn', t('shop.new.chamberLost')));   // the unopened chest stays in the mine that is left
    body.appendChild(el('p', 'shp-p shp-sub', t('shop.new.free')));
    if (!confirmNew) {
      body.appendChild(btn(t('shop.new.start'), () => { confirmNew = true; render(); }, { cls: 'wide danger' }));
    } else {
      body.appendChild(el('p', 'shp-p', t('shop.new.confirm')));
      body.appendChild(btn(t('shop.new.yes'), () => {
        confirmNew = false;
        ctx.actions.newMine();
      }, { cls: 'wide danger' }));
      body.appendChild(btn(t('shop.new.no'), () => { confirmNew = false; render(); }, { cls: 'wide alt' }));
    }
    body.appendChild(el('h3', '', t('map.side.title')));
    body.appendChild(el('div', 'shp-p shp-sub', newMineDepthText(state)));
    nextMinePanel.refresh(); body.appendChild(nextMinePanel.el);   // zones, minerals with their quality / collection bonus, pipes, ancient map; one instance, so open rows survive a re-render
  }

  // ---- orders tab: cards with progress, reward, time left (ticks every second while the tab is open) and "Toimita"
  let ordersTimer = 0;
  const secLeft = (o) => Math.max(0, Math.ceil(o.expiresAt - state.orders.t));
  const ordSig = () => state.orders.list.map((o) => o.id + ':' + o.delivered + ':' + O.haveMat(state, o.mat)).join('|') + '#' + state.orders.wait.length;
  const readyCount = () => state.orders.list.filter((o) => O.haveMat(state, o.mat) + 1e-6 >= O.remaining(o)).length;
  function renderOrders(body) {
    if (!remote) O.tickOrders(state, 0);   // a never-filled board is filled before it is shown (time itself only advances in main.js)
    body.appendChild(el('p', 'shp-p shp-sub', t('shop.orders.note') + ' ' + t('shop.orders.warn')));
    for (const o of state.orders.list) {
      const name = matName(o.mat), have = O.haveMat(state, o.mat);
      const card = el('div', 'ord');
      const h = el('div', 'ord-h');
      const sw = el('span', 'shp-sw'); sw.style.background = MATERIALS[o.mat].color; sw.style.outline = '1px solid ' + (RARITY_COLOR[MATERIALS[o.mat].rarity] || '#ccc');
      h.append(sw, el('span', 'nn', name), el('span', 'ord-rw', '+' + fmt(o.reward) + ' $'));
      const pr = el('div', 'ord-p');
      pr.appendChild(el('div', '', t('shop.orders.progress', { d: fmt(o.delivered), q: o.qty })));
      const bar = el('div', 'shp-bar'); const fill = el('i'); fill.style.width = Math.min(100, o.delivered / o.qty * 100) + '%'; bar.appendChild(fill); pr.appendChild(bar);
      bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(o.qty));
      bar.setAttribute('aria-valuenow', String(o.delivered)); bar.setAttribute('aria-label', t('shop.orders.bar', { name }));
      const meta = el('div', 'ord-m');
      const tm = el('span', 'ord-t', t('shop.orders.time', { t: mmss(secLeft(o)) })); tm.dataset.oid = o.id;
      meta.append(tm, el('span', 'ord-have', t('shop.orders.have', { n: fmt(have) })));
      const go = btn(t('shop.orders.give'), () => {
        const idx = state.orders.list.findIndex((x) => x.id === o.id);
        run(econ.deliver(o.id), (r) => {
        if (r.ok === false && !(r.given > 0) && REMOTE_FAIL[r.reason]) { act(r, '', {}); return; }
        if (r.done) { msg = t('shop.orders.done', { r: fmt(r.reward) }); bus.emit('toast', { key: 'shop.orders.done', vars: { r: fmt(r.reward) } }); focusAfter = idx; }
        else msg = r.given > 0 ? t('shop.orders.given', { n: fmt(r.given), name }) : t('shop.orders.none');
        render();
        });
      }, { cls: 'primary ord-go', disabled: have <= 0, key: 'order:' + o.id + ':give', aria: t('shop.orders.aria', { name }) });
      card.append(h, pr, meta, go);
      body.appendChild(card);
    }
    for (let k = 0; k < state.orders.wait.length; k++) {   // empty slots: placeholder with the countdown (soonest first)
      const w = el('div', 'ord wait');
      const tx = el('div', 'ord-wt', t('shop.orders.newIn', { t: '' })); const cd = el('b', '', mmss(O.nextReadyIn(state, k))); cd.dataset.wk = k; tx.appendChild(cd);
      w.append(tx, el('div', 'shp-sub', t('shop.orders.newSub')));
      body.appendChild(w);
    }
    let sig = ordSig();
    ordersTimer = setInterval(() => {
      const bx = box.querySelector('.shp-body');
      if (tab !== 'orders' || !bx) return;
      if (ordSig() !== sig) { render(true); return; }   // the board changed on its own (main.js ticks it): rebuild, drop a stale message
      for (const e of bx.querySelectorAll('.ord-t')) {
        const o = state.orders.list.find((x) => x.id === Number(e.dataset.oid)); if (!o) continue;
        const sec = secLeft(o); e.textContent = t('shop.orders.time', { t: mmss(sec) }); e.classList.toggle('low', sec <= 60);
      }
      for (const e of bx.querySelectorAll('[data-wk]')) { const sec = O.nextReadyIn(state, Number(e.dataset.wk)); if (sec !== null) e.textContent = mmss(sec); }
    }, 1000);
  }
  const tabLabel = (id) => {
    if (id !== 'orders') return t('shop.tab.' + id);
    const k = readyCount();
    return k > 0 ? t('shop.orders.tabReady', { k }) : t('shop.tab.orders');
  };
  const updateTabLabel = () => { const b = box.querySelector('[data-key="tab:orders"]'); if (b) { const l = tabLabel('orders'); if (b.textContent !== l) b.textContent = l; } };

  const TABS = [['sell', renderSell], ['orders', renderOrders], ['upgrades', renderUpgrades], ['goods', renderGoods], ['travel', renderTravel], ['newMine', renderNewMine]];
  if (!TABS.some(([id]) => id === tab)) tab = 'sell';
  let scrollTop = uiGet(scrollKey(), 0);
  function render(auto = false) {
    const fk = focusKey();
    if (auto) msg = '';
    clearInterval(ordersTimer); ordersTimer = 0;
    const old = box.querySelector('.shp-body');
    if (old) { scrollTop = old.scrollTop; uiSet(scrollKey(), scrollTop); }
    for (const c of [...box.children]) if (c !== msgEl) c.remove();
    const head = el('div', 'shp-head');
    const ttl = el('div', 'shp-ttl');
    ttl.appendChild(el('h2', '', t(tab === 'sell' ? 'shop.market.title' : 'shop.title')));
    if (tab === 'sell') { const mb = museumBonus(state); ttl.appendChild(el('div', 'shp-subtitle', t('shop.market.subtitle'))); if (mb > 0) ttl.appendChild(el('div', 'shp-subtitle mus-bn', t('shop.market.museumBonus', { p: fmtPct(mb) }))); }
    head.appendChild(ttl);
    head.appendChild(el('span', 'shp-money', t('shop.money', { n: fmt(state.money) })));
    head.appendChild(btn(t('shop.close'), () => ctx.actions.close(), { cls: 'alt', key: 'close' }));
    box.insertBefore(head, msgEl);
    const tabs = el('div', 'shp-tabs');
    for (const [id] of TABS) {
      const b = el('button', 'shp-tab' + (id === tab ? ' on' : ''), tabLabel(id));
      b.dataset.key = 'tab:' + id; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(id === tab));
      b.type = 'button';
      b.addEventListener('click', () => { const o = box.querySelector('.shp-body'); if (o) { uiSet(scrollKey(), o.scrollTop); o.remove(); } tab = id; uiSet('shop.tab', id); msg = ''; confirmNew = false; scrollTop = uiGet(scrollKey(), 0); render(); });
      tabs.appendChild(b);
    }
    box.insertBefore(tabs, msgEl);
    if (msgEl.textContent !== msg) msgEl.textContent = msg;
    const tools = el('div', 'shp-tools'), body = el('div', 'shp-body');
    fillList = null;
    TABS.find(([id]) => id === tab)[1](body, tools);
    if (tools.firstChild) box.appendChild(tools);
    box.appendChild(body);
    if (tab === 'sell') box.appendChild(el('div', 'shp-note', t('shop.sell.note')));
    body.scrollTop = scrollTop;
    refocus(fk);
    if (focusAfter !== null) {   // an order vanished: move focus to the next card's button, else the tab
      const list = state.orders.list, i = focusAfter; focusAfter = null;
      const order = [...list.slice(i), ...list.slice(0, i).reverse()];
      const target = order.map((o) => box.querySelector('[data-key="order:' + o.id + ':give"]')).find((b) => b && !b.disabled) || box.querySelector('[data-key="tab:orders"]');
      if (target) target.focus({ preventScroll: true });
    }
  }
  render();

  // prices move while the shop is open: refresh the list now and then (not while a finger/mouse is down)
  let pointerDown = false;
  const pd = () => { pointerDown = true; }, pu = () => { pointerDown = false; };
  box.addEventListener('pointerdown', pd); document.addEventListener('pointerup', pu); document.addEventListener('pointercancel', pu);
  // ... and only on the market tab, and only when the market has ticked since the list was built
  const live = setInterval(() => { updateTabLabel(); if (tab === 'sell' && !pointerDown && state.market && state.market.tick !== renderedTick) redrawList(); }, 4000);
  // a guest's copy of the state changes when the host's messages arrive (an answer, a teammate's purchase): redraw when what the shop shows changed
  const sigOf = () => JSON.stringify([state.money, state.backpack, state.storage && state.storage.items, state.player.upgrades, state.player.owned, state.player.gadgets, state.player.beacons, state.player.elevator, state.orders && state.orders.list, state.museum]);
  let lastSig = remote ? sigOf() : '';
  const follow = remote ? setInterval(() => { if (busy || pointerDown || closed) return; const s2 = sigOf(); if (s2 !== lastSig) { lastSig = s2; if (tab === 'sell') redrawList(); else if (!box.querySelector('input:focus, select:focus')) render(); } }, 250) : 0;

  const closeKeys = resolveBindings(ctx.state && ctx.state.settings && ctx.state.settings.bindings).interact;   // E (interact) toggles the shop shut
  const onKey = (e) => {
    // Typing in a field/select must never close the shop or reach the game (the search box handles its own Escape)
    const tg = e.target || {};
    const typing = /^(SELECT|TEXTAREA)$/.test(tg.tagName || '') || (tg.tagName === 'INPUT' && tg.type !== 'checkbox');   // a focused checkbox is not a text field: E still closes
    if (typing && e.key !== 'Escape') { e.stopPropagation(); return; }
    if (e.key === 'Escape' || (!e.repeat && closeKeys.includes(e.code))) { e.preventDefault(); e.stopPropagation(); ctx.actions.close(); } };   // stopPropagation: the game must not see this E and reopen the shop
  document.addEventListener('keydown', onKey);
  return {
    refresh: render,
    close() {
      const o = box.querySelector('.shp-body'); if (o) uiSet(scrollKey(), o.scrollTop);
      closed = true;
      clearInterval(live); clearInterval(follow); clearInterval(ordersTimer); document.removeEventListener('pointerup', pu); document.removeEventListener('pointercancel', pu);
      document.removeEventListener('keydown', onKey); wrap.remove();
      if (!remote) markSeen(state);         // "Muutos" compares with the prices of this visit next time (a guest's market is the host's copy)
    },
  };
}

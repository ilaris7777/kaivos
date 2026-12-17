// Inventory overlay: backpack + storage chest contents, relics and upgrades. ctx: { state, onClose, econ? } (econ: a multiplayer guest's port, js/net/econPort.js:
// a drop and a hotbar change are also sent to the host, which owns the guest's backpack and hotbar)
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { RELICS } from '../../map/data/relics.js';
import { ownsTool } from '../data/tools.js';
import { TOOL_LINES } from '../../shop/data/upgrades.js';
import { lineOwned } from '../../shop/model/economy.js';
import { GEAR } from '../data/heat.js';
import { QUALITY_COLOR } from '../../map/data/quality.js';
import { itemInfo, backpackStats, fmtAmount, makeIcon, slotName } from './hud.js';
import { dropItem, dropNeedsConfirm } from '../model/backpack.js';

/** Everything that can sit on the hotbar. */
export const HOTBAR_ITEMS = ['pickaxe', 'shovel', 'axe', 'drill', 'jackhammer', 'dynamite', 'hook', 'wedge', 'ladder', 'platform', 'rope', 'beacon'];
/** The tool list shows only tools the player owns (bought ones appear after the purchase). */
export const ownedHotbarItems = (state) => HOTBAR_ITEMS.filter((id) => ownsTool(state, id));

/**
 * Hotbar edit (pure): drop `item` (from the tool list, fromSlot = -1) or the item in `fromSlot` onto slot `to`.
 * to = -1 clears fromSlot. An item lives in at most one slot; dropping on a filled slot swaps.
 */
export function dropOnHotbar(hb, item, fromSlot, to) {
  const out = hb.slice();
  if (to < 0) { if (fromSlot >= 0) out[fromSlot] = null; return out; }
  if (fromSlot >= 0) { const tmp = out[to]; out[to] = out[fromSlot]; out[fromSlot] = tmp; return out; }
  const had = out.indexOf(item);
  if (had >= 0) out[had] = out[to];          // move: whatever was in the target goes to the old place
  out[to] = item;
  return out;
}

export function listItems(items) {
  return Object.entries(items).filter(([, n]) => n > 0.004).map(([k, n]) => ({ ...itemInfo(k), key: k, amount: n }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function openInventory(root, ctx) {
  const { state } = ctx;
  const body = h('div', { class: 'overlay-body' });
  const close = () => { clearInterval(timer); panel.remove(); ctx.onClose && ctx.onClose(); };
  const panel = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ui.inv.title') },
    h('div', { class: 'panel overlay-panel' },
      h('div', { class: 'overlay-head' }, h('h2', { text: t('ui.inv.title') }), h('button', { class: 'btn', type: 'button', text: t('ui.close'), onclick: close })),
      body));
  // Pudota (0.42): a drop button on each backpack row; a stack worth DROP_CONFIRM_VALUE $ or more (not filler) asks twice (the button turns into "Varmasti?" for 3 s).
  let armed = null, armedAt = 0;
  const dropBtn = (i) => {
    const sure = armed === i.key && performance.now() - armedAt < 3000;
    return h('button', { class: 'btn small drop' + (sure ? ' pink' : ''), type: 'button', 'data-key': i.key, text: t(sure ? 'ui.inv.dropSure' : 'ui.inv.drop'), title: t('ui.inv.dropTip', { name: t(i.name) }),
      'aria-label': t('ui.inv.dropTip', { name: t(i.name) }),
      onclick: () => {
        const now = performance.now(), stillSure = armed === i.key && now - armedAt < 3000;   // checked at click time, not when the button was built
        if (dropNeedsConfirm(i.key, i.amount) && !stillSure) {
          armed = i.key; armedAt = now;
          setTimeout(() => { if (armed === i.key && performance.now() - armedAt >= 2990) { armed = null; refreshKeep(i.key); } }, 3000);
        } else { dropItem(state, i.key); if (ctx.econ) ctx.econ.drop(i.key); armed = null; }   // a guest: dropped here at once, and the host drops it from the real backpack
        refreshKeep(i.key);
      } });
  };
  // Re-render and keep keyboard focus on the same row's drop button (or the next drop button when the row is gone).
  const refreshKeep = (key) => {
    const btns = [...body.querySelectorAll('button.drop')], idx = btns.findIndex((b) => b.dataset.key === key);
    const hadFocus = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.key === key;
    sig = ''; render();
    if (!hadFocus) return;
    const after = [...body.querySelectorAll('button.drop')];
    const target = after.find((b) => b.dataset.key === key) || after[Math.min(Math.max(idx, 0), after.length - 1)];
    if (target) target.focus({ preventScroll: true });
  };
  const col = (title, items, drop = false) => {
    const list = listItems(items);
    return h('section', { class: 'col' }, h('h3', { text: title }),
      list.length ? h('ul', { class: 'items' }, list.map((i) => h('li', { style: i.rarity ? `border-left-color:${i.color}` : '' },
        h('span', { class: 'nm', text: t(i.name), style: `color:${i.color}` }), h('span', { class: 'amt', text: fmtAmount(i.amount) }), ...(drop ? [dropBtn(i)] : []))))
        : h('p', { class: 'muted', text: t('ui.inv.empty') }));
  };
  // ---- tools & hotbar: drag a tool (or a slot) onto a slot; drag a slot back to the tool list to empty it.
  // Pointer events (not HTML5 drag) so it works with mouse and touch alike. Tap a tool, then tap a slot, works too.
  let picked = null;                       // { item, from } chosen by tap
  function toolBar() {
    const hb = state.player.hotbar;
    const tile = (item, from, extra = {}) => {
      const el = h('button', { class: 'dnd-tile' + (item ? '' : ' empty') + (picked && picked.item === item && picked.from === from ? ' picked' : ''), type: 'button',
        'data-item': item || '', 'data-from': String(from), title: item ? slotName(item) : t('ui.slot.empty'), 'aria-label': (from >= 0 ? t('ui.inv.slotN', { n: (from + 1) % 10 }) + ': ' : '') + (item ? slotName(item) : t('ui.slot.empty')), ...extra },
        ...(from >= 0 ? [h('span', { class: 'slot-key', text: String((from + 1) % 10) })] : []),
        h('span', { class: 'slot-icon' }, item ? makeIcon(item) : ''),
        ...(from < 0 ? [h('span', { class: 'dnd-name', text: slotName(item) })] : []));
      el.addEventListener('pointerdown', (e) => startDrag(e, el, item, from));
      return el;
    };
    return [
      h('h3', { text: t('ui.inv.tools') }),
      h('p', { class: 'muted', text: t('ui.inv.toolsNote') }),
      h('div', { class: 'dnd-tools', 'data-drop': '-1' }, ownedHotbarItems(state).map((id) => tile(id, -1))),
      h('div', { class: 'dnd-bar' }, hb.map((id, i) => tile(id, i, { 'data-drop': String(i) }))),
    ];
  }
  function apply(item, from, to) {
    state.player.hotbar = dropOnHotbar(state.player.hotbar, item, from, to);
    if (ctx.econ) ctx.econ.setHotbar(state.player.hotbar, state.player.sel);   // a guest: the host keeps the slice, so it gets the new layout
    picked = null; sig = ''; render();
  }
  function startDrag(e, el, item, from) {
    if (e.button > 0 || (!item && from < 0)) return;
    const x0 = e.clientX, y0 = e.clientY;
    let ghost = null;
    const move = (ev) => {
      if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (!item) return;                   // an empty slot can only be a drop target
      if (!ghost) { ghost = h('div', { class: 'dnd-ghost' }, makeIcon(item)); document.body.append(ghost); }
      ghost.style.transform = `translate(${ev.clientX - 22}px, ${ev.clientY - 22}px)`;
      ev.preventDefault();
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (ghost) {
        ghost.remove();
        const target = document.elementFromPoint(ev.clientX, ev.clientY);
        const drop = target && target.closest('[data-drop]');
        if (drop && ev.type === 'pointerup') apply(item, from, Number(drop.dataset.drop));
        return;
      }
      // a tap: pick, or drop the picked one here
      if (picked && from >= 0) apply(picked.item, picked.from, from);
      else if (picked && from < 0 && picked.from >= 0) apply(picked.item, picked.from, -1);
      else if (item) { picked = picked && picked.item === item && picked.from === from ? null : { item, from }; sig = ''; render(); }
    };
    window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }

  const gt = (k) => (state.player.gear && state.player.gear[k]) || 0;
  let sig = '';
  function render() {
    const nsig = JSON.stringify([state.backpack.items, state.storage.items, state.player.relics, state.player.upgrades, state.player.hotbar, state.player.owned, state.player.gear]);
    if (nsig === sig) return;
    sig = nsig;
    const bs = backpackStats(state);
    const relics = state.player.relics;
    const u = state.player.upgrades;
    body.replaceChildren(
      h('p', { class: 'weight', text: t('ui.inv.weight', { w: bs.weight.toFixed(1).replace('.', ','), max: Math.round(bs.max) }) }),
      ...toolBar(),
      h('div', { class: 'cols' }, col(t('ui.inv.backpack'), state.backpack.items, true), col(t('ui.inv.storage'), state.storage.items)),
      h('h3', { text: t('ui.inv.upgrades') }),
      h('p', { class: 'muted', text: ['pickPower', 'pickSpeed', 'shovelSpeed', 'capacity', ...Object.keys(TOOL_LINES).filter((k) => lineOwned(state, k))].map((k) => (TOOL_LINES[k] ? t('tool.' + TOOL_LINES[k].tool) + ' ' : '') + t('up.' + k) + ' ' + (u[k] || 0)).join(' · ') }),
      h('h3', { text: t('gear.heading') }),
      h('p', { class: 'muted gear-list' }, ...(['heat', 'cold'].filter((k) => gt(k) > 0).flatMap((k, i) => [i ? ' · ' : '', h('span', { class: 'gear-item', style: 'color:' + QUALITY_COLOR[gt(k) + 1], text: t(GEAR[k][gt(k) - 1]) + ' (' + t('quality.tier.' + (gt(k) + 1)) + ')' })]).concat([]) ).concat(gt('heat') + gt('cold') ? [] : [t('gear.none')])),
      h('h3', { text: t('ui.inv.relics') }),
      relics.length ? h('ul', { class: 'items' }, relics.map((id) => { const r = RELICS.find((x) => x.id === id); return h('li', {}, h('span', { class: 'nm', text: t(r ? r.name : 'relic.' + id) }), h('span', { class: 'amt small', text: r ? t(r.desc) : '' })); }))
        : h('p', { class: 'muted', text: t('ui.inv.noRelics') }));
  }
  render();
  const timer = setInterval(render, 500);
  root.append(panel);
  panel.querySelector('button').focus({ preventScroll: true });
  return { close, refresh: render };
}

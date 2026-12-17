// Craft menu: lists RECIPES with cost and stock (storage + backpack). Choosing one selects/places it on the hotbar.
import { h } from '../../shared/dom.js';
import { t } from '../../shared/i18n.js';
import { RECIPES } from '../data/recipes.js';
import { makeIcon, itemInfo } from './hud.js';

// ---- pure logic ----
export function stockOf(state, id, level = false) { return (level ? 0 : state.storage.items[id] || 0) + (state.backpack.items[id] || 0); }   // level = the abandoned mine: the storage chest is out of reach
export function recipeCost(state, recipe) {
  const cheap = state.player.relics.includes('cheapLadder') && (recipe.id === 'ladder' || recipe.id === 'platform');
  const out = {};
  for (const [k, n] of Object.entries(recipe.cost)) out[k] = cheap && k === 'wood' ? Math.ceil(n / 2) : n;
  return out;
}
/** Recipes that can be placed in a level: no beacon, no elevator (they belong to the home mine). */
export const levelRecipes = (list) => list.filter((r) => r.id !== 'beacon' && r.id !== 'elevator');
export function recipeStatus(state, recipe, level = false) {
  const cost = recipeCost(state, recipe);
  const lines = Object.entries(cost).map(([k, n]) => ({ id: k, need: n, have: stockOf(state, k, level) }));
  const free = state.player.beacons.owned - state.player.beacons.placed.length;
  const kits = Math.max(0, ((state.player.elevator && state.player.elevator.owned) || 0) - (state.mine.elevator ? 1 : 0));
  const can = recipe.id === 'beacon' ? free > 0 : recipe.id === 'elevator' ? (kits > 0 || !!state.mine.elevator) && lines.every((l) => l.have >= l.need) : lines.every((l) => l.have >= l.need);
  return { cost, lines, can, beaconFree: free, kits };
}
// Put the recipe on the hotbar. Returns the slot index now holding it.
export function chooseRecipe(state, id) {
  const hb = state.player.hotbar;
  const at = hb.indexOf(id);
  if (at >= 0) { state.player.sel = at; return at; }
  const isBuild = (x) => x && x !== 'pickaxe' && x !== 'shovel' && x !== 'axe';
  let idx = state.player.sel;
  if (hb[idx] && !isBuild(hb[idx])) { const e = hb.indexOf(null); idx = e >= 0 ? e : idx; }
  hb[idx] = id; state.player.sel = idx;
  return idx;
}

export function openCraft(root, ctx) {
  const { state } = ctx, level = !!ctx.level, shown = level ? levelRecipes(RECIPES) : RECIPES;
  const list = h('div', { class: 'recipes' });
  const close = () => { clearInterval(timer); panel.remove(); ctx.onClose && ctx.onClose(); };
  const panel = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ui.craft.title') },
    h('div', { class: 'panel overlay-panel' },
      h('div', { class: 'overlay-head' }, h('h2', { text: t('ui.craft.title') }), h('button', { class: 'btn', type: 'button', text: t('ui.close'), onclick: close })),
      h('p', { class: 'muted', text: t('ui.craft.hint') }), list));
  let sig = '';
  function render() {
    const nsig = JSON.stringify([shown.map((r) => recipeStatus(state, r, level).lines.map((l) => [l.need, Math.floor(l.have)])), state.player.beacons, state.player.elevator, !!state.mine.elevator, state.player.hotbar, state.player.relics]);
    if (nsig === sig) return;
    sig = nsig;
    list.replaceChildren(...shown.map((r) => {
      const s = recipeStatus(state, r, level);
      const costs = s.lines.length
        ? s.lines.map((l) => h('span', { class: 'cost' + (l.have >= l.need ? ' ok' : ' no'), text: t('ui.craft.costLine', { n: l.need, name: t(itemInfo(l.id).name), have: Math.floor(l.have) }) }))
        : [h('span', { class: 'cost' + (s.can ? ' ok' : ' no'), text: t('ui.craft.beacon', { n: Math.max(0, s.beaconFree) }) })];
      if (r.id === 'elevator') costs.push(h('span', { class: 'cost' + (s.kits > 0 || state.mine.elevator ? ' ok' : ' no'), text: t('ui.craft.elevator', { n: s.kits }) }));
      const slot = state.player.hotbar.indexOf(r.id);
      return h('button', { class: 'recipe' + (s.can ? '' : ' dim'), type: 'button', onclick: () => { chooseRecipe(state, r.id); if (ctx.econ) ctx.econ.setHotbar(state.player.hotbar, state.player.sel); close(); } },
        h('span', { class: 'slot-icon big' }, makeIcon(r.id)),
        h('span', { class: 'rbody' }, h('span', { class: 'rname', text: t(r.name) }), h('span', { class: 'costs' }, costs)),
        h('span', { class: 'rslot', text: slot >= 0 ? t('ui.craft.inSlot', { n: slot + 1 }) : t('ui.craft.select') }));
    }));
  }
  render();
  const timer = setInterval(render, 500);
  root.append(panel);
  panel.querySelector('button').focus({ preventScroll: true });
  return { close, refresh: render };
}

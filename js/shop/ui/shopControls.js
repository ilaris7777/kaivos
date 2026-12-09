// Shop toolbar widgets (search, shelf chips, sort, "own only"). State lives in uiMemory under `<prefix>.q|shelf|sort|own`.
import { t } from '../../shared/i18n.js';
import { uiGet, uiSet } from '../../shared/uiMemory.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Remembered view options of one tab. */
export function readView(prefix, defOwn, defSort = 'name') {
  return { query: uiGet(prefix + '.q', ''), shelf: uiGet(prefix + '.shelf', ''), sort: uiGet(prefix + '.sort', defSort), dir: uiGet(prefix + '.dir', ''), onlyOwned: uiGet(prefix + '.own', defOwn) };
}

/**
 * Search field. Keys typed here never reach the game: Escape clears the text, or blurs when it is empty.
 * onChange fires on every edit (the caller redraws only the list, so focus is kept).
 */
export function searchBox(prefix, onChange) {
  const wrap = el('div', 'shp-search');
  const inp = el('input');
  inp.dataset.key = prefix + ':search'; inp.type = 'text'; inp.value = uiGet(prefix + '.q', ''); inp.placeholder = t('shop.list.search');
  inp.setAttribute('aria-label', t('shop.list.search')); inp.autocomplete = 'off'; inp.spellcheck = false;
  const x = el('button', 'shp-x', '✕');
  x.type = 'button'; x.dataset.key = prefix + ':clear'; x.setAttribute('aria-label', t('shop.list.clear'));
  const sync = () => { x.hidden = !inp.value; };
  const set = (v) => { inp.value = v; uiSet(prefix + '.q', v); sync(); onChange(); };
  inp.addEventListener('input', () => set(inp.value));
  const stop = (e) => e.stopPropagation();
  inp.addEventListener('keyup', stop); inp.addEventListener('keypress', stop);
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();   // nothing typed here may reach the game (E would close the shop)
    if (e.key === 'Escape') { e.preventDefault(); if (inp.value) set(''); else inp.blur(); }
  });
  x.addEventListener('click', () => { set(''); inp.focus(); });
  sync();
  wrap.append(inp, x);
  return wrap;
}

/** Shelf chips: [{ id, label, count?, surge?, contract? }] with 'Kaikki' first. `all` = { count, surge, contract } of the Kaikki chip. A count is shown after the label, a yellow dot marks a shelf with a surge, a green dot one with a price contract. */
export function shelfChips(prefix, shelves, onChange, all) {
  let cur = uiGet(prefix + '.shelf', '');
  if (cur && !shelves.some((s) => s.id === cur)) { cur = ''; uiSet(prefix + '.shelf', ''); }   // stale remembered shelf
  const box = el('div', 'shp-chips');
  for (const s of [{ id: '', label: t('shop.list.all'), ...(all || {}) }, ...shelves]) {
    const id = s.id;
    const c = el('button', 'shp-chip' + (id === cur ? ' on' : ''), s.label + (s.count !== undefined ? ' ' + s.count : ''));
    c.type = 'button'; c.dataset.key = prefix + ':chip:' + id; c.setAttribute('aria-pressed', String(id === cur));
    const notes = [];
    if (s.surge) { c.appendChild(el('i', 'shp-dot')); notes.push(t('shop.market.groupSurge')); }
    if (s.contract) { c.appendChild(el('i', 'shp-dot ct')); notes.push(t('shop.market.groupContract')); }
    if (notes.length) { c.title = notes.join(', '); c.setAttribute('aria-label', c.textContent + ', ' + notes.join(', ')); }
    c.addEventListener('click', () => { uiSet(prefix + '.shelf', id); onChange(); });
    box.appendChild(c);
  }
  return box;
}

export function sortSelect(prefix, sorts, onChange) {
  const sel = el('select', 'shp-sort');
  sel.setAttribute('aria-label', t('shop.list.sort')); sel.dataset.key = prefix + ':sort';
  const cur = uiGet(prefix + '.sort', 'name');
  for (const s of sorts) { const o = el('option', '', t('shop.sort.' + s)); o.value = s; o.selected = s === cur; sel.appendChild(o); }
  sel.addEventListener('change', () => { uiSet(prefix + '.sort', sel.value); onChange(); });
  return sel;
}

export function ownToggle(prefix, defOwn, onChange) {
  const lab = el('label', 'shp-own');
  const cb = el('input'); cb.type = 'checkbox'; cb.dataset.key = prefix + ':own'; cb.checked = uiGet(prefix + '.own', defOwn);
  cb.addEventListener('change', () => { uiSet(prefix + '.own', cb.checked); onChange(); });
  lab.append(cb, document.createTextNode(t('shop.list.own')));
  return lab;
}

/**
 * Sort as pill buttons: "Järjestä: [Harvinaisuus ▼] [Nimi] ...". The active pill is highlighted (aria-pressed) and shows the direction;
 * clicking it again flips the direction, clicking another pill picks that sort in its natural direction.
 * Memory: `<prefix>.sort` and `<prefix>.dir`.
 */
export function sortPills(prefix, sorts, defaults, defSort, onChange) {
  const cur = sorts.includes(uiGet(prefix + '.sort', defSort)) ? uiGet(prefix + '.sort', defSort) : defSort;
  let dir = uiGet(prefix + '.dir', '');
  if (dir !== 'asc' && dir !== 'desc') dir = defaults[cur];
  const box = el('div', 'shp-pills');
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', t('shop.list.sort'));
  box.appendChild(el('span', 'shp-pills-lab', t('shop.sort.label')));
  for (const s of sorts) {
    const on = s === cur;
    const b = el('button', 'shp-pill' + (on ? ' on' : ''), t('shop.sort.' + s) + (on ? (dir === 'asc' ? ' ▲' : ' ▼') : ''));
    b.type = 'button'; b.dataset.key = prefix + ':pill:' + s; b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', () => {
      if (on) uiSet(prefix + '.dir', dir === 'asc' ? 'desc' : 'asc');
      else { uiSet(prefix + '.sort', s); uiSet(prefix + '.dir', defaults[s]); }
      onChange();
    });
    box.appendChild(b);
  }
  return box;
}

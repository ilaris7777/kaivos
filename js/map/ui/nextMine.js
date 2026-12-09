// "Tulee uuteen kaivokseen" (phase 4.5 chunk 4): the new-mine choices, one component for the map side panel and the shop's "Uusi kaivos" tab.
//  - zone toggles (replace the single-biome picker): one chip per claimed biome, on by default (state.map.zonesOff)
//  - one row per claimed mineral, collapsed to one line (badge + name); a tap opens the quality, affix chips, the collection bonus (with its breakdown), the "Vaihda" list
//    and the Päällä / Pois switch
//  - the Mythic rule radio when two or more active deposits carry a rule, the geode / pipe rows, the ancient-map switch
// Everything is game state (state.map.*), not UI memory; only which rows are open lives here. Text via t(), values via textContent.
import { t } from '../../shared/i18n.js';
import { MATERIALS, matBiome } from '../../mine/data/materials.js';
import { BIOME_IDS, deepKindOf } from '../../mine/data/biomes.js';
import { depthFor } from '../../mine/data/depth.js';
import { GEN_VERSION } from '../../mine/model/gen.js';
import { CHAMBER } from '../../mine/data/features.js';
import { BIOME_SITE_RANGE } from '../data/discoveries.js';
import { BIOME_MIN_RING, BIOME_BY_RING } from '../data/islands.js';
import { codeOf } from '../model/mapApi.js';
import { QUALITY_COLOR, COLLECTION, RULE_IDS, clampTier } from '../data/quality.js';
import { distance } from '../model/hex.js';
import { levelSummary, specialSummary, toggleMat, toggleSpecial, zoneChoices, isZoneOn, toggleZone, zonesFor, geodeRate, drillCount, ancientMapsHeld, ancientOn, setUseAncient, collectionInfo } from '../model/claims.js';
import { setActive, claimTier, claimAffixes, activeClaim, mythicChoices, activeDeposits } from '../model/quality.js';
import { tierName, tierLabel, depositName, affixChip, affixLine } from './qualityUi.js';

const CSS = `
.nmx{margin:6px 0;font-size:13px;color:#e6e9f2}
.nmx h3{margin:10px 0 4px;font-size:14px;color:#ffd75e}
.nmx .note{color:#aab3c6;font-size:12px;margin:4px 0;line-height:1.35}
.nmx-zones{display:flex;flex-wrap:wrap;gap:6px}
.nmx-z{min-height:44px;padding:4px 12px;border:1px solid #4a5470;border-radius:22px;background:none;color:#cbd;font-size:14px;cursor:pointer}
.nmx-z.on{background:#ffd75e;border-color:#ffd75e;color:#222;font-weight:700}
.nmx-z.lock{border-style:dashed;color:#9aa3b8;cursor:help;text-align:left;line-height:1.25}
.nmx-z.lock small,.nmx-z small{display:block;font-size:12px;font-weight:400}
.nmx-m{border-top:1px solid rgba(255,255,255,.1);padding:2px 0}
.nmx-m.off .nmx-head{opacity:.6}
.nmx-head{display:flex;align-items:center;gap:6px;min-height:44px}
.nmx-open{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;flex:1;min-width:0;min-height:44px;background:none;border:0;color:inherit;font:inherit;text-align:left;cursor:pointer;padding:0}
.nmx .sw{width:12px;height:12px;border-radius:3px;border:1px solid #000;flex:0 0 auto}
.nmx-nm{font-weight:600;white-space:nowrap}
.nmx-badge{display:inline-block;padding:1px 7px;border-radius:10px;border:2px solid;font-size:12px;white-space:nowrap;background:rgba(0,0,0,.35)}
.nmx-car{margin-left:auto;color:#aab3c6;flex:0 0 auto}
.nmx-tg{min-width:64px;min-height:44px;border:0;border-radius:8px;font-weight:700;cursor:pointer;flex:0 0 auto}
.nmx-tg.on{background:#2f9e5b;color:#fff}.nmx-tg.off{background:#4a5470;color:#ccd}
.nmx-body{padding:0 0 8px 18px}
.nmx-body p{margin:3px 0;line-height:1.35}
.nmx-chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
.nmx-chip{padding:2px 8px;border-radius:10px;background:#2a3350;border:1px solid #4a5470;font-size:12px}
.nmx-btn{min-height:44px;padding:4px 12px;border:1px solid #4a5470;border-radius:10px;background:#252c44;color:#e6e9f2;font-size:13px;cursor:pointer}
.nmx-btn.sel{border-color:#ffd75e}
.nmx-list{display:flex;flex-direction:column;gap:4px;margin:6px 0}
.nmx-it{display:block;width:100%;min-height:44px;text-align:left;padding:4px 8px;border:1px solid #4a5470;border-radius:8px;background:#1b2136;color:#e6e9f2;font-size:12px;cursor:pointer}
.nmx-it.act{border-color:#ffd75e;background:#2b2f44}
.nmx-sw{display:flex;align-items:center;gap:8px;min-height:44px;padding:2px 0}
.nmx-sw input{width:22px;height:22px}
.nmx-radio{display:flex;align-items:center;gap:8px;min-height:44px;font-size:13px}
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('nmx-css')) return;
  const s = document.createElement('style'); s.id = 'nmx-css'; s.textContent = CSS; document.head.appendChild(s);
}
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const matName = (id) => t('mat.' + MATERIALS[id].id);
const pcs = (v) => Math.round((v || 0) * 100);
const fmt1 = (x) => String(x).replace('.', ',');
const dist0 = (q, r) => distance({ q, r }, { q: 0, r: 0 });

/** The depth line of the new-mine panel: the depth the NEXT mine gets (all drill sites), and the current mine's depth when it differs. Used by the map panel and the shop tab. */
export function newMineDepthText(state) {
  const next = depthFor(drillCount(state), GEN_VERSION), cur = depthFor(drillCount(state), state.mine && state.mine.genVersion);
  return t('map.side.depth', { n: next }) + (cur !== next ? t('map.side.depthNow', { c: cur }) : '');
}
/** The quality badge: coloured border plus the tier name and its shape (colour is never alone). */
export function tierBadge(tier) {
  const b = el('span', 'nmx-badge', tierLabel(tier)); b.style.borderColor = QUALITY_COLOR[clampTier(tier)];
  return b;
}
/** The collection line of a mineral exactly as the panel shows it (also used by tests): "Kokoelma +12 % määrä (6 esiintymää)" and the breakdown text. */
export function collectionText(state, mat) {
  const c = collectionInfo(state, mat), n = pcs(c.kokoelma);
  const parts = Object.keys(c.byTier).map(Number).sort((a, b) => a - b).map((tr) => t('nmx.collection.part', { c: c.byTier[tr], tier: tierName(tr), p: COLLECTION.pts[tr] }));
  return { line: t('nmx.collection', { n, c: c.n }), short: t('nmx.collection.short', { n }), detail: t('nmx.collection.sum', { list: parts.join(', '), p: c.P, n, cap: pcs(c.cap) }), pct: n };
}

/** onChange() runs after any pick (the caller saves); the element redraws itself. opts.specials = false leaves out the geode / pipe rows. */
const MAP_V2_ONLY = ['river', 'crater'];
export function createNextMine(state, { onChange, specials = true } = {}) {
  injectCss();
  const box = el('div', 'nmx');
  const open = new Set(), swap = new Set(), detail = new Set();
  const changed = () => { if (onChange) onChange(); render(); };

  function zoneSection() {
    const sec = el('div'), choices = zoneChoices(state);
    sec.appendChild(el('h3', '', t('nmx.zones.title')));
    const seg = el('div', 'nmx-zones'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', t('nmx.zones.title'));
    for (const id of BIOME_IDS) {
      if (id === 'home') continue;
      if (MAP_V2_ONLY.includes(id) && !choices.includes(id)) continue;   // river and crater (chunk 9) exist only on map v2: no locked chip until a site has been claimed (the classic map never has one)
      const b = el('button'); b.type = 'button'; b.dataset.zone = id;
      if (choices.includes(id)) {
        const on = isZoneOn(state, id);
        b.className = 'nmx-z' + (on ? ' on' : ''); b.textContent = (on ? '✓ ' : '') + t('mine.biome.' + id);
        b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', t('mine.biome.' + id) + ': ' + t(on ? 'nmx.zones.on' : 'nmx.zones.off'));
        const dk = deepKindOf(id);
        if (dk) b.appendChild(el('small', '', t('nmx.zones.deep', { name: t('mine.biome.' + dk) })));   // the deep variant comes with its base zone (v7)
        b.addEventListener('click', () => { toggleZone(state, id); changed(); });
      } else {
        const rng = BIOME_SITE_RANGE[id], code = codeOf(state), hint = code === 2 ? t('biome.findIsle', { from: BIOME_MIN_RING[id] || 1, to: BIOME_BY_RING }) : code === 1 && rng ? t('biome.findAt', { from: rng[0], to: rng[1] }) : '';   // the 6-9 step hints are the classic map's: islands name the island rings, Manner (code 3) has none
        b.className = 'nmx-z lock'; b.setAttribute('aria-disabled', 'true'); b.textContent = '\u{1F512} ' + t('mine.biome.' + id);
        b.setAttribute('aria-label', t('mine.biome.' + id) + ', ' + t('biome.locked1') + (hint ? ', ' + hint : ''));
        if (hint) b.appendChild(el('small', '', hint));
      }
      seg.appendChild(b);
    }
    sec.appendChild(seg);
    sec.appendChild(el('div', 'note', t(choices.length ? 'nmx.zones.note' : 'nmx.zones.none')));
    return sec;
  }

  function mineralRow(r) {
    const mat = r.mat, c = activeClaim(state, mat), act = activeDeposits(state)[mat];
    const row = el('div', 'nmx-m' + (r.on ? '' : ' off')); row.dataset.mat = String(mat);
    const isOpen = open.has(mat);
    const head = el('div', 'nmx-head');
    const ob = el('button', 'nmx-open'); ob.type = 'button'; ob.setAttribute('aria-expanded', String(isOpen)); ob.setAttribute('aria-label', matName(mat) + ': ' + t(isOpen ? 'nmx.row.close' : 'nmx.row.open'));
    const sw = el('span', 'sw'); sw.style.background = MATERIALS[mat].color;
    ob.append(sw, el('span', 'nmx-nm', matName(mat) + (r.count > 1 ? ' ×' + r.count : '')), tierBadge(act.tier), el('span', 'nmx-car', isOpen ? '▾' : '▸'));
    ob.addEventListener('click', () => { if (open.has(mat)) open.delete(mat); else open.add(mat); render(); });
    const tg = el('button', 'nmx-tg ' + (r.on ? 'on' : 'off'), t(r.on ? 'map.side.on' : 'map.side.off')); tg.type = 'button';
    tg.setAttribute('aria-pressed', String(r.on)); tg.setAttribute('aria-label', matName(mat) + ': ' + t(r.on ? 'map.side.on' : 'map.side.off'));
    tg.addEventListener('click', () => { toggleMat(state, mat); changed(); });
    head.append(ob, tg); row.appendChild(head);
    if (!isOpen) return row;
    const body = el('div', 'nmx-body'), col = collectionText(state, mat);
    body.appendChild(el('p', '', t('nmx.active', { deposit: depositName(act.tier), d: dist0(act.q, act.r) })));
    if (act.affixes.length) { const chips = el('div', 'nmx-chips'); for (const id of act.affixes) { const ch = el('span', 'nmx-chip', affixChip(id, act.tier)); ch.title = affixLine(id, act.tier); chips.appendChild(ch); } body.appendChild(chips); }
    const pin = (state.mine.deposits || {})[mat];
    if (pin && (state.mine.genVersion | 0) >= 6) body.appendChild(el('p', 'note', pin.tier === act.tier && pin.k === act.k ? t('nmx.inMineSame') : t('nmx.inMine', { tier: tierName(pin.tier) })));
    const cp = el('p', '', col.line + ' '); const db = el('button', 'nmx-btn', t('nmx.collection.detail')); db.type = 'button'; db.setAttribute('aria-expanded', String(detail.has(mat)));
    db.addEventListener('click', () => { if (detail.has(mat)) detail.delete(mat); else detail.add(mat); render(); });
    cp.appendChild(db); body.appendChild(cp);
    if (detail.has(mat)) body.appendChild(el('p', 'note', col.detail));
    if (r.count > 1) {
      const sb = el('button', 'nmx-btn' + (swap.has(mat) ? ' sel' : ''), swap.has(mat) ? t('nmx.swap.close') : t('nmx.swap', { n: r.count })); sb.type = 'button'; sb.setAttribute('aria-expanded', String(swap.has(mat)));
      sb.addEventListener('click', () => { if (swap.has(mat)) swap.delete(mat); else swap.add(mat); render(); });
      body.appendChild(sb);
      if (swap.has(mat)) {
        const list = el('div', 'nmx-list');
        const claims = state.map.claims.filter((x) => Number(x.mat) === mat).map((x, i) => ({ x, i, tier: claimTier(state, x) })).sort((a, b) => b.tier - a.tier || a.i - b.i);
        for (const { x, tier } of claims) {
          const k = x.q + ',' + x.r, isAct = c && x.q === c.q && x.r === c.r;
          const it = el('button', 'nmx-it' + (isAct ? ' act' : '')); it.type = 'button'; it.dataset.k = k; it.setAttribute('aria-pressed', String(!!isAct));
          const top = el('div'); top.append(tierBadge(tier), ' ' + t('nmx.swap.dist', { d: dist0(x.q, x.r) }) + (isAct ? ' · ' + t('nmx.swap.now') : ''));
          it.appendChild(top);
          const af = claimAffixes(state, x);
          if (af.length) it.appendChild(el('div', '', af.map((id) => affixChip(id, tier)).join(' · ')));
          it.addEventListener('click', () => { if (setActive(state, mat, k)) changed(); });
          list.appendChild(it);
        }
        body.appendChild(list); body.appendChild(el('p', 'note', t('nmx.swap.note')));
      }
    }
    const bm = matBiome(MATERIALS[mat]);
    const info = [r.unlock ? t('map.side.unlock') : null, bm ? t('map.side.only', { biome: t('mine.biome.' + bm).toLowerCase() }) : (r.unlock ? t('map.side.everywhere') : null), r.inMine ? t('map.side.inMine') : t('map.side.notYet'), bm && !isZoneOn(state, bm) ? t('nmx.zoneOff') : null].filter(Boolean).join(' · ');
    body.appendChild(el('p', 'note', info));
    row.appendChild(body);
    return row;
  }

  function mythicSection() {
    const ms = mythicChoices(state);
    if (ms.length < 2) return null;
    const sec = el('div'), act = activeDeposits(state), cur = ms.includes(Number(state.map.mythic)) ? Number(state.map.mythic) : null;
    sec.appendChild(el('h3', '', t('nmx.mythic.title')));
    const grp = el('div'); grp.setAttribute('role', 'radiogroup'); grp.setAttribute('aria-label', t('nmx.mythic.title'));
    const chosen = cur != null ? cur : ms.slice().sort((a, b) => act[b].tier - act[a].tier || a - b)[0];   // the same default depositPlanFor uses
    for (const m of ms) {
      const rule = act[m].affixes.find((id) => RULE_IDS.includes(id)), lab = el('label', 'nmx-radio'), inp = el('input'); inp.type = 'radio'; inp.name = 'nmx-mythic'; inp.value = String(m); inp.checked = m === chosen;
      inp.addEventListener('change', () => { state.map.mythic = m; changed(); });
      lab.append(inp, el('span', '', t('nmx.mythic.pick', { name: matName(m), rule: affixChip(rule, act[m].tier) })));
      grp.appendChild(lab);
    }
    sec.appendChild(grp);
    return sec;
  }

  function specialRows(sec) {
    const zl = zonesFor(state);
    for (const r of specialSummary(state)) {
      const row = el('div', 'nmx-m' + (r.on ? '' : ' off')), head = el('div', 'nmx-head'), nm0 = t('map.special.' + r.kind);
      const sw = el('span', 'sw'); sw.style.background = r.kind === 'geode' ? '#a43cc8' : '#6e9086';
      const lab = el('div', 'nmx-open'); lab.style.cursor = 'default';
      const txt = el('div'); txt.appendChild(el('span', 'nmx-nm', nm0 + (r.count > 1 ? ' ×' + r.count : '')));
      const sub = r.kind === 'pipe'
        ? [t('nmx.pipe.chance'), zl.includes('volcanic') ? null : t('nmx.pipe.needZone'), r.inMine ? t('map.side.specialNow', { n: r.inMine }) : null].filter(Boolean).join(' · ')
        : GEN_VERSION >= 6
          ? [t(r.on ? 'nmx.geode.rate' : 'nmx.geode.rateOff', { c: r.count, x: fmt1(geodeRate(r.on ? r.next : 0)) }), (state.mine.genVersion | 0) >= 6 ? t('nmx.geode.now', { x: fmt1(geodeRate(r.inMine)) }) : null].filter(Boolean).join(' · ')
          : [t('map.side.specialNext', { n: r.next }), t('map.side.specialNow', { n: r.inMine })].join(' · ');
      txt.appendChild(el('div', 'note', sub)); lab.append(sw, txt);
      const tg = el('button', 'nmx-tg ' + (r.on ? 'on' : 'off'), t(r.on ? 'map.side.on' : 'map.side.off')); tg.type = 'button';
      tg.setAttribute('aria-pressed', String(r.on)); tg.setAttribute('aria-label', nm0 + ': ' + t(r.on ? 'map.side.on' : 'map.side.off'));
      tg.addEventListener('click', () => { toggleSpecial(state, r.kind); changed(); });
      head.append(lab, tg); row.appendChild(head); sec.appendChild(row);
    }
  }

  function ancientSection() {
    const held = ancientMapsHeld(state);
    if (held < 1) return null;
    const sec = el('div', 'nmx-m'), lab = el('label', 'nmx-sw'), inp = el('input'); inp.type = 'checkbox'; inp.checked = ancientOn(state); inp.id = 'nmx-ancient';
    inp.addEventListener('change', () => { setUseAncient(state, inp.checked); changed(); });
    lab.append(inp, el('span', '', t('nmx.ancient.title', { n: held, max: CHAMBER.MAX_HELD })));
    sec.append(lab, el('div', 'note', t('nmx.ancient.help')));
    return sec;
  }

  function render() {
    box.replaceChildren();
    box.appendChild(zoneSection());
    const rows = levelSummary(state);
    if (rows.length) { const sec = el('div'); for (const r of rows) sec.appendChild(mineralRow(r)); box.appendChild(sec); }
    const my = mythicSection(); if (my) box.appendChild(my);
    if (specials) { const sec = el('div'); specialRows(sec); if (sec.children.length) box.appendChild(sec); }
    const an = ancientSection(); if (an) box.appendChild(an);
    if ((state.mine.genVersion | 0) < 6 && state.map.claims.length) box.appendChild(el('div', 'note', t('nmx.old')));
  }
  render();
  return { el: box, refresh: render };
}

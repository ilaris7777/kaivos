// Start menu (aloitusvalikko): Jatka, Pelit, Uusi peli, Moninpeli (desktop, "Tulossa"), Asetukset; the slot list with rename / delete (8-s undo), export to a file and
// import from one (0.43, js/shared/saveFile.js), and the new-game form.
// DOM only; the slot storage is the injected manager (shared/slots.js). Keyboard: Enter / Space = Jatka, arrows move between buttons, Esc goes back.
// openStartMenu(root, ctx) -> Promise of { kind: 'play', id } | { kind: 'new', name, seed, mapVersion, mp? } | { kind: 'copyMp', from }
//   | { kind: 'join', code, name, password } (join over the internet by game code) | { kind: 'join' } (dev: a host in another tab of this browser).
// ctx.joinCode / ctx.joinName / ctx.joinError: open straight in the join form, prefilled (a ?mp=join&code=... link, or back after a failed join).
// ctx: { slots, desktop, notice, openSettings(onClose), defaultSeed() }. Moninpeli (desktop, M3): a multiplayer world is a slot of kind 'mp' hosted from this
// machine: a new one, or one from a copy of a single-player slot ("Pohjaksi yksinpelin tallennus"; the slot itself is untouched); "Liity peliin" opens a guest tab.
import { h } from '../shared/dom.js';
import { t } from '../shared/i18n.js';
import { MAX_SLOTS, UNDO_MS, NAME_MAX, defaultName, sanitizeName } from '../shared/slots.js';
import { hash32 } from '../shared/rng.js';
import { parseImport, exportText, exportFileName, IMPORT_MAX_CHARS } from '../shared/saveFile.js';
import { normalizeCode } from '../net/gameCode.js';
import { PASSWORD_MAX } from '../net/crypto.js';

export const QUOTA_WARN_CHARS = 2500000;   // the localStorage fallback holds about 5 million characters in all (UTF-16: the real limit is in bytes, so warn at half)
/** Used characters: the real localStorage content when the data lives there, else every slot twice (blob + .bak) plus the legacy keys. */
export const estimateChars = ({ total = 0, localChars = null, legacyChars = 0 } = {}) => (Number.isFinite(localChars) && localChars >= 0 ? localChars : 2 * total + legacyChars);

export function formatPlayTime(ms) {
  const min = Math.floor((ms || 0) / 60000);
  if (min >= 60) return t('menu.time.h', { h: Math.floor(min / 60), m: min % 60 });
  return min >= 1 ? t('menu.time.m', { m: min }) : t('menu.time.0');
}
const fmtMoney = (n) => Math.round(n || 0).toLocaleString('fi-FI');
const fmtDate = (ms) => { try { return new Intl.DateTimeFormat('fi-FI', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ms)); } catch (e) { return new Date(ms).toISOString(); } };
/** A typed seed: digits are the number itself, anything else is hashed text; empty = null (random). */
export function parseSeed(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^\d{1,10}$/.test(s) && Number(s) < 2 ** 32) return Number(s) >>> 0;
  let x = 0x811c9dc5; for (const ch of s) x = hash32(x, ch.codePointAt(0), 17);
  return x >>> 0;
}

/** K6: the map types a NEW game can pick: Saaristo (code 2, the default) and Manner (code 3). Code 1 (the classic map) only lives on in old slots. */
export const MAP_CHOICES = [
  { code: 2, label: 'menu.new.mapIslands', desc: 'menu.new.mapIslandsDesc' },
  { code: 3, label: 'menu.new.mapContinent', desc: 'menu.new.mapContinentDesc' },
];
export const DEFAULT_MAP_CODE = 2;
/** A form value -> the map code of a new game: 2 or 3, anything else the default (never 1). */
export const newMapCode = (v) => { const n = Number(v); return MAP_CHOICES.some((c) => c.code === n) ? n : DEFAULT_MAP_CODE; };

const SVGNS = 'http://www.w3.org/2000/svg';
function mapIcon(version) {                // 1 classic: mountains, 2 Saaristo: islands, 3 Manner: a green continent with a lake and a ridge
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32'); svg.setAttribute('width', '32'); svg.setAttribute('height', '32'); svg.setAttribute('class', 'mn-icon'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', t('menu.map.' + version));
  const add = (tag, attrs) => { const e = document.createElementNS(SVGNS, tag); for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]); svg.append(e); };
  if (version === 3) { add('rect', { x: 0, y: 0, width: 32, height: 32, rx: 6, fill: '#3d7fb5' }); add('path', { d: 'M3 12 L9 5 L19 6 L25 4 L30 11 L28 21 L22 28 L12 27 L5 22 Z', fill: '#7bbf6a' }); add('path', { d: 'M9 20 L14 12 L18 18 L21 14 L26 20 Z', fill: '#8a7a66' }); add('ellipse', { cx: 11, cy: 11, rx: 3, ry: 1.8, fill: '#3d7fb5' }); }
  else if (version === 2) { add('rect', { x: 0, y: 0, width: 32, height: 32, rx: 6, fill: '#3d7fb5' }); add('ellipse', { cx: 11, cy: 20, rx: 8, ry: 5, fill: '#7bbf6a' }); add('ellipse', { cx: 24, cy: 11, rx: 5, ry: 3.5, fill: '#e3cf8a' }); }
  else { add('rect', { x: 0, y: 0, width: 32, height: 32, rx: 6, fill: '#6ec6ff' }); add('polygon', { points: '0,28 10,10 17,20 22,13 32,28', fill: '#7a6a5c' }); add('polygon', { points: '10,10 7.5,14.5 12.5,14.5', fill: '#fff' }); }
  return svg;
}

export function openStartMenu(root, ctx) {
  const { slots } = ctx;
  return new Promise((resolve) => {
    let view = ctx.joinCode != null && ctx.desktop ? 'join' : 'main', modal = false, finished = false, warnQuota = 0, noticeText = ctx.notice || (ctx.joinCode != null && !ctx.desktop ? t('menu.mp.touch') : ''), infoText = '';
    const blocked = () => !!(ctx.legacyBlocked && ctx.legacyBlocked());   // the legacy copy failed: a new game stays off until it is resolved
    let data = { last: null, list: [] };
    const undoToasts = h('div', { class: 'mn-toasts', 'aria-live': 'polite' });
    const box = h('div', { class: 'panel mn-panel' });
    const wrap = h('div', { class: 'mn-wrap', role: 'region', 'aria-label': t('menu.title') }, box, undoToasts);

    const finish = (choice) => { if (finished) return; finished = true; document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(choice); };
    const lastMeta = () => data.list.find((m) => m.id === data.last) || data.list[0] || null;
    const play = (id) => finish({ kind: 'play', id });
    const focusFirst = (sel) => { const el = box.querySelector(sel || 'button:not([disabled])'); if (el) el.focus({ preventScroll: true }); };
    async function refresh() {
      try { data = await slots.listSlots(); const used = estimateChars({ total: await slots.totalBytes(), ...(ctx.usage ? await ctx.usage() : {}) }); warnQuota = used > QUOTA_WARN_CHARS ? used : 0; }
      catch (e) { console.error(e); noticeText = t('menu.err.storage', { msg: e && e.message ? e.message : String(e) }); }
    }
    const setView = async (v, focusSel) => { view = v; infoText = ''; await refresh(); render(); focusFirst(focusSel); };

    function notices() {
      return [noticeText ? h('p', { class: 'mn-warn', role: 'alert', text: noticeText }) : null,
        infoText ? h('p', { class: 'mn-info', role: 'status', text: infoText }) : null,
        warnQuota ? h('p', { class: 'mn-warn', role: 'status', text: t('menu.warn.quota', { n: Math.round(warnQuota / 1000) }) }) : null];
    }

    async function retryLegacy() {
      const r = ctx.retryLegacy ? await ctx.retryLegacy() : { notice: '' };
      noticeText = (r && r.notice) || ''; await refresh(); render(); focusFirst();
    }
    // ---- export / import (a backup file): export downloads the stored blob of a slot; import reads a file into a NEW slot (validated + migrated on a copy first)
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-hidden': 'true', tabindex: '-1', 'data-act': 'import-file' });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0]; fileIn.value = '';
      if (!f || blocked()) return;
      noticeText = ''; infoText = '';
      let r;
      if (f.size > IMPORT_MAX_CHARS * 2) r = { ok: false, reason: 'size' };
      else { try { r = parseImport(await f.text()); } catch (e) { r = { ok: false, reason: 'json' }; } }
      if (r.ok) {
        try { const meta = await slots.importSlot(r); infoText = t('menu.import.done', { name: meta.name }); await refresh(); view = 'games'; render(); focusFirst('[data-id="' + meta.id + '"] [data-act="play"]'); return; }
        catch (e) { console.error(e); noticeText = e && e.message === 'full' ? t('menu.import.full') : /quota/i.test(String(e && (e.name + e.message))) ? t('menu.warn.quotaErr') : t('menu.import.err.write'); }
      } else noticeText = t('menu.import.err.' + r.reason);
      await refresh(); render(); focusFirst('[data-act="import"]');
    });
    const pickImport = () => { if (!blocked()) fileIn.click(); };   // like a new game: no new slots while the legacy copy is unresolved
    async function doExport(m) {
      noticeText = ''; infoText = '';
      try {
        const raw = await slots.readRaw(m.id);
        if (!raw) throw new Error('missing');
        const blob = new Blob([exportText(raw, m.name)], { type: 'application/json' }), url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: exportFileName(m.name), hidden: true });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        infoText = t('menu.export.done', { name: m.name });
      } catch (e) { console.error(e); noticeText = t('menu.export.err'); }
      render(); focusFirst('[data-id="' + m.id + '"] [data-act="export"]');
    }
    const importBtn = (cls) => h('button', { class: 'btn ' + cls, type: 'button', 'data-act': 'import', title: t('menu.import.tip'), text: t('menu.import'), disabled: blocked(), onclick: pickImport });

    // ---- main
    function renderMain() {
      const m = lastMeta(), nav = [];
      const openSettings = () => { modal = true; ctx.openSettings(() => { modal = false; focusFirst('[data-act="settings"]'); }); };
      const bad = blocked();
      return [
        h('h1', { class: 'mn-title', text: t('menu.title') }),
        ...notices(),
        bad ? h('button', { class: 'btn pink mn-big', type: 'button', 'data-act': 'retry-legacy', text: t('menu.retryLegacy'), onclick: retryLegacy }) : null,
        m ? h('button', { class: 'btn pink mn-big', type: 'button', 'data-act': 'continue', onclick: () => play(m.id) },
          h('span', { class: 'mn-big-t', text: t('menu.continue') + (m.kind === 'mp' ? ' · ' + t('menu.mp.badge') : '') }),
          h('span', { class: 'mn-big-s', text: t('menu.continueInfo', { name: m.name, map: t('menu.map.' + m.mapVersion), time: formatPlayTime(m.playMs), money: fmtMoney(m.money) + ' $' }) }))
          : h('p', { class: 'mn-first', text: t('menu.first') }),
        h('div', { class: 'mn-grid' },
          h('button', { class: 'btn mn-big' + (m ? '' : ' pink'), type: 'button', 'data-act': 'new', text: t('menu.new'), disabled: bad, onclick: () => setView('new', '#mn-name') }),
          h('button', { class: 'btn mn-big', type: 'button', 'data-act': 'games', text: t('menu.gamesN', { n: data.list.length }), disabled: data.list.length === 0, onclick: () => setView('games') }),
          ctx.desktop ? h('button', { class: 'btn mn-big', type: 'button', 'data-act': 'multi', text: t('menu.multi'), onclick: () => setView('multi') })
            : h('button', { class: 'btn mn-big', type: 'button', 'data-act': 'multi', text: t('menu.multi'), disabled: true, title: t('menu.mp.touch'), 'aria-describedby': 'mn-mp-touch' }),
          h('button', { class: 'btn mn-big', type: 'button', 'data-act': 'settings', text: t('menu.settings'), onclick: openSettings }),
          ...nav),
        ctx.desktop || noticeText === t('menu.mp.touch') ? null : h('p', { class: 'note', id: 'mn-mp-touch', text: t('menu.mp.touch') }),
        h('div', { class: 'mn-row mn-tools' }, importBtn('small')),
        m ? h('p', { class: 'note mn-hint', text: t('menu.hint') }) : null,
      ];
    }

    // ---- slot list
    function card(m) {
      const nameBox = h('div', { class: 'mn-name' });
      const showName = () => nameBox.replaceChildren(...[h('h3', { text: m.name }), m.kind === 'mp' ? h('span', { class: 'mn-badge mn-mp', title: t('menu.mp.badgeTip'), text: t('menu.mp.badge') }) : null, m.id === data.last ? h('span', { class: 'mn-badge', text: t('menu.card.last.badge') }) : null].filter(Boolean));
      showName();
      const renameBtn = h('button', { class: 'btn small', type: 'button', text: t('menu.rename'), 'data-act': 'rename' });
      renameBtn.onclick = () => {
        const input = h('input', { class: 'mn-input', type: 'text', maxlength: String(NAME_MAX), value: m.name, 'aria-label': t('menu.new.name') });
        input.value = m.name;
        const save = async () => { const n = sanitizeName(input.value); if (n && n !== m.name) { await slots.renameSlot(m.id, n); m.name = n; } cancel(); };
        const cancel = () => { showName(); renameBtn.hidden = false; saveBtn.remove(); renameBtn.focus(); };
        const saveBtn = h('button', { class: 'btn small pink', type: 'button', text: t('menu.renameSave'), onclick: save });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } });
        nameBox.replaceChildren(input); renameBtn.hidden = true; renameBtn.after(saveBtn); input.focus(); input.select();
      };
      return h('li', { class: 'mn-card', 'data-id': m.id },
        mapIcon(m.mapVersion),
        h('div', { class: 'mn-card-body' },
          nameBox,
          h('p', { class: 'mn-meta' }, [t('menu.map.' + m.mapVersion), t('menu.card.time', { t: formatPlayTime(m.playMs) }), t('menu.card.money', { n: fmtMoney(m.money) }), t('menu.card.depth', { n: m.depthM })].join(' · ')),
          h('p', { class: 'mn-meta muted' }, [t('menu.card.last', { d: fmtDate(m.updated) }), t('menu.card.seed', { n: m.seed }), m.bytes ? t('menu.card.size', { n: Math.max(1, Math.round(m.bytes / 1000)) }) : null].filter(Boolean).join(' · ')),
          h('div', { class: 'mn-actions' },
            h('button', { class: 'btn small pink', type: 'button', text: m.kind === 'mp' ? t('menu.mp.host') : t('menu.play'), 'data-act': 'play', onclick: () => play(m.id) }),
            renameBtn,
            h('button', { class: 'btn small', type: 'button', text: t('menu.export'), title: t('menu.export.tip'), 'data-act': 'export', onclick: () => doExport(m) }),
            h('button', { class: 'btn small', type: 'button', text: t('menu.delete'), 'data-act': 'delete', onclick: () => askDelete(m) }))));
    }
    function renderGames() {
      return [
        h('div', { class: 'overlay-head' }, h('h2', { text: t('menu.games') }), h('div', { class: 'mn-row' }, importBtn(''), h('button', { class: 'btn', type: 'button', text: t('menu.back'), 'data-act': 'back', onclick: () => setView('main') }))),
        ...notices(),
        data.list.length ? h('ul', { class: 'mn-cards' }, data.list.map(card)) : h('p', { class: 'muted', text: t('menu.noGames') }),
      ];
    }

    // ---- delete: confirmation dialog, then the 8-s undo toast; the keys go only when the toast ends
    function askDelete(m) {
      modal = true;
      const prevFocus = document.activeElement;
      const cancel = h('button', { class: 'btn', type: 'button', text: t('menu.cancel'), 'data-act': 'cancel' });
      const ok = h('button', { class: 'btn mn-danger', type: 'button', text: t('menu.delete'), 'data-act': 'confirm-delete' });
      const dlg = h('div', { class: 'mn-dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'mn-dlg-t' },
        h('div', { class: 'panel mn-dialog-box' }, h('p', { id: 'mn-dlg-t', text: t('menu.del.text', { name: m.name }) }), h('div', { class: 'mn-actions' }, ok, cancel)));
      const close = () => { modal = false; dlg.remove(); if (prevFocus && prevFocus.isConnected) prevFocus.focus(); };
      dlg.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
        else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); }
      });
      cancel.onclick = close;
      ok.onclick = async () => { close(); await doDelete(m); };
      wrap.append(dlg); cancel.focus();      // the default is the safe one
    }
    async function doDelete(m) {
      const handle = slots.deleteSlot(m.id, UNDO_MS);
      const undo = h('button', { class: 'btn small pink', type: 'button', text: t('menu.undo'), 'data-act': 'undo' });
      const toast = h('div', { class: 'mn-toast', role: 'status' }, h('span', { text: t('menu.del.toast', { name: m.name }) }), undo);
      undoToasts.append(toast);
      undo.onclick = async () => { handle.undo(); toast.remove(); await refresh(); render(); focusFirst('[data-id="' + m.id + '"] [data-act="play"]'); };
      handle.done.then(async (deleted) => { toast.remove(); if (deleted && !finished) { await refresh(); if (view === 'games' && data.list.length === 0) view = 'main'; render(); } });
      await refresh(); if (view === 'games' && data.list.length === 0) view = 'main';
      render(); focusFirst(view === 'main' ? '[data-act="new"]' : null);
    }

    // ---- multiplayer (M3): worlds hosted from this machine, a new world (fresh or from a copy of a single-player slot), join a host's game
    function renderMulti() {
      const worlds = data.list.filter((m) => m.kind === 'mp'), solo = data.list.filter((m) => m.kind !== 'mp'), full = data.list.length >= MAX_SLOTS, bad = blocked();
      const copyRow = (m) => h('li', { class: 'mn-copy', 'data-id': m.id }, mapIcon(m.mapVersion),
        h('div', { class: 'mn-card-body' }, h('h3', { text: m.name }), h('p', { class: 'mn-meta' }, [t('menu.card.time', { t: formatPlayTime(m.playMs) }), t('menu.card.money', { n: fmtMoney(m.money) }), t('menu.card.depth', { n: m.depthM })].join(' · '))),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'copy-mp', text: t('menu.mp.copy'), disabled: full || bad, title: t('menu.mp.copyTip'), onclick: () => finish({ kind: 'copyMp', from: m.id }) }));
      return [
        h('div', { class: 'overlay-head' }, h('h2', { text: t('menu.mp.title') }), h('button', { class: 'btn', type: 'button', text: t('menu.back'), 'data-act': 'back', onclick: () => setView('main') })),
        ...notices(),
        h('p', { class: 'note', text: t('menu.mp.intro') }),
        h('div', { class: 'mn-grid' },
          h('button', { class: 'btn pink mn-big', type: 'button', 'data-act': 'new-mp', text: t('menu.mp.new'), disabled: full || bad, onclick: () => setView('newmp', '#mn-name') }),
          h('button', { class: 'btn mn-big', type: 'button', 'data-act': 'join', text: t('menu.mp.join'), title: t('menu.mp.joinTip'), onclick: () => setView('join', '#mn-code') })),
        full ? h('p', { class: 'mn-warn', role: 'alert', text: t('menu.new.full') }) : null,
        h('h3', { text: t('menu.mp.worlds') }),
        worlds.length ? h('ul', { class: 'mn-cards' }, worlds.map(card)) : h('p', { class: 'muted', text: t('menu.mp.noWorlds') }),
        h('h3', { text: t('menu.mp.fromSolo') }),
        h('p', { class: 'note', text: t('menu.mp.fromSoloNote') }),
        solo.length ? h('ul', { class: 'mn-cards' }, solo.map(copyRow)) : h('p', { class: 'muted', text: t('menu.mp.noSolo') }),
      ];
    }

    // ---- new game
    function renderNew() {
      const mp = view === 'newmp';
      const full = data.list.length >= MAX_SLOTS;
      const name = h('input', { id: 'mn-name', class: 'mn-input', type: 'text', maxlength: String(NAME_MAX), 'aria-label': t('menu.new.name') });
      name.value = defaultName(data.list);
      const seed = h('input', { id: 'mn-seed', class: 'mn-input', type: 'text', maxlength: '32', placeholder: t('menu.new.seedPlaceholder'), 'aria-label': t('menu.new.seed'), inputmode: 'text', autocomplete: 'off' });
      const roll = h('button', { class: 'btn small', type: 'button', text: t('menu.new.seedRoll'), onclick: () => { seed.value = String(ctx.defaultSeed()); seed.focus(); } });
      const start = h('button', { class: 'btn pink', type: 'submit', text: t('menu.new.start'), disabled: full, 'data-act': 'start' });
      const form = h('form', { class: 'mn-form', onsubmit: (e) => {
        e.preventDefault(); if (full) return;
        const typed = parseSeed(seed.value);
        const picked = form.querySelector('input[name="map"]:checked');
        finish({ kind: 'new', name: sanitizeName(name.value) || defaultName(data.list), seed: typed === null ? ctx.defaultSeed() : typed, mapVersion: newMapCode(picked && picked.value), ...(mp ? { mp: true } : {}) });
      } },
        h('label', { for: 'mn-name', text: t('menu.new.name') }), name,
        h('fieldset', { class: 'mn-fs' }, h('legend', { text: t('menu.new.map') }),
          ...MAP_CHOICES.map((c) => h('label', { class: 'mn-opt', 'data-map': String(c.code) }, h('input', { type: 'radio', name: 'map', value: String(c.code), checked: c.code === DEFAULT_MAP_CODE }),
            mapIcon(c.code), h('span', { class: 'mn-opt-t' }, h('b', { text: t(c.label) }), h('small', { text: t(c.desc) }))))),
        h('label', { for: 'mn-seed', text: t('menu.new.seed') }), h('div', { class: 'mn-row' }, seed, roll),
        h('p', { class: 'note', text: t('menu.new.seedNote') }),
        full ? h('p', { class: 'mn-warn', role: 'alert', text: t('menu.new.full') }) : null,
        h('div', { class: 'mn-actions' }, start, h('button', { class: 'btn', type: 'button', text: t('menu.back'), 'data-act': 'back', onclick: () => setView(mp ? 'multi' : 'main') })));
      return [h('div', { class: 'overlay-head' }, h('h2', { text: t(mp ? 'menu.mp.newTitle' : 'menu.new.title') })), ...notices(), mp ? h('p', { class: 'note', text: t('menu.mp.newNote') }) : null, form];
    }

    // ---- join a game over the internet: game code (prefilled from a link), name, password if the host set one
    function renderJoin() {
      const code = h('input', { id: 'mn-code', class: 'mn-input mn-code', type: 'text', maxlength: '9', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', placeholder: t('net.join.codePh'), 'aria-label': t('net.join.code') });
      code.value = ctx.joinCode || '';
      const name = h('input', { id: 'mn-jname', class: 'mn-input', type: 'text', maxlength: '16', autocomplete: 'nickname', 'aria-label': t('net.join.name') });
      name.value = ctx.joinName || '';
      const pw = h('input', { id: 'mn-jpw', class: 'mn-input', type: 'password', maxlength: String(PASSWORD_MAX), autocomplete: 'current-password', 'aria-label': t('net.join.password') });
      const err = h('p', { class: 'mn-warn', role: 'alert', hidden: !ctx.joinError, text: ctx.joinError || '' });
      const form = h('form', { class: 'mn-form', onsubmit: (e) => {
        e.preventDefault();
        const c = normalizeCode(code.value), nm = name.value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
        if (!c) { err.textContent = t('net.join.badCode'); err.hidden = false; code.focus(); return; }
        if (!nm) { err.textContent = t('net.join.badName'); err.hidden = false; name.focus(); return; }
        finish({ kind: 'join', code: c, name: nm, password: pw.value });
      } },
        h('label', { for: 'mn-code', text: t('net.join.code') }), code,
        h('label', { for: 'mn-jname', text: t('net.join.name') }), name,
        h('label', { for: 'mn-jpw', text: t('net.join.password') }), pw,
        err,
        h('div', { class: 'mn-actions' }, h('button', { class: 'btn pink', type: 'submit', 'data-act': 'join-go', text: t('net.join.go') }),
          h('button', { class: 'btn', type: 'button', text: t('menu.back'), 'data-act': 'back', onclick: () => { ctx.joinError = ''; setView('multi'); } })),
        h('p', { class: 'note', text: t('net.join.note') }),
        h('p', { class: 'note', text: t('net.join.privacy') }),
        h('p', { class: 'note', text: t('net.on.nat') }),
        h('div', { class: 'mn-row' }, h('button', { class: 'btn small', type: 'button', 'data-act': 'join-dev', text: t('net.join.dev'), title: t('net.join.devTip'), onclick: () => finish({ kind: 'join' }) })));
      return [h('div', { class: 'overlay-head' }, h('h2', { text: t('net.join.title') })), ...notices(), form];
    }

    function render() { box.replaceChildren(...(view === 'games' ? renderGames() : view === 'new' || view === 'newmp' ? renderNew() : view === 'multi' ? renderMulti() : view === 'join' ? renderJoin() : renderMain()).filter(Boolean)); }

    function onKey(e) {
      if (modal || finished) return;
      const tgt = e.target, tag = tgt && tgt.tagName;
      if (e.key === 'Escape') { if (view !== 'main') { e.preventDefault(); e.stopPropagation(); setView(view === 'newmp' || view === 'join' ? 'multi' : 'main'); } return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const btns = [...box.querySelectorAll('button:not([disabled]):not([hidden])')]; if (!btns.length) return;
        const i = btns.indexOf(document.activeElement), d = e.key === 'ArrowDown' ? 1 : -1;
        e.preventDefault(); btns[(i + d + btns.length) % btns.length].focus(); return;
      }
      if (view === 'main' && (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') && tag !== 'BUTTON' && tag !== 'INPUT') {   // a focused button keeps its own Enter / Space
        const m = lastMeta(); e.preventDefault();
        if (m) play(m.id); else if (!blocked()) setView('new', '#mn-name');
      }
    }
    document.addEventListener('keydown', onKey, true);
    wrap.append(fileIn);
    root.replaceChildren(wrap);
    (async () => { await refresh(); render(); focusFirst(view === 'join' ? (ctx.joinCode ? (ctx.joinName ? '#mn-jpw' : '#mn-jname') : '#mn-code') : null); })();
  });
}

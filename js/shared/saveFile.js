// Save file export / import (start menu, 0.43): a slot written out as a JSON file (a backup the player keeps) and read back in as a NEW slot.
// Pure (no DOM): the menu does the download / file picking. The file holds the stored save blob untouched, so importing it is exactly like loading the slot:
// the blob goes into the new slot as it was, and the normal load migrates it. parseImport runs the same migration once on a copy, so a file that would not load
// is refused at the door instead of producing a slot that cannot be opened.
import { SAVE_VERSION } from './state.js';
import { migrate } from './migrate.js';
import { sanitizeName } from './slots.js';

export const EXPORT_KIND = 'kaivos-ja-kartta-save';
export const EXPORT_FORMAT = 1;
export const IMPORT_MAX_CHARS = 30000000;            // far above any real save (a deep, well-dug mine is a few MB); a bigger file is not ours

/** The file text for one slot: { kind, format, exported, name, save } where save is the stored blob ({ v, state, mineDelta }) as an object. */
export function exportText(raw, name, now = Date.now()) {
  const save = JSON.parse(raw);
  return JSON.stringify({ kind: EXPORT_KIND, format: EXPORT_FORMAT, exported: new Date(now).toISOString(), name: sanitizeName(name) || 'Peli', save });
}

/** A safe file name: kaivos-<name>-<yyyy-mm-dd>.json (ASCII letters / digits / dashes only, ä -> a, ö -> o). */
export function exportFileName(name, now = Date.now()) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'peli';
  const d = new Date(now), p = (n) => String(n).padStart(2, '0');
  return 'kaivos-' + base + '-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
}

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The mine delta of a blob: null / missing is fine (a fresh mine); otherwise { chunks: { key: base64 } } with an optional array of live charges. */
function deltaOk(d) {
  if (d === undefined || d === null) return true;
  if (!isObj(d) || (d.chunks !== undefined && !isObj(d.chunks))) return false;
  for (const v of Object.values(d.chunks || {})) if (typeof v !== 'string' || !B64.test(v)) return false;
  return true;
}

/**
 * Read an imported file. text: the file's content. Accepts our export file and a bare save blob ({ v, state, mineDelta }).
 * -> { ok: true, raw (the blob to store), name, state (migrated copy, for the slot card) } | { ok: false, reason }
 * reasons: 'empty' | 'size' | 'json' | 'kind' (not a save of this game) | 'newer' (made by a newer version) | 'broken' (the save does not load).
 */
export function parseImport(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'empty' };
  if (text.length > IMPORT_MAX_CHARS) return { ok: false, reason: 'size' };
  let j; try { j = JSON.parse(text); } catch (e) { return { ok: false, reason: 'json' }; }
  if (!isObj(j)) return { ok: false, reason: 'kind' };
  let blob = j, name = '';
  if (j.kind !== undefined || j.save !== undefined) {               // our export file
    if (j.kind !== EXPORT_KIND || !isObj(j.save)) return { ok: false, reason: 'kind' };
    if (Number.isFinite(j.format) && j.format > EXPORT_FORMAT) return { ok: false, reason: 'newer' };
    blob = j.save; name = sanitizeName(j.name);
  }
  if (!isObj(blob.state) || !Number.isInteger(blob.v) || blob.v < 1) return { ok: false, reason: 'kind' };
  if (blob.v > SAVE_VERSION) return { ok: false, reason: 'newer' };
  const st = blob.state;
  if (!Number.isFinite(st.seed) || !isObj(st.player) || !isObj(st.map) || !isObj(st.mine)) return { ok: false, reason: 'kind' };
  if (!deltaOk(blob.mineDelta)) return { ok: false, reason: 'broken' };
  const raw = JSON.stringify(blob);
  let state;
  try { state = migrate(JSON.parse(raw)); } catch (e) { return { ok: false, reason: 'broken' }; }   // on a copy: the stored blob stays exactly as it came
  if (!isObj(state) || !Number.isFinite(state.seed)) return { ok: false, reason: 'broken' };
  return { ok: true, raw, name: name || sanitizeName(st.name) || '', state };
}

// Sound settings: Äänet (on / off), Äänenvoimakkuus (0..1) and Poran ääni (drill hum on / off). Remembered in the UI memory
// (localStorage, best effort, not part of the save). Listeners are told after every change.
import { uiGet, uiSet } from '../uiMemory.js';

export const AUDIO_DEFAULTS = { on: true, vol: 0.6, drill: true };
const KEY = (k) => 'audio.' + k;
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : AUDIO_DEFAULTS.vol);

/** Read the three settings through `get(key, default)`; bad stored values fall back to the defaults. */
export function loadAudioSettings(get = uiGet) {
  const on = get(KEY('on'), AUDIO_DEFAULTS.on), vol = get(KEY('vol'), AUDIO_DEFAULTS.vol), drill = get(KEY('drill'), AUDIO_DEFAULTS.drill);
  return { on: typeof on === 'boolean' ? on : AUDIO_DEFAULTS.on, vol: clamp01(Number(vol)), drill: typeof drill === 'boolean' ? drill : AUDIO_DEFAULTS.drill };
}

export function createAudioSettings(get = uiGet, set = uiSet) {
  let cur = loadAudioSettings(get);
  const subs = new Set();
  return {
    get() { return { ...cur }; },
    set(key, v) {
      if (!(key in AUDIO_DEFAULTS)) return;
      const val = key === 'vol' ? clamp01(Number(v)) : !!v;
      if (cur[key] === val) return;
      cur = { ...cur, [key]: val }; set(KEY(key), val);
      for (const f of [...subs]) { try { f(cur); } catch (e) { console.error(e); } }
    },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
  };
}
export const audioSettings = createAudioSettings();

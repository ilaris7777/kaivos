// Connects the game to the sound engine: bus events -> sounds, the per-frame player observer (steps, landing, ladder, hook, hold-tool hum),
// user-gesture unlock and page visibility. No simulation code is touched; every handler is wrapped so a sound can never break the game.
import { bus, remoteActor } from '../bus.js';
import { MATERIALS } from '../../mine/data/materials.js';
import { sfx } from './sfx.js';
import { createObserver } from './observe.js';

const RARITY_BLIP = { Common: 600, Uncommon: 700, Rare: 830, Epic: 990, Legendary: 1180 };
const safe = (fn) => (e) => { try { fn(e); } catch (err) { /* sounds never break the game */ } };
const HOLD = (tool) => tool === 'drill' || tool === 'jackhammer';

/** The sound for a dug cell (tool-dependent), or null. */
export function digSound(tool, mat) {
  if (tool === 'shovel') return 'shovel';
  if (tool === 'axe' || mat === 'wood') return 'wood';
  const m = MATERIALS[mat]; if (!m) return 'pickStone';
  return m.cls === 'soil' ? 'pickSoil' : m.cls === 'ore' ? 'pickOre' : m.cls === 'gem' ? 'pickGem' : 'pickStone';
}
/** Pickup blip options for a material, or null for none (soil / plain stone are silent: the dig sound covers them). */
export function pickupBlip(mat, tool) {
  const m = MATERIALS[mat]; if (!m || m.cls === 'soil' || m.cls === 'stone' || m.cls === 'base') return null;
  if (HOLD(tool) && (m.rarity === 'Common' || m.rarity === 'Uncommon')) return null;    // a drill batches pickups every 0.25 s: only the good finds ping
  if (m.rarity === 'Legendary') return { id: 'chime', base: 880 };
  return { id: 'blip', f: RARITY_BLIP[m.rarity] || 660, sparkle: m.rarity === 'Epic', gain: m.rarity === 'Common' ? 0.7 : 1 };
}
/** Minimum seconds between two pickup sounds of the same material: a pickaxe on an ore vein reports every hit and a drill every 0.25 s,
 *  so without this a long dig would ping 2..4 times a second. The first find always sounds. */
export const BLIP_GAP = { pick: 1.2, hold: 1.5, chime: 3 };
export function createBlipGate() {
  const last = new Map();
  return (mat, id, hold, nowS) => {
    const gap = id === 'chime' ? BLIP_GAP.chime : hold ? BLIP_GAP.hold : BLIP_GAP.pick, t = last.get(mat);
    if (t !== undefined && nowS - t < gap && nowS >= t) return false;
    last.set(mat, nowS); return true;
  };
}
/** Explosion volume by distance (cells) from the player: full when close, never silent. */
export const blastGain = (d) => Math.max(0.2, Math.min(1, 1.15 - d / 45));

export function initAudio({ getMine = () => null, getState = () => null } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const obs = createObserver();
  window.__sfx = sfx;                       // debug / smoke tests: counters in sfx.stats
  let tool = null;
  const P = (id, o) => sfx.play(id, o);
  const unlock = () => sfx.unlock();
  // pointerdown (mouse) / keydown / pointerup / touchend / click are the events that grant user activation; touchstart alone does not
  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click']) window.addEventListener(ev, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', safe(() => sfx.setHidden(document.hidden)));
  if (document.hidden) sfx.setHidden(true);
  let uiSeq = 0;               // bumped by every 'sfx' emit: a button whose own handler plays a sound (buy, sell, claim...) gets no extra click
  document.addEventListener('click', safe((e) => { const b = e.target && e.target.closest && e.target.closest('button'); if (b && !b.disabled && !b.hasAttribute('data-nosfx')) { const s0 = uiSeq; setTimeout(safe(() => { if (uiSeq === s0) P('click'); }), 0); } }), true);
  const gate = createBlipGate(), nowS = () => performance.now() / 1000;

  const offs = [
    bus.on('dig', safe((e) => { if (e.hold || e.wedge) return; P(digSound(tool, e.mat)); })),
    bus.on('wedge', safe((e) => P(e.phase === 'split' ? 'wedgeSplit' : 'wedgeTap', e))),
    bus.on('bounce', safe((e) => { if (!e.hold) P('bounce'); })),
    bus.on('pickup', safe((e) => { if (remoteActor()) return; const b = pickupBlip(e.mat, tool); if (b && gate(e.mat, b.id, HOLD(tool), nowS())) P(b.id, b); })),
    bus.on('lode', safe(() => P('chime', { base: 740 }))),
    bus.on('treasure', safe(() => { P('chime', { base: 988 }); P('sell'); })),
    bus.on('gear', safe(() => P('upgrade'))),
    bus.on('charge', safe(() => P('charge'))),
    bus.on('fuse', safe(() => P('fuse'))),
    bus.on('scan', safe(() => P('scan'))),
    bus.on('blast', safe((e) => { const m = getMine(), p = m && m.player; P('boom', { gain: blastGain(p ? Math.hypot(e.x - p.x, e.y - (p.y - 5)) : 0) }); })),
    bus.on('built', safe((e) => { if (!e.removed) P('build'); })),
    bus.on('toast', safe((e) => { if (e && e.key === 'mine.backpackFull' && !remoteActor()) P('full'); })),
    bus.on('sfx', safe((e) => { uiSeq++; if (e && e.id) P(e.id, e); })),
  ];
  return {
    /** once per rendered frame: `active` = the mine is being played right now (no menu / map / rebuild). */
    frame(dt, active) {
      try {
        const mine = getMine(), st = getState();
        tool = st && st.player ? st.player.hotbar[st.player.sel] : null;
        const r = obs.step(mine && mine.player, tool, dt, !!(active && mine));
        for (const c of r.cues) P(c.id, c);
        sfx.setLoop(r.loop);
      } catch (e) { /* ignore */ }
    },
    destroy() { for (const o of offs) o(); },
  };
}

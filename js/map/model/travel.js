import { hexOf, pathOf, passableOf, islandHexesOf } from './mapApi.js';
import { key, within, neighbors } from './hex.js';
import { VIEW_RADIUS } from '../data/discoveries.js';
import { RELICS } from '../data/relics.js';
import { onPlayerStep, wandererAt, wandererInView } from './wanderer.js';

/** A* over passable hexes (the map's own pathfinder when it has one, see mapApi.js). `w` = the state (a bare seed = the classic map). */
export function path(w, from, to) { return pathOf(w, from, to); }

export function isExplored(state, q, r) { return state.map.explored.includes(key(q, r)); }

/** Reveal hexes within radius around (q,r). Mutates state.map.explored. */
export function reveal(state, q, r, radius = VIEW_RADIUS) {
  const set = new Set(state.map.explored);
  for (const h of within(q, r, radius)) set.add(key(h.q, h.r));
  state.map.explored = [...set];
}

/** Reveal a whole island (a tower on island maps): its hexes and the ring of sea around them. */
function revealIsland(state, hexes) {
  if (!hexes.length) return;                               // continents: nothing to add, explored stays the very same array
  const set = new Set(state.map.explored);
  for (const h of hexes) { set.add(key(h.q, h.r)); for (const n of neighbors(h.q, h.r)) set.add(key(n.q, n.r)); }
  state.map.explored = [...set];
}

/** Move onto one adjacent hex: spends 1 step, reveals fog, returns events or null if no steps / impassable. */
export function stepTo(state, hex) {
  if (state.player.steps < 1) return null;
  const h = hexOf(state, hex.q, hex.r);
  if (!passableOf(state, hex.q, hex.r)) return null;      // (not h.passable: a built bridge makes sea hexes walkable on island maps, K5)
  state.player.steps -= 1;
  state.map.pos = { q: hex.q, r: hex.r };
  reveal(state, hex.q, hex.r);
  const vk = key(hex.q, hex.r), vis = state.map.visited || (state.map.visited = []);
  if (!vis.includes(vk)) vis.push(vk);           // hexes actually walked on (drawn as footprints)
  const events = [];
  // the travelling merchant: a step that meets him (same hex) is a meeting, never a counted step (the meeting event comes first).
  // Steps taken while he is within view do not count either, so he waits while you walk up to him.
  const w = state.wanderer;
  if (w && wandererAt(state, hex.q, hex.r)) events.push({ type: 'wanderer', q: hex.q, r: hex.r });
  const d = h.disc;
  const k = key(hex.q, hex.r);
  if (d && d.type === 'deposit') {
    if (!state.map.claims.some((c) => c.q === hex.q && c.r === hex.r)) events.push({ type: 'deposit', q: hex.q, r: hex.r, mat: d.mat, w: d.w });
  } else if (d && d.type === 'drill') {
    if (!(state.map.drills || []).includes(k)) events.push({ type: 'drill', q: hex.q, r: hex.r });
  } else if (d && d.type === 'biome') {
    if (!(state.map.biomes || []).includes(d.biome)) events.push({ type: 'biome', q: hex.q, r: hex.r, biome: d.biome });
  } else if (d && d.type === 'special') {
    if (!(state.map.special || []).some((c) => c.q === hex.q && c.r === hex.r)) events.push({ type: 'special', q: hex.q, r: hex.r, kind: d.kind });
  } else if (d && d.type === 'ancientMap') {
    if (!state.map.used.includes(k)) events.push({ type: 'ancientMap', q: hex.q, r: hex.r });
  } else if (d && d.type === 'cache') {
    if (!(state.map.caches || []).some((c) => c.q === hex.q && c.r === hex.r)) events.push({ type: 'cache', q: hex.q, r: hex.r, kind: d.kind });
  } else if (d && d.type === 'workshop') {           // Mestaripaja (chunk 10): stepping on it claims it (the map view's popup), once per hex
    if (!(state.map.workshops || []).some((c) => c.q === hex.q && c.r === hex.r)) events.push({ type: 'workshop', q: hex.q, r: hex.r });
  } else if (d && d.type === 'mineralCache') {       // Mineraalikätkö (chunk 11b): never taken by stepping on it; the card's "Avaa kätkö" opens the loadout (one visit)
    if (!(state.map.hoards || {})[k]) events.push({ type: 'mineralCache', q: hex.q, r: hex.r });
  } else if (d && d.type === 'abandoned') {          // never taken by stepping on it: the card offers the way down (one visit per hex, model/level.js)
    if (!(state.map.abandoned || {})[k]) events.push({ type: 'abandoned', q: hex.q, r: hex.r });
  } else if (d && !state.map.used.includes(k)) {
    if (d.type === 'tower') {
      state.map.used.push(k);
      reveal(state, hex.q, hex.r, d.radius);
      revealIsland(state, islandHexesOf(state, hex.q, hex.r));   // island maps: a tower shows its whole island (nothing on a continent)
      events.push({ type: 'tower', q: hex.q, r: hex.r, radius: d.radius });
    } else if (d.type === 'relic') {
      state.map.used.push(k);
      // each relic only once: if the hex's relic is owned, give the next unowned one
      const owned = state.player.relics;
      const start = Math.max(0, RELICS.findIndex((x) => x.id === d.id));
      for (let i = 0; i < RELICS.length; i++) {
        const id = RELICS[(start + i) % RELICS.length].id;
        if (!owned.includes(id)) { owned.push(id); events.push({ type: 'relic', q: hex.q, r: hex.r, id }); break; }
      }
    }
  }
  if (w && !wandererAt(state, hex.q, hex.r) && !wandererInView(state, hex) && onPlayerStep(state)) events.push({ type: 'wandererMoved' });
  return events;
}

/** Walk along a path, 1 step per hex; stops when steps run out. Returns events array with `.moved` (hexes entered) and `.stopped`. */
export function travel(state, hexes) {
  const events = [];
  events.moved = [];
  events.stopped = false;
  for (const hx of hexes) {
    const ev = stepTo(state, hx);
    if (!ev) { events.stopped = true; break; }
    events.moved.push(hx);
    events.push(...ev);
  }
  return events;
}

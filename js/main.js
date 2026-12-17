// Boot, fixed-step loop, scenes (mine / map) and overlays (shop, inventory, craft, pause).
import { t } from './shared/i18n.js';
import { bus } from './shared/bus.js';
import { tuning } from './shared/dev/tuning.js';
import { newGame, defaultZoom } from './shared/state.js';
import { saveGame, preloadSaver } from './shared/save.js';
import { readDeviceSettings, writeDeviceSettings, pickDevice, defaultName } from './shared/slots.js';
import { localStorageChars } from './shared/storage.js';
import { openStartMenu } from './menu/startMenu.js';
import { prefersReducedMotion } from './shared/device.js';
import { createInput } from './shared/input/actions.js';
import { nextSlot } from './shared/input/wheel.js';
import { energyTick, flushPickups } from './mine/model/dig.js';
import { GEN_VERSION, MIN_GEN_VERSION, heightFor, SURFACE_ROW } from './mine/model/gen.js';
import { sanitizeBiome } from './mine/data/biomes.js';
import { nearTreasure, openChamber } from './mine/model/treasure.js';
import { refundCharges } from './mine/model/blast.js';
import { createMine, warmGenerator, canDeepen, deepen, applyDelta, getDelta, updateMine, nearShop, nearChest, nearBeacon, nearMuseum, teleportToShop, teleportToBeacon } from './mine/model/mine.js';
import { restoreElevator, nearElevator, callElevator, elevatorDistance, isRiding } from './mine/model/elevator.js';
import { canEnter, levelInfo, beginVisit, endVisit, resumableVisit, resumeVisit, visitRecord, saveView, saveTarget, nearExit, nearVault, openVault } from './mine/model/level.js';
import { activeEvents } from './map/model/events.js';
import { canEnterEvent, eventLevelArgs, beginEvent, endEvent, eventExpired, levelSecondsLeft, nearPrize, openEventPrize } from './mine/model/eventLevel.js';
import { isLevelMine } from './mine/data/level.js';
import { createLevelTimer } from './mine/ui/levelTimer.js';
import { openEventShop } from './shop/ui/eventShopView.js';
import { canEnterHoard, hoardLevelArgs, validateLoadout, beginHoard, endHoard, closeInterruptedHoards } from './mine/model/hoard.js';
import { tickHoard, hoardSecondsLeft, hoardEmptied, countdownShown } from './mine/model/hoardRun.js';
import { hoardTier, guaranteedHoard } from './map/model/hoardMap.js';
import { openHoardLoadout } from './mine/ui/hoardLoadout.js';
import { openHoardResult } from './mine/ui/hoardResult.js';
import { createRenderer, viewPx } from './mine/art/render.js';
import { uiGet, uiSet } from './shared/uiMemory.js';
import { mineDepth } from './map/model/claims.js';
import { pinNewMine, giveBackMap, snapshotNewMine, restoreNewMine } from './map/model/newMine.js';
import { depthFor } from './mine/data/depth.js';
import { openMap } from './map/ui/mapView.js';
import { openShop } from './shop/ui/shopView.js';
import { openMuseum } from './shop/ui/museumView.js';
import { tickMarket } from './shop/model/market.js';
import { tickOrders } from './shop/model/orders.js';
import { tickContracts } from './shop/model/contracts.js';
import { tickWanderer } from './map/model/wanderer.js';
import { storeAll, storeMinerals, hasElevChest, newMineRefund, buySteps } from './shop/model/economy.js';
import { createHud } from './mine/ui/hud.js';
import { createHover } from './mine/ui/hover.js';
import { openInventory } from './mine/ui/inventory.js';
import { openCraft } from './mine/ui/craft.js';
import { openWhatsNew } from './mine/ui/whatsNew.js';
import { tierName } from './map/ui/qualityUi.js';
import { openSettings } from './mine/ui/settings.js';
import { initAudio } from './shared/audio/wire.js';
import { createDebug, consumeDevMapCode } from './shared/dev/debug.js';
import './map/model/mapgen2.js';                       // registers map code 3 (Manner v2) with the map API
import './map/model/islandgen.js';                     // registers map code 2 (Saaristo v2) with the map API
import { createTuningPanel, loadTuning } from './shared/dev/panel.js';
import { announcePerks } from './shop/model/perkToast.js';
import { HOST_ID } from './shared/party.js';
import { enableCashLog, cashLog } from './shared/cashLog.js';
import { MP_KIND, guestKeyFrom, cleanLobby } from './shared/mpWorld.js';
// The multiplayer modules (js/net: host, guest, transports, the panel) are loaded only when a session starts (startHost / bootGuest): single player
// never parses them. (shared/mpWorld.js and the start menu still use the small pure helpers net/gameCode.js and net/crypto.js for the save and the join form.)
let netMods = null, netLoading = null;
function loadNet() {
  if (netMods) return Promise.resolve(netMods);
  if (!netLoading) {
    netLoading = Promise.all([import('./net/host.js'), import('./net/guest.js'), import('./net/transport.js'), import('./net/online.js'), import('./net/crypto.js'),
      import('./net/gameCode.js'), import('./net/ui/netPanel.js'), import('./net/econPort.js')])
      .then(([host, guest, transport, online, crypto, code, panel, econ]) => (netMods = {
        createHost: host.createHost, createGuest: guest.createGuest, createBroadcastTransport: transport.createBroadcastTransport, createMuxTransport: transport.createMuxTransport,
        createOnlineHost: online.createOnlineHost, connectByCode: online.connectByCode, makeLock: crypto.makeLock, normalizeCode: code.normalizeCode,
        createNetPanel: panel.createNetPanel, remoteEconomy: econ.remoteEconomy }))
      .finally(() => { netLoading = null; });
  }
  return netLoading;
}

const STEP = 1 / 60, MAX_FRAME = 0.1, AUTOSAVE_MS = 60000, MP_AUTOSAVE_MS = 30000;   // a multiplayer world saves every 30 s (and when the host leaves)
const COUNTDOWN_S = 10;      // host-only flows (Uusi kaivos, a level, a deeper mine) wait this long while guests are in, so everyone sees it coming
const $ = (id) => document.getElementById(id);
const canvas = $('game'), hudRoot = $('hud'), overlayRoot = $('overlay-root'), shopRoot = $('shop-root'), mapRoot = $('map-root'), devRoot = $('dev-root');
const loading = $('loading');

let state, mine, renderer, input, hud, levelTimer = null, debug, tuningPanel, audio = null;
let overlay = null;          // { kind, close() } for inventory / craft / pause / shop
let mapHandle = null;
let homeMine = null;        // the home mine while the player is in a level scene (abandoned mine, event level): it stays in memory untouched; `mine` is then the level. The one rule: saving always writes the HOME mine (saveTarget).
const inLevel = () => !!homeMine;
let net = null;              // multiplayer session (js/net): { role: 'host', host, mux, online, panel } | { role: 'guest', client, transport, panel }. null = single player
let world = { kind: 'sp', party: null, lobby: null };   // the open slot: a single-player game, or a multiplayer world (kind 'mp': party = Map(guestKey -> slice) and lobby = { code, lock, max, online }, saved with the cash log)
const isMpWorld = () => world.kind === MP_KIND;
const isGuest = () => !!net && net.role === 'guest';
let leaving = false, deviceJson = '';   // leaving: the page is being reloaded to the start menu (Päävalikko)
let speed = 1, acc = 0, lastT = 0, lastDraw = 0, sinceSave = 0, regenerating = false, saving = false, savePending = false, saveFailToasted = false;

const toast = (key, vars) => bus.emit('toast', { key, vars });
const cellPx = () => viewPx(state.settings);

// ---------- persistence ----------
async function save() {
  if (!state || regenerating || leaving || isGuest()) return false;   // a guest saves nothing: the world is the host's
  if (saving) { savePending = true; return false; }
  saving = true;
  sinceSave = 0;                       // set before awaiting so the autosave check does not refire
  try { await saveGame(saveView(state), saveTarget(mine, homeMine), mpExtras()); saveFailToasted = false; syncDevice(); return true; }   // in a level: "on the map at that hex" + the home mine's delta, never the level's terrain
  catch (e) {
    console.error(e);
    if (!saveFailToasted) { saveFailToasted = true; toast('ui.toast.saveFail'); }
    sinceSave = 0;                     // retry after another AUTOSAVE_MS (60 s)
    return false;
  } finally { saving = false; if (savePending) { savePending = false; save(); } }
}

/** A multiplayer world's save extras: every guest's slice (the live ones refreshed by the host) and the team cash log. Single player: none. */
function mpExtras() {
  if (!isMpWorld()) return null;
  const party = net && net.role === 'host' ? net.host.party() : world.party, cash = cashLog(state) || [];
  for (const e of cash) if (e.n === undefined && e.by === HOST_ID) e.n = 'Isäntä';   // bought while not hosting: the host's own name (a live host names every entry itself)
  return { mp: { party, cash, lobby: world.lobby } };
}

// The device settings live in one global key shared by all slots (written when they changed). The slot's own copy of state.settings stays in the save too (rollback-friendly).
function syncDevice() {
  const dev = pickDevice(state.settings), json = JSON.stringify(dev);
  if (json === deviceJson) return;
  deviceJson = json;
  preloadSaver().then((sv) => writeDeviceSettings(sv.storage, dev)).catch((e) => console.error(e));
}
// Päävalikko: save first, then reload: the page always boots into the start menu and every runtime state starts clean.
async function toMainMenu() {
  if (isGuest()) { leaveGuest(); return true; }
  if (!state || leaving || regenerating) return false;
  for (let i = 0; i < 100 && saving; i++) await new Promise((r) => setTimeout(r, 50));
  const ok = await save();
  if (!ok) return false;                                    // never leave a game whose save failed (the pause panel shows the warning; save() toasts the first failure)
  leaving = true; location.reload(); return true;
}

// ---------- mine lifecycle ----------
function makeRenderer() {                    // the renderer is recreated per mine (home mine, level)
  if (renderer && renderer.destroy) renderer.destroy();
  renderer = createRenderer(canvas, mine);
  const desk = matchMedia('(pointer: fine)').matches;
  renderer.resize(desk ? (state.settings.resolution || 'auto') : 'auto', { lean: desk });   // desktop auto: lean scale (same picture, fewer pixels)
  renderer.invalidateAll();
}
let buildId = 0;
async function buildMine(seed, delta, keep) {
  const my = ++buildId;
  regenerating = true;
  try {
    const gv = state.mine.genVersion, usable = gv >= MIN_GEN_VERSION && gv <= GEN_VERSION;   // an existing mine keeps the generator it was made with
    const legacy6 = usable && gv === 6 && !!state.mine.dev6;   // mines of the dev builds: no pinned deposits / pipe count / chamber, exactly as they were made
    const m = await createMine({ seed, faults: state.mine.faults === true, boosts: state.mine.boosts || {}, unlocked: state.mine.unlocked || [], w: state.mine.width || 160, h: heightFor(depthFor((state.map.drills || []).length, usable ? gv : GEN_VERSION)), genVersion: usable ? gv : GEN_VERSION, biome: usable && gv < 4 ? 'home' : sanitizeBiome(state.mine.biome), features: usable && !legacy6 ? state.mine.features : null, chamber: usable && !legacy6 ? state.mine.chamber : null, dev6: legacy6, zones: usable && gv >= 6 && Array.isArray(state.mine.zones) ? state.mine.zones : undefined, deposits: usable && gv >= 6 && !legacy6 ? state.mine.deposits : undefined });   // the pinned geode / pipe counts of this mine (deepening keeps them)
    if (my !== buildId) return;                         // a newer build started meanwhile: drop this one
    if (delta && usable) applyDelta(m, delta);
    else if (!usable) {                                   // generator no longer reproducible: the saved terrain does not match, start this mine fresh
      state.mine.genVersion = GEN_VERSION; state.mine.faults = true; m.faults = true; state.mine.zones = []; state.mine.deposits = {}; state.mine.features = { geodes: 0, pipes: 0 }; state.mine.chamber = null; state.player.beacons.placed = []; state.mine.built = 0; state.mine.elevator = null; state.mine.lodesSeen = [];   // the kit stays owned, the shaft belonged to the discarded terrain
      if (delta && delta.charges && delta.charges.length) state.storage.items.dynamite = (state.storage.items.dynamite || 0) + delta.charges.length;   // charges of the discarded terrain: sticks back
    }
    restoreElevator(m, state);                            // the rails come back with the terrain delta; a shaft whose rails are gone is dropped (the kit stays owned)
    if (keep) { Object.assign(m.player, keep.player); m.cam = keep.cam; }
    if (homeMine) homeMine = m;                           // (a rebuilt home mine while a level is open: the level stays the active mine)
    else { mine = m; makeRenderer(); }
  } finally { if (my === buildId) regenerating = false; }
}
async function regenerate(seed, opts = {}) {
  if (homeMine) { mine = homeMine; homeMine = null; endLevelState(); }   // a new mine (debug panel) while a level is open: the level is thrown away, the home mine is the one being replaced
  if (mine) { refundCharges(mine, state); flushPickups(mine); }   // the old mine's live charges give their sticks back; report held-tool pickups still queued for the old mine        // debug / new mine: fresh seed, no saved delta. opts.biome / opts.all: debug picker (all minerals unlocked)
  const { usedMap } = pinNewMine(state, seed, opts);   // zones, deposits, boosts, features, chamber (model/newMine.js)
  try { await buildMine(state.mine.seed, null); }
  catch (e) { if (usedMap) giveBackMap(state); throw e; }   // the mine was never built: the map is given back (and stays switched on)
}

// ---------- overlays ----------
let closedAt = -1e9;     // Esc is also handled by the shop/map views themselves; ignore the pause edge right after
// menus reopen where they were left: remember each overlay panel's scroll (the shop keeps its own tab + scroll)
function rememberScroll(kind) { const p = overlayRoot.querySelector('.overlay-panel'); if (p) uiSet('scroll.' + kind, p.scrollTop); }
function restoreScroll(kind) {
  const p = overlayRoot.querySelector('.overlay-panel'); if (!p) return;
  const y = uiGet('scroll.' + kind, 0); p.scrollTop = y; requestAnimationFrame(() => { p.scrollTop = y; });
  p.addEventListener('scroll', () => uiSet('scroll.' + kind, p.scrollTop), { passive: true });   // panels may remove themselves before closeOverlay runs
}
function closeOverlay() {
  closedAt = performance.now();
  if (overlay) rememberScroll(overlay.kind);
  const o = overlay; overlay = null;
  if (o) { try { o.close(); } catch (e) { console.error(e); } }
  overlayRoot.replaceChildren(); shopRoot.replaceChildren();
  syncMode();
}
function openOverlay(kind, openFn) {
  if (overlay || state.scene !== 'mine') return;
  if (mine) flushPickups(mine);
  const h = openFn((() => { let done = false; return () => { if (done) return; done = true; if (overlay && overlay.kind === kind) { rememberScroll(kind); overlay = null; overlayRoot.replaceChildren(); shopRoot.replaceChildren(); syncMode(); } }; })());
  overlay = { kind, close: () => h && h.close && h.close() };
  restoreScroll(kind);
  syncMode();
}
function syncMode() {
  const ui = !!overlay || state.scene !== 'mine';
  if (ui && mine) mine.throwHold = null;          // a throw being charged is cancelled by a menu / overlay (no stick spent): releasing the button there must not throw on return
  input.setMode(ui ? 'ui' : 'play');
}

// ---------- host-only flows (multiplayer decision 5): with guests in, a 10 s countdown everyone sees, then the flow runs ----------
let flowWait = null;         // the resolver of the flow waiting for its countdown (a newer flow replaces it: the old one answers false)
const hostWithGuests = () => !!net && net.role === 'host' && net.host.guests.length > 0;
/** Run fn now (single player, a host alone) or after the guests' countdown. Resolves with fn's result (false when replaced by another flow). */
function hostFlow(kind, fn) {
  if (!hostWithGuests()) return Promise.resolve().then(fn);
  if (flowWait) { const w = flowWait; flowWait = null; w(false); }
  return new Promise((res) => {
    flowWait = res;
    net.host.countdown(kind, COUNTDOWN_S, () => { if (flowWait !== res) return; flowWait = null; Promise.resolve().then(fn).then(res, (e) => { console.error(e); res(false); }); });
  });
}
let noticeEl = null, noticeT = 0;
/** The countdown banner (the host's own and the guests'): "Isäntä tekee uuden kaivoksen 0:07". left -1 hides it. Plain text only. */
function showNotice(kind, left, asHost) {
  if (!noticeEl) { noticeEl = document.createElement('div'); noticeEl.className = 'net-notice'; noticeEl.setAttribute('role', 'status'); noticeEl.setAttribute('aria-live', 'polite'); document.body.append(noticeEl); }
  clearTimeout(noticeT);
  if (!(left >= 0)) { noticeEl.hidden = true; return; }
  const k = ['newMine', 'level', 'deepen'].includes(kind) ? kind : 'other';
  noticeEl.textContent = t((asHost ? 'net.cdHost.' : 'net.cd.') + k, { t: '0:' + String(left).padStart(2, '0') });
  noticeEl.hidden = false;
  if (left === 0) noticeT = setTimeout(() => { noticeEl.hidden = true; }, 3000);
}

function shopActions() {
  const closeShop = () => { if (overlay && overlay.kind === 'shop') { closeOverlay(); save(); } };
  return {
    async newMine() {
      if (!hostWithGuests()) return newMineNow();
      closeOverlay();
      return hostFlow('newMine', newMineNow);
    },
    save() { save(); },
    toMap() { closeOverlay(); showMap(); },
    teleportToBeacon(i) { closeOverlay(); teleportToBeacon(mine, i); toast('ui.toast.beaconGo'); },
    close: closeShop,
  };
}
async function newMineNow() {
  if (regenerating || inLevel()) return;              // (a level entered during the guests' countdown: the new mine waits for another try)
  // the refund (newMineRefund) is applied here, after the snapshot, so a failure can undo it
  const wasOld = (state.mine.genVersion | 0) < 6;   // the what's-new card is for players coming from an old (pre-v6) mine
  const snap = snapshotNewMine(state, mine);        // before the refund and the pin: a failed build puts everything back
  const r = newMineRefund(state) || { money: 0, wood: 0 };
  closeOverlay();
  const seed = (Math.random() * 2 ** 32) >>> 0;
  try { await regenerate(seed); }
  catch (e) { console.error(e); restoreNewMine(state, snap, mine); toast('ui.toast.newMineFail'); save(); return; }
  toast('ui.toast.newMine', { money: Math.round(r.money || 0), wood: Math.round(r.wood || 0) });
  save();
  if (wasOld && state.mine.genVersion >= 6 && !uiGet('seen.whatsNewV6', false)) { uiSet('seen.whatsNewV6', true); openOverlay('whatsnew', (done) => openWhatsNew(overlayRoot, { onClose: done })); }   // the first new mine in generator v6 explains what changed
}
/** A guest's shop: the same screen over the guest's copy of the state; every button asks the host (econ port). The map and Uusi kaivos are the host's. */
function guestShopActions() {
  return {
    newMine: null, toMap: null, save() {},
    teleportToBeacon(i) { closeOverlay(); guestEcon().beaconGo(i).then((r) => toast(r.ok ? 'ui.toast.beaconGo' : (REASON_KEY[r.reason] || 'net.actFail'))); },
    close() { if (overlay && overlay.kind === 'shop') closeOverlay(); },
  };
}
const guestEcon = () => (isGuest() ? (net.econ || (net.econ = netMods.remoteEconomy(net.client))) : null);
function openShopOverlay() {
  openOverlay('shop', (done) => {
    const actions = isGuest() ? guestShopActions() : shopActions();
    const inner = actions.close;
    actions.close = () => { inner(); done(); };
    const ctx = { state, mine, root: shopRoot, actions, econ: guestEcon() || undefined };
    return openShop.length >= 2 ? openShop(shopRoot, ctx) : openShop(ctx);
  });
}
function openMuseumOverlay() {
  openOverlay('museum', (done) => {
    const close = () => { if (overlay && overlay.kind === 'museum') { closeOverlay(); save(); } };
    return openMuseum(shopRoot, { state, econ: guestEcon() || undefined, actions: { close: () => { close(); done(); }, save() { save(); } } });
  });
}
const openInv = () => openOverlay('inventory', (done) => openInventory(overlayRoot, { state, onClose: done, econ: guestEcon() || undefined }));
const openCraftMenu = () => openOverlay('craft', (done) => openCraft(overlayRoot, { state, onClose: done, level: inLevel() || (isGuest() && isLevelMine(mine)), econ: guestEcon() || undefined }));
function openPause() {
  openOverlay('pause', (done) => openSettings(overlayRoot, {
    state, input,
    onClose: () => { done(); save(); },
    onMainMenu: toMainMenu,
    onLeave: inLevel() ? () => { if (confirmLeave()) { closeOverlay(); exitLevel(); } } : null,     // a way out of the level from anywhere (the visit is consumed)
    leaveKey: inLevel() && mine.kind === 'hoard' ? 'ui.pause.leaveHoard' : null,                 // a cache: "Lopeta" (confirmed by a second press)
    onChange: (key) => {
      if (key === 'cellPx' || key === 'zoom') { tuning.cellPx = state.settings.cellPx; renderer.resize(); }
      if (key === 'resolution') renderer.resize(state.settings.resolution);
      if (key === 'reducedMotion') document.documentElement.classList.toggle('reduced', state.settings.reducedMotion);
    },
    onSave: async () => { if (isGuest()) { toast('net.saveGuest'); return; } const ok = await save(); toast(ok ? 'ui.toast.saved' : 'ui.toast.saveFail'); },
  }));
}

// ---------- scenes ----------
function showMap() {
  if (mapHandle) return;
  if (mine) flushPickups(mine);
  state.scene = 'map';
  hudRoot.hidden = true; mapRoot.hidden = false;
  mapHandle = openMap(mapRoot, {
    state,
    actions: {
      goHomeMine: hideMap,
      enterLevel(q, r, kind = 'abandoned', opts) { return hostFlow('level', () => enterLevel(kind, q, r, opts)); },   // kind: 'abandoned' (Hylätty kaivos) | 'event' (a map event) | 'hoard' (opts.alloc: the cache's loadout); guests get the countdown first
      openHoard(q, r) { return openHoardUi(q, r); },     // Mineraalikätkö: "Täytä kätkö" over the map (Aloita builds the level)
      close: hideMap,
      buySteps() { return buySteps(state, 1); },
      save() { save(); },      // mapView shows its own message from { ok, reason }
    },
  }) || {};
  syncMode(); save();
}
function closeMapUi() {
  closedAt = performance.now();
  const h = mapHandle; mapHandle = null;
  try { h && h.close && h.close(); } catch (e) { console.error(e); }
  mapRoot.replaceChildren(); mapRoot.hidden = true; hudRoot.hidden = false;
  state.scene = 'mine';
  syncMode();
}
function hideMap() {
  if (!mapHandle) return;
  closeMapUi();
  const hm = homeMine || mine;
  if (hostWithGuests() && hm && !regenerating && hm.h !== heightFor(mineDepth(state))) { save(); hostFlow('deepen', deepenHome); return; }   // the guests' mine grows too: a countdown first
  deepenHome();
}
/** A drill site claimed on the map: the home mine grows to the new depth (in place for a v6 mine, else rebuilt with its delta). */
function deepenHome() {
  const hm = homeMine || mine;                    // a drill site claimed on the map deepens the HOME mine (also if a level were open)
  if (hm && !regenerating && hm.h !== heightFor(mineDepth(state)) && canDeepen(hm)) {   // v6 mine: grow the arrays in place, generate only the new rows
    deepen(hm, heightFor(mineDepth(state)));
    toast('ui.toast.deeper', { n: mineDepth(state) }); save();
  } else if (hm && !regenerating && hm.h !== heightFor(mineDepth(state))) {   // a drill site was claimed: deepen this (old) mine by regenerating it
    const old = hm;
    buildMine(state.mine.seed, getDelta(old), { player: { ...old.player }, cam: { ...old.cam } })
      .then(() => { toast('ui.toast.deeper', { n: mineDepth(state) }); save(); })
      .catch((e) => console.error(e));
  } else save();
}

// ---------- level scenes (the abandoned mine, event levels) ----------
// A level is a separate small mine. enterLevel(kind, q, r): from the map card. The level is built first, then the visit is recorded (one visit per hex / event), the
// map closes and the level becomes the active mine; the home mine stays in memory exactly as it was. exitLevel() (the entrance's "Takaisin kartalle", the event
// shop, the pause menu, or the event clock running out) puts it back, reopens the map on the same hex and the Kotikaivos button goes on as always. Whatever is in
// the backpack stays there; the level's terrain is dropped. Saving always writes the home mine (saveView / saveTarget).
// LEVELS: per kind, can(q, r) -> bool, prep(q, r, opts) -> { args (createMine), ctx } (null = cannot), begin(q, r, ctx, levelMine) records the visit, end() closes state.level.
const LEVELS = {
  abandoned: {
    can: (q, r) => canEnter(state, q, r).ok,
    prep: (q, r) => { const info = levelInfo(state, q, r); return { args: { kind: 'abandoned', seed: info.seed, biome: info.biome }, ctx: null }; },
    begin: (q, r) => { beginVisit(state, q, r); },
    end: () => endVisit(state),
    enterToast: 'mine.level.enter', leftToast: 'mine.level.left',
  },
  event: {
    can: (q, r) => canEnterEvent(state, q, r).ok,
    prep: (q, r) => { const c = canEnterEvent(state, q, r); return c.ok ? { args: eventLevelArgs(c.ev), ctx: c.ev } : null; },
    begin: (q, r, ev) => { beginEvent(state, ev); },
    end: () => endEvent(state),
    enterToast: 'mine.event.enter', leftToast: 'mine.event.left',
  },
  hoard: {                                       // Mineraalikätkö (chunk 11b): one visit, no resume; the loadout comes from "Täytä kätkö"
    can: (q, r) => canEnterHoard(state, q, r).ok,
    prep: (q, r, opts) => { const c = canEnterHoard(state, q, r), alloc = opts && opts.alloc; return c.ok && alloc && validateLoadout(state, c.tier, alloc).ok ? { args: hoardLevelArgs(state, q, r, alloc), ctx: alloc } : null; },
    begin: (q, r, alloc, lm) => { beginHoard(state, q, r, alloc, lm.hoard ? lm.hoard.cells : {}); },
    end: () => endHoard(state, 'quit'),
    enterToast: 'mine.hoard.enter', leftToast: 'mine.hoard.left',
  },
};
/** Close the open level's state (state.level) by its kind. */
function endLevelState() { const L = state.level && LEVELS[state.level.kind]; if (L) L.end(); else state.level = null; }
async function enterLevel(kind, q, r, opts) {
  const L = LEVELS[kind];
  if (!L || homeMine || regenerating || state.scene !== 'map' || !mine || !L.can(q, r)) return false;
  const pr = L.prep(q, r, opts);
  if (!pr) return false;
  const wasRegen = regenerating;                  // (always false here: guarded above) restore, never force
  regenerating = true;
  let lm = null;
  try { lm = await createMine(pr.args); }
  catch (e) { console.error(e); toast('mine.level.fail'); }
  finally { regenerating = wasRegen; }
  if (!lm || state.scene !== 'map' || !mapHandle || !L.can(q, r)) return false;
  if (kind === 'event') { const c = L.prep(q, r); if (!c || c.ctx.key !== pr.ctx.key) return false; }   // the same event as the one that was built
  flushPickups(mine);
  closeMapUi();
  L.begin(q, r, pr.ctx, lm);
  homeMine = mine; mine = lm; levelDeep = false; leaveAt = -1e9;
  makeRenderer();
  lm.cam.snap = true;
  toast(L.enterToast, kind === 'event' ? { name: t('map.event.name.' + state.level.theme) } : undefined);
  if (kind !== 'hoard') bus.emit('sfx', { id: 'enter' });   // a cache opens with its own "3 - 2 - 1" beeps at once: no whoosh on top of the first one
  save();                                         // a cache is used up on disk before its clock starts (the 3-second countdown)
  return true;
}
// A visit cut short by a tab kill / reload (map.abandoned[key].active, saved with the visit): ONE reload rebuilds the deterministic level and resumes at the entrance
// (dug terrain is gone; the chest state comes from the record, so the loot is never paid twice). The resume is used up at once; the next reload lands on the map.
// (Abandoned mines only: an event level never resumes, its visit is used up on the way in.)
async function resumeLevel() {
  const rv = resumableVisit(state);
  if (!rv || homeMine || !mine) return false;
  const info = levelInfo(state, rv.q, rv.r), wasRegen = regenerating;
  regenerating = true;
  let lm = null;
  try { lm = await createMine({ kind: 'abandoned', seed: info.seed, biome: info.biome }); }
  catch (e) { console.error(e); }
  finally { regenerating = wasRegen; }
  if (!lm) { const rec = visitRecord(state, rv.q, rv.r); if (rec) rec.active = false; return false; }
  const rec = resumeVisit(state, rv.q, rv.r);
  if (rec.opened && lm.vault) lm.vault.opened = true;
  homeMine = mine; mine = lm; levelDeep = false; leaveAt = -1e9;
  state.scene = 'mine';
  makeRenderer();
  lm.cam.snap = true;
  return true;
}
// Leaving by accident is easy to do and cannot be undone: while the vault is unopened (abandoned mine) or the event still runs, the leave needs a second press within 2 s.
let leaveAt = -1e9, levelDeep = false;          // levelDeep: the player has been well below the entrance once (the exit button stays out of the way until then)
function confirmLeave() {
  if (!mine) return true;
  const risky = mine.kind === 'event' ? !eventExpired(state) : mine.kind === 'hoard' ? true : mine.kind === 'abandoned' && !!mine.vault && !mine.vault.opened;
  if (!risky) return true;
  const now = performance.now();
  if (now - leaveAt <= 2000) return true;
  leaveAt = now; toast(mine.kind === 'event' ? 'mine.event.confirmLeave' : mine.kind === 'hoard' ? 'mine.hoard.confirmLeave' : 'mine.level.confirmLeave');
  return false;
}
/** Leave the open level (its kind decides the bookkeeping). opts.reason 'expired': the event clock ran out (its own message); a cache: 'time' | 'empty' | 'quit' (its end screen). */
function exitLevel(opts = {}) {
  if (!homeMine || regenerating) return false;
  const L = LEVELS[mine.kind] || LEVELS.abandoned, wasHoard = mine.kind === 'hoard';
  if (overlay) closeOverlay();
  refundCharges(mine, state); flushPickups(mine);   // a level's live sticks go back into the backpack; pickups still queued are reported
  const hk = wasHoard ? endHoard(state, opts.reason || 'quit') : null;   // the cache's run closes with its reason (the units are already in storage)
  mine = homeMine; homeMine = null; endLevelState();
  makeRenderer();
  if (levelTimer) { levelTimer.update(null); levelTimer.cue(null); }
  if (!wasHoard) toast(opts.reason === 'expired' ? 'mine.event.expired' : L.leftToast);
  if (opts.reason === 'expired' || opts.reason === 'time') bus.emit('sfx', { id: 'timeUp' });   // the clock ran out
  else if (opts.reason === 'empty') bus.emit('sfx', { id: 'fanfare' });                         // every seeded cell of the cache dug
  showMap();                                   // the same hex; Kotikaivos returns to the home mine where it was left
  if (hk) { save(); showHoardResult(hk); }     // "Kätkön saalis" over the map
  if (isMpWorld() && !net) startHost();        // a multiplayer world opened inside a level starts hosting once back home
  return true;
}
// ---------- the mineral cache (chunk 11b): the loadout over the map, the end screen ----------
let hoardUi = null;
const HOARD_STARTING = { close() {} };          // hoardUi while "Aloita" builds the cache level (enterLevel is async)
function openHoardUi(q, r) {
  if (hoardUi || homeMine || state.scene !== 'map') return false;
  const c = canEnterHoard(state, q, r);
  if (!c.ok) return false;
  hoardUi = openHoardLoadout(shopRoot, { state, tier: c.tier,
    onCancel: () => { hoardUi = null; },                                  // "Peru": nothing is used
    onStart: (alloc) => {                                                 // "Aloita": the sentinel holds the slot until the level is built, so no second loadout opens meanwhile
      hoardUi = HOARD_STARTING;
      const done = () => { if (hoardUi === HOARD_STARTING) hoardUi = null; };
      hostFlow('level', () => enterLevel('hoard', q, r, { alloc })).then((ok) => { done(); if (!ok) toast('mine.hoard.fail'); }, (e) => { done(); console.warn('hoard: enter failed', e); toast('mine.hoard.fail'); });   // guests get the countdown first
    } });
  return true;
}
function showHoardResult(key) {
  if (hoardUi) { hoardUi.close(); hoardUi = null; }
  hoardUi = openHoardResult(shopRoot, { state, key, onClose: () => { hoardUi = null; if (mapHandle && mapHandle.refresh) mapHandle.refresh(); } });
}
function openEventShopOverlay() {
  openOverlay('eventShop', (done) => openEventShop(shopRoot, { state, save() { save(); },
    onClose: () => { if (overlay && overlay.kind === 'eventShop') { closeOverlay(); save(); } done(); },
    onLeave: () => { exitLevel(); } }));
}

// ---------- interaction ----------
function nearWhat() {
  if (!mine) return null;
  if (mine.kind === 'abandoned') {              // a level has no shop, chest, museum, beacons or elevator: the vault chest and the way out
    if (nearVault(mine)) return 'vault';
    return nearExit(mine) && (levelDeep || (mine.vault && mine.vault.opened)) ? 'exit' : null;
  }
  if (mine.kind === 'hoard') return null;       // a mineral cache: nothing to use inside (the pause menu's "Lopeta" is the way out)
  if (mine.kind === 'event') {                  // an event level: the prize chest and the event shop (it holds the way back to the map)
    if (nearPrize(mine)) return 'prize';
    return nearShop(mine) ? 'eventShop' : null;
  }
  // the nearest interactable wins (zones overlap); ties keep the order shop, chest, beacon, museum, elevator
  const p = mine.player, c = [];
  const chestRide = !!mine.elevator && isRiding(mine) && hasElevChest(state);          // on the cabin E stores into the elevator chest; the call button is not offered while riding anyway
  const atStation = chestRide && mine.elevator.y <= mine.elevator.top + 0.5;          // ...except at the top station: the shop / beacon / museum / chamber beside it may be what E is wanted for (the HUD keeps a store button)
  if (nearShop(mine)) c.push(['shop', Math.max(mine.shop.x0 - p.x, 0, p.x - mine.shop.x1)]);   // distance to the building's span
  if (nearChest(mine)) c.push(['chest', Math.abs(p.x - mine.chest.x)]);
  if (mine.treasure && nearTreasure(mine, state.mine.chamber)) c.push(['treasure', 0]);
  const bi = nearBeacon(mine);
  if (bi >= 0) c.push(['beacon', Math.abs(p.x - mine.beacons[bi].x)]);
  if (nearMuseum(mine)) { const s = mine.museumSite; c.push(['museum', Math.max(s.x0 - p.x, 0, p.x - s.x1)]); }
  if (nearElevator(mine)) c.push(['elevator', elevatorDistance(mine)]);
  let best = null;
  for (const e of c) if (!best || e[1] < best[1] - 1e-9) best = e;
  if (chestRide && !(atStation && best)) return 'elevChest';
  return best ? best[0] : null;
}
/** Riding a cabin with the chest while E does something else (top station): the HUD shows a second button for storing. */
const storeOffered = () => !!mine && !isLevelMine(mine) && !!mine.elevator && isRiding(mine) && hasElevChest(state) && nearWhat() !== 'elevChest';
function storeElevChest() {
  const r = storeMinerals(state);
  if (r.ok) { toast('mine.elevChestStored', { n: Math.round(r.n), v: Math.round(r.value).toLocaleString('fi-FI') }); bus.emit('sfx', { id: 'sell' }); save(); }
  else toast('mine.elevChestEmpty');
}
function interact() {
  const n = nearWhat();
  if (n === 'shop') openShopOverlay();
  else if (n === 'museum') openMuseumOverlay();
  else if (n === 'treasure') { openChamber(state, mine); save(); }
  else if (n === 'vault') { if (openVault(state, mine).ok) save(); }
  else if (n === 'prize') { if (openEventPrize(state, mine).ok) save(); }
  else if (n === 'eventShop') openEventShopOverlay();
  else if (n === 'exit') { if (confirmLeave()) exitLevel(); }
  else if (n === 'chest') { storeAll(state); toast('ui.toast.stored'); }
  else if (n === 'beacon') { teleportToShop(mine); toast('ui.toast.beaconHome'); }
  else if (n === 'elevChest') storeElevChest();
  else if (n === 'elevator') callElevator(mine);
}

// ---------- simulation ----------
// Converts aim screen px (CSS px) to world cells; prefers the renderer's own screenToWorld.
const fallbackView = { screenToWorld: (x, y) => ({ x: mine.cam.x + x / cellPx(), y: mine.cam.y + y / cellPx() }) };
const view = () => (renderer && renderer.screenToWorld ? renderer : fallbackView);
/** The input frame with the aim (and the tap aim) in world cells: what a multiplayer host or guest feeds the model. */
function worldInput(inp) {
  const v = view(), w = (a) => (a && a !== true ? v.screenToWorld(a.x, a.y) : null);
  return { ...inp, aim: w(inp.aim), tapAim: w(inp.tapAim) };
}
let netStepped = false;
function simStep() {
  netStepped = false;
  if (isGuest()) { guestStep(); return; }
  simStepSolo();
  // multiplayer host: the world goes on for the guests while the host is on the map or behind a menu (only a rebuild stops it)
  if (net && net.role === 'host' && !netStepped) net.host.step(null, STEP, !regenerating && !!mine);
}
function simStepSolo() {
  const inp = input.frame();
  // Prices run on game time in every scene (mine, shop open, map); only a mine rebuild pauses them.
  if (!regenerating) {
    tickMarket(state, STEP);
    // Orders (and contracts, merchant) tick on the same clock, but not behind the pause / inventory / craft menus (the shop and the map keep it running).
    if (!overlay || overlay.kind === 'shop') {
      const od = tickOrders(state, STEP);
      if (od.lost > 0) toast(od.lost > 1 ? 'shop.orders.expiredToastN' : 'shop.orders.expiredToast', { n: od.lost });
      tickContracts(state, STEP);                        // price contracts and the travelling merchant's 8-minute clock run on the same time
      if (tickWanderer(state, STEP)) { if (state.scene === 'map') bus.emit('wanderer:moved'); else toast('map.wanderer.moved'); }
    }
  }
  if (mine && !regenerating && (overlay || state.scene === 'map')) energyTick(mine, state, null, false, STEP);   // heat cools and the air tank refills behind menus too
  if (state.scene === 'map') { if (inp.pause && performance.now() - closedAt > 200) hideMap(); return; }
  if (regenerating) return;                     // mine is being rebuilt: no menus, interaction or new builds meanwhile
  if (inp.pause && performance.now() - closedAt < 200) inp.pause = false;
  if (inp.pause) { if (overlay) closeOverlay(); else openPause(); }
  else if (mine.kind === 'hoard') { /* a mineral cache: no inventory or crafting menu (they would stop the sim and with it the cache clock) */ }
  else if (inp.inventory) { if (overlay && overlay.kind === 'inventory') closeOverlay(); else openInv(); }
  else if (inp.craft) { if (overlay && overlay.kind === 'craft') closeOverlay(); else openCraftMenu(); }
  if (overlay) return;
  if (inp.hotbar !== null && inp.hotbar !== undefined) {
    if (mine.player.hook && inp.hotbar === state.player.sel && state.player.hotbar[inp.hotbar] === 'hook') inp.hookRelease = true;   // tapping the hook slot again lets go (phone)
    state.player.sel = inp.hotbar;
  }
  if (inp.wheel) for (let k = Math.abs(inp.wheel); k > 0; k--) state.player.sel = nextSlot(state.player.hotbar, state.player.sel, inp.wheel);
  const hs = homeMine && mine.kind === 'hoard' ? tickHoard(state, STEP) : null;   // the cache clock: sim time (the pause menu and a hidden tab stop it)
  if (hs === 'countdown') { state.stats.playMs += STEP * 1000; return; }          // "3 – 2 – 1": the level is visible, the player waits
  if (inp.interact) interact();
  if (net && net.role === 'host') { net.host.step(worldInput(inp), STEP); netStepped = true; }
  else updateMine(mine, state, inp, STEP, view());
  if (homeMine && !levelDeep && mine.entrance && mine.player.y >= SURFACE_ROW + 8) levelDeep = true;
  state.stats.playMs += STEP * 1000;
  if (homeMine && eventExpired(state)) exitLevel({ reason: 'expired' });   // the event clock ran out: pulled out to the map, the backpack as it is
  else if (hs === 'time') exitLevel({ reason: 'time' });                     // the cache clock ran out: the end screen
  else if (hs && hoardEmptied(state)) exitLevel({ reason: 'empty' });       // every seeded cell dug: "Kätkö tyhjennetty!" with the time left
}
// Smooth motion: the sim runs at a fixed 60 Hz, so on a 120 / 144 Hz screen a frame moves the hero 0 or 1 steps (judder). The renderer draws the hero and
// the elevator cabin between the last two sim states (alpha = leftover time / STEP); the real positions are put back right after the draw.
const prev = { mine: null, x: 0, y: 0, el: null, ey: 0 };
function snapPrev() {
  if (!mine) return;
  prev.mine = mine; prev.x = mine.player.x; prev.y = mine.player.y;
  prev.el = mine.elevator || null; prev.ey = prev.el ? prev.el.y : 0;
}
function drawSmooth(alpha) {
  const p = mine.player, x = p.x, y = p.y, el = mine.elevator, ey = el ? el.y : 0;
  const ok = prev.mine === mine && Math.abs(x - prev.x) < 4 && Math.abs(y - prev.y) < 4;   // a teleport / new mine: no blend
  if (ok) { p.x = prev.x + (x - prev.x) * alpha; p.y = prev.y + (y - prev.y) * alpha; }
  if (isGuest()) { const o = net.client.drawOffset(); p.x += o.x; p.y += o.y; }   // a small prediction correction eases in over 100 ms
  if (el && prev.el === el && Math.abs(ey - prev.ey) < 4) el.y = prev.ey + (ey - prev.ey) * alpha;
  try { renderer.draw(state, mine.cam); }
  finally { p.x = x; p.y = y; if (el) el.y = ey; }
}
function frame(now) {
  requestAnimationFrame(frame);
  if (leaving) return;
  // Frame cap: skip whole frames; the fixed-step sim keeps game speed equal at every cap.
  const cap = state.settings.fpsCap || 0;
  if (cap) {
    const iv = 1000 / cap, since = now - lastDraw;
    if (lastDraw && since < iv - Math.max(1, iv * 0.1)) return;
    lastDraw = lastDraw && since < iv * 2 ? now - (since % iv) * (since >= iv ? 1 : 0) : now;   // keep phase so 120-on-144 etc. average the cap
  } else lastDraw = now;
  const dtMs = lastT ? now - lastT : 16.7; lastT = now;
  const dt = Math.min(dtMs / 1000, MAX_FRAME);
  acc += dt * speed;
  let n = 0;
  while (acc >= STEP && n < 12) { snapPrev(); simStep(); acc -= STEP; n++; }
  if (n === 12) acc = 0;
  sinceSave += dtMs;
  if (sinceSave >= (isMpWorld() ? MP_AUTOSAVE_MS : AUTOSAVE_MS)) save();
  if (mine && renderer && !regenerating) {
    if (state.scene === 'mine') {
      drawSmooth(Math.min(1, acc / STEP));
      hud.update(state, mine, overlay ? null : nearWhat(), !overlay && storeOffered());
      const hoard = !!homeMine && mine.kind === 'hoard', ls = homeMine ? (hoard ? hoardSecondsLeft(state) : levelSecondsLeft(state)) : null;
      levelTimer.update(ls, ls == null ? '' : hoard ? t('mine.hoard.timer') : t('map.event.name.' + state.level.theme));
      const cd = hoard ? countdownShown(state) : null;
      levelTimer.cue(cd == null ? null : cd > 0 ? String(cd) : t('mine.hoard.go'), cd > 0 ? 'count' : 'go');
    }
  }
  if (audio) audio.frame(dt, state.scene === 'mine' && !overlay && !regenerating);
  if (net && net.panel) net.panel.update();
  debug.frame(dtMs);
}

// ---------- multiplayer: the host listens on two carriers at once (js/net/transport.js createMuxTransport): BroadcastChannel (dev: other tabs of this
// browser, ?mp=join) and, once the host opens the game online, WebRTC by game code (js/net/online.js, rtcTransport.js; PeerJS loaded on demand).
const MP_CHANNEL = 'kaivos-mp';
const pageBase = () => location.origin + location.pathname;
function startHost() {
  if (net) return net.role === 'host';
  if (!state || !mine || isLevelMine(mine)) return false;
  if (!isMpWorld()) { hostFromCopy().catch((e) => console.error(e)); return true; }   // a single-player game never turns into a multiplayer world: the world is a copy of it
  if (!netMods) { loadNet().then(() => { if (!net) startHost(); }, (e) => { console.error(e); toast('net.loadFail'); }); return true; }   // the net modules first (once)
  const { createHost, createMuxTransport, createBroadcastTransport, createOnlineHost, createNetPanel, makeLock } = netMods;
  if (!world.lobby) world.lobby = cleanLobby(null);
  const lobby = world.lobby, mux = createMuxTransport('host');
  const bc = createBroadcastTransport(MP_CHANNEL);
  if (bc) mux.add('b', bc);
  enableCashLog(state);
  const host = createHost({ transport: mux, getState: () => state, getMine: () => mine, name: 'Isäntä', party: world.party, lock: lobby.lock, maxPlayers: lobby.max,
    onEvent: (type, d) => {
      if (type === 'join') toast(d.back ? 'net.rejoined' : 'net.joined', { name: d.name });
      else if (type === 'leave' && d.reason === 'replaced') return;   // the same player came back on a new connection: the join toast says it
      else if (type === 'leave') { toast('net.left', { name: d.name }); save(); }   // the guest's slice is in the world: saved now
      else if (type === 'ping') toast('net.ping', { name: d.name, q: d.q, r: d.r });
      else if (type === 'countdown') showNotice(d.kind, d.left, true);
    } });
  let lastOnline = '';
  const online = createOnlineHost({ mux, lobby, base: pageBase(), onChange: () => {
    const k = online.status + '|' + lobby.code + '|' + lobby.online;
    if (k !== lastOnline) { lastOnline = k; if (online.status === 'open' || online.status === 'off') save(); }   // the code and the online choice live in the world save
    if (net && net.panel) net.panel.update();
  } });
  net = { role: 'host', host, mux, online, panel: null };
  net.panel = createNetPanel(hudRoot, { role: 'host', getState: () => state, roster: () => host.roster(), localId: () => HOST_ID, hint: bc ? location.pathname + '?mp=join' : null, onStop: stopHost,
    guests: () => host.guests, rtt: (peer) => mux.rtt(peer), online,
    kick: (pid) => { const g = host.guests.find((x) => x.pid === pid); if (host.kick(pid) && g) toast('net.kicked', { name: g.name }); },
    lobby: {
      locked: () => !!lobby.lock,
      max: () => lobby.max,
      setMax: (n) => { lobby.max = Math.max(2, Math.min(4, n | 0)); host.setMaxPlayers(lobby.max); save(); },
      async setPassword(pw) { const l = await makeLock(pw); if (!l || !net || net.host !== host) return false; lobby.lock = l; host.setLock(l); await save(); return true; },   // only the salt and the PBKDF2 key are kept
      clearPassword() { lobby.lock = null; host.setLock(null); save(); },
    } });
  toast('net.started');
  if (lobby.online) online.start();                       // hosted online last time: back online at once (with the same code while it is free)
  return true;
}
function stopHost() {
  if (!net || net.role !== 'host') return;
  if (flowWait) { const w = flowWait; flowWait = null; net.host.cancelCountdown(); w(false); }
  net.online.close(); net.host.close(); net.panel.destroy(); net = null;
  toast('net.stopped'); save();
}
/**
 * F3 "Isännöi" in a single-player game: the game is saved, copied into a NEW multiplayer world slot ("Pohjaksi yksinpelin tallennus"), and this tab goes on in
 * the copy as its host. The single-player slot is not touched again (the two never mix).
 */
async function hostFromCopy() {
  if (isMpWorld() || isGuest()) return;
  const sv = await preloadSaver();
  for (let i = 0; i < 100 && saving; i++) await new Promise((r) => setTimeout(r, 50));
  if (!sv.slot || !(await save())) { toast('net.copyFail'); return; }
  let meta;
  try { meta = await sv.slots.copyToMp(sv.slot); }
  catch (e) { console.error(e); toast(e && e.message === 'full' ? 'net.copyFull' : 'net.copyFail'); return; }
  sv.setSlot(meta.id);
  world = { kind: MP_KIND, party: new Map(), lobby: cleanLobby(null) };
  toast('net.copied', { name: meta.name });
  startHost();
  save();
}
const REASON_KEY = { hostOnly: 'net.hostOnly', notThere: 'net.notThere', money: 'shop.goods.noMoney', timeout: 'net.actUnsure' };
/** A guest's E: the shop sells the backpack's minerals, the chest stores, a beacon takes home, the elevator is called; levels and the map are the host's. */
async function guestInteract() {
  const c = net.client, n = nearWhat();
  const say = (r) => { if (r && !r.ok && REASON_KEY[r.reason]) toast(REASON_KEY[r.reason]); };
  if (n === 'shop') openShopOverlay();
  else if (n === 'museum') openMuseumOverlay();
  else if (n === 'chest') { const r = await c.act('storeAll', {}); if (r.ok) toast('ui.toast.stored'); else say(r); }
  else if (n === 'beacon') { const r = await c.act('beaconHome', {}); if (r.ok) toast('ui.toast.beaconHome'); else say(r); }
  else if (n === 'elevator') say(await c.act('callElevator', {}));
  else if (n) toast('net.hostOnly');
}
function guestStep() {
  const c = net.client, inp = input.frame();
  if (c.status !== 'ready') { c.step(null, STEP); return; }
  if (inp.pause && performance.now() - closedAt < 200) inp.pause = false;
  if (inp.pause) { if (overlay) closeOverlay(); else openPause(); }
  else if (inp.inventory) { if (overlay && overlay.kind === 'inventory') closeOverlay(); else openInv(); }
  else if (inp.craft) { if (overlay && overlay.kind === 'craft') closeOverlay(); else openCraftMenu(); }
  if (overlay) { c.step(null, STEP); return; }                 // behind a menu the body idles (the world goes on at the host)
  if (inp.wheel) for (let k = Math.abs(inp.wheel); k > 0; k--) state.player.sel = nextSlot(state.player.hotbar, state.player.sel, inp.wheel);
  if (inp.interact) guestInteract().catch((e) => console.error(e));
  c.step(worldInput(inp), STEP);
}
/** Where the host is, for the guest's panel (the guests have no map of their own: the host's hex is shown read-only). */
function hostWhere() {
  const w = state && state.where;
  if (!w) return '';
  if (w.level) return t('net.where.level');
  if (w.scene === 'map') { const p = (state.map && state.map.pos) || { q: 0, r: 0 }; return t('net.where.map', { q: p.q, r: p.r }); }
  return t('net.where.mine');
}
function guestGone(reason) {
  if (leaving) return;
  leaving = true;
  if (net && net.transport) { try { net.transport.close(); } catch (e) { /* gone */ } }   // no quiet reconnects to a host that sent us away
  if (overlay) closeOverlay();
  const p = $('loading-text'); p.textContent = t('net.left.' + reason);
  const b = document.createElement('button'); b.className = 'btn pink'; b.type = 'button'; b.textContent = t('net.backToMenu'); b.onclick = () => { location.href = location.pathname; };
  p.append(document.createElement('br'), b);
  loading.hidden = false;
}
function leaveGuest() { if (isGuest()) net.client.leave(); }
const MP_NAME_KEY = 'kaivos:mpName';
function localStore() { try { return window.localStorage; } catch (e) { return null; } }
/** The join failed or ended: the reason, "Yritä uudelleen" (back to the join form, prefilled; a by-code join only) and "Takaisin valikkoon". */
function guestFail(text, code) {
  const p = $('loading-text'); p.textContent = text;
  const row = document.createElement('span'); row.className = 'row';
  if (code) { const r = document.createElement('button'); r.className = 'btn pink'; r.type = 'button'; r.dataset.act = 'join-retry'; r.textContent = t('net.join.retry'); r.onclick = () => { location.href = location.pathname + '?mp=join&code=' + encodeURIComponent(code); }; row.append(r); }
  const b = document.createElement('button'); b.className = 'btn' + (code ? '' : ' pink'); b.type = 'button'; b.textContent = t('net.backToMenu'); b.onclick = () => { location.href = location.pathname; };
  row.append(b);
  p.append(document.createElement('br'), row);
  loading.hidden = false;
}
/**
 * Boot as a guest: connect (over the internet by game code, or the dev BroadcastChannel when there is no code), wait for the host's world, then run the
 * normal loop with the guest's step (no slot, nothing saved). join: { code, name, password } from the menu's join form; none = the dev tab (?mp=join&name=).
 */
async function bootGuest(join = null) {
  const saver = await preloadSaver().catch(() => null);
  const dev = saver ? await readDeviceSettings(saver.storage).catch(() => null) : null;
  const settings = { ...newGame(1).settings, reducedMotion: prefersReducedMotion(), ...(dev || {}) };
  document.documentElement.classList.toggle('reduced', settings.reducedMotion === true);
  let mods;
  try { mods = await loadNet(); } catch (e) { console.error(e); leaving = true; guestFail(t('net.loadFail'), null); return; }
  const { createGuest, createBroadcastTransport, connectByCode, createNetPanel, normalizeCode } = mods;
  const code = join && normalizeCode(join.code);
  $('loading-text').textContent = code ? t('net.join.connecting', { code }) : t('net.connecting'); loading.hidden = false;
  const q = new URLSearchParams(location.search), ls = localStore();
  const name = ((join && join.name) || q.get('name') || 'Vieras ' + (1 + Math.floor(Math.random() * 99))).slice(0, 16);
  if (join && join.name) { try { ls.setItem(MP_NAME_KEY, name); } catch (e) { /* private mode */ } }
  let tr;
  if (code) {
    try { tr = await connectByCode(code, { onStatus: () => { if (net && net.panel) net.panel.update(); } }); }
    catch (e) { if (!e || !e.reason) console.error(e); leaving = true; guestFail(t('net.rtc.err.' + ((e && e.reason) || 'signaling')), code); return; }   // a known reason is shown, not logged
  } else {
    tr = createBroadcastTransport(MP_CHANNEL);
    if (!tr) throw new Error(t('net.startFail'));
  }
  const key = guestKeyFrom(ls, q.get('as') || '');      // this browser's stable guest key: the host gives a returning key its backpack and tools back (?as=2: a second dev guest tab)
  let ok, bad;
  const ready = new Promise((res, rej) => { ok = res; bad = rej; });
  const client = createGuest({ transport: tr, name, key, settings, password: (join && join.password) || '', onEvent: (type, d) => {
    if (type === 'ready') ok();
    else if (type === 'refused') bad(new Error(t('net.refuse.' + d.reason)));
    else if (type === 'auth') $('loading-text').textContent = t('net.join.auth');
    else if (type === 'reset') { state = client.state; mine = client.mine; if (overlay) closeOverlay(); makeRenderer(); mine.cam.snap = true; }
    else if (type === 'left') guestGone(d.reason);
    else if (type === 'toast') bus.emit('toast', d);
    else if (type === 'ping') toast('net.ping', { name: d.by, q: d.q, r: d.r });
    else if (type === 'notice') showNotice(d.kind, d.left, false);
    else if (type === 'rejoin') toast('net.rejoining');
  } });
  const offLeave = tr.onPeer((p, what) => { if (what === 'leave' && client.status !== 'ready') bad(new Error(t('net.rtc.err.' + (tr.reason || 'lost')))); });   // the link died while joining
  const poll = setInterval(() => { client.step(null, STEP); if (client.status === 'joining') $('loading-text').textContent = t('net.joining'); }, 100);
  try { await ready; }
  catch (e) {
    clearInterval(poll); offLeave(); client.leave(); leaving = true;
    guestFail(e.message, code);
    return;
  }
  offLeave();
  clearInterval(poll);
  net = { role: 'guest', client, transport: tr, panel: null };
  state = client.state; mine = client.mine;
  tuning.cellPx = state.settings.cellPx || tuning.cellPx;
  setupUi();
  makeRenderer(); mine.cam.snap = true;
  net.panel = createNetPanel(hudRoot, { role: 'guest', getState: () => state, roster: () => state.roster || [], localId: () => client.pid, onStop: leaveGuest, where: hostWhere,
    link: () => (code ? { status: tr.status === 'reconnecting' ? 'reconnecting' : 'open', rtt: tr.rtt() } : { status: 'local', rtt: null }) });
  window.addEventListener('resize', () => renderer && renderer.resize());
  window.addEventListener('pagehide', () => { if (isGuest()) net.client.leave(); });
  setInterval(() => { if (document.hidden && isGuest() && !leaving) net.client.pulse(); }, 1000);   // a hidden tab gets no animation frames: this keeps the link alive (else the host drops us after 20 s)
  loading.hidden = true;
  syncMode();
  requestAnimationFrame(frame);
  window.__game = { get state() { return state; }, get mine() { return mine; }, get renderer() { return renderer; }, get net() { return net; }, save };
}

// ---------- UI shared by every way into the game (a slot, a multiplayer guest) ----------
function setupUi() {
  input = createInput(canvas, state.settings);
  hud = createHud(hudRoot, { trigger: (name, value) => input.trigger(name, value), store: () => { if (mine && !overlay && storeOffered()) storeElevChest(); } });
  levelTimer = createLevelTimer(hudRoot);              // the level clock (event levels); hidden outside a timed level
  createHover(hudRoot, { canvas, state: () => state, mine: () => mine, view: () => renderer, blocked: () => !!overlay || regenerating || state.scene !== 'mine' });
  tuningPanel = createTuningPanel(devRoot, {
    onChange: (k) => { if (k === 'cellPx') { state.settings.cellPx = Math.round(tuning.cellPx); renderer.resize(); renderer.invalidateAll(); } },
  });
  debug = createDebug(devRoot, { state, getMine: () => mine, regenerate: (seed, opts) => regenerate(seed, opts), setSpeed: (n) => { speed = n; }, cellPx, multiplayer: isGuest() ? null : { host: startHost } });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') { e.preventDefault(); debug.toggle(); }
    else if (e.code === 'F4') { e.preventDefault(); tuningPanel.toggle(); }
  });
  input.setPlayerScreen(() => {
    if (!mine) return { x: 0, y: 0 };
    const cp = cellPx(); const p = mine.player, c = mine.cam || { x: 0, y: 0 };
    return { x: (p.x - c.x) * cp, y: (p.y - 5 - c.y) * cp };   // chest, matches the aim origin
  });
}

// ---------- boot ----------
// The menu's own settings panel works on the device settings alone (no game is loaded yet): a stub input captures the next key for rebinding.
function menuSettingsPanel(storage, getDevice, setDevice) {
  return (onClose) => {
    const s = { cellPx: 4, zoom: defaultZoom(), bindings: null, reducedMotion: prefersReducedMotion(), resolution: 'auto', fpsCap: 0, ...getDevice() };
    let off = null;
    const stub = {
      cancelCapture() { if (off) { off(); off = null; } },
      captureNextKey(cb) { const f = (e) => { e.preventDefault(); e.stopPropagation(); off(); off = null; cb(e.code); }; window.addEventListener('keydown', f, true); off = () => window.removeEventListener('keydown', f, true); },
      setBindings() {},
    };
    const persist = () => { const d = pickDevice(s); setDevice(d); writeDeviceSettings(storage, d).catch((e) => console.error(e)); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); h.close(); } };   // Esc closes it like Takaisin (a key being captured for rebinding never gets here)
    document.addEventListener('keydown', esc, true);
    const h = openSettings(overlayRoot, { state: { settings: s }, input: stub, deviceOnly: true, titleKey: 'menu.settings',
      onChange: (key) => { if (key === 'reducedMotion') document.documentElement.classList.toggle('reduced', s.reducedMotion); persist(); },
      onSave: async () => { persist(); },
      onClose: () => { document.removeEventListener('keydown', esc, true); persist(); overlayRoot.replaceChildren(); onClose(); } });
    return h;
  };
}
async function startChoice(choice, saver) {
  const { slots } = saver;
  if (choice.kind === 'copyMp') {                        // "Pohjaksi yksinpelin tallennus": a new multiplayer world from a copy of a single-player slot (the slot is only read)
    const meta = await slots.copyToMp(choice.from);
    choice = { kind: 'play', id: meta.id };
  }
  if (choice.kind === 'play') {
    saver.setSlot(choice.id);
    let saved = null;
    try { saved = await saver.load(); } catch (e) { console.error(e); }
    if (!saved) { saver.setSlot(null); throw new Error(t('menu.err.load')); }
    state = saved.state;
    if (saved.kind === MP_KIND) { world = { kind: MP_KIND, party: saved.party || new Map(), lobby: saved.lobby || cleanLobby(null) }; enableCashLog(state, saved.cash || []); }   // a multiplayer world: this tab hosts it
    slots.setLast(choice.id).catch((e) => console.error(e));
    return saved;
  }
  const id = await slots.freeId();                       // throws 'full' at 8 slots
  saver.setSlot(id);
  try {
    const devCode = consumeDevMapCode(), slotName = devCode ? (choice.name + ' (kartta ' + devCode + ')').slice(0, 32) : choice.name;   // debug panel: a throwaway game on map code 2 or 3 (a normal new game takes its map from the menu: 2 or 3)
    state = newGame(choice.seed, { mapVersion: devCode || choice.mapVersion, name: slotName });
    if (!deviceSettings) state.settings.reducedMotion = prefersReducedMotion();
    else Object.assign(state.settings, deviceSettings);
    if (choice.mp) { world = { kind: MP_KIND, party: new Map(), lobby: cleanLobby(null) }; enableCashLog(state); }   // "Uusi moninpelimaailma"
    await saver.save(state, null, { fresh: true, ...(mpExtras() || {}) });      // explicit empty delta, no .bak copy; the first blob goes in before the card exists, so a card never lacks its data
    await slots.createSlot({ id, name: slotName, state, kind: choice.mp ? MP_KIND : null });
  } catch (e) { saver.setSlot(null); state = null; world = { kind: 'sp', party: null, lobby: null }; throw e; }
  return null;
}
let deviceSettings = null;
const usesLocalStorage = () => { try { return !window.indexedDB || localStorage.getItem('kaivos:slots') !== null; } catch (e) { return false; } };   // the data really lives in localStorage (no IndexedDB, or the fallback took over)
async function boot() {
  loadTuning();
  audio = initAudio({ getMine: () => mine, getState: () => state });   // sounds: unlocked by the first click / key press; settings live in Asetukset
  const saver = await preloadSaver();
  warmGenerator();                                       // the generator worker loads while the menu shows
  const { slots, storage } = saver;
  let notice = '', legacyBad = false;
  const runLegacy = async () => {                         // legacy 'save' -> slot (first run) or -> a new slot when an old tab saved a newer game later; a failed copy blocks Uusi peli until it works
    try {
      const r = await slots.syncLegacy(); legacyBad = false;
      if (r.result === 'full') return t('menu.warn.legacyFull');
      if (r.result === 'imported') { const m = r.index.list.find((x) => x.id === r.id); return t('menu.info.legacyImported', { name: m ? m.name : r.id }); }
      return '';
    } catch (e) { console.error(e); legacyBad = true; return t('menu.err.legacy', { msg: e && e.message ? e.message : String(e) }); }
  };
  notice = await runLegacy();
  deviceSettings = await readDeviceSettings(storage).catch(() => null);
  if (!deviceSettings) {                                  // first run after the update: the device settings are copied once from the current save (the last played slot)
    try {
      const { last } = await slots.listSlots();
      if (last) { saver.setSlot(last); const cur = await saver.load(); saver.setSlot(null); if (cur) { deviceSettings = pickDevice(cur.state.settings); await writeDeviceSettings(storage, deviceSettings); } }
    } catch (e) { console.error(e); saver.setSlot(null); }
  }
  if (deviceSettings) document.documentElement.classList.toggle('reduced', deviceSettings.reducedMotion === true);
  const qs = new URLSearchParams(location.search), joinLinkCode = qs.get('mp') === 'join' && qs.has('code') ? (qs.get('code') || '').slice(0, 12) : null;
  if (qs.get('mp') === 'join' && joinLinkCode === null) { await bootGuest(); return; }   // a dev guest tab (BroadcastChannel, ?mp=join&name=...): no slot, no menu
  const ls0 = localStore(); let savedName = ''; try { savedName = (ls0 && ls0.getItem(MP_NAME_KEY)) || ''; } catch (e) { savedName = ''; }
  const menuRoot = $('menu-root');
  let saved = null;
  for (;;) {
    loading.hidden = true;
    const choice = await openStartMenu(menuRoot, { slots, notice, legacyBlocked: () => legacyBad, retryLegacy: async () => ({ notice: await runLegacy() }),
      usage: async () => ({ localChars: usesLocalStorage() ? localStorageChars(localStorage) : null, legacyChars: await slots.legacyChars() }), desktop: matchMedia('(pointer: fine)').matches, defaultSeed: () => (Math.random() * 2 ** 32) >>> 0,
      joinCode: joinLinkCode, joinName: savedName.slice(0, 16),
      openSettings: menuSettingsPanel(storage, () => deviceSettings || {}, (d) => { deviceSettings = d; }) });
    notice = '';
    if (choice.kind === 'join' && choice.code) { $('menu-root').replaceChildren(); await bootGuest(choice); return; }   // Liity peliin: by game code over the internet, in this page (the password never goes into a URL)
    if (choice.kind === 'join') { location.href = location.pathname + '?mp=join'; return; }   // the dev join: a host in another tab of this browser
    $('loading-text').textContent = t('menu.loading'); loading.hidden = false;
    try { saved = await startChoice(choice, saver); break; }
    catch (e) { console.error(e); notice = e && e.message === 'full' ? t('menu.new.full') : /quota/i.test(String(e && (e.name + e.message))) ? t('menu.warn.quotaErr') : (choice.kind === 'play' ? e.message : t('menu.err.create', { msg: e && e.message ? e.message : String(e) })); }
  }
  if (saved && deviceSettings) Object.assign(state.settings, deviceSettings);   // loaded games take the device settings (a new game got them in startChoice)
  deviceJson = JSON.stringify(pickDevice(state.settings));
  if (!deviceSettings) { deviceSettings = pickDevice(state.settings); writeDeviceSettings(storage, deviceSettings).catch((e) => console.error(e)); }
  tuning.cellPx = state.settings.cellPx;
  document.documentElement.classList.toggle('reduced', state.settings.reducedMotion);

  setupUi();

  await buildMine(state.mine.seed, saved ? saved.mineDelta : null);
  window.addEventListener('resize', () => renderer && renderer.resize());
  window.addEventListener('orientationchange', () => renderer && renderer.resize());
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.addEventListener('pagehide', () => {   // the host leaves: the world is saved (a save already running gets a second one queued behind it), then the guests are told
    if (saving && state && !regenerating && !leaving) saveGame(saveView(state), saveTarget(mine, homeMine), mpExtras()).catch(() => {}); else save();
    if (net && net.role === 'host') net.host.close();
  });
  if (saved && state.scene === 'map' && await resumeLevel()) save();   // the resume is used up on disk at once
  const crashed = saved ? closeInterruptedHoards(state) : [];       // a cache run cut short by a reload: never resumed; its saved totals get the end screen on the map
  if (crashed.length) save();
  loading.hidden = true;
  if (saved && state.map.appraisal) {   // migration v18: every old claim was appraised once; say what came out (one time)
    const list = state.map.appraisal.map((n, i) => (n ? n + ' × ' + tierName(i).toLowerCase() : null)).filter(Boolean).join(', ');
    delete state.map.appraisal; toast('ui.toast.appraised', { list }); save();
  }
  if (saved && state.player.gearNote) { delete state.player.gearNote; toast('ui.toast.vestGear'); save(); }   // migration v19: the cooling vest became heat gear tier 1 (one time)
  let perkN = 0;
  announcePerks(state, (key, vars) => { const k = ++perkN; setTimeout(() => toast(key, vars), 1200 * k); });   // old saves: one toast per perk already reached (level >= 10), one at a time; remembered in uiMemory
  if (state.scene === 'map') showMap(); else syncMode();
  if (isMpWorld()) startHost();                          // a multiplayer world: this tab is its host (dev transport: BroadcastChannel, guests at ?mp=join)
  if (crashed.length) { if (state.scene !== 'map') showMap(); try { showHoardResult(crashed[0]); } catch (e) { hoardUi = null; console.warn('hoard: end screen failed', e); } }   // a bad record never stops the boot
  requestAnimationFrame(frame);
  window.__game = { slots, saver, get state() { return state; }, get mine() { return mine; }, get homeMine() { return homeMine; }, get renderer() { return renderer; }, save, showMap, enterLevel, exitLevel,
    genBiome(biome, seed = 4242, all = true, features = null) { return regenerate(seed, { biome, all, features }); },   // debug / smoke tests: a fresh mine of a biome, every mineral unlocked
    events() { return activeEvents(state); },   // debug / smoke tests: the running map events
    async debugEnterEvent(i = 0) {             // debug / smoke tests: stand on the i-th running event's hex (no steps spent) and go in
      const ev = activeEvents(state)[i]; if (!ev) return false;
      if (state.scene !== 'map') showMap();
      state.map.pos = { q: ev.q, r: ev.r };
      return hostFlow('level', () => enterLevel('event', ev.q, ev.r));
    },
    async debugOpenHoard(alloc = null) {        // debug / smoke tests: stand on the guaranteed mineral cache (no steps spent); with alloc go straight in, else open "Täytä kätkö"
      const g = guaranteedHoard(state); if (!g) return false;
      if (state.scene !== 'map') showMap();
      state.map.pos = { q: g.q, r: g.r };
      if (!state.map.explored.includes(g.q + ',' + g.r)) state.map.explored.push(g.q + ',' + g.r);
      if (mapHandle && mapHandle.refresh) mapHandle.refresh();
      return alloc ? hostFlow('level', () => enterLevel('hoard', g.q, g.r, { alloc })) : openHoardUi(g.q, g.r);
    },
    hoardTier(q, r) { return hoardTier(state, q, r); },
    advanceMarket(sec) { for (let left = sec; left > 0; left -= 60) tickMarket(state, Math.min(60, left)); },   // debug / smoke tests
    get net() { return net; }, get world() { return world; }, mpHost: startHost, mpStop: stopHost };   // multiplayer dev session (BroadcastChannel)
}

$('loading-text').textContent = t('ui.loading');
boot().catch((e) => {
  console.error(e);
  const p = $('loading-text'); p.textContent = t('ui.loadError', { msg: e && e.message ? e.message : String(e) });
  const b = document.createElement('button'); b.className = 'btn pink'; b.type = 'button'; b.textContent = t('ui.reload'); b.onclick = () => location.reload();
  p.append(document.createElement('br'), b);
  loading.hidden = false;
});

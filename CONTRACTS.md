# MVP contracts (binding for all work packages)

Game: 2D side-view mine (small cells) + endless hex map. Plain JS ES modules, no build step, no libraries.
Published as a static multi-file Claude artifact; all imports are RELATIVE (`./`, `../`). No fetch of JSON: data lives in `.js` modules.
All player-visible text in Finnish via `t(key)` from `js/shared/i18n.js` (strings in `js/shared/text/fi.js`, which merges fi-mine.js, fi-shop.js, fi-map.js, fi-ui.js: each package edits ONLY its own fi-<pkg>.js). Code/comments English.
Logic never touches the DOM (model/ and data/ folders are DOM-free and importable from node tests).
Target: iPhone 16e 60 fps (Canvas 2D proven by spike: 1 texel per cell per 32x32 chunk ImageData, drawn scaled, smoothing off) + desktop.
LOOK (user decision, binding): crisp falling-sand style like the spike in /mnt/project-files/koe/spike.js: per-cell speckled shades (4 shades per material chosen by hash), dark outline cells where solid meets open space, dark speckled back wall behind dug space below the surface, grass on topsoil, flat bright sky #6ec6ff, full devicePixelRatio (max 3), camera snapped to whole device pixels, canvas image-rendering: pixelated. Original pixel-art miner sprite (reuse SPRITE/PICK from spike.js). Copy and adapt the spike's rasterChunk/draw/sand code rather than reinventing.

## Units
- 1 cell = `settings.cellPx` CSS px (default 4). 1 m = 4 cells. Mine MVP size W=160, H=240 cells (40 m x 60 m). Chunk = 32x32 cells.
- Player AABB 3 x 8 cells, sprite 5 x 8 cells (2 m). Jump height ~6 cells. Gravity etc live in `js/shared/dev/tuning.js` (single exported object `tuning`, mutable at runtime by the tuning panel).

## Shared modules (package A owns)
- `js/shared/rng.js`: `export function mulberry32(seed) -> () => float[0,1)`; `export function hash32(seed, x, y) -> uint32`; `export function noise2(seed, x, y, scale) -> [0,1)` (value noise, same algorithm as tools/koe-gen-reference.js).
- `js/shared/bus.js`: `export const bus = { on(type, fn) -> off(), emit(type, payload) }`.
- `js/shared/i18n.js`: `export function t(key, vars?)` ({name} placeholders). `js/shared/text/fi.js`: `export default { 'key': 'teksti', ... }`. Each package adds keys ONLY to its own file js/shared/text/fi-<pkg>.js (prefix `mine.`, `shop.`, `map.`, `ui.`).
- `js/shared/state.js`: `export const SAVE_VERSION = 1; export function newGame(seed) -> state`.
- `js/shared/save.js`: `saveGame(state, mine) -> Promise`, `loadGame() -> Promise<{state, mineDelta}|null>`; IndexedDB with localStorage fallback; autosave on scene change + every 60 s. `js/shared/migrate.js`: `export const migrations = [ /* v1->v2 ... */ ]; export function migrate(saved) -> state`.
- `js/shared/dev/tuning.js`: `export const tuning = { gravity: 70, runSpeed: 16, jumpVel: 27, climbSpeed: 12, stepUp: 2, rasterBudget: 4, sandBudget: 6000, digRateMul: 1, cellPx: 4 }` (cells/s units).

## State (plain JSON; ONLY this is saved, plus mine cell deltas)
```js
state = {
  v: 1, seed: 12345, money: 0, scene: 'mine',          // 'mine' | 'map'
  settings: { cellPx: 4, bindings: null, reducedMotion: false, smartAim: true },
  player: {
    hotbar: ['pickaxe','shovel','ladder','platform','rope','beacon',null,null,null], sel: 0,
    upgrades: { pickPower: 0, pickSpeed: 0, shovelSpeed: 0, capacity: 0 },
    relics: [],                 // relic ids
    steps: 0,                   // map steps owned
    beacons: { owned: 0, placed: [] },   // placed: [{x,y}] in current mine; max = 1 (+1 with relic 'twinBeacon')
  },
  backpack: { items: {} },      // { matId: amount (float, 2 decimals) }
  storage:  { items: { wood: 10, rope: 0 } },   // home storage chest; crafting draws from here first, then backpack
  map: { pos: { q: 0, r: 0 }, explored: ['0,0'], claims: [], used: [] },  // claims: [{q,r,mat,w}]
  mine: { seed: 777, genVersion: 1, built: 0 },   // built = wood units spent on placed structures (for 50 % refund)
  stats: { playMs: 0 },
}
```

## Data (I wrote these; read, extend only if needed)
- `js/mine/data/materials.js`: array of materials, index = numeric matId (0 = air). Fields: `id, name (i18n key), cls ('soil'|'stone'|'ore'|'gem'|'base'), rarity, hardness, weight, price, yield, granular, color, from (m), to (m)`.
  `export const MAT_INDEX = { soil: 1, ... }`.
- `js/mine/data/tools.js`: pickaxe, shovel (Depths numbers) + shape.
- `js/mine/data/recipes.js`: ladder, platform (wood), rope (bought), beacon (bought in shop).
- `js/shop/data/upgrades.js`: 4 lines x 10 levels (2 tiers), cost formula.
- `js/map/data/discoveries.js`, `js/map/data/terrain.js`, `js/map/data/relics.js`.

## Core formulas (from Depths; implement in model code exactly)
- Hit strength `s = power * classMult[cls] * (1 + 0.08*pickPower) / effHardness`; effHardness = hardness * (cls !== 'soil' && depthM > 40 ? 1 + 0.008*(depthM-40) : 1).
  s < 0.22 => bounce ("Liian kova"), nothing removed. Otherwise density removed per cell = clamp(s,0,1.6) * 120 * falloff (falloff 1 at centre -> 0.4 at edge of tool ellipse).
- Removed density units -> backpack amount: `removed/255 * yield * (1 + boost.yield)`.
- Backpack capacity = 100 * 1.1^capacity (weight units). Add partially if near full; when full emit `bus.emit('toast', {key:'mine.backpackFull'})` max once / 3 s.
- Boost formula (package C/D, `js/map/model/claims.js`): `B(n) = K*n/(n+h)`; freq K=1.5 h=4; yield K=0.6 h=4; depth K=0.4 h=3; n = sum of claim weights w per mat. `boostsFor(claims) -> { [matId]: { freq, yield, depthShift } }`.

## Mine model API (package B owns js/mine/model, js/mine/art, js/mine/fx, js/mine/data/tools.js)
```js
// js/mine/model/gen.js (pure; also run in gen.worker.js)
generate({ seed, w, h, boosts }) -> { w, h, mat: Uint8Array, den: Uint8Array, build: Uint8Array, surface: Int16Array, trees: [{x}] , shop: {x0,x1,y}, chest: {x,y} }
// build layer values: 0 none, 1 ladder, 2 platform, 3 rope, 4 beacon
// js/mine/model/mine.js
createMine({ seed, boosts, w=160, h=240 }) -> Promise<Mine>     // tries Worker, falls back to main thread
applyDelta(mine, delta) ; getDelta(mine) -> { chunks: { [k]: base64 } }   // changed chunks only (mat+den+build)
updateMine(mine, state, input, dt)   // physics, digging with selected hotbar tool, building, sand; emits bus events
nearShop(mine) -> bool ; nearChest(mine) -> bool ; nearBeacon(mine) -> index|-1
teleportToShop(mine) ; teleportToBeacon(mine, i)
// js/mine/art/render.js
createRenderer(canvas, mine) -> { draw(state, cam), resize(), invalidateAll() }
```
Mine object (in memory, not saved directly): `{ w,h,mat,den,build,surface,shop,chest,trees, player:{x,y,vx,vy,onGround,climbing,facing}, cam:{x,y}, dirtyChunk:Uint8Array, active... }`.
Multiplayer (M2, docs/moninpeli-rakenne.md): `mine.players[]` holds one body per player; `mine.player` is an accessor for the active player's body (the local player outside `updateMine`). `updateMine(mine, state, inputs[] | Map(id -> input), dt)` steps every player; per-player state = `playerCtx(state, id)` from `js/shared/party.js` (single player: `state.player` / `state.backpack` themselves).
Network (M2b, docs/moninpeli-rakenne.md "Protocol"): `js/net/transport.js` (abstract `{ id, send, onMessage, onPeer, close }`, fake hub, BroadcastChannel), `js/net/host.js` (authoritative: `step(localInput)`), `js/net/guest.js` (prediction, interpolation, frames), `js/net/actions.js` (guest actions, HOST_ONLY). Every purchase from the team cash goes through `spend(state, amount, what)` (`js/shared/cashLog.js`): a cash log in multiplayer, plain subtraction in single player.
Multiplayer world (M3, docs/moninpeli-rakenne.md "Step M3"): a local host save slot of kind `'mp'` (`js/shared/mpWorld.js`): the blob adds `kind: 'mp'`, `party` (guest slices by stable guest key) and `cash` next to the unchanged `state` / `mineDelta` (`SAVE_VERSION` 26). Single-player slots never carry them and are never hosted (F3 / the menu host a COPY). Screens that change the economy (shop, museum, inventory drop / hotbar, crafting) call an economy port (`js/net/econPort.js`: `localEconomy(state)` by default, `remoteEconomy(client)` for a guest).
Network carrier (docs/moninpeli-rakenne.md "Network step"): WebRTC through the vendored PeerJS (`js/vendor/peerjs/`, MIT, loaded only by dynamic import when a world goes online or a guest joins by code: the one third-party library, vendored with its licence, never from a CDN) behind the same transport interface (`js/net/rtcTransport.js`; `createMuxTransport` lets the host listen on BroadcastChannel and WebRTC at once). Join by 6-character game code (`js/net/gameCode.js`); optional world password = salt + PBKDF2 key in the mp blob's optional `lobby` (`js/net/crypto.js`), never the password; no `SAVE_VERSION` bump. The host, guest, transport, panel and online modules are loaded by dynamic import from `startHost` / `bootGuest` only (single player parses none of them; `gameCode.js`, `crypto.js` and `econPort.js` stay static: the save, the join form and the shop use them). A guest tab that is hidden calls `client.pulse()` once a second.
Events emitted by mine model: `bus.emit('pickup', {mat, amount})`, `('bounce', {x,y})`, `('toast', {key, vars})`, `('dig', {x,y,mat,s})` (for fx), `('built', {kind})`.
Trees on surface: hitting a tree trunk with pickaxe 5 times gives 3 wood into backpack item `wood` (weight 1.2, price 1.4).
Shop building and storage chest are drawn at fixed spots on the surface near x = W/2 (protected cells, cannot be dug).

## Building (package B model; package E menu UI)
- Hotbar items `ladder`, `platform`, `rope`, `beacon`. Left click / right stick use = place at aimed cell if valid (ladder: vertical column of 1 cell wide x 8 cells per placement, 1 wood per 2 m (8 cells) ; platform: 8x1 horizontal, 2 wood; rope: hangs down from aimed ledge until solid, 10 m max, consumes 1 rope item; beacon: needs owned > placed count).
- Materials consumed from `state.storage.items` first, then `state.backpack.items`. Not enough -> toast `mine.noMaterials`.
- Ladder/rope cells: climbable (W/up climbs, S/down descends). Platform: one-way solid (stand on top, pass from below, drop with S).
- C key / hammer button opens craft menu (package E) listing recipes with costs & current stock; picking one selects that hotbar slot.

## Economy API (package C owns js/shop/*)
```js
// js/shop/model/economy.js (pure, operates on state)
sellPrice(matId) ; sellAll(state, source) -> {sold, gained} ; sell(state, source, matId, n) -> {sold, gained} (source 'backpack'|'storage'; wood & rope never sold) ; mineralStock(state, source) ; storeAll(state) ; takeFromStorage(state) -> moved
upgradeCost(line, level) -> { money, mats: { matId: n } } ; canBuyUpgrade(state, line) ; buyUpgrade(state, line)
STEP_PRICE = 10 ; buySteps(state, packs=1)   // 5 steps / pack
WOOD_PRICE = 2 ; buyWood(state, n) ; ROPE_PRICE = 15 ; buyRope(state, n)
BEACON_PRICE = 2500 ; buyBeacon(state)       // owned += 1 up to max
newMineRefund(state) -> { money, wood }       // beacon price per owned beacon refunded, owned=0 placed=[]; 50 % of state.mine.built wood back to storage
storeAll(state)  // move backpack minerals + wood/rope to storage
```
`js/shop/ui/shopView.js`: DOM panel with tabs Myy / Päivitykset / Tavarat / Kartta / Uusi kaivos; `openShop(ctx)` where ctx = `{ state, mine, actions: { newMine(), toMap(), teleportToBeacon(i), close() } }`.

## Map API (package D owns js/map/*)
```js
// js/map/model/hex.js: axial coords, neighbors, distance, toPixel(q,r,size), fromPixel(x,y,size), key(q,r)
// js/map/model/mapgen.js: hexAt(seed, q, r) -> { terrain, passable, disc: null | {type:'deposit', mat, w} | {type:'relic', id} | {type:'tower', radius} }
//   (0,0) = home: plain, no disc. Guaranteed: one Common deposit (coal) at distance 2-3, one Uncommon (iron or copper) at 4-6.
// js/map/model/travel.js: path(seed, from, to) -> [{q,r}] (A* over passable) ; travel(state, path) -> spends 1 step per hex, reveals radius 2 (+tower radius), returns events
// js/map/model/claims.js: claim(state, q, r) ; boostsFor(claims) (formula above) ; rarityAt(distance)
// js/map/ui/mapView.js: openMap(root, ctx) where ctx = { state, actions: { goHomeMine(), buySteps() , close() } } ; draws hexes on its own canvas, tap/click hex = show route + cost, tap again = go.
```
Map rules: fog states unknown/revealed; view radius 2; step cost = 1 step (bought 10 $ each in packs of 5); lakes/mountains impassable; "Kotikaivos" button ALWAYS returns to home mine for free; piece stays where it was.
Relics MVP (4): `lightPack` (backpack weight -10 %), `cheapLadder` (ladder/platform wood cost -50 %), `climber` (climb speed +20 %), `twinBeacon` (max beacons 2).

## UI & input (package E owns js/shared/input/*, js/mine/ui/*, js/shared/dev/*, css/, index.html, js/main.js)
```js
// js/shared/input/actions.js
createInput(canvas, settings) -> { frame() -> { moveX, moveY, jump, crouch, use, aim:{x,y}|null /*screen px*/, hotbar:0..8|null, inventory, craft, interact, pause }, setMode('play'|'ui') }
```
PC: A/D move, W / Up / Space = jump (T3: right mouse = fire the grappling hook toward the cursor, not jump; while hooked W / S reel, A / D swing, only Space lets go; Q = scanner ping), S = crouch/descend, left mouse = use (aim = mouse), 1-9 hotbar, Tab/I inventory, C craft, E interact (shop/chest/beacon), Esc pause. Mobile: floating left stick (x move, strong up = jump, down = crouch), floating right stick (direction = aim relative to player, hold = use), hotbar taps, buttons: backpack, hammer (craft), context button (interact) shown only when relevant. Touch targets >= 44 px. Smart aim (nearest diggable cell in aim direction) on by default.
main.js: boot -> load or new game -> createMine -> loop (fixed 60 Hz sim, rAF render) -> scenes mine/map, overlays shop/inventory/craft/pause. HUD: money, backpack weight bar, depth m, steps, hotbar, toasts, "+3 Graniitti" popups.
Dev: F3 / triple-tap top-left corner = debug panel (seed, regenerate, speed x1/x4, give money/materials, jump to depth, show chunks, fps). F4 = tuning panel (sliders over `tuning`, saved to localStorage).
Accessibility: minerals also differ by pattern (data `pattern` field), reduced motion setting disables shake/flash, contrast.

## Tests (each package writes node --test files for its own model code under tests/)
- determinism of generate(), hit strength thresholds, backpack math, economy costs, boosts formula, hex math & determinism, save roundtrip + migration.

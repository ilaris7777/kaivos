# Multiplayer structure (M2a: many players in one mine; M2b: the transport-independent network sync)

Written 2026-12-17 against release 0.43. This is the single-player-safe refactor that `suunnitelmat/vaihe3-moninpeli.md` (chunk M2, "Risks") asks for before any networking: the simulation runs N players in one mine; single player is the case N = 1 and behaves exactly as before (same save shape, `SAVE_VERSION` 25, same generator goldens; a 5 000-tick scripted run gives bit-identical terrain, position and backpack before and after the change; the per-tick cost of `updateMine` is unchanged within noise, about 26 µs per tick in node on a v7 640-wide mine).

## Shared and per-player state

| Where | Per player | Shared by the team |
|---|---|---|
| `state` (saved) | `state.player` (hotbar, sel, upgrades, owned tools, gadgets, steps) and `state.backpack` | money, storage, map, market, orders, contracts, museum, mine (elevator, built, chamber, ...), stats, settings, level |
| inside a guest's `player` slice | as above | `beacons` (one set per team), `relics`, `gear` (map gear tiers), `elevator` (the kit): the guest slice holds the **host's objects by reference** (`SHARED_PLAYER_KEYS`) |
| `mine` (runtime) | the body in `mine.players[i]` (x, y, vx, vy, onGround, climbing, facing, hook, stun, heat / air of the hold tools, heatE / coldE exposure, aimAng, rhythm, ...) and the fields in `PLAYER_RT`: `digCd, buildCd, lastUse, precise, pend, pendT, aimLock, throwHold, throwAim, aimPreview, buildPreview, throwPreview, chargePreview, hookPreview, elevRode, elevDriven, scan, wedge, wedgeNote, climN, climSample, climLocal, climCool`; the fog's lamp bookkeeping `lcx, lcy, pend, last` | terrain (mat, den, build, prot), sand, trees, charges, elevator cabin and its request queue, beacons, fog mask, glint (computed for the local player), chunk bookkeeping |

In single player the one slice **is** `state.player` / `state.backpack`: nothing new is saved. Guest slices live at runtime in a `WeakMap` keyed by the state object (`js/shared/party.js`); since M3 a multiplayer world saves them in its slot, keyed by each guest's stable key (see "Step M3" below).

Charges carry their owner (`c.by`, multiplayer only, not in the save delta): a blast's minerals go to the owner's backpack; every player in range is thrown.

## API

`js/shared/party.js` (pure):
- `HOST_ID = 'p0'`: the host / single player.
- `playerCtx(state, id = HOST_ID) -> { id, player, backpack, state }`. For the host `state` is the real state object; for a guest it is a Proxy view whose `player` / `backpack` are the guest's and every other key reads and writes the shared state. Pass `ctx.state` to any model function (dig, build, economy, upgrades, museum, ...): it then acts for that player and spends the shared money. An unknown id gets a fresh slice, never the host's.
- `addPartyMember(state, id, slice?)`, `removePartyMember(state, id)`, `partyIds(state)`, `newPlayerSlice(state)`, `PER_PLAYER_KEYS`, `SHARED_PLAYER_KEYS`.

`js/mine/model/players.js` (pure):
- `mine.players[]`, `mine.pi` (active context), `mine.localIndex` (whom this screen follows). `mine.player` is an accessor for `players[pi]`; outside `updateMine` that is always the local player, so the renderer, HUD and every existing caller keep working (assigning `mine.player` writes `players[pi]`).
- `initPlayers(mine, body)` (called by `createMine`), `addPlayer(mine, id, at?) -> body`, `removePlayer(mine, id)`, `setLocalPlayer(mine, i)`, `localPlayer(mine)`, `bodies(mine)` (every body; just `mine.player` for a hand-built test mine), `isMulti(mine)`, `playerIndex(mine, id)`.
- `enterPlayer(mine, i)` / `leavePlayers(mine)`: the context swap of `PLAYER_RT` and the fog lamp fields (stashed on `body.rt`). Never needed with one player.

`js/mine/model/mine.js`:
- `updateMine(mine, state, input, dt, view)`: unchanged for one player. Multi-input form: `input` is an array (index = `mine.players` index) or a `Map(playerId -> input)`; a missing entry is idle; a plain input object drives the local player and the others idle. Order per tick: trees; per player (hotbar pick, elevator requests); the elevator once (carries every rider); per player in its context (physics, exposure, aim, dig / wedge / build, charges, hook, scanner, fog lamp, use edge); then once: glint (local), charges (owner pays), sand (every body is an obstacle).
- `nearShop / nearChest / nearMuseum / nearBeacon / teleportToShop / teleportToBeacon(mine, ..., p = mine.player)`: test a given body (the shop serves the player standing at it).

Explicit body parameters (default `mine.player`): `updatePlayer(mine, state, input, dt, p)`, `exposureTick(mine, state, dt, p)`, `blastImpulse(..., p)`, `knockPlayer(..., p)`, `detachHook(mine, boost, p)`, `isRiding / nearElevator / callElevator / elevatorDistance(mine, p)`, `fogTick(mine, len, p, count)`, `tickCharges(mine, state, stateOf)`. Dig, build, wedge, scanner, throw and the climate sample run in the active player's context (they read `mine.player` and the swapped `PLAYER_RT` fields).

UI: `bus.actor` is the id of the player whose action is being simulated (null outside a multi step) and `bus.local` the local id; `remoteActor()` is true for another player's event. The HUD and the sounds ignore other players' toasts and pickup popups. The renderer draws the other bodies (sprite, rope, a coloured name tag from `body.name || body.id` over the darkness) when `players.length > 1`; the camera follows `players[localIndex]`.

## Tests

`tests/multiplayer.test.js` is the headless harness: mines with 2-4 players driven by scripted inputs for up to 600 ticks. It checks the alias and the one-player equivalence of the array / Map forms, the party boundary (no saved-state change, shared money / storage / map, own backpack / upgrades / selection), independent movement, digging into the right backpack with a neighbour next to or on top of the digger, shared cash on a guest sale, per-player runtime swap, a guest's build paying from storage then its own backpack, determinism of a 4-player run, two riders in one cabin, a guest's charge knocking every player in range and paying its owner, fog revealed by every lamp, add / remove, and remote-toast marking.

## What the networking step builds on, and known gaps

- The host runs `updateMine(mine, state, Map(id -> input), dt)` with guest actions as inputs; guest snapshots are `mine.players[i]` plus `playerCtx(state, id)`.
- The shop and the other overlays still use the local `state`; serving a guest at the shop means passing `playerCtx(state, guestId).state` to the shop model (the money is shared automatically).
- A new mine or a level scene creates a fresh `mine.players` with one body: the host re-adds the guests (`addPlayer`) after `createMine`.
- Toast throttles kept in module variables (backpack full, too hard) are global, so one player's toast can delay another's (UI only).
- Players do not collide with each other (bodies overlap freely); sand and the elevator cabin treat every body as an obstacle.
- Map-only fields of a guest slice (`steps`) are unused: the map stays host-only. (Guest slices are saved since M3.)


# Step M2b: host-authoritative sync over an abstract transport (js/net)

Written 2026-12-17. The real carrier (WebRTC through a signalling service, or an artifact room) is not chosen yet, so everything is written against a four-method transport. Single player runs none of this code: `SAVE_VERSION` stays 25 and nothing new is saved.

## Files

| File | What |
|---|---|
| `js/net/transport.js` | `{ id, send(toId \| '*', msg), onMessage(fn(from, msg)), onPeer(fn(id, 'join' \| 'leave')), close() }`. `encodeMessage` / `decodeMessage` (JSON object with a string `t` of at most 12 characters, size cap 4 MB). `createFakeHub({ latency, jitter, drop, reorder, seed })`: several clients in one process on a virtual clock (`hub.advance(ms)`, `hub.setLink(from, to, { drop, latency })`, `sendRaw` for junk). `createBroadcastTransport(channel)`: a real carrier between tabs / windows of one browser (peers announce themselves every second, leave with `bye` or after 4 s of silence; `from` is self-declared, so it is for one's own tabs only). |
| `js/net/protocol.js` | Versions (`PROTO` 1, `APP_VERSION` '0.43', `SAVE_VERSION`, `GEN_VERSION`), limits, rates, the input sanitiser and wire form, `clampAim`, chunk / cell codecs, player snapshot pack / unpack. |
| `js/net/host.js` | `createHost({ transport, getState, getMine, name, now, onEvent })` -> `{ step(localInput, dt, simulate), kick(pid), close(), roster(), guests, stats }`. |
| `js/net/guest.js` | `createGuest({ transport, name, settings, now, onEvent })` -> `{ step(input, dt), act(name, params) -> Promise<result>, leave(), drawOffset(), status, state, mine, pid, stats }`. |
| `js/net/actions.js` | `runAction(state, mine, playerId, name, params)`: the whitelisted guest actions, `HOST_ONLY`. |
| `js/shared/cashLog.js` | The team cash log: `enableCashLog`, `cashLog`, `spend(state, amount, what)` (used by every purchase in economy.js, bridges.js, wanderer.js, eventLevel.js), `logCash`, `sanitizeCashLog`. |
| `js/net/ui/netPanel.js` | The roster and the last five cash log lines ("Aino osti: Porakone (5 000 $)"), host / guest buttons. Text with `textContent` only. |
| `tests/net.test.js` | 14 tests over the fake hub (below). |

Model changes for the sync (all no-ops in single player): `touch()` in sand.js also marks `mine.netDirty[k]` when the host has set it; `createMine` records `mine.createArgs` (what a guest needs to generate the same terrain); `party.js` exports `actorOf(state)` (a guest view answers its own id through a symbol); the renderer takes `body.look` (a guest's stand-in for another player's hotbar) before `playerCtx`.

## Authority and timing

- The host runs the one simulation: `host.step(localInput)` builds `Map(playerId -> input)` from its own input (aim in world cells) and the next queued input of each guest, calls `updateMine(mine, state, map, dt)`, then every 4th tick sends a frame (15 Hz). `step(null, dt, simulate)` keeps the world going while the host is on the map or behind a menu (decision 7: the pause menu does not stop the world); only a mine rebuild passes `simulate = false`.
- Per guest the host keeps an input queue (jitter buffer): one input per tick; a starved tick repeats the held keys without the presses (`EDGE_IN`); more than 6 queued merges one away per tick, more than 8 drops the oldest (presses are carried over).
- Checks on the host: versions in `hello`; at most 4 players; message size (64 KB per guest message) and rate (token buckets: 60 messages/s with a burst of 120, 6 actions/s with a burst of 12; 600 messages over the limit = kicked); every input field sanitised (`cleanInput`: axes clamped, booleans strict, aim finite); an aim farther than 64 cells from the chest is pulled in and counted as a reach violation. The model enforces the rest exactly as for the local player: the tool's reach along the aim line, dig / build cooldowns, tool ownership (`ownsTool` on the guest's slice), money and materials in every purchase.
- Actions (`act`) are idempotent: the guest re-sends an unanswered request every 500 ms (gives up after 5 s); the host remembers the last 32 answers per guest and never runs an id twice.

## Messages

Guest -> host:

| `t` | Fields | Meaning |
|---|---|---|
| `hello` | `v: { proto, app, save, gen }`, `name` (1-16 chars) | Join (sent every second until `welcome` / `refuse`; again when a frame shows a newer world). |
| `in` | `ep`, `s` (seq of the first input), `l: [input, ...]` (at most 12, the oldest unconfirmed first), `nc: [chunk]`, `nk: [key]` | Inputs of consecutive ticks, 15 times a second; asks for chunks / keys it is behind on. Input: `moveX, moveY, aim{x,y}, tapAim, hotbar` (the guest's selection) and `jump, jumpKey, crouch, jumpHeld, use, precise, hook, hookRelease, scan, tap` (defaults left out). |
| `act` | `id`, `a` (name), `p` (params) | One action (below). |
| `bye` | | Leaving. |

Host -> guest:

| `t` | Fields | Meaning |
|---|---|---|
| `welcome` | `ep, pid, seq, tick, host, args` (createMine arguments), `delta` (getDelta: changed chunks, trees, fog, charges), `cv` {chunk: version}, `kv` {key: {v, d}}, `me` {v, d}, `p` (snapshots), `el`, `acked` | A world to build (also after a new mine / level: `ep` + 1). |
| `refuse` | `reason`: `version` (+ `field`, `host` versions) \| `full` \| `kicked` \| `name` | Not admitted; shown as `t('net.refuse.' + reason)`. |
| `f` | `ep, seq, tick, p` (snapshots), `a` {pid: last input consumed}, `me` {pid: version}, `w` [start, version x 32] (rotating chunk versions), `c` [[chunk, prevVersion, version, cells]], `fc` [[chunk, version, data]], `kv` {key: version} (every 2nd frame), `el` (cabin), `ch` (charges) | Frame, 15 Hz, to everyone. |
| `kv` | `ep, k, v, d` | One shared key (broadcast when it changes, or the answer to `nk`). |
| `me` | `ep, v, d: { player, backpack }` | The guest's own slice (hotbar, upgrades, owned tools, gadgets, backpack; not the selection, which the guest drives). |
| `ck` | `ep, l: [[chunk, version, data]]` | Full chunks the guest asked for. |
| `res` | `id, r` | Result of an action: `{ ok: true, ... }` or `{ ok: false, reason }`. |
| `toast` | `key, vars` | A toast the model raised in the guest's context (backpack full, too hard, ...), at most 4 per second. |
| `ping` | `by, q, r` | A guest's map ping ("Mennään tänne"). |
| `kick` / `bye` | `reason` | Removed by the host / the host left (`hostLeft`). |

Encodings: a snapshot is `[id, x, y, vx, vy, facing, flags, swing, aimAng, stun, item, hook [ax, ay, len] | 0, energy [heat, air] | 0]` (numbers to 1/1000; flags: onGround 1, climbing 2, holding 4, lastUse 8, jam 16, sputter 32). Cells: base64 of 5 bytes per cell (local index lo, hi, mat, den, build). A full chunk: `'r:' + base64(RLE(mat 1024 + den 1024 + build 1024))`, the same layout as the save delta. Versions are the host's frame `seq` at the chunk's last change.

Shared keys (`kv`): every top-level state key except `player, backpack, settings, scene, stats` (`mine` without the moving cabin, which rides in the frames), plus `team` (the team's parts of `state.player`: beacons, relics, gear, the elevator kit), `cash` (the cash log), `trees` (0 / 1 cut / 2 gone), `fog` (encodeFog, checked every second) and `roster` ([[id, name]]). The host compares their JSON every 0.5 s and bumps a key's version when it changed.

## Healing drops (absolute state + versions)

- Cell lists are absolute values. A guest applies a chunk's cells when the version is newer than what it has; if the frame's `prevVersion` is not the version it holds, the chunk is marked stale and asked for in full.
- Every changed chunk is re-sent in full 0.5 s and 2 s after its last change (at most 6 per frame).
- Each frame carries the versions of 32 chunks, rotating through the mine: a chunk whose version differs from the guest's is asked for. Either mechanism alone heals the 20 % drop test; with both removed it fails (checked by mutation).
- Shared keys and the own slice: the version vectors in frames; a guest asks again 400 ms after an unanswered request.
- A new mine, a level, or a deeper mine (the cell arrays grow) starts a new world: `ep` + 1, the host re-adds every guest's body at the shop / entrance and sends each a fresh `welcome`.

## Guest feel

- Own body: predicted with `updatePlayer` (same physics, the guest's terrain) from its own input; each frame's `a[pid]` says which input the host's copy has consumed. The guest compares the host's snapshot with its prediction after that input; on a difference it rewinds to the host's state and replays its unconfirmed inputs. Over 1.5 cells: a snap; under it the drawn position eases from the old one over 100 ms (`drawOffset`). While hooked, stunned or riding the cabin the guest follows the host's snapshots.
- Other players: drawn 6 ticks (100 ms) behind the newest frame, interpolated (a jump of over 8 cells is a teleport: no slide).
- Digging: the swing, the aim preview and the dust (`dig` event with `predicted: true`) show at once; the cell changes when the host's frame arrives. Pickup popups come from the guest's own backpack growing in `me`.
- Guests never run sand, water, trees, charges, the market, orders or contracts: they draw what the host sends.

## Shared rules (M4)

- One team cash (`state.money`); everyone may spend it; every purchase goes to the cash log through `spend()`: `{ by: player id, what: 'tool:drill' | 'upgrade:pickPower' | 'item:wood' | 'beacon' | 'elevator' | 'elevChest' | 'gadget:x' | 'steps' | 'bridge' | 'contract' | 'gear:x', amount, t: playMs }`, the last 100 kept. Runtime only (a non-enumerable symbol on the state, also reachable through a guest's view; single player keeps none); the persistence step writes it into the host's world save.
- Host-only (`HOST_ONLY`, refused from a guest with `hostOnly`): `newMine, mapMove, buildBridge, enterLevel, buySteps, claim, museumGrant, acceptOffer, buyStepPack`. Guests have no map scene; they can `ping` a hex.
- One beacon set per team (the beacons object is the team's), museum grants once per world (the museum is shared; a mineral is donated once), team sell pressure (the market is shared: two players selling 10 each move it exactly like one selling 20), the shop serves the player at it (actions run on `playerCtx(state, id).state` and check `nearShop(mine, body)`).
- Guest actions: `sellAll {source}`, `sell {mat, n | 'all', source}`, `buyUpgrade {line, picks}`, `buyWood / buyRope / buySticks {n}`, `buyBeacon`, `buyElevator`, `buyElevChest`, `buyTool {id}`, `buyGadget {id}`, `deliverOrder {id}` (at the shop); `storeAll`, `takeFromStorage` (at the chest); `donate {mat}` (at the museum); `beaconHome` (at a beacon); `beaconGo {i}` (at the shop); `callElevator` (at the cabin); `ping {q, r}` (anywhere).

## Trying it in the browser (dev)

F3 -> "Isännöi tässä välilehdessä" makes the current game the host (BroadcastChannel `kaivos-mp`); the panel's "Avaa vierasvälilehti" (or any tab at `?mp=join&name=Aino`) joins as a guest: no menu, no slot, nothing saved. A guest's E sells the backpack at the shop, stores at the chest, takes a beacon home and calls the elevator. Closing the host tab tells the guests ("Isäntä poistui"). Browsers throttle hidden tabs: put the two tabs in separate windows side by side, or the host's loop (and so the world) slows down when its tab is hidden. Playwright smoke: `/tmp/smoke-mp/smoke-net.cjs` (two pages of one context; host + guest dig, the terrain checksums match, no console errors).

## Tests (tests/net.test.js)

Fake hub delivery, drops, jitter / reordering, junk decoding; a BroadcastChannel pair in node; codecs and sanitisers; a guest joining after 900 ticks of digging gets identical terrain, shared state and cash log; host + 2 guests for 10 000 ticks with 20 % drops, jitter and reordering converge exactly (terrain, money, storage, backpacks, cash log, every position within 0.01 cell); prediction moves at once and converges without snaps; illegal actions (an aim far out of reach, buying without money, every host-only action, not at the shop, unknown names, bad parameters); junk and forged messages (a non-member's inputs, a forged frame or `bye` from another peer); rate limiting and the flood kick, the version refusal, the 4-player cap; the cash log (who, what, amount; the guest's copy; 100 kept; not in the save; none in single player); beacon / museum / sell pressure / shop-at-the-player rules; host leaving, host silence (timeout), a guest leaving and rejoining with its slice; a new mine on the host; kick.

## Known gaps after M2b

- No real network carrier yet; `BroadcastChannel` trusts the self-declared sender id (own tabs only). The real transport must authenticate peers (the room's user id) and keep the 64 KB guest / 4 MB welcome limits in mind (a big welcome may need splitting into pages).
- (Done in M3, below:) the guest's shop / museum / craft UI through the economy port; guest slices and the cash log saved in the world; rejoin by a stable guest key instead of the name; countdowns for the host-only flows.
- Hidden host tabs are throttled by the browser (see above); a real deployment needs the host's tab visible or a worker-driven loop.
- Others' toasts and sounds on the host (a guest's blast, dig sounds) follow the M2a rules; a guest hears its own predicted dig and the host's events only as visuals.

# Step M3 (+ parts of M4/M5): the multiplayer world saved locally, the guest's shop, host-only countdowns

Written 2026-12-17. Still transport-independent (the dev carrier is BroadcastChannel). User decisions: one team cash; the host's world lives on the host's machine (the real carrier will most likely be WebRTC P2P, so the world is a LOCAL save slot, not a cloud db); when the host leaves the world is saved and the guests go back to the menu; single-player saves never mix with multiplayer worlds; a world can start from a copy of a single-player slot.

## Save format (SAVE_VERSION 26)

A multiplayer world is a normal save slot of a new kind. The blob of an mp slot:

```
{ v: 26, kind: 'mp',
  party: { [guestKey]: { name, player: { hotbar, sel, upgrades, owned, gadgets, steps, ... }, backpack: { items } } },
  cash: [ { by, what, amount, t, n }, ... ],          // the team cash log (last 100); n = the buyer's name
  state: { ...exactly the single-player state (the host's own player is state.player / state.backpack) },
  mineDelta: { ...exactly the single-player delta } }
```

- A single-player blob is unchanged (`{ v, state, mineDelta }`, no `kind` / `party` / `cash`). The v25 -> v26 migration changes nothing in the state; an old save loads as a single-player game with no party.
- A slice holds only the per-player keys; the team keys (`beacons, relics, gear, elevator`, party.js `SHARED_PLAYER_KEYS`) are never saved in a slice (they are the host's, re-pointed on join).
- On load every slice is validated like the host's own player: it is put into a copy of the world's unmigrated state in place of `state.player` / `state.backpack` and run through `migrate()` (same migrations, sanitizers, caps), then taken out again. Junk keys / entries are dropped, at most 32 guests (`PARTY_MAX`). The cash log goes through `sanitizeCashLog` (which now keeps `n`).
- Slot meta (the index) carries `kind: 'mp'`; the start menu shows a "Moninpeli" badge and "Isännöi" instead of "Pelaa". Export / import keeps the kind (a bare blob with `kind: 'mp'` is accepted by `parseImport`).
- `slots.copyToMp(fromId, name?)` ("Pohjaksi yksinpelin tallennus"): reads the single-player blob (else its .bak), writes a NEW slot with `kind: 'mp'`, an empty party and cash log (`mpWorld.mpBlobFrom`); the source slot's blob and card are not touched. An mp slot cannot be copied again.
- `saver.save(state, mine, { mp: { party, cash } })` writes an mp blob (the party and log are serialized synchronously, like the state); `saver.load()` returns `{ state, mineDelta, kind: 'sp' | 'mp', party (Map), cash }`.

## Guest identity

- Each guest browser keeps a random key in localStorage (`kaivos:guestKey`, 22 url-safe characters; `?as=2` gives a second dev tab of the same browser its own key `kaivos:guestKey:2`) and sends it in `hello` as `key`. The guest caches nothing else: no world, no slice.
- The host's `party` map is key -> `{ name, player, backpack }` (the live slice objects). A joining key that is in it gets that slice back (backpack, tools, upgrades, hotbar); a new key gets a fresh slice and an entry. The name is display only (the newest name is kept). This replaces M2b's name-based rejoin.
- Refusals: no / malformed key -> `refuse { reason: 'key' }`; a key already playing (the same browser in another tab) -> `'inUse'`.
- Player ids (`g1`, `g2`, ...) are still per session; cash log entries get the buyer's name (`n`) from the roster when the host refreshes the shared keys, so a saved log keeps who bought.

## Host lifecycle (main.js)

- Start menu -> Moninpeli (desktop): "Uusi moninpelimaailma" (the new-game form, `{ kind: 'new', mp: true }`), "Liity peliin" (opens `?mp=join`), the list of own worlds, and "Pohjaksi yksinpelin tallennus" (every single-player slot with "Tee moninpelimaailma" -> `{ kind: 'copyMp', from }`).
- Opening an mp slot hosts it at once (`startHost()` after the mine is built; if the save resumes inside a level, hosting starts on the way out of it). `world = { kind: 'mp', party }`; the cash log is enabled with the saved entries.
- F3 "Isännöi tässä välilehdessä" in a single-player game saves it, copies it into a new mp slot, switches this tab to the copy and hosts it (toast "Moninpelimaailma luotu: ..."). The single-player slot is not written again.
- Autosave every 30 s in an mp world (60 s in single player), on a guest leaving, on `pagehide` (a save already running gets a second one queued; then the guests get `bye`), "Lopeta moninpeli" and Päävalikko. Guests never save.

## Economy port: the guest's shop, museum, inventory and crafting

`js/net/econPort.js`: the shop (`shopView`), museum, inventory (drop, hotbar drag) and crafting menu change the game only through a port.
- `localEconomy(state)`: the model directly (single player, host): results at once, exactly as before.
- `remoteEconomy(client)`: each method is a guest action (`client.act`) and returns a Promise of the host's result. The shop disables its buttons while waiting (optimistic disabling; the tabs and Sulje stay live), shows the answer in its message line and as a toast, and redraws when the guest's copy of the state changes (polling a signature of money, backpack, storage, upgrades, tools, orders, museum every 250 ms). The host sends the changed shared keys and the guest's slice BEFORE the answer, so the screen redraws with them.
- Guest shop view: the shared market and team cash, the guest's own backpack / upgrades / tools. Host-only parts are shown as such: the map pack ("Vain isäntä"), Matkat (no map button; beacons teleport through `beaconGo`), Uusi kaivos (a note instead of the button and the next-mine panel). The order board is not ticked and `markSeen` is not run on the guest (they are the host's).
- New guest actions (actions.js): `storeAll` now at the chest OR the shop, `storeOne {mat}` (shop), `buyUpgradesMax {line, prefer}` (shop), `drop {key, n | 'all'}` (anywhere, also in a level), `setHotbar {hotbar, sel}` (anywhere: same length, each slot empty / an owned tool / a recipe, nothing twice).
- A guest's E at the shop opens the shop, at the museum the museum; C opens the crafting menu (choosing a recipe sends the hotbar), I the inventory.

## Host-only flows: countdowns

- `host.countdown(kind, seconds, fn)`: every whole second the guests get `note { k: kind, s: seconds left }` (and the host an `onEvent('countdown')`), then `fn()` runs on the host. `cancelCountdown()` sends `s: -1`. A new countdown replaces a running one.
- main.js `hostFlow(kind, fn)`: with guests in, a 10 s countdown first, else at once (single player unchanged). Used for Uusi kaivos (`newMine`), entering a level from the map (`level`) and the deeper home mine after a drill claim (`deepen`). Leaving a level is immediate.
- The banner (`.net-notice`, plain text): guests "Isäntä tekee uuden kaivoksen 0:07", "Isäntä vie joukkueen tasolle 0:07", "Kaivos syvenee 0:07"; the host "Uusi kaivos 0:07 – vieraat näkevät laskurin". After the flow the guests re-join the new world as before (`ep` + 1).
- The guests have no map scene: the host's position is shown read-only in their Moninpeli panel ("Isäntä on kartalla, ruudussa (2, -1)" / "kaivoksessa" / "tasolla") from a new shared key `where` `{ scene, level }` and the shared `map.pos`. The `ping` action and its toast on the host stay (no guest UI sends it yet).

## Tests

`tests/mpworld.test.js` (11): guest keys (format, kept in storage, dev suffix, no storage); refusals (no key, key in use) and a fresh slice for an unknown key; an mp world saved and loaded is identical (state as a single-player load gives it, terrain cell for cell, every party slice, the cash log with names; a second save writes the same party / log / delta); rejoin from a saved world (the returning key gets its backpack and drill back under a new name, an unknown key starts empty, absent guests stay in the party); slice validation (bad keys / entries dropped, junk amounts cleaned, unowned tools removed, missing fields get defaults, never the host's values); migration v25 -> v26 (single-player shape kept, old mp blobs' slices migrated); "Pohjaksi yksinpelin tallennus" (the source blob and card byte-for-byte unchanged, the copy loads as mp, an mp slot cannot be copied, export / import keeps the kind); the guest shop through `remoteEconomy` over the fake hub (not at the shop, a tool bought from the team cash, refused without enough money, host-only steps, a sale moves the shared market and pays exactly like a local sale, sell all, store one / all, drop, hotbar valid / invalid, cash log name); upgrades through the port; the countdown sequence 10 ... 0 then the guest rebuilds the new mine, and a cancelled one (-1, never runs); `where` and the host's hex. `tests/net.test.js`: the rejoin test now uses the key. Whole suite: 960 tests.

Playwright smoke `/tmp/smoke-mp/smoke-m3.cjs` (no web server: `page.route` on http://kaivos.test/): a single-player game -> Moninpeli -> Tee moninpelimaailma -> hosting the copy; a guest tab joins, the host puts it at the shop with two minerals, the guest opens the shop with E, buys the drill (team cash 30 000 -> 25 000, the host does not get it), sells all (money up); host saves and reloads the world (the guest sees "hostLeft"), Jatka reopens and hosts it; the guest rejoins with the same key, same backpack and tools; the single-player slot is byte-for-byte unchanged; the host's real Uusi kaivos shows 0:10 on both screens, the mine changes only after it, the guest rebuilds it. No console errors. Screenshots `m3-*.png`. `smoke-net.cjs` still passes (it waits for the copy).

## Known gaps after M3

- The real carrier is still open; persistence is local to the host's machine by decision (no cloud db, no encryption of locked games: decision 3's lock belongs to the carrier / lobby step).
- Guests have no map view: the host's hex is shown read-only; there is no guest UI that sends a "Mennään tänne" ping yet (the action exists).
- Guests start at the shop on every join (the last position is not saved per player).
- The shop's remote redraw polls the guest's state; long lists (the market) redraw only their list, other tabs re-render when nothing is focused.
- Countdowns: the host can still act during the 10 s (e.g. go to the map); a newer flow replaces the older one. An event level ending, a mineral cache finishing and leaving a level are immediate (no countdown).
- The event shop, the hoard loadout and contracts / the merchant are host-only screens; a guest in a level has no event shop.


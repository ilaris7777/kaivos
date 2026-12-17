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

- (Done in the network step, below:) no real network carrier yet; `BroadcastChannel` trusts the self-declared sender id (own tabs only). The real transport must authenticate peers and keep the 64 KB guest / 4 MB welcome limits in mind (a big welcome may need splitting into pages).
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

- (Done in the network step, below:) the real carrier; persistence stays local to the host's machine by decision (no cloud db, so no encrypted world documents: decision 3's lock is the join handshake).
- Guests have no map view: the host's hex is shown read-only; there is no guest UI that sends a "Mennään tänne" ping yet (the action exists).
- Guests start at the shop on every join (the last position is not saved per player).
- The shop's remote redraw polls the guest's state; long lists (the market) redraw only their list, other tabs re-render when nothing is focused.
- Countdowns: the host can still act during the 10 s (e.g. go to the map); a newer flow replaces the older one. An event level ending, a mineral cache finishing and leaving a level are immediate (no countdown).
- The event shop, the hoard loadout and contracts / the merchant are host-only screens; a guest in a level has no event shop.



# Network step: WebRTC transport, join by game code, password lock

Written 2026-12-17. The platform recommendation (the user's final choice is still open, so it sits behind the transport interface and can be swapped): WebRTC data channels through **PeerJS 1.5.5** (vendored, MIT) with PeerJS's free public signalling server `0.peerjs.com` and public STUN `stun:stun.l.google.com:19302`. **No TURN relay.** Single player is unchanged and never loads PeerJS; `SAVE_VERSION` stays 26 (the new world fields are optional, see "Save").

## Files

| File | What |
|---|---|
| `js/vendor/peerjs/peerjs.min.js`, `LICENSE.txt` | The PeerJS browser bundle, unchanged except the dropped `sourceMappingURL` line; MIT, plus the licences of what it bundles (webrtc-adapter BSD-3-Clause, sdp, eventemitter3, peerjs-js-binarypack: MIT). Source URL and the original sha256 are in LICENSE.txt. |
| `js/net/peerLoader.js` | `loadPeer()`: dynamic `import()` of the bundle (a classic IIFE: it sets `window.Peer`) the first time a world goes online or a guest joins by code. Rejects with `reason: 'browser'` without WebRTC. |
| `js/net/gameCode.js` | Pure. 6-character codes from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no I, L, O, 0, 1; 31^6 ≈ 8.9e8), `newGameCode` (rejection sampling, crypto random), `normalizeCode` (case, spaces, dashes), `peerIdOf(code) = 'kaivos-' + code`, `codeOfPeerId`, `guestPeerId()` (`kaivos-g-` + 16 random characters: never code-shaped, and no HTTP id request), `joinLink(base, code)` = `…/?mp=join&code=XXXXXX`. |
| `js/net/rtcTransport.js` | `createRtcTransport({ Peer, role, code, maxIn, peerOptions, timing, onStatus })`: the four-method transport plus `ready` (Promise), `status`, `reason`, `rtt(peer)`, `peers()`, `disconnect(peer)`. Also the pure `frameMessage` / `createReassembler`. |
| `js/net/online.js` | `createOnlineHost({ mux, lobby, base, onChange })` (the host's online switch: `start()`, `stop()`, `close()`, `status`, `reason`, `code`, `link`) and `connectByCode(code)` (the guest). |
| `js/net/crypto.js` | Pure WebCrypto (browser and node `globalThis.crypto.subtle`): `deriveKey`, `makeLock`, `makeProof`, `verifyProof`, `cleanLock`, base64url, constant-time compare, `hasSubtle`. |
| `js/net/transport.js` | New `createMuxTransport()`: several carriers as one, peer ids tagged by carrier (`b:` BroadcastChannel, `r:` WebRTC). |
| `js/net/host.js`, `guest.js`, `protocol.js` | The password handshake, `maxPlayers` (2–4), refuse + disconnect, the welcome fix (below). |
| `js/net/ui/netPanel.js` | Host: online switch, code + copy, link + copy, password set / change / remove, player cap, roster with latency and kick. Guest: link status and latency. |
| `js/menu/startMenu.js` | Moninpeli -> "Liity peliin" opens a join form (code, name, password); `?mp=join&code=XXXXXX` opens it prefilled. Touch devices see Moninpeli disabled with the reason. |
| `tests/rtc.test.js`, `tests/fixtures/fakePeerJs.js` | 13 tests (below); an in-process fake of the PeerJS API. |
| `tools/smoke-rtc.cjs` | Playwright smoke with the REAL PeerJS bundle and REAL WebRTC between two browser contexts; only the signalling WebSocket is faked (below). |

## The transport

- Host: one `Peer('kaivos-' + code)`. Guests: one `Peer('kaivos-g-…')` each and one DataConnection to the host, `{ reliable: true, serialization: 'raw' }` (ordered, reliable SCTP). The **sender id is the connection's remote peer id**: a message is attributed to the connection it arrived on, never to a field inside it (the BroadcastChannel weakness is gone for internet peers). In the host's mux these ids are `r:kaivos-g-…`, so a same-browser tab (`b:`) can never pose as one.
- Wire: `'m' + json` for one message; longer ones as `'c' + id + '.' + i + '.' + n + '|' + part` chunks of at most 16 000 characters (ASCII) or 5 000 (otherwise), i.e. **every data channel message is ≤ 16 KB**, the interoperable SCTP size. The big welcome (a well-dug mine: hundreds of KB to MBs) is paged this way; PeerJS buffers behind `bufferedAmount` (8 MB). The reassembler is bounded: 4 partial messages per connection, a cap per message (host: 64 KB = `GUEST_MAX_BYTES`; guest: 4 MB), partials expire after 30 s, a dropped id never completes. Every whole message still goes through `decodeMessage`.
- `'p' + t` / `'q' + t`: latency pings every 2 s (and one at once on connect), smoothed RTT per connection, shown in both panels.
- Failures map to one reason each (`RTC_ERRORS`, text `net.rtc.err.<reason>`): `signaling` (the server cannot be reached: network / server / socket errors), `notFound` (no host with that code: PeerJS `peer-unavailable`), `codeTaken` (the host's code is held by someone else: the host picks a new code automatically, up to 4 tries), `ice` (no data channel within 15 s, or ICE `failed`: a strict NAT / firewall; the guest tries twice), `browser` (no WebRTC / PeerJS), `lost` (reconnecting failed), `invalid` (bad code), `closed`.
- Disconnects: a guest whose data channel closes reconnects quietly (3 tries, 1.5 s apart) with the same peer id; the host keeps that guest for a 6 s grace time, and a new connection from the same id simply takes over (no leave, no join; the sync heals the gap: redundant inputs, re-sent actions, versioned chunks). The host losing the signalling server keeps every open game running (data is peer to peer) and reconnects every 3 s (`reconnecting`); new guests cannot find it meanwhile. A host that vanishes ends as `lost` on the guest -> "Isäntä poistui". A refused peer's connection is closed after the refusal; a kicked guest is disconnected after the kick message. The host keeps at most `MAX_CONNS` = max players + 2 = 6 connections, opening ones included (see "Review fixes").

## Join flow and UI

- Host: open a multiplayer world ("Isännöi") -> the in-game Moninpeli panel. "Avaa peli verkkoon" loads PeerJS, takes the world's code (saved: the same code next time while it is free) and shows the code (copy button) and the link (copy button). The world remembers it was online and goes online at once the next time it is hosted; "Sulje verkosta" turns that off. The same-browser dev carrier (F3, `?mp=join` tabs) runs alongside at all times.
- The panel also holds the password (set / change / remove; at least 4 characters; "Lasketaan avainta…" while PBKDF2 runs), the player cap 2–4 (guests in the game stay), the roster with each guest's latency and a kick button, and the honest notes: the lock is for friends, never reuse a password, only the derived key is stored (also in exports), there is no public game list (P2P has no directory), joining goes through 0.peerjs.com and players see each other's IP addresses, strict networks may block the direct connection.
- Guest: start menu -> Moninpeli -> "Liity peliin" (or a link `…/?mp=join&code=XXXXXX`): code (prefilled), name (remembered in `kaivos:mpName`), password (optional). The password never goes into a URL: the join runs in the same page. While connecting: "Yhdistetään isäntään koodilla …", "Tarkistetaan salasanaa…", "Ladataan isännän kaivosta…". Every failure shows its reason with "Yritä uudelleen" (back to the prefilled form) and "Takaisin valikkoon": code not found, signalling unreachable, ICE / NAT (with advice: try another network, e.g. home Wi-Fi or a phone hotspot), full, version mismatch ("päivitä sivu"), wrong password ("Väärä salasana."), password needed, too many tries, host left, kicked.
- Desktop only (as before): on touch the Moninpeli button is disabled with "Moninpeli toimii vain tietokoneella (hiiri ja näppäimistö)."; a join link opened on a phone says the same.

## Password lock (decision 3, adapted to P2P)

- Host stores `lobby.lock = { salt, key, it }` in the world save: salt 16 random bytes, `key` = PBKDF2-HMAC-SHA-256(password in NFC, salt, 310 000 rounds, 256 bits), base64url. Never the password.
- Handshake (in host.js / guest.js, so every carrier gets it): a new guest's `hello` (after the version, kicked, name, key, in-use and full checks) is answered with `auth { n: 16-byte nonce, salt, it }`. The guest derives K and sends `hello { …, n, proof: HMAC-SHA-256(K, n ‖ guestKey) }`. The host checks it with its own K (constant-time compare) and only then admits the guest; wrong -> `refuse 'password'`. A nonce is per peer and used once (a captured proof cannot be replayed by its peer or another one), and the guest key inside the proof binds it to that player. No lock -> no `auth` at all.
- Rate limit: 5 proof checks a minute per peer, 30 a minute in all for keys the world does not know (a P2P attacker can make up new peer ids) -> `refuse 'tooMany'`. A key already in the world's party is exempt from the shared budget (only its own per-peer limit), so strangers cannot lock out the regulars (review fix 8).
- The guest refuses a challenge with fewer than 310 000 or more than 2 000 000 rounds or a malformed nonce (`badAuth`): a code-squatting "host" cannot ask for a cheap hash or stall the guest's CPU.
- WebCrypto needs a secure page: GitHub Pages and the artifact are https; on plain http the panel says "Salasana vaatii suojatun sivun (https)" and a guest gets `refuse 'insecure'`.
- Changing the password: new salt and key, the guests in the game stay, newcomers need the new one. Removing it opens the world again.
- Limits (said in the UI): a lock for friends, not security for anything valuable. Whoever has the world save or an export has K and can pass the handshake; a host (or someone squatting a code) who gets a proof can guess a weak password offline (310 000 rounds make each guess slow); the host's browser is the authority over its own world; the game code itself is the only "directory", so anyone who learns it can try to join an open world.

## Save

The mp blob gains an optional `lobby: { code, lock, max, online }` (`mpWorld.cleanLobby`: a bad code -> null, a malformed lock -> null (no password), max outside 2–4 -> 4, online only when `true`). A blob without it (every world saved before this step, and every new copy of a single-player game) loads as code null, no password, 4 players, offline: **no `SAVE_VERSION` bump and no migration needed.** Single-player blobs never carry it.

## Fix found on the way (host.js)

A welcome built its delta from the live terrain while the host's frame shadow could be older: a cell that changed after the last frame and then changed back to the shadow's value (sand falling through) was never sent to the new guest, and the re-sends at the same version were skipped by the guest. `welcome()` now first sends the pending changes as a frame, so shadow, delta and chunk versions agree. (Found by the paged-welcome test; the BroadcastChannel smoke had passed only because little was moving.)

## Tests

`tests/rtc.test.js` (13): crypto (RFC 7914 PBKDF2-SHA-256 and RFC 4231 HMAC vectors, the game's 310 000-round derivation = node's own PBKDF2, NFC, base64url; a lock holds no plaintext; a proof passes only with the right password, nonce and guest key; junk is false); game codes (alphabet, uniformity, normalising, code <-> peer id, guest ids never code-shaped, the link); chunking (16 KB frames also for non-ASCII, out-of-order reassembly, duplicates, caps, junk headers, pending limit, expiry); the WebRTC transport against the fake PeerJS (host + 2 guests, a 2 MB welcome in order and intact, sender = connection, the host's inbound cap, RTT, leave after grace, host gone; reasons notFound / signaling / codeTaken / ice / invalid / browser; a cut data channel reconnects without leave or join, the host's signalling loss keeps the game, giving up when the host is gone); the mux; the handshake over the fake hub (right / wrong / no password, no challenge when unlocked, password change, the 4-player cap; a replayed proof (own and another peer's) never joins, 5 tries a minute then `tooMany`, a cheap or junk challenge refused by the guest); max players; a whole locked session over the fake PeerJS with a chunked welcome and identical terrain; the lobby in the save (round trip, no plaintext, old blobs and junk get defaults, no lobby in single player). Whole suite: 973 tests.

`tools/smoke-rtc.cjs` (Playwright, headless Chromium, no web server: `page.route` on https://kaivos.test/): **real PeerJS bundle and real WebRTC data channels** between separate browser contexts (separate storage, like two machines). `0.peerjs.com` is blocked by the sandbox proxy, so only the signalling WebSocket is answered in-process (`context.routeWebSocket`, PeerJS server protocol: OPEN, ID-TAKEN, OFFER / ANSWER / CANDIDATE relay, EXPIRE); STUN is unreachable there too, so ICE uses host candidates (Chromium flag `--disable-features=WebRtcHideLocalIpsWithMdns`). It checks: PeerJS not loaded before going online; code + link; password saved as salt + key only; a wrong code -> "Peliä ei löytynyt…"; the link prefills the join form; wrong password -> "Väärä salasana." and retry with code and name prefilled; the right password joins; a ~300 KB welcome over the data channel gives identical terrain; latency shown; the guest walks and the host's copy agrees; cap 2 -> "Peli on täynnä"; kick; another guest joins; the host stops -> "Isäntä poistui"; no console errors. The BroadcastChannel smokes (`/tmp/smoke-mp/smoke-net.cjs`, `smoke-m3.cjs`) still pass.

## Known gaps / risks after the network step

- (Partly done in "Review fixes" below: a hidden guest tab keeps its link with `pulse()`, a guest the host timed out re-joins at once, a page reload replaces the old connection after 2 s.)

- **Not tested against the real `0.peerjs.com` or across real NATs** (the sandbox blocks it): the free public server has no SLA and can be down or rate-limited; the PeerJS server protocol was reproduced from the client bundle. A self-hosted PeerJS server (or another carrier) only needs `peerOptions` (host, port, path, key) or a new transport module.
- No TURN: two strict NATs (symmetric NAT, some mobile and corporate networks) cannot connect; the guest gets the `ice` message with advice. A TURN service would need credentials and costs money.
- Peer-to-peer reveals each player's IP address to the others (said in the join form). Game codes are short: anyone who guesses or learns a code can try an open world (31^6 codes; the password is the lock).
- A guest's dropped data channel is healed if it comes back within ~6 s; longer outages end the session (rejoin by key restores the backpack and tools).
- The host's tab must stay visible (browsers throttle hidden tabs), as before.

# Review fixes (after the network step)

Written 2026-12-17, against the review of the WebRTC step (14 findings). Single player is unchanged; no `SAVE_VERSION` bump and nothing new in the save.

**Save versions across deploys.** `SAVE_VERSION` is 26 since M3. Saves are forward-only: an OLDER deploy of the game (a cached page, a rollback, a second copy of the game on another URL) refuses a save written by a newer version, single-player saves included (`migrate` throws "save is from a newer version"; an import says "Tallennus on tehty uudemmalla pelin versiolla…"). So once a player has opened a slot in a v26 build, going back to a pre-M3 build cannot open it; rolling back a deploy means also accepting that. (The migration only goes up: v25 -> v26 keeps the single-player shape.)

| # | Finding | Fix |
|---|---|---|
| 1 | A guest the host timed out (a hidden tab: no animation frames) stayed a "zombie": it kept predicting, the host ignored it. | The host sends `kick { reason: 'timeout' }` before dropping a silent guest (20 s); the guest answers by saying hello again (`'rejoin'` event, toast "Yhteys isäntään katkesi hetkeksi – liitytään uudelleen…") and gets its world and slice back (`'reset'`). An input or action from a peer the host does not know is answered `refuse { reason: 'rejoin' }` (once a second at most); 8 frames in a row without the guest's own body also start a re-join (the kick was lost). While re-joining, `act()` answers `notReady`, actions in flight end as `timeout` (unsure). A re-join that gets nothing back in 20 s ends as "Yhteys isäntään katkesi". `client.pulse()`: main.js calls it from a 1 s `setInterval` while the tab is hidden (an empty input message keeps the guest in; hello while joining; re-sent actions; the host timeout). |
| 2 | `partyToSave` kept the FIRST 32 guests in Map order while a joining guest moves to the end: a returning regular was cut. | `partyToSave` and `sanitizeParty` keep the newest 32 (the last entries; written oldest first). The host's live map is capped too (`trimParty`): the oldest guests not playing right now go first, empty slices (nothing in the backpack, no tools, no upgrades) before ones with something in them. |
| 3 | Connections that never said hello held the host's 8 slots forever; opening connections were not counted. | `rtcTransport` counts opening connections against `MAX_CONNS` = `MAX_PLAYERS + 2` = 6 (option `maxConns`) and closes one that has not opened in `connectMs`. host.js disconnects a connected peer that has not joined within `JOIN_DEADLINE_MS` = 10 s (also one the host timed out and that did not re-join), unless its password proof is being checked. |
| 4 | A kick was by peer id: the same browser came back on a new connection. | `kick()` bans the guest KEY for the session (`host.banned()`; any connection with it gets `refuse 'kicked'`). Not saved in the world: there is no unban UI, and a stranger can make up a new key anyway. The panel adds "Potkaise ja vaihda salasana" next to "Poista": it kicks, opens the panel and puts the cursor in the password field with "{name} poistettiin. Kirjoita uusi salasana…". |
| 5 | A reload during the 6 s grace got `refuse 'inUse'` (the old connection still held the key). | The same key on a new connection replaces the old one when that one has been silent for `REPLACE_SILENT_MS` = 2 s or its data channel is in its grace time (`transport.linkState(peer)`). Otherwise the newcomer gets no answer for ~2.5 s (it says hello again): if the old connection keeps talking meanwhile it is another live tab -> `inUse`. The replacement happens only after the password check; the old connection gets `kick { reason: 'replaced' }` ("Liityit samaan peliin toisesta ikkunasta…"). |
| 6 | Repeated hellos forced a full welcome every 2 s (an amplifier). | `hello` carries the guest's world epoch `ep` (0 = none). A joined guest whose `ep` is current gets nothing; one behind is re-welcomed with backoff 2, 4, 8, 16 s (reset when its inputs show it has the world). A hello counts as activity. |
| 7 | The 4 MB message cap made a deep, well-dug mine unjoinable (probe4: a 600 m mine with every third cell dug = 5 MB of delta). | A welcome whose delta chunks exceed `PAGE_CHARS` = 256 K characters goes as a small welcome with `dp: n` and then n `'wd' { ep, i, n, c }` pages. The guest collects them (no hello meanwhile), builds when all are in, and asks again (hello) when a page has not come for 5 s. The 600 m probe: 21 pages, largest message 256 KB, identical terrain. |
| 8 | 30 proofs a minute in all let an attacker lock everyone out. | Keys in the party are exempt from the shared budget (above). |
| 9 | The mineral cache (hoard) entered without the guests' countdown. | `openHoardUi`'s start (and the debug entries) go through `hostFlow('level', …)`. |
| 10 | Names: a guest could call itself "Isäntä", copy another player's name, or use bidi / zero-width characters. | `cleanName` (protocol.js and mpWorld.js) strips `\p{Cf}` too; the host makes each name unique against its own name, "Isäntä" and the other players (folded: NFKC, case): "Aino 2", "Isäntä 2". |
| 11 | Pings and chunk fragments were processed before any rate limit; the host's rate buckets were never pruned. | rtcTransport meters every frame from a guest (pings and fragments included) before it is read: 90 frames/s (burst 180) and 192 K characters/s (burst 512 K) per connection (`IN_RATE`, option `inRate`); over it frames are dropped unread, and a connection that keeps flooding (over 2 000 dropped) is closed. host.js forgets a peer's bucket, challenge, tries and hints when it leaves or has been quiet for a minute (`host.tracked`). |
| 12 | An action that timed out showed "failed" though the host may have run it. | A `timeout` result shows "Epäselvä – tarkista kassa." (shop, museum, E at the chest / beacon); the guest's view follows the host's `me` / `kv` updates as before. |
| 13 | main.js imported every net module at start. | Dynamic import (`loadNet()`) from `startHost` / `bootGuest` only. A single-player game loads `js/net/gameCode.js`, `crypto.js` and `econPort.js` only (save validation, the join form, the shop's local port). |
| 14 | A guest's action ran with `bus.actor` unset: its toasts showed on the host. | `runAction` sets `bus.actor` to the guest's id around the model call (restored afterwards). |

Tests: `tests/net.test.js` +8 (time-out and re-join, `pulse()`, `notReady` while re-joining, `timeout` = unsure; a lost kick noticed from frames and `refuse 'rejoin'`; re-welcome backoff and hello as activity; replacing a silent connection, `inUse` for a live one, the key ban; names; the paged welcome with a lost page; bookkeeping pruning and the join deadline; `bus.actor`), `tests/rtc.test.js` +3 (opening connections hold slots and give them back, `linkState` grace; the per-connection intake limit and flood close; strangers cannot lock out a known key), `tests/mpworld.test.js` +1 (newest 32 saved and loaded, `trimParty` empty-first, a returning guest with a full backpack survives 33 visitors). Whole suite: 985 tests. Smokes `tools/smoke-rtc.cjs`, the BroadcastChannel smokes and the single-player smokes pass with no console errors.

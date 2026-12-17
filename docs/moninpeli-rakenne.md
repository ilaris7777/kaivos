# Multiplayer structure (M2a: many players in one mine; M2b: the transport-independent network sync)

Written 2026-12-17 against release 0.43. This is the single-player-safe refactor that `suunnitelmat/vaihe3-moninpeli.md` (chunk M2, "Risks") asks for before any networking: the simulation runs N players in one mine; single player is the case N = 1 and behaves exactly as before (same save shape, `SAVE_VERSION` 25, same generator goldens; a 5 000-tick scripted run gives bit-identical terrain, position and backpack before and after the change; the per-tick cost of `updateMine` is unchanged within noise, about 26 µs per tick in node on a v7 640-wide mine).

## Shared and per-player state

| Where | Per player | Shared by the team |
|---|---|---|
| `state` (saved) | `state.player` (hotbar, sel, upgrades, owned tools, gadgets, steps) and `state.backpack` | money, storage, map, market, orders, contracts, museum, mine (elevator, built, chamber, ...), stats, settings, level |
| inside a guest's `player` slice | as above | `beacons` (one set per team), `relics`, `gear` (map gear tiers), `elevator` (the kit): the guest slice holds the **host's objects by reference** (`SHARED_PLAYER_KEYS`) |
| `mine` (runtime) | the body in `mine.players[i]` (x, y, vx, vy, onGround, climbing, facing, hook, stun, heat / air of the hold tools, heatE / coldE exposure, aimAng, rhythm, ...) and the fields in `PLAYER_RT`: `digCd, buildCd, lastUse, precise, pend, pendT, aimLock, throwHold, throwAim, aimPreview, buildPreview, throwPreview, chargePreview, hookPreview, elevRode, elevDriven, scan, wedge, wedgeNote, climN, climSample, climLocal, climCool`; the fog's lamp bookkeeping `lcx, lcy, pend, last` | terrain (mat, den, build, prot), sand, trees, charges, elevator cabin and its request queue, beacons, fog mask, glint (computed for the local player), chunk bookkeeping |

In single player the one slice **is** `state.player` / `state.backpack`: nothing new is saved. Guest slices are runtime only (a `WeakMap` keyed by the state object in `js/shared/party.js`); the persistence step (M3) saves them per player (`worlds/.../p/{userId}`).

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
- Guest slices are not saved yet (M3). Map-only fields of a guest slice (`steps`) are unused: the map stays host-only.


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
- The guest has no shop / museum / craft UI yet: E at the shop sells the whole backpack; buying goes through `act` (tests) but has no guest screen. The shop view calls the economy directly on `state`: it needs an action layer to serve a guest.
- Guest slices and the cash log are not saved (M3); a guest who leaves and rejoins with the same name in the same session gets its slice back (names are not authenticated).
- Host-only flows have no countdown / notice for the guests yet (Uusi kaivos, levels): the guests simply re-join the new world.
- Hidden host tabs are throttled by the browser (see above); a real deployment needs the host's tab visible or a worker-driven loop.
- Others' toasts and sounds on the host (a guest's blast, dig sounds) follow the M2a rules; a guest hears its own predicted dig and the host's events only as visuals.

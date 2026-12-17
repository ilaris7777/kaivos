# Multiplayer structure (step M2a: many players in one mine, no network)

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

// Tools (Depths numbers). rate = seconds per hit. mult per material class. shape = ellipse in cells (rx along aim, ry across).
export const TOOLS = {
  pickaxe: { id: 'pickaxe', name: 'tool.pickaxe', power: 2.2, rate: 0.62, mult: { soil: 0.8, stone: 1, ore: 1, gem: 1, base: 0 }, shape: { rx: 3, ry: 2 }, reach: 14, speedLine: 'pickSpeed', powerLine: 'pickPower' },
  axe:     { id: 'axe', name: 'tool.axe', power: 0, rate: 0.4, mult: { soil: 0, stone: 0, ore: 0, gem: 0, base: 0 }, shape: { rx: 1, ry: 1 }, reach: 14, treesOnly: true, speedLine: null, powerLine: null },
  shovel:  { id: 'shovel',  name: 'tool.shovel',  power: 1.6, rate: 0.50, mult: { soil: 1.5, stone: 0.06, ore: 0.06, gem: 0.06, base: 0 }, shape: { rx: 3, ry: 5 }, reach: 12, speedLine: 'shovelSpeed', powerLine: null },
  // Hold tools (bought in the shop, plan-tools.md T1). kind 'hold': used while the button / right stick is held. powerLine = the upgrade line that boosts THIS tool (never pickPower).
  drill:   { id: 'drill', name: 'tool.drill', kind: 'hold', power: 3.2, rate: 0.155, mult: { soil: 1.3, stone: 1, ore: 1, gem: 0.95, base: 0 }, shape: { rx: 1.5, ry: 4.5 }, reach: 10, speedLine: null, powerLine: 'drillBlade', per: 0.08,
             heat: { rise: 1 / 6, fall: 1 / 4, bounce: 0.15, coolLine: 'drillCool', coolPer: 0.12 } },
  jackhammer: { id: 'jackhammer', name: 'tool.jackhammer', kind: 'hold', power: 4.0, rate: 0.14, mult: { soil: 1.3, stone: 1, ore: 1, gem: 0.95, base: 0 }, shape: { rx: 1.5, ry: 6 }, reach: 9, speedLine: null, powerLine: null, per: 0,
             air: { use: 5, refill: 3, sputterRate: 0.4, tankLine: 'hammerTank', tankPer: 0.2, widthLine: 'hammerWidth', widthPer: 0.08 } },
  // Charge tool (plan-tools.md T2): a press places a stick on the aimed rock face; it blows after `fuse` sim ticks. power 7, every class mult 1 (bedrock 0).
  // radius cells + radiusPer per level of Säde; ore / gem yield yieldBase + yieldPer per level of Saanto; the outer `ring` share of the radius turns to rubble.
  dynamite: { id: 'dynamite', name: 'tool.dynamite', kind: 'charge', power: 7, rate: 0.5, mult: { soil: 1, stone: 1, ore: 1, gem: 1, base: 0 }, shape: { rx: 8, ry: 8 }, reach: 6, speedLine: null, powerLine: null,
              blast: { radius: 8, radiusPer: 0.6, radiusLine: 'blastRadius', yieldBase: 0.6, yieldPer: 0.04, yieldLine: 'blastYield', fuse: 210, maxLive: 3, ring: 0.3, rubble: 0.55, rubbleDen: 0.15, lootPrice: 5, chain: 6, refund: 0.5,
                // throw (B1): LMB hold charges vMin -> vMax cells/s over chargeT s; a tap (< tapT s) is a short lob; the stick inherits `inherit` x the player's velocity (|v| <= vCap); g = player gravity; maxFlight = safety cap in s; arcTicks = preview length
                throw: { vMin: 16, vMax: 64, chargeT: 0.8, tapT: 0.12, inherit: 0.5, vCap: 90, g: 110, maxFlight: 6, arcTicks: 90, arcEvery: 3, magmaFuse: 30 },
                // blast impulse on the player (B3), no damage and no stun: zero at rk x radius (J and the speed cap are the F4 sliders blastJ, blastVCap); (cMin + cH x H) = confinement scale; bias = upward share; lift = least upward share when grounded; los = factor behind rock
                impulse: { rk: 1.5, near: 2.5, cMin: 0.6, cH: 0.6, bias: 0.3, lift: 0.45, los: 0.35 },
                // confinement (the wave's gas flood): H = hMin + (hMax - hMin) / (1 + (Ve / vRef) ^ gamma); Ve = sum over the air cells the gas reaches (within gasR cells, at most gasCap) of exp(-walking distance / gasTau cells).
                // The player is 8 cells tall so a real tunnel is 9+ cells high: the numbers are set so a player tunnel is the baseline (floor ~0.36, dead end ~0.6), a hole or pocket off it clearly tighter (0.65-0.9), a cavern or the surface ~0.34
                gas: { gasR: 24, gasCap: 1200, gasTau: 3.4, vRef: 16.5, gamma: 2.9, hMin: 0.27, hMax: 0.97,
                        // throw preview label: H >= tightH = tight (hole, pocket); else more than openVe gas cells = open (cavern, surface); otherwise a tunnel
                        tightH: 0.62, openVe: 600 },
                // pressure wave (B2, js/mine/model/wave.js): contact pressure A x (r / 8) ^ aExp x H x (V0 / (V0 + k)) ^ alpha on the k-th gas cell (A = F4 slider waveA, tau = F4 slider waveTau);
                // the crush front passes (w - beta x R) x tau ^ (8 / r) per cell; no cell breaks beyond capR x r; kE x r^2 = total crush budget; R = (effHardness / refH) ^ hExp x density;
                // a broken stone cell with w < rubbleW x R is only fractured (rubble candidate); structures break in gas of pressure >= structP within r; maxPerTick = blasts per sim tick
                wave: { aExp: 1.2, V0: 3, alpha: 0.25, beta: 1, capR: 1.6, kE: 7.2, refH: 5, hExp: 0.35, rubbleW: 2.5, structP: 1, maxPerTick: 1 } } },
  // Grappling hook (plan-tools.md T3): kind 'hook', never digs. A shot is an instant raycast along the aim up to the rope length; baseLen / lenPer in cells
  // (8 m = 32, +1.2 m = 4.8 per level of Pituus, 14 m = 56 at level 5). reel = cells/s; boost = least upward speed a Space release gives, x jump speed (a swing already going up faster keeps its own speed plus tuning.releaseKick; vyCap = most upward speed a release may give, x jump speed; over = how far above the anchor, x rope length, the swing's energy may reach (the hooked speed cap is sqrt(2 g (depth below anchor + over x len)), never above tuning.hookMaxSpeed); nearDown = a hit below the chest closer than this many cells is no catch: floor / dig face next to you; pump, drag and maxSpeed of the swing live in F4 tuning); flick = seconds a missed shot shows; assist / assistMax = on touch a shot that misses fans out in steps of `assist` rad up to `assistMax` (about 50 degrees) and takes the closest angle that catches something.
  hook: { id: 'hook', name: 'tool.hook', kind: 'hook', power: 0, rate: 0.3, mult: { soil: 0, stone: 0, ore: 0, gem: 0, base: 0 }, shape: { rx: 1, ry: 1 }, reach: 32, speedLine: null, powerLine: null,
          hook: { baseLen: 32, lenPer: 4.8, lenLine: 'hookLen', reel: 24, minLen: 0.5, boost: 0.9, vyCap: 1.6, over: 0.6, nearDown: 3, flick: 0.18, assist: 0.1, assistMax: 0.9 } },
  // Wedge and sledge (Kiila ja lekka, phase 5 chunk 12): a swing tool. On a fault seam (model/faults.js) `hits` blows split off the block bounded by faults and open space
  // (model/wedge.js: flood fill, at most capLine's value in cells, never through protected ground or structures); its ore / gem / valuable stone goes to the backpack at the
  // pickaxe's 100 % yield, the rest turns to gravel rubble (rubbleDen x its density) that falls. faultMul = how much easier a seam is to split than the rock is to crush
  // (the split bounces only when power x faultMul x (1 + 0.08 eff(Lyönti)) / effHardness < 0.22). Off a fault it is a weak crusher (power 1.4, small face).
  wedge: { id: 'wedge', name: 'tool.wedge', power: 1.4, rate: 0.55, mult: { soil: 0.8, stone: 1, ore: 1, gem: 1, base: 0 }, shape: { rx: 1.6, ry: 1.3 }, reach: 10, speedLine: null, powerLine: 'swingPower', per: 0.08,
           wedge: { hits: 4, faultMul: 5, capLine: 'wedgeDepth', rubbleDen: 0.3, forget: 3 } },
};
for (const t of Object.values(TOOLS)) t.kind = t.kind || 'swing';
/** Tools every player has; the others are bought once (state.player.owned). */
export const ALWAYS_OWNED = ['pickaxe', 'shovel', 'axe'];
export const BUYABLE_TOOLS = ['drill', 'jackhammer', 'dynamite', 'hook', 'wedge'];
/** Gadgets: bought once, no hotbar slot (state.player.gadgets[id]). */
export const GADGETS = ['scanner', 'thermometer', 'depthGauge'];
export const ownsGadget = (state, id) => !!(state && state.player && state.player.gadgets && state.player.gadgets[id]);
export const ownsTool = (state, id) => ALWAYS_OWNED.includes(id) || !!(state && state.player && Array.isArray(state.player.owned) && state.player.owned.includes(id));
export const BOUNCE_LIMIT = 0.22;

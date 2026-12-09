// Materials for the MVP. Index in MATERIALS = numeric matId stored in the cell field (0 = air).
// Numbers from the Depths design doc (hardness, weight, price $, yield). from/to = depth range in metres.
// pattern: extra cue besides colour for colour-blind players ('none' | 'dots' | 'stripes' | 'sparkle').
export const MATERIALS = [
  { id: 'air' },
  { id: 'soil', cls: 'soil', rarity: 'Common', hardness: 1.0, weight: 1.0, price: 0.6, yield: 1, granular: false, color: '#8a5a34', from: 0, to: 2.5, pattern: 'none' },
  { id: 'sand', cls: 'soil', rarity: 'Common', hardness: 0.7, weight: 1.0, price: 0.8, yield: 1, granular: true, color: '#e8cf7a', from: 2.5, to: 15, pattern: 'dots' },
  { id: 'clay', cls: 'soil', rarity: 'Common', hardness: 1.8, weight: 1.0, price: 1.2, yield: 1, granular: false, color: '#b8744a', from: 2.5, to: 8, pattern: 'none' },
  { id: 'gravel', cls: 'soil', rarity: 'Common', hardness: 2.2, weight: 1.1, price: 1.6, yield: 1, granular: true, color: '#9c9a92', from: 8, to: 15, pattern: 'dots' },
  { id: 'limestone', cls: 'stone', rarity: 'Common', hardness: 4.0, weight: 1.2, price: 3.0, yield: 1, granular: false, color: '#cfc6b0', from: 15, to: 60, pattern: 'none' },
  { id: 'granite', cls: 'stone', rarity: 'Common', hardness: 5.0, weight: 1.2, price: 4.0, yield: 1, granular: false, color: '#8d8794', from: 15, to: 999, pattern: 'none' },
  { id: 'coal', cls: 'ore', rarity: 'Common', hardness: 2.8, weight: 0.9, price: 4.5, yield: 1, granular: false, color: '#2f2b2e', from: 10, to: 60, pattern: 'stripes' },
  { id: 'iron', cls: 'ore', rarity: 'Uncommon', hardness: 6.0, weight: 1.3, price: 10, yield: 1, granular: false, color: '#c06a3e', from: 15, to: 999, pattern: 'stripes' },
  { id: 'copper', cls: 'ore', rarity: 'Uncommon', hardness: 5.5, weight: 1.3, price: 11, yield: 1, granular: false, color: '#d9813a', from: 20, to: 999, pattern: 'stripes' },
  { id: 'tin', cls: 'ore', rarity: 'Uncommon', hardness: 5.5, weight: 1.3, price: 14, yield: 1, granular: false, color: '#b9c3c9', from: 20, to: 999, pattern: 'stripes' },
  { id: 'quartz', cls: 'gem', rarity: 'Uncommon', hardness: 6.0, weight: 0.8, price: 12, yield: 0.8, granular: false, color: '#f2f0ff', from: 15, to: 55, pattern: 'sparkle' },
  { id: 'silver', cls: 'ore', rarity: 'Rare', hardness: 6.0, weight: 1.3, price: 60, yield: 0.55, granular: false, color: '#dfe6ef', from: 35, to: 999, pattern: 'sparkle' },
  { id: 'bedrock', cls: 'base', rarity: 'Common', hardness: Infinity, weight: 0, price: 0, yield: 0, granular: false, color: '#3a3542', from: 0, to: 999, pattern: 'none' },
  // ---- phase 1 minerals (appended after bedrock so existing material ids stay stable). Numbers from the Depths doc unless noted.
  // chalk: depth 8-20 assumed (doc: 'kallio, kukkulat'); schist: depth 15-80 assumed (doc: 'kallio'); malachite: depth 20+ assumed (doc: crust around copper, copper starts at 20 m);
  // gold: doc 6-16 m river + 40 m+ in quartz veins, one range 6-999 used; garnet: doc 30 m+ (6 m+ only in rocky biomes).
  { id: 'gold', cls: 'ore', rarity: 'Rare', hardness: 3.0, weight: 0.3, price: 55, yield: 0.4, granular: false, color: '#f2c230', from: 6, to: 999, pattern: 'sparkle' },
  { id: 'garnet', cls: 'gem', rarity: 'Rare', hardness: 7.5, weight: 0.4, price: 55, yield: 0.5, granular: false, color: '#c4223f', from: 30, to: 999, pattern: 'sparkle' },
  { id: 'soapstone', cls: 'stone', rarity: 'Uncommon', hardness: 1.6, weight: 1.35, price: 6, yield: 1, granular: false, color: '#7f8f84', from: 15, to: 70, pattern: 'dots' },
  { id: 'slate', cls: 'stone', rarity: 'Uncommon', hardness: 5.0, weight: 1.2, price: 8, yield: 1, granular: false, color: '#3f4a5c', from: 30, to: 999, pattern: 'stripes' },
  { id: 'malachite', cls: 'gem', rarity: 'Rare', hardness: 4.5, weight: 0.9, price: 40, yield: 0.6, granular: false, color: '#1f9a5c', from: 20, to: 999, pattern: 'stripes' },
  { id: 'chalk', cls: 'stone', rarity: 'Common', hardness: 1.7, weight: 0.9, price: 1.8, yield: 1, granular: false, color: '#eceae2', from: 8, to: 20, pattern: 'dots' },
  { id: 'schist', cls: 'stone', rarity: 'Common', hardness: 4.6, weight: 1.2, price: 4.2, yield: 1, granular: false, color: '#7a756a', from: 15, to: 80, pattern: 'sparkle' },
  // ---- phase 2 minerals (ids 21-33), numbers from the Depths doc / plan-phase2 section 3. `biome` = the only biome that generates it
  // (no biome field: lead and zinc appear in every genVersion 4 mine). Marble depth 15+ is assumed, sandstone 15-60 is assumed.
  { id: 'mud', cls: 'soil', rarity: 'Common', hardness: 0.8, weight: 1.1, price: 0.5, yield: 1, granular: false, color: '#4a3226', from: 0, to: 1, pattern: 'none', biome: 'bog' },
  { id: 'peat', cls: 'soil', rarity: 'Common', hardness: 0.8, weight: 0.8, price: 0.9, yield: 1, granular: false, color: '#44281a', from: 0.3, to: 3, pattern: 'stripes', biome: 'bog' },
  { id: 'bogiron', cls: 'ore', rarity: 'Common', hardness: 3.0, weight: 1.3, price: 4, yield: 1, granular: false, color: '#b4501f', from: 0.8, to: 6, pattern: 'stripes', biome: 'bog' },
  { id: 'amber', cls: 'gem', rarity: 'Rare', hardness: 2.5, weight: 0.4, price: 75, yield: 0.5, granular: false, color: '#e8962c', from: 1, to: 9, pattern: 'sparkle', biome: 'bog' },
  { id: 'bogoak', cls: 'stone', rarity: 'Epic', hardness: 2.4, weight: 1.4, price: 150, yield: 0.5, granular: false, color: '#241a14', from: 1, to: 8, pattern: 'stripes', biome: 'bog' },
  { id: 'marble', cls: 'stone', rarity: 'Uncommon', hardness: 5.5, weight: 1.2, price: 14, yield: 1, granular: false, color: '#ecebf0', from: 15, to: 999, pattern: 'stripes', biome: 'karst' },
  { id: 'lead', cls: 'ore', rarity: 'Uncommon', hardness: 4.5, weight: 1.6, price: 13, yield: 1, granular: false, color: '#6c788c', from: 25, to: 999, pattern: 'stripes' },
  { id: 'zinc', cls: 'ore', rarity: 'Uncommon', hardness: 5.0, weight: 1.3, price: 15, yield: 1, granular: false, color: '#a8782a', from: 25, to: 999, pattern: 'stripes' },
  { id: 'fluorite', cls: 'gem', rarity: 'Rare', hardness: 5.0, weight: 0.4, price: 50, yield: 0.6, granular: false, color: '#8450d6', from: 30, to: 999, pattern: 'sparkle', biome: 'karst' },
  { id: 'fossil', cls: 'gem', rarity: 'Rare', hardness: 4.0, weight: 1.0, price: 80, yield: 0.5, granular: false, color: '#b8a47c', from: 6, to: 45, pattern: 'stripes', biome: 'karst' },
  { id: 'redsand', cls: 'soil', rarity: 'Common', hardness: 0.8, weight: 1.0, price: 1.1, yield: 1, granular: true, color: '#b8502e', from: 2, to: 15, pattern: 'dots', biome: 'desert' },
  { id: 'sandstone', cls: 'stone', rarity: 'Common', hardness: 3.5, weight: 1.2, price: 3.5, yield: 1, granular: false, color: '#d29c5c', from: 15, to: 60, pattern: 'stripes', biome: 'desert' },
  { id: 'opal', cls: 'gem', rarity: 'Epic', hardness: 5.5, weight: 0.4, price: 320, yield: 0.3, granular: false, color: '#eceaf6', from: 15, to: 50, pattern: 'sparkle', biome: 'desert' },
  // ---- phase 4 minerals (ids 34-43, genVersion 5). Numbers from the Depths doc / plan vaihe4-toteutus section 2. phase: 4 = the generator skips the material below genVersion 5.
  // filler: true = cheap bulk rock (no market surges, orders, scanner markers or aim assist). free: true = needs no unlock (ember rock is the hot zone itself).
  // veinBiome: the only biome whose mine generates the mineral as a vein (chalcedony; later also found in geodes of every biome). struct: true = never a base layer; it comes from a structure (kimberlite pipe, treasure chamber). Basalt from 60 m in home mines is assumed (Depths: 40 m).
  { id: 'ash', cls: 'soil', rarity: 'Common', hardness: 0.9, weight: 0.7, price: 1.4, yield: 1, granular: true, color: '#9a9aa6', from: 0.5, to: 15, pattern: 'dots', biome: 'volcanic', filler: true, phase: 4 },
  { id: 'basalt', cls: 'stone', rarity: 'Common', hardness: 6.5, weight: 1.3, price: 4.5, yield: 1, granular: false, color: '#5a586c', from: 60, to: 999, pattern: 'none', filler: true, phase: 4 },
  { id: 'kimberlite', cls: 'stone', rarity: 'Common', hardness: 6.0, weight: 1.3, price: 5, yield: 1, granular: false, color: '#4d6a62', from: 55, to: 999, pattern: 'dots', filler: true, struct: true, phase: 4 },
  { id: 'ember', cls: 'stone', rarity: 'Uncommon', hardness: 7.0, weight: 1.3, price: 9, yield: 1, granular: false, color: '#d4492a', from: 100, to: 999, pattern: 'stripes', free: true, phase: 4 },
  { id: 'chalcedony', cls: 'gem', rarity: 'Uncommon', hardness: 6.5, weight: 1.0, price: 16, yield: 1, granular: false, color: '#9fd0c8', from: 20, to: 999, pattern: 'stripes', veinBiome: 'volcanic', phase: 4 },
  { id: 'amethyst', cls: 'gem', rarity: 'Rare', hardness: 7.0, weight: 0.4, price: 65, yield: 0.5, granular: false, color: '#a43cc8', from: 25, to: 100, pattern: 'sparkle', phase: 4 },
  { id: 'obsidian', cls: 'gem', rarity: 'Epic', hardness: 6.0, weight: 1.0, price: 160, yield: 0.45, granular: false, color: '#2a2540', from: 40, to: 999, pattern: 'sparkle', biome: 'volcanic', phase: 4 },
  { id: 'ancient', cls: 'stone', rarity: 'Epic', hardness: 7.0, weight: 1.3, price: 190, yield: 0.4, granular: false, color: '#8a7a54', from: 0, to: 999, pattern: 'stripes', struct: true, phase: 4 },
  { id: 'topaz', cls: 'gem', rarity: 'Epic', hardness: 8.0, weight: 0.4, price: 320, yield: 0.3, granular: false, color: '#38a6ee', from: 70, to: 125, pattern: 'sparkle', phase: 4 },
  { id: 'diamond', cls: 'gem', rarity: 'Legendary', hardness: 12, weight: 0.2, price: 3500, yield: 0.15, granular: false, color: '#e4fbff', from: 58, to: 999, pattern: 'sparkle', phase: 4 },
  // magma (id 44): pockets from 120 m (volcanic 90 m), generator v5. Never diggable (hardness Infinity, class base), never sold (price 0), immune to blasts, ignored by the scanner. `hazard`: touching it knocks the player back and heats the body.
  { id: 'magma', cls: 'base', rarity: 'Common', hardness: Infinity, weight: 0, price: 0, yield: 0, granular: false, color: '#ff5a1f', from: 90, to: 999, pattern: 'stripes', hazard: true, phase: 4 },
  // ---- phase 5 (ids 45-47, the fells zone "Tunturi", generator v6 zones only: no ordinary pass, they only grow inside a fells zone). Scheelite numbers from the Depths doc (Epic gem, 150 $, 6 / 0.4 / 0.4), from 40 m.
  // Snow is loose (granular) but the generator keeps it quiet like ash; glacier ice is a stone-class filler that counts as a cold source (climate.js localOffset).
  { id: 'snow', cls: 'soil', rarity: 'Common', hardness: 0.6, weight: 0.5, price: 0.7, yield: 1, granular: true, color: '#e4eef8', from: 0, to: 3, pattern: 'sparkle', biome: 'fells', filler: true, phase: 5 },
  { id: 'glacierIce', cls: 'stone', rarity: 'Common', hardness: 2.2, weight: 0.9, price: 2.6, yield: 1, granular: false, color: '#9fd4f0', from: 1, to: 60, pattern: 'stripes', biome: 'fells', filler: true, phase: 5 },
  { id: 'scheelite', cls: 'gem', rarity: 'Epic', hardness: 6.0, weight: 0.4, price: 150, yield: 0.4, granular: false, color: '#e8e2c8', from: 40, to: 999, pattern: 'sparkle', biome: 'fells', phase: 5 },
  // ---- phase 5, chunk 9 (ids 48-54: the river "Joki" and crater "Kraatteri" zones; generator v6/v7 zones only, never in an ordinary pass or a one-biome mine). Numbers from the Depths doc / vaihe5-suunnitelma section 8.
  // Nothing in the game costs them (museum and market only, user's condition). Nickel / cobalt / platinum: crater veins (30 / 50 / 85 m below the surface); petrified wood: river logs 15-80 m; jade: river 30 m+; sapphire: river placer 8-16 m and deep river 110 m+;
  // meteoric iron: no vein at all, only the meteorite core structure (one per crater zone, gen6deep.js coreOfBlob; `struct`: unknown to the museum until met). Id 55 (breccia) is the crater's filler rock.
  { id: 'nickel', cls: 'ore', rarity: 'Rare', hardness: 6.5, weight: 1.3, price: 45, yield: 0.6, granular: false, color: '#9bb5a2', from: 30, to: 999, pattern: 'stripes', biome: 'crater', phase: 5 },
  { id: 'petrifiedWood', cls: 'stone', rarity: 'Rare', hardness: 5.0, weight: 1.1, price: 60, yield: 0.6, granular: false, color: '#a8825c', from: 15, to: 80, pattern: 'stripes', biome: 'river', phase: 5 },
  { id: 'cobalt', cls: 'ore', rarity: 'Rare', hardness: 7.0, weight: 1.3, price: 70, yield: 0.5, granular: false, color: '#3a5ea8', from: 50, to: 999, pattern: 'stripes', biome: 'crater', phase: 5 },
  { id: 'jade', cls: 'gem', rarity: 'Epic', hardness: 6.5, weight: 0.4, price: 240, yield: 0.35, granular: false, color: '#3fae7c', from: 30, to: 999, pattern: 'dots', biome: 'river', phase: 5 },
  { id: 'platinum', cls: 'ore', rarity: 'Epic', hardness: 4.0, weight: 0.3, price: 380, yield: 0.25, granular: false, color: '#c9d2de', from: 85, to: 999, pattern: 'sparkle', biome: 'crater', phase: 5 },
  { id: 'meteoricIron', cls: 'ore', rarity: 'Legendary', hardness: 7.0, weight: 1.3, price: 900, yield: 0.3, granular: false, color: '#6a5a6c', from: 10, to: 999, pattern: 'stripes', biome: 'crater', struct: true, phase: 5 },
  { id: 'sapphire', cls: 'gem', rarity: 'Legendary', hardness: 9.0, weight: 0.4, price: 1400, yield: 0.2, granular: false, color: '#2a4fd6', from: 8, to: 999, pattern: 'sparkle', biome: 'river', phase: 5 },
  { id: 'breccia', cls: 'stone', rarity: 'Common', hardness: 4.8, weight: 1.2, price: 3.4, yield: 1, granular: false, color: '#7c6a62', from: 0, to: 999, pattern: 'dots', biome: 'crater', filler: true, phase: 5 },
];

/** The biome a mineral is tied to ('' = every biome): its own `biome`, else the biome whose veins carry it. */
export const matBiome = (m) => (m && (m.biome || m.veinBiome)) || '';

export const MAT_INDEX = Object.fromEntries(MATERIALS.map((m, i) => [m.id, i]));

// Non-cell items that live in backpack/storage
export const ITEMS = {
  wood: { weight: 1.2, price: 1.4 },
  rope: { weight: 0.5, price: 7 },
  dynamite: { weight: 0.3, price: 0 },     // a stick: bought in the shop (30 $), never sold
};

// Vein (pocket) base frequency per mat (chance weight in rock, tuned by boosts.freq)
export const VEINS = {
  coal: { freq: 0.060, size: 6 },
  iron: { freq: 0.040, size: 5 },
  copper: { freq: 0.032, size: 5 },
  tin: { freq: 0.026, size: 4 },
  quartz: { freq: 0.020, size: 3 },
  silver: { freq: 0.010, size: 3 },
  // phase 1 (appended: each vein has its own rng per band, so the older veins are unchanged)
  gold: { freq: 0.004, size: 4 },
  garnet: { freq: 0.010, size: 3 },
  soapstone: { freq: 0.020, size: 6 },
  slate: { freq: 0.020, size: 6 },
  malachite: { freq: 0.012, size: 4 },
  chalk: { freq: 0.020, size: 6 },
  schist: { freq: 0.022, size: 6 },
  // phase 2 (genVersion 4). Mud, peat, red sand and sandstone are base layers (biomes.js), not veins. aspect > 1 stretches a pocket sideways (bog oak logs).
  bogiron: { freq: 0.050, size: 4 },
  amber: { freq: 0.012, size: 3 },
  bogoak: { freq: 0.008, size: 6, aspect: 3 },
  marble: { freq: 0.015, size: 6 },
  lead: { freq: 0.018, size: 4 },
  zinc: { freq: 0.016, size: 4 },
  fluorite: { freq: 0.012, size: 3 },
  fossil: { freq: 0.005, size: 3 },
  opal: { freq: 0.004, size: 3 },
  // phase 4 (genVersion 5). Ember rock: thick veins from the hot-zone top. Chalcedony and obsidian are volcanic-biome veins (they need a `veins` row in biomes.js).
  ember: { freq: 0.05, size: 6 },
  chalcedony: { freq: 0.02, size: 4 },
  obsidian: { freq: 0.008, size: 4 },
  // phase 5 (fells zone only): glacier ice lenses (aspect 3: flat lenses in the permafrost), scheelite pockets
  glacierIce: { freq: 0.03, size: 5, aspect: 3 },
  scheelite: { freq: 0.0035, size: 3 },
  // phase 5 chunk 9 (river / crater zones only). Petrified-wood logs are long thin pockets (aspect 4); the sapphire placer is tiny and rare (a few cells per zone); meteoric iron has no vein (structure only).
  nickel: { freq: 0.012, size: 4 },
  petrifiedWood: { freq: 0.012, size: 5, aspect: 4 },
  cobalt: { freq: 0.008, size: 3 },
  jade: { freq: 0.006, size: 3 },
  platinum: { freq: 0.0035, size: 3 },
  sapphire: { freq: 0.0045, size: 3 },
};

/** Minerals worth less than this per unit never get market surges or orders (4.5 keeps coal, the starter mineral; schist and chalk fall out). */
export const MIN_TRADE_PRICE = 4.5;

/** Bulk rock that never gets surges, orders, scanner markers or aim assist (materials with `filler: true`; the market adds its older list). */
export const isFiller = (m) => !!m && !!m.filler;

export const RARITY_COLOR = { Common: '#c9c9c9', Uncommon: '#4cc26b', Rare: '#3d8bff', Epic: '#b05cff', Legendary: '#ffb02e', Mythical: '#ff4f6d' };

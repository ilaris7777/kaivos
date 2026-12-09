// Biome data for generator version 4 (pure data, no DOM). A biome covers a whole mine. 'home' is the original mine and uses the
// material depth ranges as before (layers: null), so a home mine of genVersion 4 is the genVersion 3 mine plus lead and zinc veins.
//
//   layers   base-layer candidates [{id, from, to}] in metres (overlapping ranges mix in patches by noise); null = materials.js ranges
//   veins    per mineral: { mult (frequency multiplier), from, to (metres, narrower than the material range) } - biome minerals only
//            generate in their own biome (materials.js `biome`), lead/zinc everywhere, mult 1.5 in karst
//   hosts    cells a pocket may replace (material ids); minerals without an entry use the default host rule of gen.js
//   caves    { from (m), thr (noise threshold, lower = denser). Bog and desert start below their loose layers (gravel, red sand) so the
//            surface does not sink into caves }
//   trees    [base, spread]: base + floor(rng * spread) trees; plants (desert) = the `kind` of each one: they are felled by the axe for no wood
//   stable   settle granular cells until nothing moves (loose red sand, wet gravel: nothing may flow on the first sand tick). Home keeps
//            the version 3 behaviour (false) so it stays byte for byte the old mine.
//   zone*    generator v6 only (zoned mines, model/zones.js): a biome is a ZONE inside a mostly-home mine.
//            zoneLayers  base-layer candidates like `layers`, but depth is measured from the zone's top edge
//            zoneVeins   { mineral: { from, to (m below the zone top edge), mult, abs (true = depth from the surface, from / to default to the material) } }
//            zoneCaves   { from (m below the zone top), thr, sx } cave style inside the zone (karst denser, volcanic lava tubes)
//            zoneDepth   affinity: { from, to (m, centre depth of the zone), w0 (weight at `from`), rise (m over which the weight climbs to 1) }
//            temp        temperature offset (degrees) of the zone (data only for now)
//   look     render-only: sky gradient, decorative edge ground, tree colours
/** Depth (m) where the hot zone starts (ember rock veins begin here); a biome may set its own `hot`. */
export const HOT_TOP = 100;
export const BIOME_IDS = ['home', 'bog', 'karst', 'desert', 'volcanic', 'fells', 'river', 'crater'];

const L = (id, from, to) => ({ id, from, to });

export const BIOMES = {
  home: {
    id: 'home', temp: 0, layers: null, veins: {}, hosts: {}, caves: { from: 9, thr: 0.72 }, trees: [3, 3], stable: false,
    look: { sky: ['#6ec6ff', '#bfe8ff'], soil: [[94, 52, 40], [138, 90, 52], [168, 116, 63], [199, 154, 92]], rock: [[38, 34, 46], [56, 52, 64], [74, 70, 84], [92, 88, 102]],
      leaf: ['#1e3a2e', '#2c5e2a', '#4f9a3a', '#6fb444', '#9ccf5a'] },
  },
  // Suo: mud on top (walking x0.7), peat below it, then wet clay and gravel before the usual rock. Mud reaches 1.6 m and peat 0.8-5 m here (mixing in
  // patches in between), so there is a pure mud surface and room for amber and bog oak inside the peat.
  bog: {
    id: 'bog',
    zoneLayers: [L('mud', 0, 1.2), L('peat', 0.6, 4.5), L('clay', 4, 7), L('gravel', 6.5, 999)],
    zoneVeins: { bogiron: { from: 0.6, to: 6.5 }, amber: { from: 1, to: 4.5 }, bogoak: { from: 1, to: 4.5 } },
    zoneCaves: { from: 8, thr: 0.74 }, zoneDepth: { from: 3, to: 35, w0: 1, rise: 0 }, temp: -2,
    layers: [L('mud', 0, 1.6), L('peat', 0.8, 5), L('clay', 4.5, 7.5), L('gravel', 7.5, 15), L('limestone', 15, 60), L('granite', 15, 999)],
    veins: { bogiron: { from: 0.8, to: 6 }, amber: { from: 1, to: 9 }, bogoak: { from: 1, to: 8 } },
    hosts: { bogiron: ['mud', 'peat', 'clay'], amber: ['peat'], bogoak: ['peat'] },
    caves: { from: 17, thr: 0.72 }, trees: [4, 3], stable: true,
    look: { sky: ['#8fb0b8', '#d4e2d6'], soil: [[40, 28, 22], [64, 44, 32], [88, 62, 44], [118, 88, 62]], rock: [[38, 36, 44], [56, 54, 62], [74, 72, 82], [92, 90, 100]],
      leaf: ['#2a2a1a', '#4a4a24', '#74702e', '#a09448', '#cfc072'] },
  },
  // Karsti: thin soil, limestone from 1.5 m, caves from 3 m and denser; marble pockets, fossils, fluorite; lead and zinc x1.5.
  karst: {
    id: 'karst',
    zoneLayers: [L('limestone', 0, 999), L('clay', 0.5, 2), L('chalk', 2, 12)],
    zoneVeins: { marble: { from: 1 }, fossil: { from: 1, to: 30 }, fluorite: { from: 3 }, lead: { mult: 1.5, abs: true }, zinc: { mult: 1.5, abs: true } },
    zoneCaves: { from: 1.5, thr: 0.62 }, zoneDepth: { from: 3, to: 140, w0: 1, rise: 0 }, temp: -4,
    layers: [L('soil', 0, 1.1), L('limestone', 0.5, 60), L('clay', 1, 3), L('chalk', 4, 20), L('granite', 45, 999)],
    veins: { marble: { from: 15 }, fossil: { from: 6, to: 45 }, fluorite: { from: 30 }, lead: { mult: 1.5 }, zinc: { mult: 1.5 } },
    hosts: { fossil: ['limestone', 'chalk'], marble: ['limestone', 'granite'], fluorite: ['limestone', 'granite'] },
    caves: { from: 3, thr: 0.66 }, trees: [3, 3], stable: true,
    look: { sky: ['#8cb4d2', '#cfe8fa'], soil: [[84, 62, 48], [126, 100, 76], [160, 134, 100], [196, 176, 140]], rock: [[120, 112, 104], [146, 138, 124], [168, 160, 144], [190, 182, 164]],
      leaf: ['#16332f', '#1f5444', '#2f7a5c', '#4a9c72', '#7cc490'] },
  },
  // Aavikko: loose sand and red sand over sandstone (patches of sandstone from 12 m). 2-4 plants (cactus, dead shrub) instead of trees.
  desert: {
    id: 'desert',
    zoneLayers: [L('sand', 0, 2.5), L('redsand', 2, 10), L('sandstone', 8, 999)],
    zoneVeins: { opal: { from: 8, to: 40 } },
    zoneCaves: { from: 11, thr: 0.74 }, zoneDepth: { from: 5, to: 80, w0: 1, rise: 0 }, temp: 6,
    layers: [L('sand', 0, 2.5), L('redsand', 2, 15), L('sandstone', 12, 60), L('granite', 45, 999)],
    veins: { opal: { from: 15, to: 50 } },
    hosts: { opal: ['sandstone'] },
    caves: { from: 18, thr: 0.74 }, trees: [2, 3], plants: ['cactus', 'cactus', 'shrub'], stable: true,
    look: { sky: ['#6ec6ff', '#ffe2b0'], soil: [[154, 112, 68], [196, 154, 88], [232, 207, 122], [244, 226, 154]], rock: [[104, 66, 40], [140, 96, 58], [176, 128, 80], [212, 164, 108]],
      leaf: ['#1e3a2e', '#2c5e2a', '#4f9a3a', '#6fb444', '#9ccf5a'] },
  },
  // Tulivuori: dark soil, grey volcanic ash (settled, never flows on the first tick) over basalt from 8 m (granite mixed in from 60 m). Chalcedony from
  // 20 m and obsidian from 40 m grow inside the basalt, ember rock from 75 m (`hot`). Caves from 16 m, stretched sideways (lava tubes, sx 2). 1-2 dead trees.
  volcanic: {
    id: 'volcanic',
    zoneLayers: [L('ash', 0, 6), L('basalt', 2, 999)],
    zoneVeins: { chalcedony: { from: 3 }, obsidian: { from: 6 }, ember: { from: 75, abs: true } },
    zoneCaves: { from: 3, thr: 0.66, sx: 2 }, zoneDepth: { from: 40, to: 9999, w0: 0.3, rise: 160 }, temp: 14,
    layers: [L('soil', 0, 1), L('ash', 0.5, 15), L('basalt', 8, 999), L('granite', 60, 999)],
    veins: { chalcedony: { from: 20 }, obsidian: { from: 40 }, ember: { from: 75 } },
    hosts: { chalcedony: ['basalt'], obsidian: ['basalt'] },
    caves: { from: 16, thr: 0.7, sx: 2 }, trees: [1, 2], plants: ['deadtree'], stable: true, hot: 75,
    look: { sky: ['#8b8a96', '#e6a46c'], soil: [[26, 22, 28], [44, 38, 44], [66, 58, 64], [96, 86, 92]], rock: [[22, 20, 30], [40, 36, 50], [62, 58, 74], [92, 88, 106]],
      leaf: ['#1e1a1a', '#2c2424', '#3c3030', '#4e4040', '#625252'] },
  },
  // Tunturi (chunk 8, a ZONE kind; as a one-biome mine it is plain home rock with a cold sky): a snow cap (loose snow, kept quiet like ash) over frozen gravel (permafrost), then granite and
  // schist with flat glacier-ice lenses (cold sources). Garnet x0.25 (sparse) from 6 m, scheelite from 40 m (hosts: granite, schist). The temperature comes from CLIMATE (heat.js: -8 C at the zone top, -0.6 per m below it); temp here is only a nominal offset
  // (model/climate.js tempAt, floor -45). Caves from 3 m under the zone top, a little denser than home.
  fells: {
    id: 'fells',
    zoneLayers: [L('snow', 0, 2.2), L('gravel', 1.5, 5.5), L('granite', 4.5, 999), L('schist', 9, 70)],
    zoneVeins: { glacierIce: { from: 1.5, to: 60 }, garnet: { from: 6, to: 999, mult: 0.25, abs: true }, scheelite: { from: 40, to: 125, abs: true } },
    zoneCaves: { from: 3, thr: 0.69 }, zoneDepth: { from: 3, to: 100, w0: 1, rise: 0 }, temp: -6,
    layers: null, veins: {}, hosts: { glacierIce: ['gravel', 'granite', 'schist'], scheelite: ['granite', 'schist'] }, caves: { from: 9, thr: 0.72 }, trees: [2, 2], stable: false,
    look: { sky: ['#a9c4dc', '#e6f1fa'], soil: [[70, 72, 90], [104, 108, 128], [146, 152, 172], [196, 206, 224]], rock: [[40, 42, 60], [64, 68, 90], [92, 98, 124], [124, 132, 160]],
      leaf: ['#16332f', '#1f5444', '#2f7a5c', '#4a9c72', '#7cc490'] },
  },
  // Joki (chunk 9, a ZONE kind; as a one-biome mine it is plain home rock with a river sky): a river bed. Wet gravel and sand beds on top (loose, kept quiet like the bog's), silt (clay) under them, then granite and schist.
  // Sapphire is a placer: tiny pockets 8-16 m below the surface in the clay and rock under the gravel (never in the loose gravel or sand: ore floats in a falling host). Petrified-wood logs (aspect 4) 15-80 m, jade from 30 m.
  river: {
    id: 'river',
    zoneLayers: [L('sand', 0, 1.6), L('gravel', 0.4, 7), L('clay', 5.5, 12), L('granite', 10, 999), L('schist', 14, 70)],
    zoneVeins: { sapphire: { from: 8, to: 16, abs: true, mult: 3 }, petrifiedWood: { from: 15, to: 80, abs: true }, jade: { from: 30, abs: true } },
    zoneCaves: { from: 6, thr: 0.71 }, zoneDepth: { from: 5, to: 60, w0: 1, rise: 0 }, temp: 0,
    layers: null, veins: {}, hosts: { sapphire: ['clay', 'granite', 'schist'], petrifiedWood: ['clay', 'granite', 'schist'], jade: ['granite', 'schist'] }, caves: { from: 9, thr: 0.72 }, trees: [3, 3], stable: false,
    look: { sky: ['#7fbfd8', '#cfeaf2'], soil: [[70, 62, 52], [108, 98, 84], [150, 140, 122], [196, 186, 164]], rock: [[44, 46, 56], [66, 70, 82], [94, 100, 116], [126, 134, 150]],
      leaf: ['#16332f', '#1f5444', '#2f7a5c', '#4a9c72', '#7cc490'] },
  },
  // Kraatteri (chunk 9, a ZONE kind; as a one-biome mine it is plain home rock with a dusty sky): an impact crater. The zone is breccia (angular clasts in a dark matrix) with granite and dark basalt below. Nickel from 30 m, cobalt from 50 m, platinum from 85 m
  // (surface depth). Every crater zone holds ONE meteorite core (gen6deep.js coreOfBlob: a basalt shell round a core of meteoric iron). `core: true` marks the kinds that get it.
  crater: {
    id: 'crater', core: true,
    zoneLayers: [L('breccia', 0, 32), L('granite', 7, 999), L('basalt', 24, 999)],
    zoneVeins: { nickel: { from: 30, abs: true }, cobalt: { from: 50, abs: true }, platinum: { from: 85, abs: true } },
    zoneCaves: { from: 5, thr: 0.7 }, zoneDepth: { from: 10, to: 150, w0: 1, rise: 0 }, temp: 0,
    layers: null, veins: {}, hosts: { nickel: ['breccia', 'granite', 'basalt'], cobalt: ['breccia', 'granite', 'basalt'], platinum: ['breccia', 'granite', 'basalt'] }, caves: { from: 9, thr: 0.72 }, trees: [2, 2], stable: false,
    look: { sky: ['#b8a89a', '#ecdcc8'], soil: [[60, 48, 44], [92, 76, 68], [128, 108, 94], [168, 148, 126]], rock: [[40, 34, 38], [64, 54, 58], [92, 80, 84], [124, 110, 112]],
      leaf: ['#2a2a1a', '#4a4a24', '#74702e', '#a09448', '#cfc072'] },
  },
};

// Deep variants (generator v7, zones only): every zone kind except volcanic (already deep) has a variant that the planner uses for zones whose top lies at 150 m or deeper
// (the choice is blended over tops of 130-170 m). They are tied to their base claim: toggling bog toggles bog and bogDeep. They are NOT in BIOME_IDS (no mine of their own, no claim,
// no toggle); the zone plan lists them in `plan.kinds` after the pinned list. Same fields as the zone part of a biome, plus `deepOf` (base kind), `hosts` (host rules of the
// phase-2/4/5 minerals) and `temp` (the climate offset or fixed temperature: model/climate.js tempAt). Only existing materials; granular layers are not used (nothing may fall).
//   lining    (karst) the rim of every cave (the noise band just under the cave threshold) turns into crystal: [{ id, w }] chosen by noise, only unlocked minerals; `chance` per rim cell
//   noMagma   no magma pocket inside the zone (the permafrost core stays a cool resting place); noVeins: ordinary veins that skip the zone (ember)
export const DEEP_FROM_M = 150, DEEP_BLEND_M = [130, 170];
const DEEP = {
  // Syvä suo: compacted peat and mud over clay and slate, coal seams, deep bog oak and amber (sparse); the ground is warm (hot mud).
  bogDeep: {
    id: 'bogDeep', deepOf: 'bog', temp: 5,
    zoneLayers: [L('peat', 0, 3.5), L('mud', 1.5, 6), L('clay', 4.5, 9), L('slate', 8, 999), L('schist', 12, 999)],
    zoneVeins: { coal: { from: 0.5, mult: 1.3 }, bogiron: { from: 1, to: 14, mult: 0.7 }, amber: { from: 1.5, to: 14, mult: 0.5 }, bogoak: { from: 2, to: 14, mult: 0.35 } },
    hosts: { bogiron: ['mud', 'peat', 'clay'], amber: ['peat', 'mud'], bogoak: ['peat', 'mud', 'clay'] },
    zoneCaves: { from: 8, thr: 0.74 }, zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
  // Syvä karsti: crystal caverns. Much denser caves (big voids) in limestone and chalk; the rims of the caves are lined with quartz, fluorite and amethyst (marble); lead and zinc x1.5.
  karstDeep: {
    id: 'karstDeep', deepOf: 'karst', temp: 0,
    zoneLayers: [L('limestone', 0, 999), L('chalk', 1, 8)],
    zoneVeins: { fluorite: { from: 2, mult: 0.75 }, marble: { from: 1, mult: 0.7 }, lead: { mult: 1.5, abs: true }, zinc: { mult: 1.5, abs: true } },
    hosts: { fluorite: ['limestone', 'chalk', 'marble'], marble: ['limestone', 'chalk'] },
    zoneCaves: { from: 1, thr: 0.565, lining: { band: 0.045, chance: 0.4, kinds: [{ id: 'quartz', w: 0.45 }, { id: 'marble', w: 0.2 }, { id: 'fluorite', w: 0.15 }, { id: 'amethyst', w: 0.2 }] } },
    zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
  // Syvä aavikko: pale evaporite layers (chalk, limestone) in ancient sandstone with wide halls (caves stretched sideways x3); opal and malachite.
  desertDeep: {
    id: 'desertDeep', deepOf: 'desert', temp: 7,
    zoneLayers: [L('sandstone', 0, 999), L('chalk', 1.5, 6), L('limestone', 5, 999)],
    zoneVeins: { opal: { from: 2, mult: 1.2 }, malachite: { from: 3, mult: 0.8 } },
    hosts: { opal: ['sandstone'] },
    zoneCaves: { from: 2, thr: 0.6, sx: 3 }, zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
  // Syvä tunturi: a permafrost core. Glacier ice and frozen clay over granite and schist, ice lenses, sparse garnet and scheelite. Cool whatever the depth (climate.js: -3 C, cold level 0 in rock, exposed ice L1), no magma, no ember.
  fellsDeep: {
    id: 'fellsDeep', deepOf: 'fells', temp: -3, noMagma: true, noVeins: ['ember'],
    zoneLayers: [L('glacierIce', 0, 4.5), L('clay', 2.5, 7), L('granite', 6, 999), L('schist', 10, 80)],
    zoneVeins: { glacierIce: { from: 1.5, mult: 1.5 }, garnet: { from: 6, to: 999, mult: 0.25, abs: true }, scheelite: { from: 40, to: 999, mult: 0.8, abs: true } },
    hosts: { glacierIce: ['clay', 'granite', 'schist'], scheelite: ['granite', 'schist'] },
    zoneCaves: { from: 3, thr: 0.69 }, zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
  // Syvä joki: a buried river channel. Silt and clay over slate and schist, sparse petrified logs, jade from 30 m and the deep sapphire from 110 m (the plan's "river 110 m+"; a deep zone starts at 150 m).
  riverDeep: {
    id: 'riverDeep', deepOf: 'river', temp: 0,
    zoneLayers: [L('clay', 0, 5), L('schist', 3, 999), L('slate', 7, 999), L('granite', 10, 999)],
    zoneVeins: { sapphire: { from: 110, abs: true, mult: 1 }, petrifiedWood: { from: 2, mult: 0.8 }, jade: { from: 30, abs: true, mult: 1.3 } },
    hosts: { sapphire: ['clay', 'schist', 'slate', 'granite'], petrifiedWood: ['clay', 'schist', 'slate'], jade: ['schist', 'slate', 'granite'] },
    zoneCaves: { from: 6, thr: 0.71 }, zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
  // Syvä kraatteri: the deep impact breccia. Breccia fused with basalt and granite; heavier nickel, cobalt and platinum; one meteorite core per zone like its base.
  craterDeep: {
    id: 'craterDeep', deepOf: 'crater', temp: 0, core: true,
    zoneLayers: [L('breccia', 0, 999), L('basalt', 6, 999), L('granite', 14, 999)],
    zoneVeins: { nickel: { from: 30, abs: true, mult: 1.2 }, cobalt: { from: 50, abs: true, mult: 1.3 }, platinum: { from: 85, abs: true, mult: 1.4 } },
    hosts: { nickel: ['breccia', 'basalt', 'granite'], cobalt: ['breccia', 'basalt', 'granite'], platinum: ['breccia', 'basalt', 'granite'] },
    zoneCaves: { from: 5, thr: 0.7 }, zoneDepth: { from: DEEP_FROM_M, to: 9999, w0: 1, rise: 0 },
  },
};
Object.assign(BIOMES, DEEP);
for (const d of Object.values(DEEP)) BIOMES[d.deepOf].deep = d.id;

/** The deep variant id of a zone kind ('bog' -> 'bogDeep'), or null (volcanic has none). */
export const deepKindOf = (k) => (BIOMES[k] && BIOMES[k].deep) || null;
/** The base kind of a zone kind: a deep variant gives its base claim, anything else itself. */
export const baseKindOf = (k) => (BIOMES[k] && BIOMES[k].deepOf) || k;
/** Is this zone kind a deep variant? */
export const isDeepKind = (k) => !!(BIOMES[k] && BIOMES[k].deepOf);

/** Biome record for an id; anything unknown is 'home'. */
export const biomeOf = (id) => (BIOME_IDS.includes(id) ? BIOMES[id] : BIOMES.home);
/** A biome id that is safe to use (anything else, including inherited object keys like 'constructor', becomes 'home'). */
export const sanitizeBiome = (id) => (BIOME_IDS.includes(id) ? id : 'home');

/** Zone kinds: biomes that can appear as a zone inside a v6 mine (they have `zoneLayers`). Adding a kind to the data changes no mine whose pinned list lacks it. */
export const zoneKinds = () => BIOME_IDS.filter((id) => id !== 'home' && BIOMES[id] && BIOMES[id].zoneLayers);
/** A pinned zone list as the generator uses it: only real zone kinds, no duplicates, canonical BIOME_IDS order. */
export const sanitizeZones = (list) => (Array.isArray(list) ? zoneKinds().filter((id) => list.includes(id)) : []);

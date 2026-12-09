// Generator v6 goldens (phase 4.5 chunk 4: GEN_VERSION 6 goldens; geode density follows the pinned geode finds, regenerated before the release). Once released these checksums must never change in place: a change goes behind a new GEN_VERSION or a pinned per-mine option.
// Key = 'zones|width|depth m[|extras]'. Value = [checksum(mat), checksum(den), checksum(surface), lodes.length, treasure ? 1 : 0].
import { MAT_INDEX } from '../../js/mine/data/materials.js';
const mi = (id) => MAT_INDEX[id];
export const PLAN = { [mi('silver')]: { k: '3,4', tier: 4, affixes: ['runsas', 'puhdas', 'jattisuonet'] }, [mi('iron')]: { k: '1,2', tier: 3, affixes: ['runsas', 'syva'] }, [mi('gold')]: { k: '5,5', tier: 6, affixes: ['runsas', 'paksu', 'kimallus', 'malmisade'] } };
export const ZA = ['bog', 'karst'], ZB = ['karst', 'desert', 'volcanic'];
export const CONFIGS = {
  'home|480|150': { seed: 61001, w: 480, m: 150, zones: [] },
  'home|320|400': { seed: 61002, w: 320, m: 400, zones: [] },
  'zA|480|150': { seed: 61003, w: 480, m: 150, zones: ZA },
  'zA|320|400': { seed: 61004, w: 320, m: 400, zones: ZA },
  'zB|480|400': { seed: 61005, w: 480, m: 400, zones: ZB },
  'zB|320|150': { seed: 61006, w: 320, m: 150, zones: ZB },
  'zB|480|150|plan': { seed: 61007, w: 480, m: 150, zones: ZB, plan: true },
  'zA|480|400|plan': { seed: 61008, w: 480, m: 400, zones: ZA, plan: true },
  'zB|480|400|pipes1+chamber': { seed: 61009, w: 480, m: 400, zones: ZB, features: { geodes: 0, pipes: 1 }, chamber: { x: 240, y: 400 } },
  'zB|480|400|geodes5+pipes2': { seed: 61010, w: 480, m: 400, zones: ZB, features: { geodes: 5, pipes: 2 } },
};
export const GOLDEN6 = {
  'home|480|150': [3989209951, 483449126, 1045386593, 1, 0],
  'home|320|400': [1686643114, 3044047292, 2816222049, 2, 0],
  'zA|480|150': [2003950828, 3739854149, 1419802788, 0, 0],
  'zA|320|400': [2192931362, 1989958869, 1747526669, 2, 0],
  'zB|480|400': [992649461, 2067347152, 908650400, 1, 0],
  'zB|320|150': [1335724272, 3360976237, 419156658, 1, 0],
  'zB|480|150|plan': [1427852259, 2233815802, 1000926649, 2, 0],
  'zA|480|400|plan': [1665078848, 1781669559, 4041565305, 3, 0],
  'zB|480|400|pipes1+chamber': [1218272621, 4266110914, 3790941395, 4, 1],
  'zB|480|400|geodes5+pipes2': [2719197542, 2298757566, 3009275979, 2, 0],
};

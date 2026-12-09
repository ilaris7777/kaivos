// Generator v7 goldens (sparse zones with deep variants, 640 wide new mines). Once released these checksums must never change in place: a change goes behind a new GEN_VERSION or a pinned per-mine option.
// Key = 'zones|width|depth m[|extras]'. Value = [checksum(mat), checksum(den), checksum(surface), lodes.length, treasure ? 1 : 0].
export const ZA = ['bog', 'karst', 'fells'], ZB = ['karst', 'desert', 'volcanic', 'fells'];
export const CONFIGS = {
  'home|640|150': { seed: 71001, w: 640, m: 150, zones: [] },
  'zA|640|150': { seed: 71002, w: 640, m: 150, zones: ZA },
  'zA|640|400': { seed: 71003, w: 640, m: 400, zones: ZA },
  'zB|640|400': { seed: 71004, w: 640, m: 400, zones: ZB },
  'zB|320|150': { seed: 71005, w: 320, m: 150, zones: ZB },
  'zB|640|400|plan': { seed: 71006, w: 640, m: 400, zones: ZB, plan: true },
  'zB|640|400|pipe+chamber': { seed: 71007, w: 640, m: 400, zones: ZB, features: { geodes: 2, pipes: 1 }, chamber: { x: 300, y: 600 } },
};
export const GOLDEN7 = {
  'home|640|150': [1651862280, 3683786848, 3543555526, 2, 0],
  'zA|640|150': [91747247, 189268151, 710564700, 0, 0],
  'zA|640|400': [3140436840, 502519113, 901572126, 0, 0],
  'zB|640|400': [3460816131, 384145623, 3063422878, 2, 0],
  'zB|320|150': [1945848377, 441006654, 1030928097, 1, 0],
  'zB|640|400|plan': [720153950, 746785383, 1213144616, 3, 0],
  'zB|640|400|pipe+chamber': [2795880057, 3848447286, 2580570475, 3, 1],
};

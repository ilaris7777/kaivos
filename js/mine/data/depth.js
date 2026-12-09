// Mine depth progression: the mine starts at BASE_M and each drill site claimed on the hex map deepens it by STEP_M.
// Balance: 10 m = 40 cell rows ≈ one mineral depth band in the Depths table; +20 % digging volume at the start depth.
// Generator v6 mines have no maximum depth; older mines (v2-v5) stop at MAX_M (their generator and hot zone were tuned for it). Drill sites
// claimed past MAX_M are still counted (banked) and deepen the next v6 mine.
export const DEPTH = { BASE_M: 50, STEP_M: 10, MAX_M: 150 };
/** First generator version without a depth cap. */
export const UNCAPPED_GV = 6;
/** Mine depth in metres for a drill count and the mine's genVersion (missing genVersion = an old, capped mine). */
export const depthFor = (drills, gv = 0) => {
  const d = DEPTH.BASE_M + DEPTH.STEP_M * (drills | 0);
  return gv >= UNCAPPED_GV ? d : Math.min(DEPTH.MAX_M, d);
};

/**
 * Effective hardness of a material at depth `depthM` (metres below the local surface). Soil never hardens.
 * v2-v5: +0.8 % per metre below 40 m, uncapped (exactly the old behaviour). v6: 1 + 0.008*min(d-40, 110) + 0.003*max(0, d-150), capped at x3.0
 * (reached at about 520 m), so a maxed kit always digs ordinary rock; the deep limit is temperature, not "too hard".
 */
export const DEEP_CAP = 3.0;
export function depthHardMul(depthM, gv = 0) {
  if (depthM <= 40) return 1;
  if (gv < UNCAPPED_GV) return 1 + 0.008 * (depthM - 40);
  return Math.min(DEEP_CAP, 1 + 0.008 * Math.min(depthM - 40, 110) + 0.003 * Math.max(0, depthM - 150));
}
export const effHardness = (hardness, cls, depthM, gv = 0) => hardness * (cls !== 'soil' ? depthHardMul(depthM, gv) : 1);

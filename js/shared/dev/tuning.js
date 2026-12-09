// Values the tester can tweak live (F4 panel). Units: cells and seconds.
// Movement is momentum based: in the air the body keeps its horizontal speed (airDrag is a light air resistance per s); the stick / A D only steer it
// with airAccel, and steering can never push it past the run speed (it never takes speed away either, except by pressing the other way).
// On the ground a body faster than runSpeed skids with skidFriction (cells/s^2) before normal control takes over.
// Hook: a taut rope is a true pendulum (plain gravity); hookPump = A / D push along the swing path, hookDrag = air drag on the swing per s,
// hookMaxSpeed = hard top speed on the rope; releaseKick = upward speed added when Space lets go (the swing's own velocity is kept as is).
export const tuning = {
  gravity: 110, runSpeed: 22, jumpVel: 47, climbSpeed: 16, stepUp: 3,
  accelGround: 220, airAccel: 90, airDrag: 0.15, airBrake: 50, skidFriction: 140, fallMul: 1.35, jumpCut: 0.45, coyote: 0.1, jumpBuffer: 0.13, autoJump: 1, maxFall: 75,
  rasterBudget: 4, sandBudget: 6000, digRateMul: 1, cellPx: 4,
  aimCone: 28, holdPowerMul: 1, holdRateMul: 1, heatMul: 1, airMul: 1,     // hold tools (drill, jackhammer): hit strength, hit speed, heat per hit, tank size
  fuseTicks: 210, blastRadius: 8, blastJ: 62, blastVCap: 85, waveA: 14, waveTau: 0.91,             // dynamite: fuse in sim ticks (60 per s), base radius in cells, blast impulse at the centre (cells/s), speed cap after a blast
  hookPump: 45, hookDrag: 0.06, hookMaxSpeed: 90, releaseKick: 10,
  heatRise: 1, heatFall: 1,                                               // exposure meters: multipliers of the rise and fall rates (js/mine/data/heat.js CLIMATE)
  riseL1: 90, riseL2: 45, riseL3: 25, riseL4: 15, riseL5: 10, riseL6: 7, riseL7: 5,   // seconds for a meter to fill at effective level 1..7
};
export const TUNING_RANGES = {
  gravity: [20, 200], runSpeed: [6, 40], jumpVel: [10, 60], climbSpeed: [4, 30], stepUp: [0, 4],
  accelGround: [40, 600], airAccel: [10, 400], airDrag: [0, 2], airBrake: [0, 200], skidFriction: [10, 400], fallMul: [1, 2.5], jumpCut: [0.2, 1], coyote: [0, 0.25], jumpBuffer: [0, 0.3], autoJump: [0, 1], maxFall: [30, 120],
  rasterBudget: [1, 12], sandBudget: [500, 20000], digRateMul: [0.25, 4], cellPx: [3, 6],
  aimCone: [5, 60], holdPowerMul: [0.5, 2], holdRateMul: [0.5, 2], heatMul: [0.25, 3], airMul: [0.25, 3],
  fuseTicks: [30, 600], blastRadius: [4, 16], blastJ: [0, 120], blastVCap: [40, 120], waveA: [4, 40], waveTau: [0.8, 0.97],
  hookPump: [0, 150], hookDrag: [0, 2], hookMaxSpeed: [20, 120], releaseKick: [0, 40],
  heatRise: [0.1, 4], heatFall: [0, 4],
  riseL1: [10, 300], riseL2: [10, 200], riseL3: [3, 120], riseL4: [3, 90], riseL5: [2, 60], riseL6: [2, 40], riseL7: [1, 30],
};
/** Bumped when defaults change meaning: the F4 panel ignores values saved under an older version (stale sliders would undo a retune). */
export const TUNING_VERSION = 4;

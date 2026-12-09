// Turns the player's runtime state into sound cues without touching the simulation. Pure: feed it the player object every frame
// (real time, not sim time) and it returns the cues of that frame plus which hold-tool loop should hum.
// cues: { id, gain? }; loop: 'drill' | 'jackhammer' | null.
export const STEP_STRIDE = 2.6, LADDER_STRIDE = 1.1, LAND_MIN_VY = 17, MAX_FALL = 75;

export function createObserver() {
  let prev = null, stride = 0, climbAcc = 0, foot = 0, holdGap = 1;
  return {
    reset() { prev = null; stride = 0; climbAcc = 0; holdGap = 1; },
    step(p, tool, dt, active = true) {
      const cues = []; let loop = null;
      if (!p || !active) { prev = null; holdGap = 1; return { cues, loop }; }
      const hold = tool === 'drill' || tool === 'jackhammer';
      if (hold && p.holding && !p.jam) holdGap = 0; else holdGap += dt;
      if (hold && holdGap < 0.2) loop = tool;                     // a short gap between hits does not pump the hum
      if (prev) {
        const dx = Math.abs(p.x - prev.x), dy = Math.abs(p.y - prev.y);
        if (p.onGround && !prev.onGround && !p.climbing && prev.vy > LAND_MIN_VY && !(hold && holdGap < 0.6)) cues.push({ id: 'land', gain: Math.min(1, 0.4 + 0.6 * prev.vy / MAX_FALL) });   // (not while drilling down: every dug cell is a tiny drop)
        if (p.onGround && prev.onGround && dx > 0 && dx < 3 && !p.climbing) { stride += dx; if (stride >= STEP_STRIDE) { stride = 0; cues.push({ id: 'step', gain: (foot ^= 1) ? 1 : 0.85 }); } }
        else if (!p.onGround) stride = 0;
        if (p.climbing && dy < 3) { climbAcc += dy; if (climbAcc >= LADDER_STRIDE) { climbAcc = 0; cues.push({ id: 'ladder' }); } } else climbAcc = 0;
        if ((p.hookFire || 0) > 0 && !(prev.hookFire > 0)) cues.push({ id: 'hookFire' });
        if (p.hook && !prev.hook) cues.push({ id: 'hookHit' });
        if (p.jam && !prev.jam) cues.push({ id: 'jam' });
      }
      prev = { x: p.x, y: p.y, vy: p.vy || 0, onGround: !!p.onGround, hook: !!p.hook, hookFire: p.hookFire || 0, jam: !!p.jam };
      return { cues, loop };
    },
  };
}

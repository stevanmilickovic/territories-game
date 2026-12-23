import { angleDelta, type SwordAttack } from "../../shared/src/arena";

const swingAngle = 20 * Math.PI / 180;
const gestureWindowMs = 180;

export class SwordInput {
  private angle?: number;
  private lastTurn = -Infinity;
  private turn = 0;

  reset() {
    this.angle = undefined;
    this.turn = 0;
    this.lastTurn = -Infinity;
  }

  // Only pointer events change the gesture. Camera follow and drifting cannot select a sweep.
  move(x: number, y: number, now: number) {
    if (Math.hypot(x, y) < 0.045) {
      this.reset();
      return;
    }
    const next = Math.atan2(y, x);
    const delta = angleDelta(this.angle ?? next, next);
    if (now - this.lastTurn > gestureWindowMs) this.turn = 0;
    if (Math.abs(this.turn) === swingAngle) {
      // Keep small pointer tremors from cancelling or refreshing a loaded cut.
      if (Math.abs(delta) < 0.025) return;
      if (delta * this.turn < 0) this.turn = 0;
    }
    this.angle = next;
    if (!delta) return;
    this.turn = Math.max(-swingAngle, Math.min(swingAngle, this.turn + delta));
    this.lastTurn = now;
  }

  // Signed progress lets the cursor preview either cut before it replaces the jab.
  charge(now: number) {
    return now - this.lastTurn <= gestureWindowMs ? this.turn / swingAngle : 0;
  }

  attack(now: number): SwordAttack {
    const charge = this.charge(now);
    return charge === 1 ? "left" : charge === -1 ? "right" : "jab";
  }
}

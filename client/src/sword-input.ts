import { angleDelta, type SwordAttack } from "../../shared/src/arena";

export class SwordInput {
  private angle?: number;
  private lastTurn = -Infinity;
  private motion: SwordAttack = "jab";

  reset() {
    this.angle = undefined;
    this.lastTurn = -Infinity;
  }

  // Only pointer events change the gesture. Camera follow and drifting cannot select a sweep.
  move(x: number, y: number, now: number) {
    if (Math.hypot(x, y) < 0.045) {
      this.reset();
      return;
    }
    const next = Math.atan2(y, x);
    this.angle ??= next;
    const delta = angleDelta(this.angle, next);
    if (Math.abs(delta) <= 0.055) return;
    this.motion = delta > 0 ? "left" : "right";
    this.lastTurn = now;
    this.angle = next;
  }

  attack(now: number): SwordAttack {
    return now - this.lastTurn <= 180 ? this.motion : "jab";
  }
}

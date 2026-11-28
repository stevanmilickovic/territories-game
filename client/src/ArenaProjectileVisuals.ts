import { arenaBulletRevealDistance, arenaWeapon, type ArenaPoint, type ArenaProjectilePath } from "../../shared/src/arena.ts";

type ShotSnapshot = ArenaPoint & { originX: number; originY: number; aim: number; range: number };
type VisibleShot = ArenaProjectilePath & {
  startedAt: number;
  predictedSequence?: number;
  correction?: { dx: number; dy: number; at: number };
};

const speed = arenaWeapon.projectileSpeed / 1000;
const correctionMs = 55;

function positionOnRay({ origin, aim }: ArenaProjectilePath, distance: number): ArenaPoint {
  return { x: origin.x + Math.cos(aim) * distance, y: origin.y + Math.sin(aim) * distance };
}

export class ArenaProjectileVisuals {
  private readonly shots = new Map<string, VisibleShot>();
  private readonly finished = new Map<string, number>();

  predict(id: string, sequence: number, path: ArenaProjectilePath, now: number) {
    this.shots.set(id, { ...path, predictedSequence: sequence, startedAt: now });
  }

  finish(id: string, now: number) {
    this.shots.delete(id);
    this.finished.set(id, now);
  }

  *update(snapshots: Iterable<[string, ShotSnapshot]> & { has(id: string): boolean }, now: number, lastProcessed: number) {
    for (const [id, at] of this.finished) {
      if (now - at > 1000 && !snapshots.has(id)) this.finished.delete(id);
    }

    // Acknowledging a local shot updates its ray without resetting its flight clock.
    for (const [id, snapshot] of snapshots) {
      if (this.finished.has(id)) continue;
      const visible = this.shots.get(id);
      if (visible && visible.predictedSequence === undefined) continue;
      const origin = { x: snapshot.originX, y: snapshot.originY };
      const path = { origin, aim: snapshot.aim, range: snapshot.range };
      if (visible) {
        const distance = (now - visible.startedAt) * speed;
        const before = positionOnRay(visible, distance);
        const after = positionOnRay(path, distance);
        this.shots.set(id, { ...path, startedAt: visible.startedAt,
          correction: { dx: before.x - after.x, dy: before.y - after.y, at: now } });
      } else {
        const distance = Math.hypot(snapshot.x - origin.x, snapshot.y - origin.y);
        this.shots.set(id, { ...path, startedAt: now - distance / speed });
      }
    }

    for (const [id, shot] of this.shots) {
      const age = now - shot.startedAt;
      const rejected = shot.predictedSequence !== undefined && shot.predictedSequence <= lastProcessed && age > 100;
      if (!snapshots.has(id) && (shot.predictedSequence === undefined || rejected || age > arenaWeapon.range / speed + 100)) {
        this.shots.delete(id);
        continue;
      }
      const distance = age * speed;
      if (distance < arenaBulletRevealDistance || distance >= shot.range) continue;
      const point = positionOnRay(shot, distance);
      if (shot.correction) {
        const remaining = (shot.range - distance) / speed;
        const blend = Math.max(0, Math.min(1 - (now - shot.correction.at) / correctionMs, remaining / correctionMs));
        point.x += shot.correction.dx * blend;
        point.y += shot.correction.dy * blend;
      }
      yield { id, ...point, aim: shot.aim };
    }
  }
}

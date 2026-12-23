import {
  angleDelta, arenaPlayerRadius, arenaTickRate, bladeStart, bladeTip, swordPose,
  strikeEnd, windupTicks, type ArenaInput, type Pose,
} from "../../shared/src/arena.ts";
import { arenaClearDistance, type ProvinceArena } from "../../shared/src/province-arena.ts";

export function validInput(value: unknown): value is ArenaInput {
  if (!value || typeof value !== "object") return false;
  const { moveX, moveY, aim, sequence, life, attack } = value as ArenaInput;
  return Number.isSafeInteger(sequence) && sequence > 0 && Number.isSafeInteger(life)
    && Number.isInteger(moveX) && Math.abs(moveX) <= 1 && Number.isInteger(moveY) && Math.abs(moveY) <= 1
    && Number.isFinite(aim) && Math.abs(aim) <= Math.PI
    && (attack === undefined || attack === "left" || attack === "right" || attack === "jab");
}

function between(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function edge(previous: Pose, player: Pose & { attack: string; attackTick: number }, t: number) {
  const x = between(previous.x, player.x, t);
  const y = between(previous.y, player.y, t);
  const aim = previous.aim + angleDelta(previous.aim, player.aim) * t;
  const hand = swordPose(player.attack, player.attackTick - 1 + t);
  return {
    x, y,
    gripX: x + Math.cos(aim) * hand.forward - Math.sin(aim) * hand.sideways,
    gripY: y + Math.sin(aim) * hand.forward + Math.cos(aim) * hand.sideways,
    dx: Math.cos(aim + hand.angle),
    dy: Math.sin(aim + hand.angle),
  };
}

export function bladeDamage(layout: ProvinceArena, previous: Pose,
  player: Pose & { attack: string; attackTick: number }, oldTarget: Pose, target: Pose) {
  if (!player.attack || player.attackTick <= windupTicks || player.attackTick > strikeEnd) return 0;
  if (Math.hypot(player.x - target.x, player.y - target.y) > 64) return 0;
  // Subdivide the tick so even a turning tip and an oncoming target move less than a body radius per sample.
  const samples = 6;
  let before = edge(previous, player, 0);
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const blade = edge(previous, player, t);
    const x = between(oldTarget.x, target.x, t);
    const y = between(oldTarget.y, target.y, t);
    const along = (x - blade.gripX) * blade.dx + (y - blade.gripY) * blade.dy;
    const reach = Math.max(bladeStart, Math.min(bladeTip, along));
    const hitX = blade.gripX + blade.dx * reach;
    const hitY = blade.gripY + blade.dy * reach;
    if (Math.hypot(hitX - x, hitY - y) <= arenaPlayerRadius) {
      const distance = Math.hypot(x - blade.x, y - blade.y);
      if (distance && arenaClearDistance(layout, blade, (x - blade.x) / distance, (y - blade.y) / distance, distance) < distance) {
        before = blade;
        continue;
      }
      // Compare the same point along the edge at both times, including translation and body rotation.
      const speed = Math.hypot(hitX - before.gripX - before.dx * reach,
        hitY - before.gripY - before.dy * reach) * samples * arenaTickRate;
      const reference = player.attack === "jab" ? 80 : 270;
      return Math.round(17 + 14 * Math.min(2, speed / reference));
    }
    before = blade;
  }
  return 0;
}

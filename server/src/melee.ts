import {
  angleDelta, arenaPlayerRadius, arenaTickRate, bladeStart, bladeTip, swordPose,
  strikeEnd, windupTicks, type ArenaInput, type Pose,
} from "../../shared/src/arena.ts";
import { arenaClearDistance, type ProvinceArena } from "../../shared/src/province-arena.ts";

export function validInput(value: unknown): value is ArenaInput {
  if (!value || typeof value !== "object") return false;
  const { aim, sequence, life, attack, holding, hand, covering } = value as ArenaInput;
  return Number.isSafeInteger(sequence) && sequence > 0 && Number.isSafeInteger(life)
    && Number.isFinite(aim) && Math.abs(aim) <= Math.PI
    && (hand === undefined || hand === 0 || hand === 1)
    && (covering === undefined || typeof covering === "boolean")
    && !(covering && attack)
    && (holding === undefined || typeof holding === "boolean")
    && (attack === undefined || attack === "left" || attack === "right" || attack === "jab");
}

function between(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function edge(previous: Pose, player: Pose & { attack: string; attackTick: number; attackHand?: number }, t: number,
  aim = previous.aim + angleDelta(previous.aim, player.aim) * t) {
  const x = between(previous.x, player.x, t);
  const y = between(previous.y, player.y, t);
  const hand = swordPose(player.attack, player.attackTick - 1 + t, player.attackHand);
  return {
    x, y,
    gripX: x + Math.cos(aim) * hand.forward - Math.sin(aim) * hand.sideways,
    gripY: y + Math.sin(aim) * hand.forward + Math.cos(aim) * hand.sideways,
    dx: Math.cos(aim + hand.angle),
    dy: Math.sin(aim + hand.angle),
  };
}

function turningMultiplier(degrees: number, turningWithBlade: boolean) {
  if (degrees <= 45) return 1 + (turningWithBlade ? 0.2 : -0.2) * degrees / 45;
  if (degrees <= 120) return 1 + (turningWithBlade ? 0.2 : -0.2) * (120 - degrees) / 75;
  if (degrees <= 180) return 1 - 0.25 * (degrees - 120) / 60;
  return 0.75 - 0.25 * Math.min(1, (degrees - 180) / 120);
}

export function bladeContact(layout: ProvinceArena, previous: Pose,
  player: Pose & { attack: string; attackTick: number; attackHand?: number }, oldTarget: Pose, target: Pose,
  strikeTurn = { total: 0, net: 0 }) {
  if (!player.attack || player.attackTick <= windupTicks || player.attackTick > strikeEnd) return;
  if (Math.hypot(player.x - target.x, player.y - target.y) > 64) return;
  // Subdivide the tick to check contacts along the blade sweep.
  const samples = 6;
  const turn = angleDelta(previous.aim, player.aim);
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
      const aimAtContact = previous.aim + turn * t;
      // Measure the same blade point without body rotation so a wide spin can't inflate its own baseline.
      const beforeWithoutTurn = edge(previous, player, (i - 1) / samples, aimAtContact);
      const baseTravel = Math.hypot(hitX - beforeWithoutTurn.gripX - beforeWithoutTurn.dx * reach,
        hitY - beforeWithoutTurn.gripY - beforeWithoutTurn.dy * reach);
      const bladeX = hitX - before.gripX - before.dx * reach;
      const bladeY = hitY - before.gripY - before.dy * reach;
      const actualTravel = Math.hypot(bladeX, bladeY);
      const reference = player.attack === "jab" ? 80 : 270;
      const damage = 17 + 14 * Math.min(2, baseTravel * samples * arenaTickRate / reference);
      const degrees = (strikeTurn.total + Math.abs(turn) * t) * 180 / Math.PI;
      const netTurn = strikeTurn.net + turn * t;
      const turningWithBlade = player.attack === "left" ? netTurn < 0 : player.attack === "right" ? netTurn > 0 : actualTravel > baseTravel;
      const multiplier = turningMultiplier(degrees, turningWithBlade);
      return {
        x: hitX, y: hitY,
        direction: actualTravel > 0.001 ? Math.atan2(bladeY, bladeX) : aimAtContact,
        damage: Math.round(damage * multiplier),
      };
    }
    before = blade;
  }
}

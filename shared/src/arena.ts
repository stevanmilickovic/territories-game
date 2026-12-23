import { canTraverseArena, type ProvinceArena } from "./province-arena.ts";

export const arenaSpawnInset = 32;
export const arenaTickRate = 30;
export const arenaPlayerRadius = 9;
export const arenaMaxHealth = 100;
export const arenaRespawnDelayMs = 5000;
export const arenaCaptureRadius = 24;
export const arenaCaptureTicks = 3 * arenaTickRate;

export type ArenaPoint = { x: number; y: number };
export type ArenaHit = ArenaPoint & {
  direction: number;
  damage: number;
  attackerId: string;
  simulationTick: number;
};
export type Pose = ArenaPoint & { aim: number };
export type Motion = { vx: number; vy: number };
export type SwordAttack = "left" | "right" | "jab";
export type ArenaInput = {
  aim: number;
  life: number;
  sequence: number;
  attack?: SwordAttack;
  holding?: boolean;
  hand?: 0 | 1;
  covering?: boolean;
};

export const windupTicks = 12;
export const strikeEnd = windupTicks + 9;
export const attackTicks = strikeEnd + 13;
export const bladeStart = 4;
export const bladeTip = 24.5;

export function angleDelta(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function stepArenaMovement(
  player: ArenaPoint & Motion, input: { moveX: number; moveY: number; covering?: boolean },
  dt: number, layout: ProvinceArena,
) {
  const speed = (input.covering ? 77.5 : 155) / Math.max(1, Math.hypot(input.moveX, input.moveY));
  const response = 1 - Math.exp(-dt * 8);
  let vx = player.vx + (input.moveX * speed - player.vx) * response;
  let vy = player.vy + (input.moveY * speed - player.vy) * response;
  if (Math.abs(vx) < 1) vx = 0;
  if (Math.abs(vy) < 1) vy = 0;
  let x = player.x + vx * dt;
  let y = player.y + vy * dt;
  const free = (point: ArenaPoint) => canTraverseArena(layout.edges, player, point, arenaPlayerRadius, layout.trees);
  if ((vx || vy) && !free({ x, y })) {
    if (vx && free({ x, y: player.y })) y = player.y;
    else if (vy && free({ x: player.x, y })) x = player.x;
    else ({ x, y } = player);
    if (x === player.x) vx = 0;
    if (y === player.y) vy = 0;
  }
  return { x, y, vx, vy };
}

function ease(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

// Hand coordinates are relative to the body. Positive sideways points right.
export function swordPose(attack: string, tick: number, hand = 0) {
  const ready = attack ? ease(tick / windupTicks) * ease((attackTicks - tick) / (attackTicks - strikeEnd)) : 0;
  const stroke = Math.max(0, Math.min(1, (tick - windupTicks) / (strikeEnd - windupTicks)));
  const jab = attack === "jab";
  const side = hand === 1 ? -1 : 1;
  const angle = jab ? 0 : (attack === "left" ? 1 : -1) * 1.28 * (1 - 2 * stroke);
  const forward = jab ? -4 + 20 * stroke : Math.cos(angle) * 11;
  const sideways = jab ? 2 * side : Math.sin(angle) * 11;
  return {
    forward: 4 + (forward - 4) * ready,
    sideways: 9.5 * side + (sideways - 9.5 * side) * ready,
    height: 12 + 7 * ready,
    angle: 0.45 * side + (angle - 0.45 * side) * ready,
    pitch: -0.43 * (1 - ready) + Math.sin(Math.PI * ready) * 0.48,
  };
}

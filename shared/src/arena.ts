import { arenaMaxDimension, arenaShotDistance, canTraverseArena, type ProvinceArena } from "./province-arena.ts";

export const arenaSpawnInset = 32;
export const arenaTickRate = 30;
export const arenaPlayerRadius = 9;
export const arenaPlayerHeight = 32;
export const arenaBulletRevealDistance = arenaPlayerHeight / 2;
export const arenaPickupRadius = 32;
export const arenaMaxHealth = 100;
export const arenaRespawnDelayMs = 5000;
export const arenaCaptureRadius = 24;
export const arenaCaptureTicks = 3 * arenaTickRate;
export const arenaWeapon = {
  id: "ak-47",
  name: "AK-47",
  damage: 25,
  magazineSize: 30,
  reloadMs: 1800,
  shotIntervalTicks: 3,
  projectileSpeed: 1200,
  range: Math.hypot(arenaMaxDimension, 1440),
};

type ArenaMagazine = { magazineRounds: number; reloadAt: number };

export function equipArenaMagazine(magazine: ArenaMagazine, rounds: number, now: number) {
  magazine.magazineRounds = rounds;
  magazine.reloadAt = rounds === 0 ? now + arenaWeapon.reloadMs : 0;
}

export function completeArenaReload(magazine: ArenaMagazine, now: number) {
  if (magazine.reloadAt > 0 && now >= magazine.reloadAt) {
    magazine.magazineRounds = arenaWeapon.magazineSize;
    magazine.reloadAt = 0;
  }
}

export function dischargeArenaRound(magazine: ArenaMagazine, now: number): boolean {
  if (magazine.reloadAt || magazine.magazineRounds === 0) return false;
  magazine.magazineRounds--;
  if (magazine.magazineRounds === 0) magazine.reloadAt = now + arenaWeapon.reloadMs;
  return true;
}

export function startArenaReload(magazine: ArenaMagazine, now: number) {
  if (magazine.reloadAt || magazine.magazineRounds >= arenaWeapon.magazineSize) return false;
  magazine.reloadAt = now + arenaWeapon.reloadMs;
  return true;
}

export function arenaFiringAngle(aim: number, aiming: boolean, sequence: number, life: number) {
  if (aiming) return aim;
  const seed = sequence ^ Math.imul(life, 0x9e3779b1);
  const mixed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  const unit = ((mixed ^ (mixed >>> 16)) >>> 0) / 0x100000000;
  return aim + (2 * unit - 1) * Math.PI / 30;
}

export type ArenaPoint = { x: number; y: number };
export type ArenaShot = { projectileId: string; shooterId: string; from: ArenaPoint; to: ArenaPoint; hit: boolean };
export type ArenaProjectilePath = { origin: ArenaPoint; aim: number; range: number };

const gunMountHeight = arenaPlayerHeight * 3 / 8;
const gunPivotReach = 5;

export function arenaAimFromMount(position: ArenaPoint, target: ArenaPoint, fallback: number): number {
  const dx = target.x - position.x;
  const dy = target.y - (position.y - gunMountHeight);
  return dx === 0 && dy === 0 ? fallback : Math.atan2(dy, dx);
}

export function arenaGunPivot(position: ArenaPoint, aim: number): ArenaPoint {
  return {
    x: position.x + Math.cos(aim) * gunPivotReach,
    y: position.y - gunMountHeight + Math.sin(aim) * gunPivotReach,
  };
}

export function arenaProjectilePath(layout: ProvinceArena, player: ArenaPoint & { aim: number }, aim = player.aim): ArenaProjectilePath {
  const pivot = arenaGunPivot(player, player.aim);
  const dx = pivot.x - player.x, dy = pivot.y - player.y;
  const pivotDistance = Math.hypot(dx, dy);
  const clearDistance = arenaShotDistance(layout, player, dx / pivotDistance, dy / pivotDistance, pivotDistance);
  // The gun can overhang the player collision circle. Cover between the player and pivot still stops the shot.
  if (clearDistance < pivotDistance) {
    const fraction = clearDistance / pivotDistance;
    return { origin: { x: player.x + dx * fraction, y: player.y + dy * fraction }, aim, range: 0 };
  }
  return { origin: pivot, aim, range: arenaShotDistance(layout, pivot, Math.cos(aim), Math.sin(aim), arenaWeapon.range) };
}

export function stepArenaMovement(
  player: ArenaPoint & { aim: number },
  input: { moveX: number; moveY: number; aimX: number; aimY: number; aiming?: boolean },
  dt: number,
  layout: ProvinceArena,
): ArenaPoint & { aim: number } {
  const speed = input.aiming ? 115.2 : 180;
  const distance = speed * dt / Math.max(1, Math.hypot(input.moveX, input.moveY));
  let x = player.x + input.moveX * distance;
  let y = player.y + input.moveY * distance;
  const canMoveTo = (point: ArenaPoint) => canTraverseArena(layout.edges, player, point, arenaPlayerRadius, layout.trees);
  if ((x !== player.x || y !== player.y) && !canMoveTo({ x, y })) {
    if (x !== player.x && canMoveTo({ x, y: player.y })) y = player.y;
    else if (y !== player.y && canMoveTo({ x: player.x, y })) x = player.x;
    else ({ x, y } = player);
  }
  const position = { x, y };
  return { ...position, aim: arenaAimFromMount(position, { x: input.aimX, y: input.aimY }, player.aim) };
}

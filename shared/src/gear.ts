import { arenaCaptureRadius, type ArenaPoint } from "./arena.ts";
import { canTraverseArena, pointEdgeDistanceSquared, type ProvinceArena } from "./province-arena.ts";

type Equipment =
  | { category: "weapon"; hands: 1 | 2; swings: boolean; damage: number }
  | { category: "shield"; hands: 1 }
  | { category: "clothing"; hands: 0 };

export const equipment = {
  sword: { category: "weapon", hands: 1, swings: true, damage: 1 },
  spear: { category: "weapon", hands: 1, swings: false, damage: 1.35 },
  shield: { category: "shield", hands: 1 },
} satisfies Record<string, Equipment>;

export type Item = keyof typeof equipment;
export type Slot = Item | "";
export type Hand = 0 | 1;
export const pickupRange = 42;
export const loadoutLimit = 4;
export const stashSize = 20;
export type Inventory = { slots: Slot[]; revision: number; overflow: Item[] };

export function isItem(value: unknown): value is Item {
  return typeof value === "string" && Object.hasOwn(equipment, value);
}

export function emptyLoadout(): Slot[] {
  return Array(loadoutLimit).fill("");
}

export function fits(gear: readonly string[]) {
  let hands = 0, clothing = 0;
  for (const item of gear) {
    if (!item) continue;
    if (!isItem(item)) return false;
    const definition: Equipment = equipment[item];
    hands += definition.hands;
    if (!definition.hands) clothing++;
  }
  return gear.length <= loadoutLimit && hands <= 2 && clothing <= 3;
}

// Preserve explicit hand positions even when one of the first slots is empty.
export function handSlots(gear: ArrayLike<string>) {
  const slots = [-1, -1];
  for (let i = 0; i < gear.length; i++) {
    const item = gear[i];
    if (!isItem(item) || !equipment[item].hands) continue;
    const hand = i < 2 ? i : slots.indexOf(-1);
    if (hand >= 0) slots[hand] = i;
  }
  return slots;
}

export function inHand(gear: ArrayLike<string>, hand: Hand) {
  const item = gear[handSlots(gear)[hand]];
  return isItem(item) ? equipment[item] : undefined;
}

export function validMove(value: unknown, size: number): value is { from: number; to: number } {
  if (!value || typeof value !== "object" || !("from" in value) || !("to" in value)) return false;
  const { from, to } = value;
  return typeof from === "number" && Number.isInteger(from) && from >= 0 && from < size
    && typeof to === "number" && Number.isInteger(to) && to >= -1 && to < size && from !== to;
}

export function pickupError(layout: ProvinceArena, player: ArenaPoint & { gear: Iterable<string> }, drop: ArenaPoint & { item: string }) {
  if (Math.hypot(player.x - drop.x, player.y - drop.y) > pickupRange) return "move closer";
  if (!canTraverseArena(layout.edges, player, drop, 0, layout.trees)) return "path blocked";
  const gear = [...player.gear].filter(Boolean).concat(drop.item);
  if (!gear.every(isItem) || !fits(gear)) return "drop an item first";
}

export function safeExit(layout: ProvinceArena, point: ArenaPoint & { factionId: string }, owner: string) {
  const flag = layout.capturePoint;
  if (owner === point.factionId && Math.hypot(point.x - flag.x, point.y - flag.y) <= arenaCaptureRadius) return true;
  return layout.edges.some(edge => pointEdgeDistanceSquared(point, edge) <= 40 ** 2);
}

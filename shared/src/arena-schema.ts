import { schema, t, type SchemaType } from "@colyseus/schema";

export const ArenaPlayer = schema({
  displayName: t.string(),
  color: t.string(),
  factionId: t.string(),
  health: t.uint8(),
  equippedWeaponId: t.string(),
  respawnAt: t.float64(),
  life: t.uint32(),
  x: t.float64(),
  y: t.float64(),
  aim: t.float64(),
  shotsFired: t.uint16().default(0),
}, "ArenaPlayer");

export const ArenaProjectile = schema({
  x: t.float64(),
  y: t.float64(),
  aim: t.float64(),
}, "ArenaProjectile");

export const ArenaGroundItem = schema({
  weaponId: t.string(),
  x: t.float64(),
  y: t.float64(),
}, "ArenaGroundItem");

export const ArenaState = schema({
  players: t.map(ArenaPlayer),
  projectiles: t.map(ArenaProjectile),
  groundItems: t.map(ArenaGroundItem),
  ownerFactionId: t.string(),
  captureFactionId: t.string(),
  captureTicks: t.uint16(),
  captureContested: t.boolean(),
}, "ArenaState");
export type ArenaState = SchemaType<typeof ArenaState>;

export const ArenaInput = schema({
  moveX: t.int8(),
  moveY: t.int8(),
  aimX: t.float64(),
  aimY: t.float64(),
  fire: t.boolean(),
  life: t.uint32(),
}, "ArenaInput");
export type ArenaInput = SchemaType<typeof ArenaInput>;

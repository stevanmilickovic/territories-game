import { schema, t, type SchemaType } from "@colyseus/schema";

export const MovementInput = schema({
  life: t.uint32(),
  moveX: t.int8(),
  moveY: t.int8(),
  covering: t.boolean().default(false),
}, "MovementInput");
export type MovementInput = SchemaType<typeof MovementInput>;

export const ArenaPlayer = schema({
  displayName: t.string(),
  color: t.string(),
  factionId: t.string(),
  health: t.uint8(),
  respawnAt: t.float64(),
  life: t.uint32(),
  x: t.float64(),
  y: t.float64(),
  vx: t.float64().default(0),
  vy: t.float64().default(0),
  aim: t.float64(),
  gear: t.array("string"),
  attackHand: t.uint8().default(0),
  cover: t.int8().default(-1),
  attack: t.string().default(""),
  attackTick: t.uint8().default(0),
}, "ArenaPlayer");

export const GroundItem = schema({
  x: t.float64(),
  y: t.float64(),
  item: t.string(),
}, "GroundItem");

export const ArenaState = schema({
  simulationTick: t.uint32(),
  players: t.map(ArenaPlayer),
  loot: t.map(GroundItem),
  battle: t.boolean().default(false),
  ownerFactionId: t.string(),
  captureFactionId: t.string(),
  captureTicks: t.uint16(),
  captureContested: t.boolean(),
}, "ArenaState");
export type ArenaState = SchemaType<typeof ArenaState>;

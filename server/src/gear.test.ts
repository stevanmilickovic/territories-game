import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stepArenaMovement, arenaCaptureTicks, arenaTickRate, attackTicks } from "../../shared/src/arena.ts";
import { fits, handSlots, safeExit } from "../../shared/src/gear.ts";
import { getProvinceArena, containsArenaPoint } from "../../shared/src/province-arena.ts";
import { worldMap } from "../../shared/src/world-map.ts";
import { InventoryStore } from "./inventory.ts";
import { TerritoryArena } from "./territory-arena.ts";

const layout = getProvinceArena("province-01");
const dt = 1 / arenaTickRate;

function battle(province = layout) {
  const room = new TerritoryArena();
  room["layout"] = province;
  room.state.ownerFactionId = "home";
  function enter(id: string, factionId = "home") {
    const client = { sessionId: id, auth: { guestSessionId: id, displayName: id, factionId, color: "#118855" } } as
      Parameters<TerritoryArena["onJoin"]>[0];
    room.onJoin(client);
    const player = room.state.players.get(id)!;
    return { client, player };
  }
  return { room, enter };
}

describe("battle equipment", () => {
  it("only supplies active battles and clears the supply when attackers leave", () => {
    for (const province of worldMap.territories) {
      const arena = getProvinceArena(province.id);
      const { room, enter } = battle(arena);
      enter("guard");
      expect(room.state.loot.size).toBe(0);
      const { client } = enter("raider", "away");
      const drops = [...room.state.loot.values()];
      for (const item of ["shield", "sword"]) {
        expect(drops.filter(d => d.item === item)).toHaveLength(8);
      }
      expect(drops.every(p => containsArenaPoint(arena.edges, p, 9))).toBe(true);
      room.onLeave(client);
      expect(room.state.loot.size).toBe(0);
    }
  });

  it("checks life, distance, hand capacity and pickup races, then replaces only missing supplies", () => {
    const { room, enter } = battle();
    const { client, player } = enter("raider", "away");
    const other = enter("guard");
    const [id, item] = [...room.state.loot][0];
    const take = { life: player.life, pickup: id };
    room.messages.gear(client, take);
    expect([...player.gear]).toEqual(["spear", "", "", ""]);
    for (const p of [player, other.player]) Object.assign(p, { x: item.x, y: item.y });
    room.messages.gear(client, { ...take, life: -1 });
    expect(room.state.loot.has(id)).toBe(true);
    room.messages.gear(client, take);
    room.messages.gear(other.client, { pickup: id, life: other.player.life });
    expect([...player.gear]).toEqual(["spear", "sword", "", ""]);
    expect([...other.player.gear]).toEqual(["spear", "", "", ""]);
    const [second, shield] = [...room.state.loot][0];
    Object.assign(player, { x: shield.x, y: shield.y });
    room.messages.gear(client, { ...take, pickup: second });
    expect(room.state.loot.has(second)).toBe(true);
    room.messages.gear(client, { life: player.life, from: 0, to: 1, expected: player.gear.join(",") });
    expect([...player.gear]).toEqual(["sword", "spear", "", ""]);
    room.messages.gear(client, { life: player.life, from: 1, to: -1, expected: player.gear.join(",") });
    room.messages.gear(client, { ...take, pickup: second });
    expect([...player.gear]).toEqual(["sword", "shield", "", ""]);
    const now = room.clock.elapsedTime;
    room["loot"].update(room.state, now + 29999);
    expect(room.state.loot.size).toBe(15);
    room["loot"].update(room.state, now + 30000);
    expect(room.state.loot.size).toBe(17);
    expect(room.state.loot.has(id)).toBe(false);
  });

  it("restricts spear attacks to stronger jabs, drops all gear once on death and rearms respawns", () => {
    const { room, enter } = battle();
    const { client, player } = enter("guard");
    const enemy = enter("raider", "away");
    Object.assign(enemy.player, layout.capturePoint, { x: layout.capturePoint.x + 30 });
    enemy.player.gear[1] = "shield";
    const input = { life: player.life, sequence: 1, attack: "left", aim: 0 };
    room.messages.control(client, input);
    room["stepPlayers"](dt);
    expect(player.attack).toBe("");
    for (let i = 0; i < 3; i++) {
      room.messages.control(client, { ...input, sequence: i + 2, attack: "jab" });
      for (let j = 0; j <= attackTicks; j++) room["stepPlayers"](dt);
      if (!i) expect(enemy.player.health).toBe(61);
    }
    expect(enemy.player.health).toBe(0);
    expect([...enemy.player.gear].some(Boolean)).toBe(false);
    expect([...room.state.loot.values()].slice(-2).map(d => d.item)).toEqual(["shield", "spear"]);
    room.clients.push(enemy.client);
    room.clock.elapsedTime = enemy.player.respawnAt;
    room["stepPlayers"](dt);
    expect([...enemy.player.gear]).toEqual(["spear", "", "", ""]);
  });

  it("keeps winners in the arena with their gear until they choose to leave the flag", () => {
    const { room, enter } = battle();
    const { player, client } = enter("raider", "away");
    Object.assign(player, layout.capturePoint);
    for (let i = 0; i < arenaCaptureTicks; i++) room["stepCapture"]();
    expect(room.state.ownerFactionId).toBe("away");
    expect(room.state.players.get(client.sessionId)).toBe(player);
    expect([...player.gear]).toEqual(["spear", "", "", ""]);
    expect(room.state.loot.size).toBe(0);
    expect(room.messages.exit(client, false)).toBe(true);
  });

  it("only banks living players at a friendly flag or the boundary", () => {
    const { room, enter } = battle();
    const store = new InventoryStore(":memory:");
    room.inventory = store;
    const guest = enter("guest", "away");
    expect(safeExit(layout, guest.player, "home")).toBe(true);
    Object.assign(guest.player, layout.capturePoint);
    expect(room.messages.exit(guest.client, false)).toBe(false);
    expect(room.state.players.size).toBe(1);
    room.messages.exit(guest.client, true);
    expect(store.read("guest").slots.filter(Boolean)).toEqual([]);
    const guard = enter("guard");
    guard.player.gear[1] = "shield";
    expect(room.messages.exit(guard.client, false)).toBe(true);
    room.onLeave(guard.client);
    expect(store.read("guard").slots.filter(Boolean)).toEqual(["spear", "shield"]);
    const edge = enter("edge", "away");
    expect(room.messages.exit(edge.client, false)).toBe(true);
    expect(store.read("edge").slots.filter(Boolean)).toEqual(["spear"]);
    store.close();
  });

  it("persists the stash, validates loadouts, and cannot spend one item in two rooms", () => {
    const dir = mkdtempSync(join(tmpdir(), "territories-"));
    try {
      const file = join(dir, "inventory.sqlite");
      const initial = new InventoryStore(file);
      initial.enter("p", "first", false);
      initial.leave("p", "first", ["sword", "shield"]);
      initial.close();
      const store = new InventoryStore(file);
      const revision = store.read("p").revision;
      expect(store.read("p").slots).toHaveLength(24);
      expect(store.move("p", { from: 40, to: 1, revision })).toBe(false);
      expect(store.move("p", { from: 4, to: 1, revision })).toBe(true);
      expect(store.move("p", { from: 5, to: 1, revision })).toBe(false);
      expect(fits(["sword", "shield", "spear"])).toBe(false);
      expect(store.enter("p", "second", false)).toEqual(["", "sword", "", ""]);
      expect(store.enter("p", "third", false)).toBeUndefined();
      expect(store.move("p", { from: 5, to: 0, revision: store.read("p").revision })).toBe(false);
      store.leave("p", "second", []);
      store.leave("p", "second", ["sword"]);
      expect(store.read("p").slots.filter(Boolean)).toEqual(["shield"]);
      store.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("keeps separate copies when migrating and preserves overflow on extraction", () => {
    const dir = mkdtempSync(join(tmpdir(), "old-gear-"));
    try {
      const file = join(dir, "inventory.sqlite");
      new InventoryStore(file).close();
      const db = new DatabaseSync(file);
      db.prepare("INSERT INTO inventory VALUES (?, ?)").run("p", JSON.stringify({
        stock: { sword: 23, spear: 0, shield: 1 }, loadout: ["sword", "shield"],
      }));
      db.close();
      const store = new InventoryStore(file);
      const migrated = store.read("p");
      expect(migrated.slots.slice(0, 4)).toEqual(["sword", "shield", "", ""]);
      expect(migrated.slots.slice(4)).toEqual(Array(20).fill("sword"));
      expect(migrated.overflow).toHaveLength(2);
      expect(store.move("p", { from: 6, to: 2, revision: 0 })).toBe(false);
      expect(store.move("p", { from: 6, to: -1, revision: 0 })).toBe(true);
      expect(store.read("p").overflow).toHaveLength(1);
      const gear = store.enter("p", "session", false)!;
      store.leave("p", "session", gear);
      expect(store.read("p").slots).toEqual(migrated.slots);
      store.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("uses the selected hand, blocks only the front and slows cover movement", () => {
    expect(handSlots(["", "shield", "", "sword"])).toEqual([3, 1]);
    const { room, enter } = battle();
    const { client, player } = enter("guard");
    const enemy = enter("raider", "away");
    Object.assign(enemy.player, layout.capturePoint, { x: layout.capturePoint.x + 30 });
    enemy.player.gear[1] = "shield";
    player.gear[0] = "shield";
    player.gear[1] = "spear";
    const press = { life: player.life, aim: 0, attack: "jab", sequence: 1, hand: 0 };
    room.messages.control(client, press);
    room["stepPlayers"](dt);
    expect(player.attack).toBe("");
    for (const sequence of [2, 3]) {
      room.messages.control(enemy.client, { sequence, life: enemy.player.life, hand: 1, covering: true, aim: sequence === 2 ? Math.PI : 0 });
      room.messages.control(client, { ...press, sequence, hand: 1 });
      for (let i = 0; i <= attackTicks; i++) room["stepPlayers"](dt);
      expect(enemy.player.health).toBe(sequence === 2 ? 100 : 61);
    }
    const axes = { moveX: 1, moveY: 0 };
    const normal = stepArenaMovement(player, axes, dt, layout);
    expect(stepArenaMovement(player, { ...axes, covering: true }, dt, layout).vx).toBeCloseTo(normal.vx / 2);
    room.clock.elapsedTime += 301;
    room["stepPlayers"](dt);
    expect(enemy.player.cover).toBe(-1);
  });
});

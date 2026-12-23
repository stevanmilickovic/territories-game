import { describe, expect, it } from "vitest";
import { arenaTickRate, attackTicks, stepArenaMovement, strikeEnd, windupTicks } from "../../shared/src/arena.ts";
import { getProvinceArena } from "../../shared/src/province-arena.ts";
import { bladeDamage, validInput } from "./melee.ts";
import { TerritoryArena } from "./territory-arena.ts";

const layout = getProvinceArena("province-01");
const origin = { ...layout.capturePoint, aim: 0 };
const dt = 1 / arenaTickRate;

describe("movement", () => {
  it("accelerates, brakes gradually, stops and limits turning during attacks", () => {
    const input = { moveX: 1, moveY: 0, aim: Math.PI };
    const initial = { ...origin, vx: 0, vy: 0 };
    const first = stepArenaMovement(initial, input, dt, layout);
    const second = stepArenaMovement(first, input, dt, layout);
    expect(first.vx).toBeGreaterThan(0);
    expect(second.vx).toBeGreaterThan(first.vx);
    const release = { ...input, moveX: 0 };
    let coast = stepArenaMovement(second, release, dt, layout);
    expect(coast.x).toBeGreaterThan(second.x);
    expect(coast.vx).toBeLessThan(second.vx);
    for (let i = 0; i < 30; i++) coast = stepArenaMovement(coast, release, dt, layout);
    expect(coast.vx).toBe(0);
    expect(first.aim).toBeCloseTo(Math.PI / 20);
    expect(stepArenaMovement(initial, input, dt, layout, true).aim).toBeCloseTo(Math.PI / 30);
  });
});

describe("sword contact", () => {
  function hit(attack: string, attackTick: number, x: number, y: number, turn = 0) {
    const target = { ...origin, x: origin.x + x, y: origin.y + y };
    return bladeDamage(layout, { ...origin, aim: -turn }, { ...origin, attack, attackTick }, target, target);
  }

  it("checks the moving blade, excluding grip, backswing, recovery and out-of-reach opponents", () => {
    expect(hit("left", 17, 32, 0)).toBeGreaterThan(0);
    expect(hit("left", 17, 0, 0)).toBe(0);
    expect(hit("left", 17, 47, 0)).toBe(0);
    expect(hit("left", windupTicks, 10, 29)).toBe(0);
    expect(hit("left", strikeEnd + 1, 10, -29)).toBe(0);
    expect(hit("left", 14, 18, 25)).toBeGreaterThan(0);
    expect(hit("right", 14, 18, 25)).toBe(0);
    expect(hit("right", 14, 18, -25)).toBeGreaterThan(0);
    expect(hit("jab", strikeEnd, 48, 2)).toBeGreaterThan(0);
    expect(hit("jab", strikeEnd, 38, 14)).toBe(0);
  });

  it("rewards turning with the blade and faster contact near the tip", () => {
    const normal = hit("left", 17, 32, 0);
    expect(hit("left", 17, 32, 0, -0.1)).toBeGreaterThan(normal);
    expect(hit("left", 17, 32, 0, 0.1)).toBeLessThan(normal);
    expect(hit("left", 17, 17, 0)).toBeLessThan(normal);
  });

  it("blocks damage through tree trunks", () => {
    const target = { ...origin, x: origin.x + 37 };
    const cover = { ...layout, trees: [{ ...origin, x: origin.x + 18, radius: 9 }] };
    expect(bladeDamage(cover, origin, { ...origin, attack: "jab", attackTick: 20 }, target, target)).toBe(0);
  });
});

it("rejects invalid input, stale lives and replayed clicks, hits each enemy once, and spares allies", () => {
  const room = new TerritoryArena();
  room["layout"] = layout;
  function join(id: string, factionId: string, offset: number) {
    const client = { sessionId: id, auth: { factionId, guestSessionId: id, displayName: id, color: "#123456" } } as Parameters<TerritoryArena["onJoin"]>[0];
    room.onJoin(client);
    const player = room.state.players.get(id)!;
    Object.assign(player, origin, { x: origin.x + offset });
    return { client, player };
  }
  const { client, player } = join("one", "red", 0);
  const ally = join("two", "red", 30).player;
  const enemy = join("three", "blue", 30).player;
  const command = { sequence: 1, life: player.life, aim: 0, moveX: 0, moveY: 0, attack: "jab" };
  expect(validInput({ ...command, aim: Infinity })).toBe(false);
  expect(validInput({ ...command, attack: "invalid" })).toBe(false);
  room.messages.control(client, { ...command, life: -1 });
  room["stepPlayers"](dt);
  expect(player.attack).toBe("");
  room.messages.control(client, command);
  room["stepPlayers"](dt);
  expect(player.attack).toBe("jab");
  room.messages.control(client, { ...command, sequence: 2, attack: "left" });
  for (let i = 0; i < attackTicks; i++) room["stepPlayers"](dt);
  expect(ally.health).toBe(100);
  expect(enemy.health).toBe(71);
  room.messages.control(client, command);
  room["stepPlayers"](dt);
  expect(player.attack).toBe("");
});

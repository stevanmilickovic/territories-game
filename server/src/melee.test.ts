import { describe, expect, it, vi } from "vitest";
import { arenaTickRate, attackTicks, stepArenaMovement, strikeEnd, windupTicks } from "../../shared/src/arena.ts";
import { MovementInput } from "../../shared/src/arena-schema.ts";
import { getProvinceArena } from "../../shared/src/province-arena.ts";
import { bladeContact, validInput } from "./melee.ts";
import { TerritoryArena } from "./territory-arena.ts";

const layout = getProvinceArena("province-01");
const origin = { ...layout.capturePoint, aim: 0 };
const dt = 1 / arenaTickRate;

describe("movement", () => {
  it("accelerates, brakes gradually and stops", () => {
    const input = { moveX: 1, moveY: 0 };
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
  });

  it("consumes one movement per tick, ignores a previous life and brakes on missing input", () => {
    const room = new TerritoryArena();
    room["layout"] = layout;
    const client = {
      sessionId: "walker",
      auth: { factionId: "red", guestSessionId: "walker", displayName: "Walker", color: "#123456" },
    } as Parameters<TerritoryArena["onJoin"]>[0];
    room.onJoin(client);
    const player = room.state.players.get(client.sessionId)!;
    Object.assign(player, origin);
    const axes = { moveX: 1, moveY: 0 };
    const queue = [
      new MovementInput({ ...axes, life: player.life - 1 }),
      new MovementInput({ ...axes, life: player.life }),
    ];
    const channel = { ...room.inputs.get(client.sessionId) };
    vi.spyOn(channel, "next").mockImplementation(() => queue.shift());
    vi.spyOn(room.inputs, "get").mockReturnValue(channel);
    room["stepPlayers"](dt);
    expect(player).toMatchObject({ ...origin, vx: 0, vy: 0 });
    const predicted = stepArenaMovement(player, axes, dt, layout);
    room["stepPlayers"](dt);
    expect(player).toMatchObject(predicted);
    room["stepPlayers"](dt);
    expect(player.vx).toBeLessThan(predicted.vx);
    expect(player.vx).toBeGreaterThan(0);
  });
});

describe("sword contact", () => {
  function hit(attack: string, attackTick: number, x: number, y: number, turn = 0, strikeTurn?: { total: number; net: number }) {
    const target = { ...origin, x: origin.x + x, y: origin.y + y };
    return bladeContact(layout, { ...origin, aim: -turn }, { ...origin, attack, attackTick }, target, target, strikeTurn)?.damage ?? 0;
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
    const total = Math.PI / 4;
    expect(hit("left", 17, 32, 0, 0, { total, net: -total })).toBe(Math.round(normal * 1.2));
    expect(hit("left", 17, 32, 0, 0, { total, net: total })).toBe(Math.round(normal * 0.8));
    expect(hit("left", 17, 17, 0)).toBeLessThan(normal);
  });

  it("reduces wide turns based on distance turned, even if the fighter reverses", () => {
    const normal = hit("left", 17, 32, 0);
    for (const [degrees, multiplier] of [[120, 1], [180, 0.75], [300, 0.5], [360, 0.5]]) {
      const total = degrees * Math.PI / 180;
      expect(hit("left", 17, 32, 0, 0, { total, net: 0 })).toBe(Math.round(normal * multiplier));
    }
  });

  it("blocks damage through tree trunks", () => {
    const target = { ...origin, x: origin.x + 37 };
    const cover = { ...layout, trees: [{ ...origin, x: origin.x + 18, radius: 9 }] };
    expect(bladeContact(cover, origin, { ...origin, attack: "jab", attackTick: 20 }, target, target)).toBeUndefined();
  });
});

it("rejects invalid input, stale lives and replayed clicks, hits each enemy once, and spares allies", () => {
  const room = new TerritoryArena();
  const broadcast = vi.spyOn(room, "broadcast");
  room["layout"] = layout;
  function join(id: string, factionId: string, offset: number) {
    const client = { sessionId: id, auth: { factionId, guestSessionId: id, displayName: id, color: "#123456" } } as Parameters<TerritoryArena["onJoin"]>[0];
    room.onJoin(client);
    const player = room.state.players.get(id)!;
    Object.assign(player, origin, { x: origin.x + offset });
    return { client, player };
  }
  const { client, player } = join("one", "red", 0);
  player.gear[0] = "sword";
  const ally = join("two", "red", 30).player;
  const enemy = join("three", "blue", 30).player;
  const command = { sequence: 1, life: player.life, aim: 0, attack: "jab" };
  expect(validInput({ ...command, aim: Infinity })).toBe(false);
  expect(validInput({ ...command, attack: "invalid" })).toBe(false);
  room.messages.control(client, { ...command, life: -1 });
  room["stepPlayers"](dt);
  expect(player.attack).toBe("");
  room.messages.control(client, command);
  room["stepPlayers"](dt);
  expect(player.attack).toBe("jab");
  room.messages.control(client, { ...command, sequence: 2, aim: Math.PI, attack: undefined });
  room["stepPlayers"](dt);
  expect(player.aim).toBe(Math.PI);
  room.messages.control(client, { ...command, sequence: 3, attack: "left" });
  for (let i = 0; i < attackTicks; i++) room["stepPlayers"](dt);
  expect(ally.health).toBe(100);
  expect(enemy.health).toBe(71);
  expect(broadcast).toHaveBeenCalledExactlyOnceWith("arenaHit", expect.objectContaining({
    attackerId: client.sessionId, damage: 29, direction: 0,
  }), { afterNextPatch: true });
  room.messages.control(client, command);
  room["stepPlayers"](dt);
  expect(player.attack).toBe("");
});

it.each(["release", "tap", "timeout"])("respects the wind-up on %s", mode => {
  const room = new TerritoryArena();
  room["layout"] = layout;
  const client = {
    sessionId: "fighter",
    auth: { factionId: "red", guestSessionId: "fighter", displayName: "Fighter", color: "#123456" },
  } as Parameters<TerritoryArena["onJoin"]>[0];
  room.onJoin(client);
  const player = room.state.players.get(client.sessionId)!;
  player.gear[0] = "sword";
  const press = { life: player.life, sequence: 1, attack: "left", holding: true, aim: 0 };
  expect(validInput({ ...press, holding: "true" })).toBe(false);
  room.messages.control(client, press);
  const release = { life: player.life, sequence: 2, aim: 1 };
  if (mode === "tap") room.messages.control(client, release);
  room["stepPlayers"](dt);
  for (let i = 0; i < windupTicks; i++) room["stepPlayers"](dt);
  expect(player.attackTick).toBe(windupTicks);
  if (mode !== "tap") {
    room.messages.control(client, { ...release, holding: true });
    for (let i = 0; i < attackTicks; i++) room["stepPlayers"](dt);
    expect(player).toMatchObject({ attack: "left", attackTick: windupTicks, aim: 1 });
    if (mode === "timeout") room.clock.elapsedTime += 301;
    else room.messages.control(client, { ...release, sequence: 3 });
  }
  room["stepPlayers"](dt);
  expect(player.attackTick).toBe(windupTicks + 1);
});

it("keeps the death pose when rejoining before respawn", () => {
  const room = new TerritoryArena();
  room["layout"] = layout;
  const client = {
    sessionId: "first",
    auth: { factionId: "red", guestSessionId: "guest", displayName: "Guest", color: "#123456" },
  } as Parameters<TerritoryArena["onJoin"]>[0];
  room.onJoin(client);
  const fallen = { ...origin, aim: 1.2, health: 0, respawnAt: room.clock.elapsedTime + 2000 };
  Object.assign(room.state.players.get(client.sessionId)!, fallen);
  room.onLeave(client);
  room.onJoin(client);
  expect(room.state.players.get(client.sessionId)).toMatchObject(fallen);
});

it("applies the latest aim on the next tick throughout the attack", () => {
  const room = new TerritoryArena();
  room["layout"] = layout;
  const client = {
    sessionId: "fighter",
    auth: { factionId: "red", guestSessionId: "fighter", displayName: "Fighter", color: "#123456" },
  } as Parameters<TerritoryArena["onJoin"]>[0];
  room.onJoin(client);
  const player = room.state.players.get(client.sessionId)!;
  player.gear[0] = "sword";
  let sequence = 0;
  function step(aim: number, attack?: "left") {
    room.messages.control(client, { life: player.life, sequence: ++sequence, aim, attack });
    room["stepPlayers"](dt);
  }

  step(3.1, "left");
  for (let i = 1; i < windupTicks - 1; i++) step(3.1);
  for (let i = 0; i <= strikeEnd; i++) {
    const aim = i % 2 === 0 ? -Math.PI : 0;
    step(aim);
    expect(player.aim).toBe(aim);
  }
  step(0);
  expect(player.aim).toBe(0);
});

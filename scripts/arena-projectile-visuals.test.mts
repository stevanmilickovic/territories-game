import assert from "node:assert/strict";
import { test } from "node:test";
import { ArenaProjectileVisuals } from "../client/src/ArenaProjectileVisuals.ts";
import { arenaBulletRevealDistance, arenaPlayerHeight, arenaWeapon } from "../shared/src/arena.ts";

const id = "player:3";
const forecast = { origin: { x: 10, y: 20 }, aim: 0, range: 180 };
const snapshot = { x: 55, y: 20, originX: 15, originY: 20, aim: 0, range: 150 };

test("confirmation keeps one sprite on the same flight clock", () => {
  const visuals = new ArenaProjectileVisuals();
  visuals.predict(id, 3, forecast, 0);
  assert.deepEqual([...visuals.update(new Map(), 50, 0)], [{ id, x: 70, y: 20, aim: 0 }]);
  const live = new Map([[id, snapshot]]);
  assert.deepEqual([...visuals.update(live, 50, 3)], [{ id, x: 70, y: 20, aim: 0 }]);
  assert.deepEqual([...visuals.update(live, 110, 3)], [{ id, x: 147, y: 20, aim: 0 }]);
  assert.deepEqual([...visuals.update(live, 125, 3)], []);
  assert.deepEqual([...visuals.update(live, 140, 3)], []);
});

test("observed shots continue from the first sampled point at the shared speed", () => {
  const visuals = new ArenaProjectileVisuals();
  const live = new Map([[id, snapshot]]);
  const [first] = visuals.update(live, 100, 0);
  assert.ok(Math.abs(first.x - 55) < 1e-8);
  const [next] = visuals.update(live, 125, 0);
  assert.ok(Math.abs(next.x - 85) < 1e-8);
});

test("an impact ends the visual even if the last live snapshot is still present", () => {
  const visuals = new ArenaProjectileVisuals();
  visuals.predict(id, 3, forecast, 0);
  visuals.finish(id, 35);
  assert.deepEqual([...visuals.update(new Map([[id, snapshot]]), 40, 3)], []);
});

test("reveals a bullet half a player's height from the pivot without changing its speed", () => {
  const visuals = new ArenaProjectileVisuals();
  const speed = arenaWeapon.projectileSpeed / 1000;
  const revealAt = arenaBulletRevealDistance / speed;
  visuals.predict(id, 3, forecast, 0);
  assert.deepEqual([...visuals.update(new Map(), revealAt - 0.01, 0)], []);
  const [visible] = visuals.update(new Map(), revealAt, 0);
  assert.equal(visible.x - forecast.origin.x, arenaPlayerHeight / 2);
});

test("cover inside the reveal distance can stop a shot before it becomes visible", () => {
  const visuals = new ArenaProjectileVisuals();
  visuals.predict(id, 3, { ...forecast, range: arenaBulletRevealDistance - 1 }, 0);
  assert.deepEqual([...visuals.update(new Map(), 10, 0)], []);
  assert.deepEqual([...visuals.update(new Map(), 20, 0)], []);
});

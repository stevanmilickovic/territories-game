import { describe, expect, it } from "vitest";
import { arenaAimFromMount, arenaCaptureRadius, arenaGunPivot, arenaPlayerRadius, arenaProjectilePath, arenaSpawnInset, stepArenaMovement } from "./arena.ts";
import { arenaFiringAngle, arenaWeapon, completeArenaReload, dischargeArenaRound, equipArenaMagazine, startArenaReload } from "./arena.ts";
import { pickAttackSpawn, selectAttackOrigin } from "./arena-spawn.ts";
import { arenaBoundaryDistance, arenaShotDistance, canTraverseArena, containsArenaPoint, getProvinceArena, placeArenaTrees, pointEdgeDistanceSquared, type ProvinceArena } from "./province-arena.ts";
import { worldMap } from "./world-map.ts";

function testLayout(coordinates: [number, number][]): ProvinceArena {
  const points = coordinates.map(([x, y]) => ({ x, y }));
  const ring = [...points, points[0]];
  const edges = points.map((from, index) => ({ from, to: ring[index + 1] }));
  return { width: 400, height: 400, rings: [ring], edges, borders: [{ edges }], capturePoint: { x: 50, y: 50 }, trees: [] };
}

describe("province arenas", () => {
  it("slows movement while aiming without changing the direction of aim", () => {
    const layout = testLayout([[0, 0], [400, 0], [400, 400], [0, 400]]);
    const player = { x: 100, y: 100, aim: 0 };
    const input = { moveX: 1, moveY: 0, aimX: 200, aimY: 88 };
    const hip = stepArenaMovement(player, input, 1 / 30, layout);
    const aimed = stepArenaMovement(player, { ...input, aiming: true }, 1 / 30, layout);
    expect(aimed.x - player.x).toBeCloseTo((hip.x - player.x) * 0.64);
    expect(aimed.aim).toBe(hip.aim);
  });

  it("applies repeatable hip-fire spread without changing the projectile origin", () => {
    const layout = testLayout([[0, 0], [400, 0], [400, 400], [0, 400]]);
    const player = { x: 100, y: 100, aim: 0.4 };
    const spread = Array.from({ length: 30 }, (_, sequence) => arenaFiringAngle(player.aim, false, sequence, 1));
    expect(arenaFiringAngle(player.aim, true, 4, 1)).toBe(player.aim);
    expect(arenaFiringAngle(player.aim, false, 4, 1)).toBe(spread[4]);
    expect(Math.min(...spread)).toBeLessThan(player.aim);
    expect(Math.max(...spread)).toBeGreaterThan(player.aim);
    expect(spread.every(angle => Math.abs(angle - player.aim) <= Math.PI / 30)).toBe(true);
    expect(arenaProjectilePath(layout, player, spread[4]).origin).toEqual(arenaGunPivot(player, player.aim));
  });

  it("manually reloads a partial magazine without allowing the timer to restart", () => {
    const magazine = { magazineRounds: arenaWeapon.magazineSize, reloadAt: 0 };
    expect(startArenaReload(magazine, 100)).toBe(false);
    expect(dischargeArenaRound(magazine, 100)).toBe(true);
    expect(startArenaReload(magazine, 200)).toBe(true);
    const deadline = 200 + arenaWeapon.reloadMs;
    expect(startArenaReload(magazine, 300)).toBe(false);
    expect(dischargeArenaRound(magazine, 300)).toBe(false);
    completeArenaReload(magazine, deadline - 1);
    expect(magazine).toEqual({ magazineRounds: arenaWeapon.magazineSize - 1, reloadAt: deadline });
    completeArenaReload(magazine, deadline);
    expect(magazine).toEqual({ magazineRounds: arenaWeapon.magazineSize, reloadAt: 0 });
  });
  it("gives every province a closed, scaled outline with a playable capture point", () => {
    for (const { id, neighborIds } of worldMap.territories) {
      const layout = getProvinceArena(id);
      expect(Math.max(layout.width, layout.height), id).toBe(2400);
      expect(layout.rings.every(ring => ring[0].x === ring.at(-1)?.x && ring[0].y === ring.at(-1)?.y), id).toBe(true);
      expect(containsArenaPoint(layout.edges, layout.capturePoint, arenaCaptureRadius + arenaPlayerRadius), id).toBe(true);
      expect([...new Set(layout.borders.flatMap(border => border.neighborId ?? []))].sort(), id).toEqual(neighborIds);
    }
  });

  it("stops a ray at the first concave edge even when it could re-enter land", () => {
    const { edges } = testLayout([[0, 0], [100, 0], [100, 100], [70, 100], [70, 30], [30, 30], [30, 100], [0, 100]]);
    const origin = { x: 15, y: 75 };
    expect(arenaBoundaryDistance(edges, origin, 1, 0, 200)).toBe(15);
    expect(canTraverseArena(edges, origin, { x: 85, y: 75 }, arenaPlayerRadius)).toBe(false);
  });

  it("keeps the player radius inside an angled edge and allows movement along it", () => {
    const layout = testLayout([[0, 0], [100, 0], [0, 100]]);
    const player = { x: 45, y: 40, aim: 0 };
    const input = { moveX: 1, moveY: 0, aimX: 100, aimY: 40 };
    expect(stepArenaMovement(player, input, 1 / 30, layout)).toMatchObject({ x: 45, y: 40 });
    const along = stepArenaMovement(player, { ...input, moveY: -1 }, 1 / 30, layout);
    expect(along.x).toBeGreaterThan(player.x);
    expect(along.y).toBeLessThan(player.y);
    expect(containsArenaPoint(layout.edges, along, arenaPlayerRadius)).toBe(true);
  });

  it("chooses the longest usable shared border from the faction’s holdings", () => {
    const layout = testLayout([[0, 0], [400, 0], [400, 200], [0, 200]]);
    layout.borders = [
      { edges: [layout.edges[0]], neighborId: "long" },
      { edges: [layout.edges[1]], neighborId: "short" },
    ];
    expect(selectAttackOrigin(layout, new Set(["short", "foreign", "long"]))).toBe("long");
    expect(selectAttackOrigin(layout, new Set(["short", "foreign"]))).toBe("short");
    expect(selectAttackOrigin(layout, new Set(["foreign"]))).toBeUndefined();
  });

  it("spawns landless attackers on the full perimeter and landed attackers on their chosen border", () => {
    for (const { id, neighborIds } of worldMap.territories) {
      const layout = getProvinceArena(id);
      for (const origin of [undefined, ...neighborIds]) {
        const allowed = layout.borders.filter(border => origin === undefined || border.neighborId === origin)
          .flatMap(border => border.edges);
        for (const random of [0, 0.25, 0.5, 0.75, 0.99]) {
          const point = pickAttackSpawn(layout, origin, () => random);
          expect(point, `${id} from ${origin}`).toBeDefined();
          expect(containsArenaPoint(layout.edges, point!, arenaPlayerRadius)).toBe(true);
          expect(allowed.some(edge => pointEdgeDistanceSquared(point!, edge) <= (arenaSpawnInset + 0.001) ** 2)).toBe(true);
        }
      }
    }
  });

  it("generates repeatable trees with clearance from spawns and the capture point", () => {
    const layout = getProvinceArena("province-01");
    const first = placeArenaTrees(layout, 202);
    expect(first.length).toBeGreaterThan(0);
    expect(placeArenaTrees(layout, 202)).toEqual(first);
    expect(placeArenaTrees(layout, 203)).not.toEqual(first);
    for (const tree of first) {
      expect(containsArenaPoint(layout.edges, tree, 100)).toBe(true);
      expect(Math.hypot(tree.x - layout.capturePoint.x, tree.y - layout.capturePoint.y)).toBeGreaterThanOrEqual(124);
    }
  });

  it("stops a bullet at the first trunk and keeps player movement out of its hitbox", () => {
    const layout = testLayout([[0, 0], [200, 0], [200, 200], [0, 200]]);
    layout.trees = [{ x: 100, y: 110, radius: 9 }, { x: 70, y: 110, radius: 9 }];
    expect(arenaShotDistance(layout, { x: 20, y: 110 }, 1, 0, 200)).toBe(41);
    expect(arenaShotDistance(layout, { x: 20, y: 120 }, 1, 0, 200)).toBe(180);
    expect(canTraverseArena(layout.edges, { x: 20, y: 110 }, { x: 130, y: 110 }, 9, layout.trees)).toBe(false);
    expect(canTraverseArena(layout.edges, { x: 20, y: 130 }, { x: 130, y: 130 }, 9, layout.trees)).toBe(true);
  });

  it("starts shots at the gun pivot and aims through the selected point", () => {
    const layout = testLayout([[0, 0], [200, 0], [200, 200], [0, 200]]);
    const player = { x: 50, y: 70 };
    const target = { x: 100, y: 58 };
    const aim = arenaAimFromMount(player, target, Math.PI);
    const shot = arenaProjectilePath(layout, { ...player, aim });
    expect(shot.origin).toEqual(arenaGunPivot(player, aim));
    expect(shot).toEqual({ origin: { x: 55, y: 58 }, aim: 0, range: 145 });
  });

  it("blocks a shot when the gun pivot overhangs cover", () => {
    const layout = testLayout([[0, 0], [200, 0], [200, 200], [0, 200]]);
    const player = { x: 100, y: 10, aim: 0 };
    expect(containsArenaPoint(layout.edges, player, arenaPlayerRadius)).toBe(true);
    const shot = arenaProjectilePath(layout, player);
    expect(shot.range).toBe(0);
    expect(shot.origin.y).toBeCloseTo(0);
  });
});

describe("arena magazines", () => {
  it("fires a full magazine, automatically reloads, and resumes only after the deadline", () => {
    const magazine = { magazineRounds: arenaWeapon.magazineSize, reloadAt: 0 };
    for (let round = 0; round < arenaWeapon.magazineSize; round++) {
      expect(dischargeArenaRound(magazine, 100)).toBe(true);
    }
    const deadline = 100 + arenaWeapon.reloadMs;
    expect(magazine).toEqual({ magazineRounds: 0, reloadAt: deadline });
    completeArenaReload(magazine, deadline - 1);
    expect(dischargeArenaRound(magazine, deadline - 1)).toBe(false);
    expect(magazine.reloadAt).toBe(deadline);
    completeArenaReload(magazine, deadline);
    expect(magazine).toEqual({ magazineRounds: arenaWeapon.magazineSize, reloadAt: 0 });
    expect(dischargeArenaRound(magazine, deadline)).toBe(true);
  });

  it("keeps a picked-up rifle's rounds and automatically reloads an empty one", () => {
    const magazine = { magazineRounds: 0, reloadAt: 0 };
    equipArenaMagazine(magazine, 13, 50);
    expect(magazine).toEqual({ magazineRounds: 13, reloadAt: 0 });
    equipArenaMagazine(magazine, 0, 75);
    expect(magazine).toEqual({ magazineRounds: 0, reloadAt: 75 + arenaWeapon.reloadMs });
  });
});

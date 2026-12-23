import { describe, expect, it } from "vitest";
import { Mesh, Raycaster, Vector3 } from "three";
import { getProvinceArena, containsArenaPoint } from "../../shared/src/province-arena";
import { worldMap } from "../../shared/src/world-map";
import { provinceFloor } from "./Battlefield";

describe("battlefield floor", () => {
  it.each(worldMap.territories.map(p => p.id))("matches server ground in %s", id => {
    const layout = getProvinceArena(id);
    const floor = new Mesh(provinceFloor(layout.rings));
    const ray = new Raycaster();
    ray.ray.direction.set(0, -1, 0);
    function onFloor(x: number, y: number) {
      ray.ray.origin.set(x, 100, y);
      return ray.intersectObject(floor).length > 0;
    }
    expect(onFloor(layout.capturePoint.x, layout.capturePoint.y)).toBe(true);
    for (let x = 0; x < layout.width; x += 97) {
      for (let y = 0; y < layout.height; y += 97) {
        expect(onFloor(x, y)).toBe(containsArenaPoint(layout.edges, { x, y }));
      }
    }
  });

  it("leaves holes open regardless of winding and ring order", () => {
    function square(a: number, b: number) {
      return [[a, a], [a, b], [b, b], [b, a], [a, a]].map(([x, y]) => ({ x, y }));
    }
    const floor = new Mesh(provinceFloor([square(3, 7), square(0, 10)]));
    const ray = new Raycaster(new Vector3(5, 1, 5), new Vector3(0, -1, 0));
    expect(ray.intersectObject(floor)).toHaveLength(0);
    ray.ray.origin.x = 1;
    expect(ray.intersectObject(floor).length).toBeGreaterThan(0);
  });
});

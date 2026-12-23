import { describe, expect, it } from "vitest";
import { Mesh, Raycaster, Vector3 } from "three";
import { getProvinceArena, containsArenaPoint } from "../../shared/src/province-arena";
import { worldMap } from "../../shared/src/world-map";
import { provinceFloor } from "./Battlefield";
import { gearMesh, disposeMeshes } from "./Soldier";
import { ClayBody } from "./ClayBody";
import { SwordInput } from "./sword-input";

it("paints the equipped shield with the current battle flag", () => {
  const flag = Array<string>(81).fill("#123456");
  flag[0] = "#ffcc00";
  const shield = gearMesh("shield", { id: "red", name: "Rose", color: "#ff0000", flag });
  const face = shield.children.find(mesh => mesh instanceof Mesh && mesh.material.map);
  expect(face).toBeInstanceOf(Mesh);
  if (face instanceof Mesh) {
    expect([...face.material.map.image.data.slice(0, 8)]).toEqual([255, 204, 0, 255, 18, 52, 86, 255]);
  }
  disposeMeshes(shield);
});

it("keeps the sword grip in model coordinates when shaping the arms", () => {
  const body = new ClayBody("#123456");
  const grip = new Vector3(5, 12, 9);
  const original = grip.clone();
  body.pose(0, 0, 0, 0, grip);
  body.pose(2, 1, 0.5, -0.4, grip);
  expect(grip).toEqual(original);
  body.geometry.dispose();
  body.material.dispose();
});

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

describe("mouse-directed attacks", () => {
  it("previews a partial turn, loads a cut and clears stale progress", () => {
    const gesture = new SwordInput();
    gesture.move(1, 0, 0);
    gesture.move(1, Math.tan(10 * Math.PI / 180), 20);
    expect(gesture.charge(20)).toBeCloseTo(0.5);
    expect(gesture.attack(20)).toBe("jab");
    gesture.move(1, Math.tan(20 * Math.PI / 180), 50);
    expect(gesture.charge(50)).toBe(1);
    expect(gesture.attack(50)).toBe("left");
    gesture.move(1, 0.36, 60);
    expect(gesture.attack(60)).toBe("left");
    expect(gesture.charge(231)).toBe(0);
    gesture.move(1, 0.38, 240);
    expect(gesture.attack(240)).toBe("jab");
  });

  it("mirrors recent turns and returns to jabbing when aim settles", () => {
    const gesture = new SwordInput();
    gesture.move(0, -1, 0);
    gesture.move(0.01, -1, 10);
    expect(gesture.attack(15)).toBe("jab");
    gesture.move(0.5, -1, 20);
    expect(gesture.attack(30)).toBe("left");
    gesture.move(-0.5, -1, 50);
    expect(gesture.attack(60)).toBe("right");
    expect(gesture.attack(250)).toBe("jab");
  });

  it("handles the angle seam and clears the last turn at the center", () => {
    const gesture = new SwordInput();
    gesture.move(-1, 0.2, 0);
    gesture.move(-1, -0.2, 10);
    expect(gesture.attack(20)).toBe("left");
    gesture.move(0, 0, 30);
    expect(gesture.attack(40)).toBe("jab");
  });
});

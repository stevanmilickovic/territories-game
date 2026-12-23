import * as THREE from "three";
import type { ArenaState } from "../../shared/src/arena-schema";
import { isItem, pickupError, pickupRange } from "../../shared/src/gear";
import type { ProvinceArena } from "../../shared/src/province-arena";
import { disposeMeshes, gearMesh, part } from "./Soldier";

export class GroundGear {
  private readonly models = new Map<string, THREE.Group>();
  private readonly layout: ProvinceArena;
  private readonly scene: THREE.Scene;
  private readonly hint: HTMLElement;
  private readonly screen = new THREE.Vector3();
  private hovered = "";
  pickup = "";
  clickable = false;

  constructor(scene: THREE.Scene, hint: HTMLElement, layout: ProvinceArena) {
    this.layout = layout;
    this.scene = scene;
    this.hint = hint;
  }

  sync(state: ArenaState) {
    for (const [id, model] of this.models) {
      if (state.loot.has(id)) continue;
      disposeMeshes(model);
      this.models.delete(id);
    }
    for (const [id, { x, y, item }] of state.loot) {
      if (this.models.has(id) || !isItem(item)) continue;
      const root = new THREE.Group();
      root.position.set(x, 0, y);
      const mesh = gearMesh(item);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(item === "sword" ? -10 : item === "spear" ? -6 : 0, 2, 0);
      root.add(mesh);
      root.rotation.y = 0.55;
      part(root, new THREE.RingGeometry(17, 18, 32), "#ffe29b", 0, 0.4, 0).rotation.x = -Math.PI / 2;
      this.scene.add(root);
      this.models.set(id, root);
    }
  }

  draw(state: ArenaState, sessionId: string, camera: THREE.OrthographicCamera, pointer?: THREE.Vector2) {
    const player = state.players.get(sessionId);
    if (!player) return;
    let hovered = "", nearest = "";
    let hoverDistance = 20, distance = pickupRange;
    for (const [id, model] of this.models) {
      const point = model.position;
      const range = Math.hypot(point.x - player.x, point.z - player.y);
      if (range <= distance) {
        nearest = id;
        distance = range;
      }
      if (!pointer) continue;
      this.screen.copy(point).project(camera);
      const offset = Math.hypot((this.screen.x - pointer.x) * camera.right, (this.screen.y - pointer.y) * camera.top);
      if (offset < hoverDistance) {
        hovered = id;
        hoverDistance = offset;
      }
    }
    if (hovered !== this.hovered) {
      for (const id of [this.hovered, hovered]) {
        this.models.get(id)?.traverse(obj => {
          if (obj instanceof THREE.Mesh) obj.material.emissive.setHex(id === hovered ? 0xffc346 : 0);
        });
      }
      this.hovered = hovered;
    }
    const id = hovered || nearest;
    const drop = state.loot.get(id);
    this.pickup = "";
    let text = "";
    if (player.health && player.cover === -1 && drop && isItem(drop.item)) {
      const error = pickupError(this.layout, player, drop);
      if (error) text = `${drop.item} · ${error}`;
      else if (!player.attack) {
        this.pickup = id;
        text = `E · Pick up ${drop.item}`;
      }
    }
    this.clickable = !!hovered && !!this.pickup;
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }
}

import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";

// One grid cell per world unit. Leave room in front for a fully extended jab.
const size = 36;
const center = new THREE.Vector3(5, 12, 0);
const limbRadius = 2.95;

export class ClayBody extends MarchingCubes {
  private readonly lastStride = new THREE.Vector3(NaN, NaN, NaN);
  private lastTwist = NaN;
  private readonly lastLeft = new THREE.Vector3();
  private readonly lastHand = new THREE.Vector3();
  declare material: THREE.MeshStandardMaterial;

  constructor(color: string) {
    super(size, new THREE.MeshStandardMaterial({ color, roughness: 0.88 }), false, false, 5000);
    this.isolation = 0;
    this.scale.setScalar(size / 2);
    this.position.copy(center);
  }

  pose(forward: number, sideways: number, lift: number, twist: number, hand: THREE.Vector3, leftHand?: THREE.Vector3) {
    const freeHand = leftHand ?? new THREE.Vector3(forward * 0.65, 11 + Math.abs(forward) * 0.16, -9.6)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), twist);
    if (this.lastStride.x === forward && this.lastStride.y === sideways && this.lastStride.z === lift
      && this.lastTwist === twist && this.lastHand.equals(hand) && this.lastLeft.equals(freeHand)) return;
    this.lastStride.set(forward, sideways, lift);
    this.lastTwist = twist;
    this.lastHand.copy(hand);
    this.lastLeft.copy(freeHand);
    this.field.fill(-10);
    this.capsule(new THREE.Vector3(0, 12, 0), new THREE.Vector3(0, 19, 0), 3.8);
    for (const side of [-1, 1]) {
      const foot = new THREE.Vector3(forward * side, 3 + Math.max(0, lift * side) * 3, side * (3.8 + sideways));
      this.capsule(new THREE.Vector3(0, 11.5, side * 3.35), foot, limbRadius);
    }

    const shoulder = new THREE.Vector3(Math.sin(twist), 0, Math.cos(twist)).multiplyScalar(6.2);
    const left = new THREE.Vector3(-shoulder.x, 20, -shoulder.z);
    const right = new THREE.Vector3(shoulder.x, 20, shoulder.z);
    this.capsule(left, right, limbRadius);
    this.capsule(left, freeHand, limbRadius);
    this.capsule(right, hand, limbRadius);
    this.update();
  }

  // Blend signed distances only near joins, keeping the shafts a constant radius.
  private capsule(start: THREE.Vector3, end: THREE.Vector3, radius: number) {
    const blend = 1.65;
    const offset = new THREE.Vector3().setScalar(size / 2).sub(center);
    const a = start.clone().add(offset);
    const b = end.clone().add(offset);
    const min = a.clone().min(b).addScalar(-radius - blend).floor().max(new THREE.Vector3());
    const max = a.clone().max(b).addScalar(radius + blend).ceil().min(new THREE.Vector3().setScalar(size - 1));
    const axis = b.sub(a);
    const lengthSq = axis.lengthSq();
    for (let z = min.z; z <= max.z; z++) {
      for (let y = min.y; y <= max.y; y++) {
        for (let x = min.x; x <= max.x; x++) {
          const dx = x - a.x, dy = y - a.y, dz = z - a.z;
          const along = THREE.MathUtils.clamp((dx * axis.x + dy * axis.y + dz * axis.z) / lengthSq, 0, 1);
          const distance = Math.sqrt((dx - along * axis.x) ** 2 + (dy - along * axis.y) ** 2 + (dz - along * axis.z) ** 2);
          const value = radius - distance;
          const index = x + size * (y + size * z);
          const previous = this.field[index];
          const overlap = Math.max(0, blend - Math.abs(previous - value));
          this.field[index] = Math.max(previous, value) + overlap * overlap / (4 * blend);
        }
      }
    }
  }
}

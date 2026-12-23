import * as THREE from "three";
import { MarchingCubes } from "three/addons/objects/MarchingCubes.js";

// One grid cell per world unit. Leave room in front for a fully extended jab.
const size = 36;
const center = new THREE.Vector3(5, 12, 0);
const limbRadius = 2.95;

export class ClayBody extends MarchingCubes {
  private lastStep = NaN;
  private readonly lastHand = new THREE.Vector3();
  declare material: THREE.MeshStandardMaterial;

  constructor(color: string) {
    super(size, new THREE.MeshStandardMaterial({ color, roughness: 0.88 }), false, false, 5000);
    this.isolation = 0;
    this.scale.setScalar(size / 2);
    this.position.copy(center);
  }

  pose(step: number, twist: number, hand: THREE.Vector3) {
    if (step === this.lastStep && this.lastHand.equals(hand)) return;
    this.lastStep = step;
    this.lastHand.copy(hand);
    this.field.fill(-10);
    this.capsule(new THREE.Vector3(0, 12, 0), new THREE.Vector3(0, 19, 0), 3.8);
    for (const side of [-1, 1]) {
      const foot = new THREE.Vector3(8 * Math.sin(step) * side, 11 - 8 * Math.cos(step), side * 3.8);
      this.capsule(new THREE.Vector3(0, 11.5, side * 3.35), foot, limbRadius);
    }

    const shoulder = new THREE.Vector3(Math.sin(twist), 0, Math.cos(twist)).multiplyScalar(6.2);
    const left = new THREE.Vector3(-shoulder.x, 20, -shoulder.z);
    const right = new THREE.Vector3(shoulder.x, 20, shoulder.z);
    this.capsule(left, right, limbRadius);
    const freeHand = new THREE.Vector3(-8 * Math.sin(step), 20 - 9 * Math.cos(step), -9.6);
    freeHand.applyAxisAngle(new THREE.Vector3(0, 1, 0), twist);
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

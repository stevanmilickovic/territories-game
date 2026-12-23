import * as THREE from "three";

export type SwordMotion = "left" | "right" | "jab";

export function part(parent: THREE.Object3D, geometry: THREE.BufferGeometry, color: string,
  x: number, height: number, z: number) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, flatShading: true }));
  mesh.position.set(x, height, z);
  parent.add(mesh);
  return mesh;
}

export function disposeMeshes(root: THREE.Object3D) {
  root.traverse(object => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      object.material.map?.dispose();
      object.material.dispose();
    }
  });
  root.removeFromParent();
}

export function sword() {
  const grip = new THREE.Group();
  part(grip, new THREE.CylinderGeometry(1, 1, 7, 6), "#603721", 0, 0, 0).rotation.z = Math.PI / 2;
  part(grip, new THREE.OctahedronGeometry(1.8), "#f2b753", -4, 0, 0);
  part(grip, new THREE.BoxGeometry(2, 1.8, 10), "#efb951", 3, 0, 0);
  part(grip, new THREE.CylinderGeometry(1.35, 2, 17, 4), "#e5f5ff", 12, 0, 0).rotation.z = -Math.PI / 2;
  part(grip, new THREE.ConeGeometry(1.35, 4, 4), "#ffffff", 22.5, 0, 0).rotation.z = -Math.PI / 2;
  return grip;
}

// Local +X is forward, +Z is the soldier's right.
export class Soldier {
  readonly root = new THREE.Group();
  readonly weapon = sword();
  private readonly shoulder = new THREE.Group();
  private readonly limbs: THREE.Group[] = [];
  private stride = 0;
  private attack?: { motion: SwordMotion; start: number };

  constructor(color: string) {
    const shadow = part(this.root, new THREE.CircleGeometry(10, 12), "#1a2a20", 0, 0.25, 0);
    shadow.rotation.x = -Math.PI / 2;
    shadow.material.transparent = true;
    shadow.material.opacity = 0.38;
    shadow.material.depthWrite = false;
    part(this.root, new THREE.CapsuleGeometry(6, 5, 3, 9), color, 0, 16, 0);
    part(this.root, new THREE.CylinderGeometry(6.2, 6.2, 2, 10), "#49362a", 0, 13, 0);
    part(this.root, new THREE.SphereGeometry(7, 12, 8), color, 0, 28, 0);
    for (const side of [-1, 1]) {
      part(this.root, new THREE.SphereGeometry(0.9, 6, 4), "#172627", 6.5, 29, side * 2.4);
      const hip = new THREE.Group();
      hip.position.set(0, 11, side * 3);
      this.root.add(hip);
      part(hip, new THREE.CylinderGeometry(2.6, 2.3, 9, 8), color, 0, -4, 0);
      part(hip, new THREE.BoxGeometry(7, 3.5, 5), "#473731", 1, -9, 0);
      this.limbs.push(hip);
    }
    const freeArm = new THREE.Group();
    freeArm.position.set(0, 20, -7);
    this.root.add(freeArm);
    this.limbs.push(freeArm);
    part(freeArm, new THREE.CapsuleGeometry(2.5, 8, 2, 7), color, 0, -4, 0);
    this.shoulder.position.set(0, 20, 7);
    this.root.add(this.shoulder);
    part(this.shoulder, new THREE.CapsuleGeometry(2.5, 9, 2, 7), color, 4.5, 0, 0).rotation.z = Math.PI / 2;
    this.weapon.position.x = 10;
    this.shoulder.add(this.weapon);
  }

  swing(motion: SwordMotion, start: number) {
    this.attack = { motion, start };
  }

  pose(x: number, y: number, aim: number, now: number) {
    const distance = Math.hypot(x - this.root.position.x, y - this.root.position.z);
    this.root.position.set(x, 0, y);
    this.root.rotation.y = -aim;
    this.stride += distance * 0.19;
    const step = distance > 0.01 && distance < 16 ? Math.sin(this.stride) * 0.62 : 0;
    this.limbs[0].rotation.z = step;
    this.limbs[1].rotation.z = -step;
    this.limbs[2].rotation.z = -step;
    this.shoulder.rotation.set(0, -0.32, -0.58 + step * 0.18, "YXZ");
    this.weapon.rotation.z = 1.05;
    if (!this.attack) return;
    const { motion, start } = this.attack;
    const t = (now - start) / 480;
    if (t >= 1) {
      this.attack = undefined;
      return;
    }
    const weight = Math.min(1, t / 0.28, (1 - t) / 0.32);
    const stroke = THREE.MathUtils.smoothstep(t, 0.28, 0.68);
    const turn = motion === "jab" ? 0.22 : (motion === "left" ? 1 : -1) * (stroke * 2 - 1) * 1.35;
    this.shoulder.rotation.y = THREE.MathUtils.lerp(-0.32, turn, weight);
    this.shoulder.rotation.z = THREE.MathUtils.lerp(-0.58, motion === "jab" ? stroke - 1 : 0, weight);
    this.weapon.rotation.z = THREE.MathUtils.lerp(1.05, motion === "jab" ? 1 - stroke : 0, weight);
  }
}

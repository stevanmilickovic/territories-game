import * as THREE from "three";
import { ClayBody } from "./ClayBody";
import { bladeStart, bladeTip, strikeEnd, swordPose, windupTicks } from "../../shared/src/arena";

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

function sword() {
  const grip = new THREE.Group();
  part(grip, new THREE.CylinderGeometry(0.7, 0.75, 7, 8), "#563624", 0, 0, 0).rotation.z = Math.PI / 2;
  part(grip, new THREE.SphereGeometry(1.25, 10, 6), "#d4a14c", -3.9, 0, 0).scale.x = 0.75;
  part(grip, new THREE.BoxGeometry(1.1, 1.3, 8.5), "#d4a14c", bladeStart - 0.55, 0, 0);
  // Flatten the diamond cross-section, with a continuous ridge to the point.
  const taper = bladeTip - 5;
  const blade = new THREE.BufferGeometry();
  blade.setAttribute("position", new THREE.Float32BufferAttribute([
    bladeStart, 0, -1.25, bladeStart, 0.36, 0, bladeStart, 0, 1.25, bladeStart, -0.36, 0,
    taper, 0, -0.78, taper, 0.2, 0, taper, 0, 0.78, taper, -0.2, 0,
    bladeTip, 0, 0,
  ], 3));
  const indices = [];
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    indices.push(i, next, i + 4, next, next + 4, i + 4, i + 4, next + 4, 8);
  }
  blade.setIndex(indices);
  blade.computeVertexNormals();
  part(grip, blade, "#dce9f2", 0, 0, 0);
  return grip;
}

// Keep the ribbon in world space so turning and walking leave a curved wake.
function swordTrail() {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 6);
  const material = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, vertexColors: true,
  });
  const colors = [];
  for (let i = 0; i <= 6; i++) {
    colors.push(1, 0.87, 0.52, 0.55 * (1 - i / 6), 1, 1, 0.97, 0.8 * (1 - i / 6));
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  const trail = new THREE.Mesh(geometry, material);
  trail.frustumCulled = false;
  trail.visible = false;
  return trail;
}

export class Soldier {
  readonly root = new THREE.Group();
  readonly trail = swordTrail();
  private readonly weapon = sword();
  private readonly head = new THREE.Group();
  private readonly body: ClayBody;
  private lastFrame = 0;
  private walkWeight = 0;
  private readonly samples: { time: number; base: THREE.Vector3; tip: THREE.Vector3 }[] = [];
  private stride = 0;
  private lastDamage = -Infinity;

  constructor(color: string) {
    this.body = new ClayBody(color);
    this.root.add(this.body, this.weapon, this.head);
    const shadow = part(this.root, new THREE.CircleGeometry(10, 16), "#1a2a20", 0, 0.25, 0);
    shadow.rotation.x = -Math.PI / 2;
    shadow.material.transparent = true;
    shadow.material.opacity = 0.38;
    shadow.material.depthWrite = false;

    const head = part(this.head, new THREE.SphereGeometry(6.35, 24, 16), color, 0, 28.4, 0);
    head.material.flatShading = false;
    for (const side of [-1, 1]) {
      const eye = part(this.head, new THREE.SphereGeometry(0.88, 10, 8), "#182129", 5.86, 29.4, side * 2.25);
      eye.scale.y = 1.5;
    }
  }

  hurt(now: number) {
    this.lastDamage = now;
  }

  pose(x: number, y: number, aim: number, attack: string, tick: number, now: number) {
    const distance = Math.hypot(x - this.root.position.x, y - this.root.position.z);
    this.root.position.set(x, 0, y);
    this.root.rotation.y = -aim;
    const elapsed = Math.max(1, now - this.lastFrame);
    this.lastFrame = now;
    const travel = distance < 30 ? distance : 0;
    this.stride += travel * 0.083;
    const weight = Math.min(1, travel / elapsed * 10);
    this.walkWeight += (weight - this.walkWeight) * (1 - Math.exp(-elapsed / 95));
    if (this.walkWeight < 0.01) this.walkWeight = 0;
    const step = Math.sin(this.stride) * 0.52 * this.walkWeight;
    const hand = swordPose(attack, tick);
    const twist = (0.45 - hand.angle) * 0.52;
    this.head.rotation.y = twist * 0.45;
    this.weapon.position.set(hand.forward, hand.height, hand.sideways);
    this.weapon.rotation.set(0, -hand.angle, hand.pitch, "YXZ");
    this.body.pose(step, twist, this.weapon.position);
    this.body.material.emissive.setHex(now - this.lastDamage < 170 ? 0xff4720 : 0);
    this.updateTrail(attack, tick, now);
  }

  private updateTrail(attack: string, tick: number, now: number) {
    const samples = this.samples;
    while (samples.length && now - samples[samples.length - 1].time > 145) samples.pop();
    if (attack && tick >= windupTicks && tick <= strikeEnd) {
      this.weapon.updateWorldMatrix(true, false);
      const at = (d: number, side = 0) => new THREE.Vector3(d, 0, side).applyMatrix4(this.weapon.matrixWorld);
      // A thrust travels along its own axis, so trace across the point to give the wake width.
      const jab = attack === "jab";
      const base = jab ? at(bladeTip - 2, -1.5) : at(bladeStart);
      const tip = jab ? at(bladeTip - 2, 1.5) : at(bladeTip);
      samples.unshift({ time: now, base, tip });
      if (samples.length > 7) samples.pop();
    }
    this.trail.visible = samples.length >= 2 && this.root.visible;
    if (!this.trail.visible) return;
    const positions = this.trail.geometry.attributes.position;
    samples.forEach(({ base, tip }, index) => {
      positions.setXYZ(index * 2, base.x, base.y, base.z);
      positions.setXYZ(index * 2 + 1, tip.x, tip.y, tip.z);
    });
    positions.needsUpdate = true;
    this.trail.material.opacity = Math.max(0, 1 - (now - samples[0].time) / 145);
    this.trail.geometry.setDrawRange(0, (samples.length - 1) * 6);
  }
}

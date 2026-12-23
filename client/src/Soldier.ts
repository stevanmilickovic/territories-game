import * as THREE from "three";
import type { Faction } from "../../shared/src/factions";
import { type Item, handSlots, isItem } from "../../shared/src/gear";
import { flagTexture } from "./flagTexture";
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

export function gearMesh(item: Item, faction?: Faction) {
  if (item === "sword") return sword();
  const group = new THREE.Group();
  if (item === "spear") {
    part(group, new THREE.CylinderGeometry(0.8, 0.9, 31, 8), "#73482b", 3, 0, 0).rotation.z = Math.PI / 2;
    part(group, new THREE.CylinderGeometry(1.1, 1.1, 3, 8), "#d8aa54", 17, 0, 0).rotation.z = Math.PI / 2;
    part(group, new THREE.ConeGeometry(2, 6, 5), "#e7f1f6", bladeTip - 3, 0, 0).rotation.z = -Math.PI / 2;
  } else {
    part(group, new THREE.BoxGeometry(15, 18, 2), "#c99d4d", 0, 0, 0);
    const face = part(group, new THREE.PlaneGeometry(13, 16), faction ? "#ffffff" : "#79442d", 0, 0, 1.1);
    if (faction) face.material.map = flagTexture(faction);
    else part(group, new THREE.SphereGeometry(3, 8, 6), "#f7d17d", 0, 0, 1.2);
  }
  return group;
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

function facingMarker() {
  const marker = new THREE.Group();
  marker.position.set(12, 0.35, 0);
  marker.rotation.x = -Math.PI / 2;
  const triangle = new THREE.Shape([
    new THREE.Vector2(5, 0), new THREE.Vector2(-3, 4), new THREE.Vector2(-3, -4),
  ]);
  const outline = new THREE.Mesh(new THREE.ShapeGeometry(triangle), new THREE.MeshBasicMaterial({ color: "#172627" }));
  const fill = new THREE.Mesh(outline.geometry.clone(), new THREE.MeshBasicMaterial({ color: "#fff0bd" }));
  fill.scale.setScalar(0.68);
  fill.position.z = 0.05;
  marker.add(outline, fill);
  return marker;
}

export class Soldier {
  readonly root = new THREE.Group();
  readonly trail = swordTrail();
  private readonly figure = new THREE.Group();
  private readonly facing = facingMarker();
  private readonly shadow = part(this.root, new THREE.CircleGeometry(10, 16), "#1a2a20", 0, 0.25, 0);
  private readonly hands = [new THREE.Group(), new THREE.Group()];
  private readonly raised = [0, 0];
  private equipped = "";
  private faction?: Faction;
  private readonly head = new THREE.Group();
  private readonly body: ClayBody;
  private lastFrame = 0;
  private readonly walkVelocity = new THREE.Vector2();
  private readonly samples: { time: number; base: THREE.Vector3; tip: THREE.Vector3 }[] = [];
  private stride = 0;
  private lastDamage = -Infinity;

  constructor(color: string) {
    this.body = new ClayBody(color);
    this.root.add(this.figure, ...this.hands, this.facing);
    this.figure.add(this.body, this.head);
    const shadow = this.shadow;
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

  equip(gear: string[], faction?: Faction) {
    const key = gear.join(",");
    if (key === this.equipped && faction === this.faction) return;
    this.equipped = key;
    this.faction = faction;
    const indices = handSlots(gear);
    this.hands.forEach((slot, index) => {
      for (const mesh of [...slot.children]) disposeMeshes(mesh);
      const item = gear[indices[index]];
      slot.userData.item = item;
      this.raised[index] = 0;
      if (isItem(item)) slot.add(gearMesh(item, faction));
    });
  }

  hurt(now: number) {
    this.lastDamage = now;
  }

  pose(x: number, y: number, aim: number, attack: string, tick: number, now: number, attackHand = 0, cover = -1) {
    const dx = x - this.root.position.x;
    const dy = y - this.root.position.z;
    const distance = Math.hypot(dx, dy);
    this.root.position.set(x, 0, y);
    this.root.rotation.y = -aim;
    const elapsed = Math.max(1, now - this.lastFrame);
    this.lastFrame = now;
    const response = 1 - Math.exp(-elapsed / 85);
    if (distance < 30 && elapsed < 150) {
      this.walkVelocity.x += (dx / elapsed - this.walkVelocity.x) * response;
      this.walkVelocity.y += (dy / elapsed - this.walkVelocity.y) * response;
    } else {
      this.walkVelocity.set(0, 0);
    }
    if (this.walkVelocity.lengthSq() < 0.000004) this.walkVelocity.set(0, 0);
    const speed = this.walkVelocity.length();
    this.stride = (this.stride + speed * elapsed * 0.083) % (2 * Math.PI);
    const cos = Math.cos(aim), sin = Math.sin(aim);
    const forward = this.walkVelocity.x * cos + this.walkVelocity.y * sin;
    const sideways = this.walkVelocity.y * cos - this.walkVelocity.x * sin;
    const stride = Math.sin(this.stride);
    const lift = Math.cos(this.stride) * Math.min(1, speed * 9);
    const hand = swordPose(attack, tick, attackHand);
    const twist = ((attackHand === 1 ? -0.45 : 0.45) - hand.angle) * 0.52;
    this.head.rotation.y = twist * 0.45;
    this.hands.forEach((slot, index) => {
      const side = index === 0 ? 1 : -1;
      const pose = index === attackHand ? hand : swordPose("", 0, index);
      if (slot.userData.item === "shield") {
        const target = cover === index ? 1 : 0;
        this.raised[index] += (target - this.raised[index]) * (1 - Math.exp(-elapsed / 55));
        const raised = this.raised[index];
        slot.position.set(3 + 9 * raised, 12 + 5 * raised, side * (10 - 9 * raised));
        slot.rotation.set(-0.78 + 0.48 * raised, Math.PI / 2 - side * 0.9 * (1 - raised), 0, "YXZ");
      } else {
        slot.position.set(pose.forward, pose.height, pose.sideways);
        slot.rotation.set(0, -pose.angle, pose.pitch, "YXZ");
      }
    });
    const left = this.hands[1];
    this.body.pose(stride * forward * 34, stride * sideways * 10, lift, twist, this.hands[0].position,
      left.children.length ? left.position : undefined);
    this.body.material.emissive.setHex(now - this.lastDamage < 170 ? 0xff4720 : 0);
    this.updateTrail(attack, tick, now, this.hands[attackHand]);
  }

  fall(x: number, y: number, aim: number, elapsedMs: number) {
    this.root.position.set(x, 0, y);
    this.root.rotation.y = -aim;
    this.trail.visible = false;
    this.facing.visible = false;

    // Pivot around the hips so the body settles across the server's death position.
    const progress = THREE.MathUtils.clamp(elapsedMs / 490, 0, 1);
    const angle = Math.PI / 2 * progress ** 1.7;
    const settle = THREE.MathUtils.smoothstep(elapsedMs, 490, 660);
    const lift = Math.sin(angle);
    this.figure.rotation.z = angle;
    this.figure.position.set(12 * lift, (6.3 - 1.9 * settle) * lift, 0);
    this.head.position.x = 2 * settle;
    this.head.rotation.y = 0.22 * lift;
    this.body.pose(0, 0, 0, 0, new THREE.Vector3(0, 11, 10));
    this.body.material.emissive.setHex(elapsedMs < 140 ? 0xff4720 : 0);
    this.shadow.scale.x = 1 + 0.85 * lift;
    this.shadow.position.x = -4 * lift;

  }

  private updateTrail(attack: string, tick: number, now: number, weapon: THREE.Group) {
    const samples = this.samples;
    while (samples.length && now - samples[samples.length - 1].time > 145) samples.pop();
    if (attack && tick > windupTicks && tick <= strikeEnd) {
      weapon.updateWorldMatrix(true, false);
      const at = (d: number, side = 0) => new THREE.Vector3(d, 0, side).applyMatrix4(weapon.matrixWorld);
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

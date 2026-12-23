import * as THREE from "three";
import type { ArenaHit } from "../../shared/src/arena";

const dropCount = 20;
const sprayDuration = 0.45;
const numberDuration = 0.8;

export class ArenaHitEffects {
  private readonly pending: ArenaHit[] = [];
  private readonly bursts: {
    hit: ArenaHit;
    start: number;
    spray: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
    velocities: THREE.Vector3[];
    label?: HTMLElement;
  }[] = [];
  private readonly projected = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private parent: HTMLElement, private sessionId: string) {}

  queue(hit: ArenaHit) {
    this.pending.push(hit);
  }

  draw(now: number, tick: number, camera: THREE.Camera) {
    while (this.pending.length && this.pending[0].simulationTick <= tick) {
      this.spray(this.pending.shift()!, now);
    }
    for (let index = this.bursts.length - 1; index >= 0; index--) {
      const burst = this.bursts[index];
      const { hit, spray, velocities, label } = burst;
      const seconds = (now - burst.start) / 1000;
      if (seconds >= (label ? numberDuration : sprayDuration)) {
        this.remove(index);
        continue;
      }
      spray.visible = seconds < sprayDuration;
      if (spray.visible) {
        const positions = spray.geometry.attributes.position;
        const travel = seconds * (1 - seconds * 0.75);
        velocities.forEach((velocity, i) => positions.setXYZ(i,
          velocity.x * travel,
          Math.max(0.4, 19 + velocity.y * seconds - 160 * seconds ** 2),
          velocity.z * travel,
        ));
        positions.needsUpdate = true;
        spray.material.opacity = Math.min(1, (1 - seconds / sprayDuration) * 1.8);
      }
      if (label) {
        const point = this.projected.set(hit.x, 48 + 38 * seconds, hit.y).project(camera);
        label.style.left = `${(point.x + 1) * 50}%`;
        label.style.top = `${(1 - point.y) * 50}%`;
        label.style.opacity = String(Math.min(1, (1 - seconds / numberDuration) * 3));
      }
    }
  }

  private spray(hit: ArenaHit, now: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(dropCount * 3), 3));
    const colors: number[] = [];
    const velocities = Array.from({ length: dropCount }, (_, index) => {
      const angle = hit.direction + (Math.random() - 0.5) * 1.25;
      const speed = 45 + Math.random() * 105;
      const color = new THREE.Color(index % 3 === 0 ? "#f03b30" : "#a21824");
      colors.push(color.r, color.g, color.b);
      return new THREE.Vector3(Math.cos(angle) * speed, 12 + Math.random() * 58, Math.sin(angle) * speed);
    });
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    const spray = new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 4, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
    }));
    spray.frustumCulled = false;
    spray.position.set(hit.x, 0, hit.y);
    this.scene.add(spray);
    let label: HTMLElement | undefined;
    if (hit.attackerId === this.sessionId && hit.damage > 0) {
      label = document.createElement("span");
      label.className = "battle-damage-number";
      label.textContent = `−${hit.damage}`;
      this.parent.append(label);
    }
    this.bursts.push({ hit, start: now, spray, velocities, label });
  }

  private remove(index: number) {
    const { spray, label } = this.bursts[index];
    spray.removeFromParent();
    spray.geometry.dispose();
    spray.material.dispose();
    label?.remove();
    this.bursts.splice(index, 1);
  }

  dispose() {
    while (this.bursts.length) this.remove(this.bursts.length - 1);
    this.pending.length = 0;
  }
}

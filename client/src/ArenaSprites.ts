import Phaser from "phaser";
import { arenaGunPivot, type ArenaPoint } from "../../shared/src/arena";
import { arenaMaxDimension } from "../../shared/src/province-arena";
import soldierUrl from "./assets/battle/soldier.png";
import rifleUrl from "./assets/battle/ak47.png";
import bulletUrl from "./assets/battle/bullet.png";

const rifleGripX = 14;
const rifleScale = 0.74;
const rifleMuzzleOffset = (32 - rifleGripX) * rifleScale + 1;

export const arenaSpriteDepth = (y: number) => 1 + y / arenaMaxDimension;

type Soldier = {
  group: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Image;
  rifle: Phaser.GameObjects.Image;
  flash: Phaser.GameObjects.Image;
  x: number;
  y: number;
  stride: number;
  fireAt: number;
  shots: number;
  life: number;
};

export class ArenaSprites {
  private readonly soldiers = new Map<string, Soldier>();
  private readonly items = new Map<string, Phaser.GameObjects.Image>();
  private readonly bullets = new Map<string, Phaser.GameObjects.Image>();
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  static preload(scene: Phaser.Scene) {
    scene.load.image("battle-soldier", soldierUrl);
    scene.load.image("battle-rifle", rifleUrl);
    scene.load.image("battle-bullet", bulletUrl);
  }

  constructor(private readonly scene: Phaser.Scene) {
    for (const texture of ["battle-soldier", "battle-rifle", "battle-bullet"]) {
      scene.textures.get(texture).setFilter(Phaser.Textures.FilterMode.NEAREST);
    }
  }

  createSlotWeapon() {
    return this.scene.add.image(0, 0, "battle-rifle").setOrigin(0.5, 17 / 32)
      .setScale(1.35).setScrollFactor(0).setDepth(4);
  }

  renderSoldier(id: string, position: ArenaPoint, aim: number, equipped: boolean, reloading: boolean, life: number, shots: number,
    now: number, localFireAt?: number) {
    const { x, y } = position;
    let art = this.soldiers.get(id);
    if (!art) {
      const body = this.scene.add.image(0, 0, "battle-soldier").setOrigin(0.5, 0.8);
      const rifle = this.scene.add.image(0, 0, "battle-rifle").setOrigin(rifleGripX / 32, 16 / 32);
      const flash = this.scene.add.image(0, 0, "battle-bullet").setOrigin(0.38, 0.5);
      art = {
        group: this.scene.add.container(x, y, [body, rifle, flash]),
        body, rifle, flash,
        x, y, stride: 0, fireAt: -Infinity, shots, life,
      };
      this.soldiers.set(id, art);
    }

    const travel = art.life === life ? Math.hypot(x - art.x, y - art.y) : 0;
    const moving = travel > 0.035 && travel < 20;
    if (art.life !== life) {
      art.stride = 0;
      art.fireAt = -Infinity;
    } else if (shots !== art.shots) {
      art.fireAt = now;
    }
    Object.assign(art, { x, y, shots, life });
    if (moving) art.stride += travel * (0.29 * 0.8);

    const phase = this.reducedMotion.matches ? 0 : moving ? Math.sin(art.stride) : 0;
    const elapsed = now - (localFireAt ?? art.fireAt);
    const kick = this.reducedMotion.matches ? 0 : Math.max(0, 1 - elapsed / 95) * 3.6;
    const dx = Math.cos(aim), dy = Math.sin(aim);
    const bob = -Math.abs(phase) * 2.5;
    art.group.setVisible(true).setPosition(x, y).setDepth(arenaSpriteDepth(y));
    art.body.setPosition(-dx * kick * 0.4, bob)
      .setFlipX(dx < 0).setRotation(phase * 0.12).setScale(1 + Math.abs(phase) * 0.035, 1 - Math.abs(phase) * 0.07);
    const pivot = arenaGunPivot(position, aim);
    const rifleX = pivot.x - x - dx * kick, rifleY = pivot.y - y + bob - dy * kick;
    const flashing = equipped && elapsed < 54;
    const lowered = equipped && reloading && !flashing;
    const rifleAim = aim + (lowered ? (dx < 0 ? -0.35 : 0.35) : 0);
    art.rifle.setVisible(equipped).setPosition(rifleX, rifleY + (lowered ? 2 : 0))
      .setRotation(rifleAim).setFlipY(dx < 0).setScale(rifleScale);
    art.flash.setVisible(flashing);
    if (flashing) {
      const size = 0.9 + Math.max(0, 1 - elapsed / 54) * 0.7;
      art.flash.setPosition(rifleX + dx * rifleMuzzleOffset, rifleY + dy * rifleMuzzleOffset).setRotation(aim).setScale(size);
    }
  }

  hideSoldier(id: string) {
    const art = this.soldiers.get(id);
    art?.group.setVisible(false);
  }

  removeSoldier(id: string) {
    const art = this.soldiers.get(id);
    art?.group.destroy();
    this.soldiers.delete(id);
  }

  renderItem(id: string, { x, y }: ArenaPoint) {
    if (!this.items.has(id)) {
      this.items.set(id, this.scene.add.image(x, y, "battle-rifle").setOrigin(0.5, 17 / 32).setScale(0.76).setDepth(arenaSpriteDepth(y)));
    }
  }

  renderBullet(id: string, x: number, y: number, aim: number) {
    let bullet = this.bullets.get(id);
    if (!bullet) {
      bullet = this.scene.add.image(x, y, "battle-bullet").setScale(1.28, 1.12);
      this.bullets.set(id, bullet);
    }
    bullet.setPosition(x, y).setRotation(aim).setDepth(arenaSpriteDepth(y));
  }

  cleanUp(items: ReadonlySet<string>, bullets: ReadonlySet<string>) {
    for (const [id, sprite] of this.items) {
      if (items.has(id)) continue;
      sprite.destroy();
      this.items.delete(id);
    }
    for (const [id, sprite] of this.bullets) {
      if (bullets.has(id)) continue;
      sprite.destroy();
      this.bullets.delete(id);
    }
  }
}

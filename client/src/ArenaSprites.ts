import Phaser from "phaser";
import type { ArenaPoint } from "../../shared/src/arena";
import soldierUrl from "./assets/battle/soldier.png";
import rifleUrl from "./assets/battle/ak47.png";
import bulletUrl from "./assets/battle/bullet.png";

type Soldier = {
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

  renderSoldier(id: string, position: ArenaPoint, aim: number, equipped: boolean, life: number, shots: number,
    now: number, localFireAt?: number) {
    const { x, y } = position;
    let art = this.soldiers.get(id);
    if (!art) {
      art = {
        body: this.scene.add.image(x, y, "battle-soldier").setOrigin(0.5, 0.8).setDepth(0.55),
        rifle: this.scene.add.image(x, y, "battle-rifle").setOrigin(0.26, 16 / 32).setDepth(0.6),
        flash: this.scene.add.image(x, y, "battle-bullet").setOrigin(0.38, 0.5).setDepth(0.65),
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
    if (moving) art.stride += travel * 0.29;

    const phase = this.reducedMotion.matches ? 0 : moving ? Math.sin(art.stride) : 0;
    const elapsed = now - (localFireAt ?? art.fireAt);
    const kick = this.reducedMotion.matches ? 0 : Math.max(0, 1 - elapsed / 95) * 3.6;
    const dx = Math.cos(aim), dy = Math.sin(aim);
    const bob = -Math.abs(phase) * 2.5;
    art.body.setVisible(true).setPosition(x - dx * kick * 0.4, y + bob)
      .setFlipX(dx < 0).setRotation(phase * 0.12).setScale(1 + Math.abs(phase) * 0.035, 1 - Math.abs(phase) * 0.07);
    const rifleX = x + dx * (5 - kick), rifleY = y - 2 + bob + dy * (5 - kick);
    art.rifle.setVisible(equipped).setPosition(rifleX, rifleY).setRotation(aim).setFlipY(dx < 0).setScale(0.74);
    const flashing = equipped && elapsed < 54;
    art.flash.setVisible(flashing);
    if (flashing) {
      const size = 0.9 + Math.max(0, 1 - elapsed / 54) * 0.7;
      art.flash.setPosition(rifleX + dx * 19, rifleY + dy * 19).setRotation(aim).setScale(size);
    }
  }

  hideSoldier(id: string) {
    const art = this.soldiers.get(id);
    if (art) for (const sprite of [art.body, art.rifle, art.flash]) sprite.setVisible(false);
  }

  removeSoldier(id: string) {
    const art = this.soldiers.get(id);
    if (art) for (const sprite of [art.body, art.rifle, art.flash]) sprite.destroy();
    this.soldiers.delete(id);
  }

  renderItem(id: string, { x, y }: ArenaPoint) {
    if (!this.items.has(id)) {
      this.items.set(id, this.scene.add.image(x, y, "battle-rifle").setOrigin(0.5, 17 / 32).setScale(0.76).setDepth(0.25));
    }
  }

  renderBullet(id: string, x: number, y: number, aim: number) {
    let bullet = this.bullets.get(id);
    if (!bullet) {
      bullet = this.scene.add.image(x, y, "battle-bullet").setDepth(0.45).setScale(0.92, 0.57);
      this.bullets.set(id, bullet);
    }
    bullet.setPosition(x, y).setRotation(aim);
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

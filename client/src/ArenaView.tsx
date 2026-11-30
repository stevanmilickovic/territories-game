import { Callbacks, Predict, type Room } from "@colyseus/sdk";
import Phaser from "phaser";
import { useEffect, useRef } from "react";
import { ArenaInput, type ArenaState } from "../../shared/src/arena-schema";
import {
  arenaCaptureRadius, arenaCaptureTicks, arenaMaxHealth, arenaPickupRadius,
  arenaAimFromMount, arenaFiringAngle, arenaProjectilePath, arenaWeapon, stepArenaMovement,
  type ArenaPoint, type ArenaShot,
} from "../../shared/src/arena";
import { factionFlag, type Faction } from "../../shared/src/factions.ts";
import { getProvinceArena } from "../../shared/src/province-arena";
import grassUrl from "./assets/battle/grass.png";
import treeUrl from "./assets/battle/tree.png";
import { ArenaSprites, arenaSpriteDepth } from "./ArenaSprites";
import { ArenaProjectileVisuals } from "./ArenaProjectileVisuals";

const viewportSize = 480;
const weaponSlot = new Phaser.Geom.Rectangle(viewportSize / 2 - 36, viewportSize - 52, 72, 40);
const itemHitRadius = 10;
const healthBarWidth = 112;
const impactDuration = 340;
const playerInterpolation = {
  x: "lerp",
  y: "lerp",
  aim: { mode: "lerp", angle: true },
} as const;

export default function ArenaView({ room, factions, provinceId }: {
  room: Room<unknown, ArenaState>;
  factions: readonly Faction[];
  provinceId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const currentFactions = useRef(factions);

  useEffect(() => {
    currentFactions.current = factions;
  }, [factions]);

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const layout = getProvinceArena(provinceId);
    const { width, height, capturePoint } = layout;
    const predict = Predict.get(room, { mode: "lerp", delay: 100 });
    const input = room.input({ type: ArenaInput });
    const backingSize = () => Math.max(1, Math.round(parent.getBoundingClientRect().width * window.devicePixelRatio));
    let renderPixels = backingSize();
    let renderScale = renderPixels / viewportSize;
    let audio: AudioContext | undefined;

    class ArenaScene extends Phaser.Scene {
      private markers!: Phaser.GameObjects.Graphics;
      private impactGraphics!: Phaser.GameObjects.Graphics;
      private sprites!: ArenaSprites;
      private slotLabel!: Phaser.GameObjects.Text;
      private slotWeapon!: Phaser.GameObjects.Image;
      private reloadBar!: Phaser.GameObjects.Rectangle;
      private itemPress = false;
      private draggingWeaponLife?: number;
      private hud!: Phaser.GameObjects.Text;
      private healthLabel!: Phaser.GameObjects.Text;
      private healthBar!: Phaser.GameObjects.Rectangle;
      private ownerLabel!: Phaser.GameObjects.Text;
      private captureLabel!: Phaser.GameObjects.Text;
      private captureBar!: Phaser.GameObjects.Rectangle;
      private captureBanner!: Phaser.GameObjects.Graphics;
      private bannerOwner: Faction | undefined | null = null;
      private keys?: Record<"up" | "down" | "left" | "right", Phaser.Input.Keyboard.Key>;
      private trackingPlayers = false;
      private resetLocalPrediction?: () => void;
      private readShotPose?: () => ArenaPoint & { aim: number };
      private readonly playerLives = new WeakMap<object, number>();
      private readonly nameLabels = new Map<string, Phaser.GameObjects.Text>();
      private firePressed = false;
      private reloadPressed = false;
      private pendingReload?: number;
      private shotCooldown = 0;
      private hitUntil = 0;
      private lastLocalFire = -Infinity;
      private impacts: { point: ArenaPoint; aim: number; at: number; hit: boolean }[] = [];
      private readonly pendingRounds = new Set<number>();
      private readonly projectiles = new ArenaProjectileVisuals();

      preload() {
        this.load.image("battle-grass", grassUrl);
        this.load.image("battle-tree", treeUrl);
        ArenaSprites.preload(this);
      }

      create() {
        const camera = this.cameras.main.setOrigin(0, 0).setZoom(renderScale);
        const context = this.game.canvas.getContext("2d");
        if (!context) throw new Error("Could not access the arena canvas.");
        const boundary = new Path2D();
        for (const ring of layout.rings) {
          boundary.moveTo(ring[0].x, ring[0].y);
          for (const point of ring.slice(1)) boundary.lineTo(point.x, point.y);
          boundary.closePath();
        }
        // Repeat the single tile in world coordinates so the pattern stays fixed as the camera moves.
        const tile = this.textures.get("battle-grass").getSourceImage();
        const grass = tile instanceof HTMLImageElement || tile instanceof HTMLCanvasElement
          ? context.createPattern(tile, "repeat") : null;
        camera.on(Phaser.Cameras.Scene2D.Events.PRE_RENDER, () => {
          context.save();
          context.setTransform(renderScale, 0, 0, renderScale, -camera.scrollX * renderScale, -camera.scrollY * renderScale);
          context.imageSmoothingEnabled = false;
          context.fillStyle = grass ?? "#263c34";
          context.fill(boundary, "evenodd");
          context.strokeStyle = "#77988b";
          context.lineWidth = 2;
          context.stroke(boundary);
          context.restore();
        });

        const floor = this.add.graphics();
        floor.lineStyle(4, 0x172627).strokeCircle(capturePoint.x, capturePoint.y, arenaCaptureRadius);
        floor.lineStyle(2, 0xaabc95).strokeCircle(capturePoint.x, capturePoint.y, arenaCaptureRadius);
        this.markers = this.add.graphics();
        this.impactGraphics = this.add.graphics().setDepth(2.15);
        this.captureBanner = this.add.graphics().setDepth(arenaSpriteDepth(capturePoint.y));
        this.sprites = new ArenaSprites(this);
        this.slotWeapon = this.sprites.createSlotWeapon();
        this.textures.get("battle-tree").setFilter(Phaser.Textures.FilterMode.NEAREST);
        for (const tree of layout.trees) {
          floor.fillStyle(0x172627, 0.38).fillEllipse(tree.x + 2, tree.y + 3, 34, 12);
          this.add.image(tree.x, tree.y, "battle-tree").setOrigin(14 / 32, 27 / 32).setScale(2).setDepth(arenaSpriteDepth(tree.y));
        }
        const hudStyle = {
          fontFamily: "sans-serif", fontSize: "15px", color: "#e8eddf", resolution: renderScale,
          stroke: "#172627", strokeThickness: 3,
        };
        this.healthLabel = this.add.text(12, 10, `Health ${arenaMaxHealth}/${arenaMaxHealth}`, hudStyle).setScrollFactor(0).setDepth(3);
        this.add.rectangle(12, 30, healthBarWidth, 8, 0x172627).setOrigin(0, 0).setScrollFactor(0).setDepth(3);
        this.healthBar = this.add.rectangle(13, 31, healthBarWidth - 2, 6, 0xb8cd9d).setOrigin(0, 0).setScrollFactor(0).setDepth(3);
        this.hud = this.add.text(12, 43, "", hudStyle).setScrollFactor(0).setDepth(3);
        this.ownerLabel = this.add.text(viewportSize - 12, 12, "", hudStyle).setOrigin(1, 0).setScrollFactor(0).setDepth(3);
        this.captureLabel = this.add.text(viewportSize - 12, 32, "", hudStyle).setOrigin(1, 0).setScrollFactor(0).setDepth(3);
        this.add.rectangle(viewportSize - 172, 52, 160, 6, 0x41584d).setOrigin(0, 0).setScrollFactor(0).setDepth(3);
        this.captureBar = this.add.rectangle(viewportSize - 172, 52, 160, 6, 0xaabc95).setOrigin(0, 0).setScrollFactor(0).setDepth(3);
        this.add.rectangle(weaponSlot.centerX, weaponSlot.centerY, weaponSlot.width, weaponSlot.height, 0x172627)
          .setStrokeStyle(1, 0xaabc95).setScrollFactor(0).setDepth(3);
        this.slotLabel = this.add.text(weaponSlot.centerX, weaponSlot.centerY, "Empty", { ...hudStyle, fontSize: "11px" })
          .setOrigin(0.5).setScrollFactor(0).setDepth(4);
        this.reloadBar = this.add.rectangle(weaponSlot.x + 3, weaponSlot.bottom - 3, weaponSlot.width - 6, 2, 0xf4ce79)
          .setOrigin(0, 0).setScrollFactor(0).setDepth(4).setVisible(false);

        const resizeScene = () => {
          camera.setZoom(renderScale);
          for (const text of [this.hud, this.healthLabel, this.ownerLabel, this.captureLabel, this.slotLabel, ...this.nameLabels.values()]) {
            text.setResolution(renderScale);
          }
        };
        this.scale.on(Phaser.Scale.Events.RESIZE, resizeScene);
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, resizeScene));

        const releaseItem = (pointer: Phaser.Input.Pointer) => {
          if (pointer.button !== 0) return;
          const life = this.draggingWeaponLife;
          this.draggingWeaponLife = undefined;
          this.itemPress = false;
          if (life !== undefined && !weaponSlot.contains(pointer.x / renderScale, pointer.y / renderScale)) {
            room.send("dropWeapon", life);
          }
        };
        this.input.on("pointerup", releaseItem);
        this.input.on("pointerupoutside", releaseItem);
        this.input.on("gameout", () => { this.game.canvas.style.cursor = ""; });
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.game.canvas.style.cursor = ""; });

        const canvas = this.game.canvas;
        const preventContextMenu = (event: MouseEvent) => event.preventDefault();
        canvas.addEventListener("contextmenu", preventContextMenu);
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => canvas.removeEventListener("contextmenu", preventContextMenu));
        this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
          if (pointer.button !== 0 || !pointer.leftButtonDown()) return;
          const player = room.state?.players.get(room.sessionId);
          if (weaponSlot.contains(pointer.x / renderScale, pointer.y / renderScale)) {
            this.itemPress = true;
            if (player?.health && player.equippedWeaponId === arenaWeapon.id) {
              this.draggingWeaponLife = player.life;
            }
            return;
          }
          const itemId = this.hoveredItem(pointer);
          if (player && !player.equippedWeaponId && itemId !== undefined) {
            this.itemPress = true;
            room.send("pickUpWeapon", { itemId, life: player.life });
            return;
          }
          this.firePressed = true;
          if (typeof AudioContext !== "undefined") {
            audio ??= new AudioContext();
            void audio.resume().catch(() => {});
          }
        });
        const stopShots = room.onMessage<ArenaShot>("arenaShot", (shot) => {
          this.projectiles.finish(shot.projectileId, performance.now());
          this.impacts.push({ point: shot.to, aim: Math.atan2(shot.to.y - shot.from.y, shot.to.x - shot.from.x),
            at: performance.now(), hit: shot.hit });
          if (shot.shooterId === room.sessionId && shot.hit) {
            this.hitUntil = performance.now() + 180;
          }
        });
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, stopShots);
        const keyboard = this.input.keyboard;
        if (keyboard) {
          this.keys = {
            up: keyboard.addKey("W"),
            down: keyboard.addKey("S"),
            left: keyboard.addKey("A"),
            right: keyboard.addKey("D"),
          };
          const pickUpNearest = (event: KeyboardEvent) => {
            if (event.target instanceof HTMLElement && event.target.closest("button, input, textarea, select, a, [contenteditable]")) return;
            event.preventDefault();
            if (event.repeat) return;
            const player = room.state?.players.get(room.sessionId);
            if (player?.health) room.send("pickUpNearestWeapon", player.life);
          };
          keyboard.on("keydown-SPACE", pickUpNearest);
          const reload = (event: KeyboardEvent) => {
            if (!event.repeat) this.reloadPressed = true;
          };
          keyboard.on("keydown-R", reload);
          this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
            keyboard.off("keydown-SPACE", pickUpNearest);
            keyboard.off("keydown-R", reload);
          });
        }
      }

      private renderImpacts(now: number) {
        const sparks = this.impactGraphics;
        sparks.clear();
        this.impacts = this.impacts.filter(({ at }) => now - at < impactDuration);
        for (const { point: { x, y }, aim, at, hit } of this.impacts) {
          const progress = (now - at) / impactDuration;
          const fade = 1 - progress;
          const travel = 1 - fade ** 2;
          const size = hit ? 36 : 25;
          const highlight = hit ? 0xffd2a0 : 0xffedb2;
          const accent = hit ? 0xe44729 : 0xf59738;
          if (progress < 0.3) {
            const core = 3 + progress * 16;
            sparks.fillStyle(accent, 1 - progress / 0.3).fillRect(x - core, y - core / 3, core * 2, core * 2 / 3);
            sparks.fillRect(x - core / 3, y - core, core * 2 / 3, core * 2);
            sparks.fillStyle(0xfff7db, fade).fillRect(x - 2, y - 2, 4, 4);
            sparks.lineStyle(2, highlight, fade * 0.8).strokeCircle(x, y, 4 + travel * size * 0.55);
          }
          const count = hit ? 12 : 9;
          const spread = hit ? Math.PI * 2 : Math.PI * 1.25;
          for (let index = 0; index < count; index++) {
            const angle = aim + Math.PI - spread / 2 + index * spread / count;
            const reach = size * travel * (0.6 + (index % 3) * 0.2);
            const px = Math.round(x + Math.cos(angle) * reach);
            const py = Math.round(y + Math.sin(angle) * reach + progress * progress * 8);
            const pixel = index % 3 === 0 ? 4 : 2;
            sparks.fillStyle(index % 2 === 0 ? highlight : accent, fade).fillRect(px, py, pixel, pixel);
          }
        }
      }

      private hoveredItem(pointer: Phaser.Input.Pointer) {
        const player = room.state?.players.get(room.sessionId);
        const pointerX = pointer.x / renderScale, pointerY = pointer.y / renderScale;
        if (!player?.health || weaponSlot.contains(pointerX, pointerY)) return;
        const { scrollX, scrollY } = this.cameras.main;
        const playerX = predict.value(player, "x");
        const playerY = predict.value(player, "y");
        let closest = itemHitRadius;
        let hoveredId: string | undefined;
        for (const [id, item] of room.state.groundItems) {
          if (Math.hypot(item.x - playerX, item.y - playerY) > arenaPickupRadius) continue;
          const distance = Math.hypot(item.x - pointerX - scrollX, item.y - pointerY - scrollY);
          if (distance > closest) continue;
          closest = distance;
          hoveredId = id;
        }
        return hoveredId;
      }

      private renderName(sessionId: string, displayName: string, x: number, y: number, placed: Phaser.GameObjects.Text[]) {
        let label = this.nameLabels.get(sessionId);
        if (!label) {
          label = this.add.text(0, 0, displayName, {
            fontFamily: "sans-serif",
            fontSize: "12px",
            color: "#e8eddf",
            stroke: "#172627",
            strokeThickness: 3,
            resolution: renderScale,
          }).setOrigin(0.5, 1).setDepth(2.5);
          this.nameLabels.set(sessionId, label);
        }
        const { scrollX, scrollY } = this.cameras.main;
        const inView = x >= scrollX && x <= scrollX + viewportSize && y >= scrollY && y <= scrollY + viewportSize;
        const halfWidth = label.width / 2;
        const labelX = Phaser.Math.Clamp(x, scrollX + halfWidth, scrollX + viewportSize - halfWidth);
        const top = scrollY + label.height;
        let labelY = Math.max(top, y - 27);
        if (inView) {
          const overlapping = placed.filter(other => Math.abs(other.x - labelX) < (other.width + label.width) / 2 + 2);
          const overlap = () => overlapping.find(other => labelY > other.y - other.height - 2 && labelY < other.y + label.height + 2);
          let other = overlap();
          while (other && other.y - other.height - 2 >= top) {
            labelY = other.y - other.height - 2;
            other = overlap();
          }
          if (other) {
            labelY = Math.max(top, y - 27);
            while ((other = overlap())) labelY = other.y + label.height + 2;
          }
          placed.push(label);
        }
        label.setPosition(labelX, labelY).setVisible(inView);
      }

      private renderCapture() {
        const { captureFactionId, captureTicks, captureContested, ownerFactionId } = room.state;
        const faction = currentFactions.current.find(({ id }) => id === captureFactionId);
        const owner = currentFactions.current.find(({ id }) => id === ownerFactionId);
        this.ownerLabel.setText(owner ? `Owned by ${owner.name}` : ownerFactionId ? "Owned territory" : "Unclaimed territory");
        this.captureLabel.setText(captureContested
          ? "Capture paused · Center contested"
          : captureFactionId ? `${faction?.name ?? "A faction"} is capturing` : "Capture point");
        this.captureBar.setScale(captureTicks / arenaCaptureTicks, 1);
        this.captureBar.setFillStyle(faction ? Phaser.Display.Color.HexStringToColor(faction.color).color : 0xaabc95);
        if (this.bannerOwner !== owner) {
          this.bannerOwner = owner;
          const { x, y } = capturePoint;
          const poleHeight = 52;
          const top = y - poleHeight;
          const pixel = 3;
          const flag = factionFlag(owner);
          const gridSize = Math.sqrt(flag.length);
          const size = gridSize * pixel;
          const banner = this.captureBanner;
          banner.clear();
          banner.fillStyle(0x172627, 0.65).fillEllipse(x, y, 14, 6);
          banner.fillStyle(0x172627).fillRect(x - 2, top - 4, 4, poleHeight + 4);
          banner.fillStyle(0xd7c4a0).fillRect(x - 1, top - 3, 2, poleHeight + 3);
          banner.fillStyle(0x172627).fillRect(x + 1, top - 1, size + 2, size + 2);
          flag.forEach((color, index) => {
            banner.fillStyle(Phaser.Display.Color.HexStringToColor(color).color)
              .fillRect(x + 2 + index % gridSize * pixel, top + Math.floor(index / gridSize) * pixel, pixel, pixel);
          });
        }
      }

      update(_time: number, delta: number) {
        const players = room.state?.players;
        const localPlayer = players?.get(room.sessionId);
        if (!players || !localPlayer) return;
        this.renderCapture();
        if (!this.trackingPlayers) {
          predict.attachAll("players", playerInterpolation);
          const stopRemovingNames = Callbacks.get(room).onRemove("players", (_player, sessionId) => {
            this.nameLabels.get(sessionId)?.destroy();
            this.nameLabels.delete(sessionId);
            this.sprites.removeSoldier(sessionId);
          });
          this.events.once(Phaser.Scenes.Events.SHUTDOWN, stopRemovingNames);
          const reconciler = predict.reconciler(localPlayer, {
            input,
            fields: ["x", "y", "aim"],
            smoothMs: 65,
            step: ({ dt }, player, command) => {
              if (localPlayer.health > 0 && command.life === localPlayer.life) {
                Object.assign(player, stepArenaMovement(player, command, dt, layout));
              }
            },
          });
          this.resetLocalPrediction = () => reconciler.reset();
          this.readShotPose = () => reconciler.state;
          this.trackingPlayers = true;
        }

        let snapCamera = !this.playerLives.has(localPlayer);
        for (const [sessionId, player] of players) {
          const previousLife = this.playerLives.get(player);
          if (previousLife === player.life) continue;
          this.playerLives.set(player, player.life);
          if (previousLife === undefined) continue;
          if (sessionId === room.sessionId) {
            this.resetLocalPrediction?.();
            snapCamera = true;
            this.firePressed = false;
            this.draggingWeaponLife = undefined;
            this.shotCooldown = 0;
            this.pendingRounds.clear();
            this.pendingReload = undefined;
            this.reloadPressed = false;
            this.hitUntil = 0;
            this.lastLocalFire = -Infinity;
          } else {
            predict.detach(player);
            predict.attach(player, playerInterpolation);
          }
        }

        const now = performance.now();
        const steps = predict.tick(now);
        const camera = this.cameras.main;
        const halfViewport = viewportSize / 2;
        const follow = snapCamera ? 1 : 1 - Math.exp(-delta / 90);
        const pointer = this.input.activePointer;
        // Convert backing pixels to the fixed logical viewport before adding current camera scroll.
        const pointerX = pointer.x / renderScale, pointerY = pointer.y / renderScale;
        const hasWeapon = localPlayer.equippedWeaponId === arenaWeapon.id;
        const aiming = hasWeapon && localPlayer.health > 0 && pointer.rightButtonDown();
        const playerX = predict.value(localPlayer, "x"), playerY = predict.value(localPlayer, "y");
        const centeredX = Phaser.Math.Clamp(playerX - halfViewport, 0, width - viewportSize);
        const centeredY = Phaser.Math.Clamp(playerY - halfViewport, 0, height - viewportSize);
        const lookX = pointerX + centeredX - playerX, lookY = pointerY + centeredY - playerY;
        const lookScale = aiming ? 60 / Math.max(halfViewport, Math.hypot(lookX, lookY)) : 0;
        const targetX = Phaser.Math.Clamp(centeredX + lookX * lookScale, 0, width - viewportSize);
        const targetY = Phaser.Math.Clamp(centeredY + lookY * lookScale, 0, height - viewportSize);
        camera.setScroll(
          Phaser.Math.Linear(camera.scrollX, targetX, follow),
          Phaser.Math.Linear(camera.scrollY, targetY, follow),
        );

        const aimX = Phaser.Math.Clamp(pointerX + camera.scrollX, 0, width);
        const aimY = Phaser.Math.Clamp(pointerY + camera.scrollY, 0, height);
        if (!hasWeapon || (this.pendingReload !== undefined && this.pendingReload <= input.lastProcessed)) {
          this.pendingReload = undefined;
        }
        for (const sequence of this.pendingRounds) {
          if (!hasWeapon || sequence <= input.lastProcessed) this.pendingRounds.delete(sequence);
        }
        let rounds = Math.max(0, localPlayer.magazineRounds - this.pendingRounds.size);
        let predictedShot = false;
        for (let step = 0; step < steps; step++) {
          input.data.moveX = Number(Boolean(this.keys?.right.isDown)) - Number(Boolean(this.keys?.left.isDown));
          input.data.moveY = Number(Boolean(this.keys?.down.isDown)) - Number(Boolean(this.keys?.up.isDown));
          input.data.aimX = aimX;
          input.data.aimY = aimY;
          input.data.life = localPlayer.life;
          input.data.aiming = aiming;
          const canShoot = hasWeapon && localPlayer.health > 0 && rounds > 0 && !localPlayer.reloadAt && this.pendingReload === undefined;
          input.data.reload = this.reloadPressed && canShoot && rounds < arenaWeapon.magazineSize;
          this.reloadPressed = false;
          this.shotCooldown = Math.max(0, this.shotCooldown - 1);
          input.data.fire = this.shotCooldown === 0 && canShoot && !input.data.reload && !this.itemPress
            && (this.firePressed || pointer.leftButtonDown());
          this.firePressed = false;
          const sequence = input.send();
          if (input.data.reload) this.pendingReload = sequence;
          if (input.data.fire) {
            this.pendingRounds.add(sequence);
            rounds--;
            this.shotCooldown = arenaWeapon.shotIntervalTicks;
            predictedShot = true;
            this.lastLocalFire = now;
            const pose = this.readShotPose?.() ?? localPlayer;
            const angle = arenaFiringAngle(pose.aim, aiming, sequence, localPlayer.life);
            const path = arenaProjectilePath(layout, pose, angle);
            this.projectiles.predict(`${room.sessionId}:${sequence}`, sequence, path, now);
          }
        }

        const localX = predict.value(localPlayer, "x");
        const localY = predict.value(localPlayer, "y");
        const localAim = arenaAimFromMount({ x: localX, y: localY }, { x: aimX, y: aimY }, predict.value(localPlayer, "aim"));

        if (predictedShot) {
          if (audio?.state === "running") {
            const pulse = audio.createOscillator();
            const volume = audio.createGain();
            pulse.type = "square";
            pulse.frequency.setValueAtTime(215, audio.currentTime);
            pulse.frequency.exponentialRampToValueAtTime(55, audio.currentTime + 0.055);
            volume.gain.setValueAtTime(0.045, audio.currentTime);
            volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.055);
            pulse.connect(volume).connect(audio.destination);
            pulse.start();
            pulse.stop(audio.currentTime + 0.055);
          }
        }

        this.healthLabel.setText(`Health ${localPlayer.health}/${arenaMaxHealth}`);
        this.healthBar.setScale(localPlayer.health / arenaMaxHealth, 1);
        const hitFeedback = now < this.hitUntil ? "Hit" : "";
        const secondsToRespawn = Math.ceil((localPlayer.respawnAt - room.clock.serverNow()) / 1000);
        this.hud.setText(localPlayer.health > 0
          ? hitFeedback
          : secondsToRespawn > 0 ? `Respawn in ${secondsToRespawn}s` : "Respawning…");
        this.markers.clear();
        const placedNames: Phaser.GameObjects.Text[] = [];
        for (const [sessionId, player] of players) {
          const x = predict.value(player, "x");
          const y = predict.value(player, "y");
          this.renderName(sessionId, player.displayName, x, y, placedNames);
          if (player.health === 0) {
            this.sprites.hideSoldier(sessionId);
            continue;
          }
          const aim = sessionId === room.sessionId ? localAim : predict.value(player, "aim");
          this.markers.fillStyle(0x172627, 0.48).fillEllipse(x, y + 6, 23, 10);
          this.sprites.renderSoldier(sessionId, { x, y }, aim, player.equippedWeaponId === arenaWeapon.id,
            player.reloadAt > 0 || (sessionId === room.sessionId && this.pendingReload !== undefined),
            player.life, player.shotsFired, now, sessionId === room.sessionId ? this.lastLocalFire : undefined);
        }

        const hoveredItemId = this.hoveredItem(pointer);
        const dragging = hasWeapon && this.draggingWeaponLife !== undefined;
        const reloading = hasWeapon && (rounds === 0 || localPlayer.reloadAt > 0 || this.pendingReload !== undefined);
        const reloadProgress = localPlayer.reloadAt
          ? Phaser.Math.Clamp(1 - (localPlayer.reloadAt - room.clock.serverNow()) / arenaWeapon.reloadMs, 0, 1) : 0;
        this.reloadBar.setVisible(reloading).setScale(reloadProgress, 1);
        this.slotLabel.setText(hasWeapon ? reloading ? "Reloading" : `${rounds} / ${arenaWeapon.magazineSize}` : "Empty")
          .setY(weaponSlot.centerY + (hasWeapon ? 11 : 0));
        this.slotWeapon.setVisible(hasWeapon).setPosition(
          dragging ? pointerX : weaponSlot.centerX,
          dragging ? pointerY : weaponSlot.centerY - 5,
        );
        this.game.canvas.style.cursor = dragging ? "grabbing"
          : hasWeapon && weaponSlot.contains(pointerX, pointerY) ? "grab"
            : !hasWeapon && hoveredItemId !== undefined ? "pointer" : "";
        const items = new Set<string>();
        for (const [id, item] of room.state.groundItems) {
          const { x, y } = item;
          items.add(id);
          this.sprites.renderItem(id, item);
          if (localPlayer.health > 0 && Math.hypot(x - localX, y - localY) <= arenaPickupRadius) {
            this.markers.lineStyle(1, 0xe8eddf, id === hoveredItemId ? 1 : 0.35).strokeRect(x - 10, y - 5, 20, 10);
          }
        }

        const bullets = new Set<string>();
        for (const { id, x, y, aim } of this.projectiles.update(room.state.projectiles, now, input.lastProcessed)) {
          bullets.add(id);
          this.sprites.renderBullet(id, x, y, aim);
        }
        this.sprites.cleanUp(items, bullets);

        this.renderImpacts(now);
      }
    }

    const game = new Phaser.Game({
      type: Phaser.CANVAS,
      parent,
      width: renderPixels,
      height: renderPixels,
      backgroundColor: "#163f49",
      scale: { mode: Phaser.Scale.NONE },
      audio: { noAudio: true },
      scene: ArenaScene,
    });
    const resize = () => {
      if (!game.isBooted) return;
      const next = backingSize();
      if (next === renderPixels) return;
      renderPixels = next;
      renderScale = next / viewportSize;
      game.scale.resize(next, next);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      predict.dispose();
      game.destroy(true);
      void audio?.close().catch(() => {});
    };
  }, [room, provinceId]);

  return (
    <div
      className="arena-canvas"
      ref={host}
      role="img"
      aria-label="Arena with a central capture point, player markers, and display names"
    />
  );
}

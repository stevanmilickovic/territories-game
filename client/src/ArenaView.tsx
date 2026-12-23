import { Predict, type Room } from "@colyseus/sdk";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ArenaInput, type ArenaState } from "../../shared/src/arena-schema";
import {
  arenaCaptureTicks, arenaMaxHealth, arenaPickupRadius, arenaAimFromMount, arenaFiringAngle,
  arenaProjectilePath, arenaWeapon, stepArenaMovement, type ArenaShot,
} from "../../shared/src/arena";
import type { Faction } from "../../shared/src/factions";
import { getProvinceArena } from "../../shared/src/province-arena";
import { battlefield } from "./Battlefield";
import { Soldier, disposeMeshes, part, sword, type SwordMotion } from "./Soldier";
import { ArenaProjectileVisuals } from "./ArenaProjectileVisuals";

type BattleRoom = Room<unknown, ArenaState>;

function readHud(room: BattleRoom) {
  const { players, captureFactionId, captureTicks, captureContested, ownerFactionId } = room.state;
  const player = players.get(room.sessionId);
  return {
    captureFactionId, captureTicks, captureContested, ownerFactionId,
    health: player?.health ?? arenaMaxHealth,
    seconds: player?.respawnAt ? Math.ceil((player.respawnAt - room.clock.serverNow()) / 1000) : 0,
    equipped: !!player?.equippedWeaponId,
    ammo: player?.reloadAt ? "Reloading" : player?.magazineRounds,
  };
}

export default function ArenaView({ room, factions, provinceId }: {
  room: BattleRoom;
  factions: readonly Faction[];
  provinceId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const currentFactions = useRef(factions);
  const [hud, setHud] = useState(() => readHud(room));
  const [failed, setFailed] = useState(false);
  const owner = factions.find(f => f.id === hud.ownerFactionId);
  const capturing = factions.find(f => f.id === hud.captureFactionId);

  useEffect(() => { currentFactions.current = factions; }, [factions]);

  useEffect(() => {
    const parent = host.current!;
    const layout = getProvinceArena(provinceId);
    let field;
    try {
      field = battlefield(parent, layout);
    } catch (error) {
      console.error(error);
      setFailed(true);
      return;
    }
    const { renderer, scene, camera, canvas, setOwner } = field;
    const predict = Predict.get(room, { mode: "lerp", delay: 100 });
    const input = room.input({ type: ArenaInput });
    const interpolation = { x: "lerp", y: "lerp", aim: { mode: "lerp", angle: true } } as const;
    const models = new Map<string, { soldier: Soldier; label: HTMLElement; life: number; shots: number }>();
    const projectiles = new ArenaProjectileVisuals();
    const items = new Map<string, THREE.Group>();
    const bullets = new Map<string, THREE.Mesh>();
    const impacts = new Map<THREE.Mesh, number>();
    const keys = new Set<string>();
    const pointer = new THREE.Vector2(0.5, 0);
    const ray = new THREE.Raycaster();
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    const target = new THREE.Vector3();
    const center = new THREE.Vector3();
    let resetPrediction: (() => void) | undefined;
    let fire = false, held = false, aiming = false, reload = false;
    let shotCooldown = 0;
    const pendingShots = new Set<number>();
    let pendingReload: number | undefined;
    let turn = 0, lastTurn = -Infinity;
    let motion: SwordMotion = "jab";
    let hovered: string | undefined;
    let audio: AudioContext | undefined;
    let hitUntil = 0;
    const events = new AbortController();
    const options = { signal: events.signal };
    const updateHud = () => {
      const next = readHud(room);
      setHud(previous => {
        for (const key of Object.keys(next) as (keyof typeof next)[]) {
          if (previous[key] !== next[key]) return next;
        }
        return previous;
      });
    };
    room.onStateChange(updateHud);
    const stopShots = room.onMessage<ArenaShot>("arenaShot", shot => {
      const now = performance.now();
      projectiles.finish(shot.projectileId, now);
      const spark = part(scene, new THREE.OctahedronGeometry(4), shot.hit ? "#ef4d28" : "#ffdc80", shot.to.x, 8, shot.to.y);
      impacts.set(spark, now);
      if (shot.hit && shot.shooterId === room.sessionId) hitUntil = now + 180;
    });

    function aimAt(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * 2 - 1;
      const y = 1 - (event.clientY - rect.top) / rect.height * 2;
      const rotation = pointer.y * x - pointer.x * y;
      if (Math.abs(rotation) > 0.002 && event.type === "pointermove") {
        turn = rotation;
        lastTurn = performance.now();
      }
      pointer.set(x, y);
      projectPointer();
    }
    function projectPointer() {
      ray.setFromCamera(pointer, camera);
      ray.ray.intersectPlane(ground, target);
      hovered = undefined;
      const player = room.state.players.get(room.sessionId);
      if (!player?.health || player.equippedWeaponId) return;
      let nearest = 13;
      for (const [id, item] of room.state.groundItems) {
        if (Math.hypot(item.x - player.x, item.y - player.y) > arenaPickupRadius) continue;
        const distance = Math.hypot(item.x - target.x, item.y - target.z);
        if (distance < nearest) {
          nearest = distance;
          hovered = id;
        }
      }
    }
    canvas.addEventListener("contextmenu", event => event.preventDefault(), options);
    canvas.addEventListener("pointermove", aimAt, options);
    canvas.addEventListener("pointerdown", event => {
      aimAt(event);
      if (event.button === 2) aiming = true;
      if (event.button !== 0) return;
      const player = room.state.players.get(room.sessionId);
      if (!player?.health) return;
      if (hovered) {
        room.send("pickUpWeapon", { itemId: hovered, life: player.life });
        return;
      }
      motion = performance.now() - lastTurn > 160 ? "jab" : turn > 0 ? "left" : "right";
      fire = held = true;
      if (typeof AudioContext !== "undefined") {
        audio ??= new AudioContext();
        void audio.resume().catch(() => {});
      }
    }, options);
    window.addEventListener("pointerup", event => {
      if (event.button === 0) held = false;
      if (event.button === 2) aiming = false;
    }, options);
    window.addEventListener("keydown", event => {
      keys.add(event.code);
      if (event.repeat) return;
      if (event.code === "KeyR") reload = true;
      if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        const player = room.state.players.get(room.sessionId);
        if (player?.health) room.send("pickUpNearestWeapon", player.life);
      }
    }, options);
    window.addEventListener("keyup", event => keys.delete(event.code), options);
    window.addEventListener("blur", () => {
      keys.clear();
      fire = held = reload = aiming = false;
    }, options);

    let previous = performance.now();
    renderer.setAnimationLoop(now => {
      const players = room.state.players;
      const local = players.get(room.sessionId);
      if (!local) return;
      if (!resetPrediction) {
        predict.attachAll("players", interpolation);
        const reconciler = predict.reconciler(local, {
          input, fields: ["x", "y", "aim"], smoothMs: 65,
          step: ({ dt }, player, command) => {
            if (local.health && command.life === local.life) {
              Object.assign(player, stepArenaMovement(player, command, dt, layout));
            }
          },
        });
        resetPrediction = () => reconciler.reset();
      }
      const snap = models.get(room.sessionId)?.life !== local.life;
      if (snap && models.has(room.sessionId)) {
        resetPrediction();
        fire = held = reload = false;
        shotCooldown = 0;
        pendingShots.clear();
        pendingReload = undefined;
      }
      const steps = predict.tick(now);
      const x = predict.value(local, "x"), y = predict.value(local, "y");
      const look = aiming && local.equippedWeaponId ? 60 : 0;
      const follow = snap ? 1 : 1 - Math.exp(-(now - previous) / 90);
      previous = now;
      center.lerp(new THREE.Vector3(x + pointer.x * look, 0, y - pointer.y * look), follow);
      camera.position.set(center.x, 640, center.z + 440);
      camera.lookAt(center);
      camera.updateMatrixWorld();
      projectPointer();
      canvas.style.cursor = hovered ? "pointer" : "crosshair";
      for (const sequence of pendingShots) {
        if (!local.equippedWeaponId || sequence <= input.lastProcessed) pendingShots.delete(sequence);
      }
      if (!local.equippedWeaponId || (pendingReload !== undefined && pendingReload <= input.lastProcessed)) {
        pendingReload = undefined;
      }
      for (let i = 0; i < steps; i++) {
        const command = input.data;
        command.moveX = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
        command.moveY = Number(keys.has("KeyS")) - Number(keys.has("KeyW"));
        command.aimX = THREE.MathUtils.clamp(target.x, 0, layout.width);
        command.aimY = THREE.MathUtils.clamp(target.z, 0, layout.height);
        command.life = local.life;
        command.aiming = aiming && !!local.equippedWeaponId;
        const rounds = local.magazineRounds - pendingShots.size;
        const ready = !!local.health && !!local.equippedWeaponId && !local.reloadAt && pendingReload === undefined && rounds > 0;
        command.reload = reload && ready && rounds < arenaWeapon.magazineSize;
        shotCooldown = Math.max(0, shotCooldown - 1);
        command.fire = (held || fire) && ready && !command.reload && !shotCooldown;
        const sequence = input.send();
        if (command.reload) pendingReload = sequence;
        if (command.fire) {
          pendingShots.add(sequence);
          const aim = arenaAimFromMount({ x, y }, { x: command.aimX, y: command.aimY }, local.aim);
          const angle = arenaFiringAngle(aim, aiming, sequence, local.life);
          projectiles.predict(room.sessionId + ":" + sequence, sequence, arenaProjectilePath(layout, { x, y, aim }, angle), now);
          shotCooldown = arenaWeapon.shotIntervalTicks;
          if (fire) models.get(room.sessionId)?.soldier.swing(motion, now);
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
        fire = reload = false;
      }
      setOwner(currentFactions.current.find(f => f.id === room.state.ownerFactionId));
      for (const [id, model] of models) {
        if (players.has(id)) continue;
        disposeMeshes(model.soldier.root);
        model.label.remove();
        models.delete(id);
      }
      const labels: { x: number; y: number; width: number }[] = [];
      for (const [id, player] of players) {
        let model = models.get(id);
        if (!model || model.life !== player.life) {
          if (model) {
            disposeMeshes(model.soldier.root);
            model.label.remove();
            if (player !== local) {
              predict.detach(player);
              predict.attach(player, interpolation);
            }
          }
          const soldier = new Soldier(player.color);
          scene.add(soldier.root);
          const label = document.createElement("span");
          label.className = "soldier-name";
          parent.append(label);
          model = { soldier, label, life: player.life, shots: player.shotsFired };
          models.set(id, model);
        }
        const { soldier, label } = model;
        const px = predict.value(player, "x"), py = predict.value(player, "y");
        const aim = player === local ? arenaAimFromMount({ x: px, y: py }, { x: target.x, y: target.z }, player.aim)
          : predict.value(player, "aim");
        if (player !== local && model.shots !== player.shotsFired) soldier.swing("jab", now);
        model.shots = player.shotsFired;
        soldier.weapon.visible = !!player.equippedWeaponId;
        soldier.root.visible = !!player.health;
        soldier.pose(px, py, aim, now);
        const screen = new THREE.Vector3(px, 76, py).project(camera);
        label.hidden = !player.health || Math.abs(screen.x) > 1 || Math.abs(screen.y) > 1;
        if (label.hidden) continue;
        const name = player === local && now < hitUntil ? "Hit" : player.displayName;
        if (label.textContent !== name) label.textContent = name;
        const width = label.offsetWidth;
        const left = THREE.MathUtils.clamp((screen.x + 1) * parent.clientWidth / 2, width / 2, parent.clientWidth - width / 2);
        let top = (1 - screen.y) * parent.clientHeight / 2;
        while (labels.some(other => Math.abs(other.x - left) < (other.width + width) / 2 && Math.abs(other.y - top) < 17)) top -= 18;
        labels.push({ x: left, y: top, width });
        label.style.left = left + "px";
        label.style.top = top + "px";
      }
      for (const [id, item] of room.state.groundItems) {
        let mesh = items.get(id);
        if (!mesh) {
          mesh = sword();
          scene.add(mesh);
          items.set(id, mesh);
        }
        mesh.position.set(item.x - 10, 2, item.y);
        mesh.scale.setScalar(hovered === id ? 1.25 : 1);
      }
      for (const [id, mesh] of items) {
        if (room.state.groundItems.has(id)) continue;
        disposeMeshes(mesh);
        items.delete(id);
      }
      const active = new Set<string>();
      for (const bullet of projectiles.update(room.state.projectiles, now, input.lastProcessed)) {
        active.add(bullet.id);
        let mesh = bullets.get(bullet.id);
        if (!mesh) {
          mesh = part(scene, new THREE.BoxGeometry(7, 2, 2), "#ffdc80", 0, 0, 0);
          bullets.set(bullet.id, mesh);
        }
        mesh.position.set(bullet.x, 5, bullet.y);
        mesh.rotation.y = -bullet.aim;
      }
      for (const [id, mesh] of bullets) {
        if (active.has(id)) continue;
        disposeMeshes(mesh);
        bullets.delete(id);
      }
      for (const [mesh, start] of impacts) {
        const age = (now - start) / 300;
        mesh.scale.setScalar(1 - age);
        if (age < 1) continue;
        disposeMeshes(mesh);
        impacts.delete(mesh);
      }
      renderer.render(scene, camera);
    });
    return () => {
      renderer.setAnimationLoop(null);
      events.abort();
      room.onStateChange.remove(updateHud);
      stopShots();
      for (const { label } of models.values()) label.remove();
      predict.dispose();
      field.dispose();
      void audio?.close().catch(() => {});
    };
  }, [room, provinceId]);

  return <>
    <div className="arena-canvas" ref={host} aria-label="3D battlefield" />
    {failed && <p className="battle-error" role="alert">The battlefield needs WebGL 2. Check browser graphics acceleration.</p>}
    <div className="battle-health">
      <strong>Health {hud.health}/{arenaMaxHealth}</strong>
      <progress value={hud.health} max={arenaMaxHealth} />
      {!hud.health && <span>Respawn in {Math.max(0, hud.seconds)}s</span>}
    </div>
    <div className="battle-capture">
      {owner ? "Owned by " + owner.name : "Unclaimed territory"}
      {hud.captureContested ? <strong>Center contested</strong> : hud.captureFactionId && <>
        <strong>{capturing?.name ?? "A faction"} is capturing</strong>
        <progress max={arenaCaptureTicks} value={hud.captureTicks} />
      </>}
    </div>
    <button type="button" className="battle-slot" disabled={!hud.equipped} onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.life = String(room.state.players.get(room.sessionId)?.life);
    }} onPointerUp={event => {
      const slot = event.currentTarget;
      if (event.button === 0 && document.elementFromPoint(event.clientX, event.clientY) !== slot) {
        room.send("dropWeapon", Number(slot.dataset.life));
      }
    }}>{hud.equipped ? hud.ammo === "Reloading" ? hud.ammo : hud.ammo + " / " + arenaWeapon.magazineSize : "Empty"}</button>
  </>;
}

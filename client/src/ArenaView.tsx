import { Predict, type Room } from "@colyseus/sdk";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { MovementInput, type ArenaPlayer, type ArenaState } from "../../shared/src/arena-schema";
import {
  angleDelta, arenaCaptureTicks, arenaMaxHealth, arenaRespawnDelayMs, arenaTickRate, stepArenaMovement, type ArenaHit, type ArenaInput, type SwordAttack,
} from "../../shared/src/arena";
import type { Faction } from "../../shared/src/factions";
import { getProvinceArena } from "../../shared/src/province-arena";
import { battlefield } from "./Battlefield";
import { Soldier, disposeMeshes } from "./Soldier";
import { ArenaPlayback, sampleArenaFrame, type ArenaFrame } from "./ArenaPlayback";
import { ArenaHitEffects } from "./ArenaHitEffects";
import { GearSlots } from "./GearSlots";
import { emptyLoadout, equipment, handSlots, inHand, isItem, safeExit, type Hand, type Slot } from "../../shared/src/gear";
import { GroundGear } from "./GroundGear";
import { SwordInput } from "./sword-input";

type BattleRoom = Room<unknown, ArenaState>;


function readHud(room: BattleRoom, provinceId: string) {
  const { players, captureFactionId, captureTicks, captureContested, ownerFactionId } = room.state;
  const player = players.get(room.sessionId);
  return {
    captureFactionId, captureTicks, captureContested, ownerFactionId,
    gear: player?.gear.join(",") ?? "",
    attacking: !!player?.attack,
    covering: (player?.cover ?? -1) !== -1,
    life: player?.life,
    safe: !!player?.health && safeExit(getProvinceArena(provinceId), player, ownerFactionId),
    health: player?.health ?? arenaMaxHealth,
    seconds: player?.respawnAt ? Math.ceil((player.respawnAt - room.clock.serverNow()) / 1000) : 0,
  };
}

export default function ArenaView({ room, factions, provinceId }: {
  room: BattleRoom;
  factions: readonly Faction[];
  provinceId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLSpanElement>(null);
  const cursorRef = useRef<SVGSVGElement>(null);
  const currentFactions = useRef(factions);
  const [hud, setHud] = useState(() => readHud(room, provinceId));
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
    const { renderer, scene, camera, canvas, setOwner, banner } = field;
    const groundGear = new GroundGear(scene, hint.current!, layout);
    const hitEffects = new ArenaHitEffects(scene, parent, room.sessionId);
    const stopHits = room.onMessage<ArenaHit>("arenaHit", hit => hitEffects.queue(hit));
    type Model = {
      soldier: Soldier;
      label: HTMLElement;
      life: number;
      health: number;
      respawnAt: number;
      frames: ArenaFrame[];
    };
    const models = new Map<string, Model>();
    const keys = new Set<string>();
    const pointer = new THREE.Vector2(0.5, 0);
    const ray = new THREE.Raycaster();
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    const target = new THREE.Vector3();
    const center = new THREE.Vector3();
    let sequence = 0;
    const playback = new ArenaPlayback();
    const predict = Predict.get(room);
    const movement = room.input({ type: MovementInput });
    function predictMovement(player: InstanceType<typeof ArenaPlayer>) {
      return predict.reconciler(player, {
        input: movement,
        fields: ["x", "y", "vx", "vy"],
        smoothMs: 65,
        step: ({ dt }, state, input) => {
          Object.assign(state, stepArenaMovement(state, input, dt, layout));
        },
      });
    }
    let motion: ReturnType<typeof predictMovement> | undefined;
    let lastSend = 0;
    const gesture = new SwordInput();
    let held: { pointerId: number; hand: Hand; attack?: SwordAttack } | undefined;
    const cursor = cursorRef.current!;
    const swingDirection = new THREE.Vector3();
    let aim = 0;
    let displayedAim = 0;
    const tickMs = 1000 / arenaTickRate;
    const events = new AbortController();
    const options = { signal: events.signal };
    const updateHud = () => {
      const next = readHud(room, provinceId);
      setHud(previous => {
        for (const key of Object.keys(next) as (keyof typeof next)[]) {
          if (previous[key] !== next[key]) return next;
        }
        return previous;
      });
    };
    function removeModel(model: Model) {
      disposeMeshes(model.soldier.root);
      disposeMeshes(model.soldier.trail);
      model.label.remove();
    }
    function receive() {
      const receivedAt = performance.now();
      updateHud();
      const { players, simulationTick } = room.state;
      groundGear.sync(room.state);
      for (const [id, model] of models) {
        if (players.get(id)?.life === model.life) continue;
        removeModel(model);
        models.delete(id);
      }
      for (const [id, player] of players) {
        const { x, y, aim, attack, attackTick, health, life, respawnAt } = player;
        const pose = { x, y, aim, attack, attackTick, simulationTick, attackHand: player.attackHand, cover: player.cover };
        const model = models.get(id);
        if (id === room.sessionId && (!model || (model.health && !health))) {
          held = undefined;
          motion?.dispose();
          motion = health ? predictMovement(player) : undefined;
        }
        if (model) {
          if (health < model.health) model.soldier.hurt(receivedAt);
          model.health = health;
          model.respawnAt = respawnAt;
          const frames = model.frames;
          if (frames.at(-1)?.simulationTick === simulationTick) frames[frames.length - 1] = pose;
          else frames.push(pose);
          if (frames.length > arenaTickRate) frames.shift();
        } else {
          const soldier = new Soldier(player.color);
          scene.add(soldier.root, soldier.trail);
          const label = document.createElement("span");
          label.className = "soldier-name";
          label.textContent = player.displayName;
          parent.append(label);
          models.set(id, { soldier, label, life, health, respawnAt, frames: [pose] });
          if (id === room.sessionId) {
            center.set(x, 0, y);
            gesture.reset();
            displayedAim = aim;
          }
        }
        const faction = currentFactions.current.find(f => f.id === player.factionId);
        models.get(id)!.soldier.equip([...player.gear], faction);
      }
    }
    // An otherwise idle room may send no patches during the respawn countdown.
    const countdown = window.setInterval(() => {
      if (room.state.players.get(room.sessionId)?.respawnAt) updateHud();
    }, 200);
    room.onStateChange(receive);
    receive();

    function send(attack?: SwordAttack) {
      const player = room.state.players.get(room.sessionId);
      if (!player?.health) return;
      const command: ArenaInput = {
        sequence: ++sequence, life: player.life, aim,
      };
      if (attack) command.attack = attack;
      if (held) {
        command.hand = held.hand;
        if (held.attack) command.holding = true;
        else command.covering = true;
      }
      room.send("control", command);
      lastSend = performance.now();
    }

    function aimAt(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect();
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      if (!held) gesture.move(pointer.x, -pointer.y, performance.now());
      const position = models.get(room.sessionId)?.soldier.root.position;
      if (position) updateAim(position.x, position.z);
    }

    function updateAim(x: number, y: number) {
      if (pointer.length() < 0.045) return;
      ray.setFromCamera(pointer, camera);
      ray.ray.intersectPlane(ground, target);
      const dx = target.x - x, dy = target.z - y;
      // Keep tiny changes near the model from spinning its facing as the camera catches up.
      if (dx * dx + dy * dy > 16 ** 2) aim = Math.atan2(dy, dx);
    }

    function positionCursor(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      cursor.style.left = event.offsetX + "px";
      cursor.style.top = event.offsetY + "px";
      cursor.style.visibility = "visible";
    }

    function hideCursor() {
      cursor.style.visibility = "hidden";
    }

    canvas.addEventListener("pointerenter", positionCursor, options);
    canvas.addEventListener("pointermove", positionCursor, options);
    canvas.addEventListener("pointerleave", hideCursor, options);
    canvas.addEventListener("pointercancel", hideCursor, options);
    canvas.addEventListener("pointermove", aimAt, options);
    canvas.addEventListener("contextmenu", event => event.preventDefault(), options);
    canvas.addEventListener("pointerdown", event => {
      const player = room.state.players.get(room.sessionId);
      if ((event.button !== 0 && event.button !== 2) || held || !player?.health || player.attack) return;
      aimAt(event);
      groundGear.draw(room.state, room.sessionId, camera, pointer);
      if (event.button === 0 && groundGear.clickable) {
        room.send("gear", { life: player.life, pickup: groundGear.pickup });
        return;
      }
      const hand = event.button === 0 ? 0 : 1;
      const active = inHand(player.gear, hand);
      if (!active) return;
      const attack = active.category === "shield" ? undefined
        : active.swings ? gesture.attack(performance.now()) : "jab";
      held = { pointerId: event.pointerId, hand, attack };
      canvas.setPointerCapture(event.pointerId);
      send(held.attack);
    }, options);

    function releaseAttack(event: PointerEvent) {
      if (held?.pointerId !== event.pointerId) return;
      held = undefined;
      gesture.reset();
      send();
    }
    // Pointerup only fires for the last released mouse button.
    canvas.addEventListener("pointermove", event => {
      if (held && !(event.buttons & (held.hand === 0 ? 1 : 2))) releaseAttack(event);
    }, options);
    canvas.addEventListener("pointerup", releaseAttack, options);
    canvas.addEventListener("lostpointercapture", releaseAttack, options);
    canvas.addEventListener("pointercancel", releaseAttack, options);
    window.addEventListener("keydown", event => {
      if (event.repeat) return;
      const life = models.get(room.sessionId)?.life;
      if (event.code === "KeyE" && groundGear.pickup) room.send("gear", { life, pickup: groundGear.pickup });
      if (event.code === "KeyQ") {
        const gear = room.state.players.get(room.sessionId)?.gear;
        if (!gear) return;
        const [from, to] = handSlots(gear);
        if (from >= 0 && to >= 0) room.send("gear", { life, from, to, expected: gear.join(",") });
      }
      if (!["KeyW", "KeyA", "KeyS", "KeyD"].includes(event.code)) return;
      keys.add(event.code);
    }, options);
    window.addEventListener("keyup", event => {
      keys.delete(event.code);
    }, options);
    window.addEventListener("blur", () => {
      keys.clear();
      held = undefined;
      gesture.reset();
      send();
    }, options);

    let previous = performance.now();
    renderer.setAnimationLoop(now => {
      const local = models.get(room.sessionId);
      if (!local) return;
      const elapsed = Math.max(0, now - previous);
      previous = now;
      const renderTick = playback.advance(room.state.simulationTick, elapsed);
      const steps = predict.tick(now);
      if (motion) {
        movement.data.life = local.life;
        movement.data.covering = !!held && !held.attack;
        movement.data.moveX = Number(keys.has("KeyD")) - Number(keys.has("KeyA"));
        movement.data.moveY = Number(keys.has("KeyS")) - Number(keys.has("KeyW"));
        for (let i = 0; i < steps; i++) movement.send();
      }
      const confirmed = local.frames.at(-1)!;
      const localPose = motion
        ? { ...confirmed, x: motion.value("x"), y: motion.value("y") }
        : confirmed;
      // Keep local sword timing responsive while the attack itself still comes from the server.
      const localSwing = local.health ? sampleArenaFrame(local.frames, renderTick + 1) : localPose;
      const follow = 1 - Math.exp(-elapsed / 150);
      center.x += (localPose.x - center.x) * follow;
      center.z += (localPose.y - center.z) * follow;
      camera.position.set(center.x, 640, center.z + 440);
      camera.lookAt(center);
      camera.updateMatrixWorld();
      updateAim(localPose.x, localPose.y);
      // Follow the mouse directly, with the same short blend in every attack phase.
      displayedAim += angleDelta(displayedAim, aim) * (1 - Math.exp(-elapsed / 18));
      const visible = cursor.style.visibility === "visible";
      groundGear.draw(room.state, room.sessionId, camera, visible ? pointer : undefined);
      if (visible) {
        const canSwing = room.state.players.get(room.sessionId)!.gear.some(item => {
          const definition = isItem(item) && equipment[item];
          return definition && definition.category === "weapon" && definition.swings;
        });
        const charge = held
          ? Number(held.attack === "left") - Number(held.attack === "right")
          : canSwing ? gesture.charge(performance.now()) : 0;
        cursor.style.setProperty("--left", String(Math.max(0, charge)));
        cursor.style.setProperty("--right", String(Math.max(0, -charge)));
        cursor.classList.toggle("loaded", Math.abs(charge) === 1);
        cursor.classList.toggle("busy", (!held && !!confirmed.attack) || !local.health);
        if (charge !== 0) {
          // Project the blade's lateral travel through the tilted camera.
          swingDirection.set(-Math.sin(displayedAim), 0, Math.cos(displayedAim));
          swingDirection.transformDirection(camera.matrixWorldInverse);
          cursor.style.rotate = Math.atan2(-swingDirection.y, swingDirection.x) + "rad";
        }
      }
      setOwner(currentFactions.current.find(f => f.id === room.state.ownerFactionId));
      const flag = banner.position.clone().project(camera);
      const serverTime = room.clock.serverNow();
      let obscured = false;
      const labels: { x: number; y: number; width: number }[] = [];
      for (const model of models.values()) {
        const { soldier, label, health, respawnAt, frames } = model;
        let pose = localPose;
        if (model !== local) {
          pose = health ? sampleArenaFrame(frames, renderTick) : frames.at(-1)!;
        }
        const { x: px, y: py } = pose;
        const { attack, attackTick, attackHand, cover } = model === local ? localSwing : pose;
        const angle = model === local && health ? displayedAim : pose.aim;
        const screen = new THREE.Vector3(px, 26, py).project(camera);
        // Include the full blade reach outside the viewport.
        soldier.root.visible = Math.abs(screen.x) < 1.25 && Math.abs(screen.y) < 1.25;
        if (!soldier.root.visible) {
          label.hidden = true;
          soldier.trail.visible = false;
          continue;
        }
        if (health) {
          soldier.pose(px, py, angle, attack, attackTick, now, attackHand, cover);
        } else {
          soldier.fall(px, py, angle, serverTime - (respawnAt - arenaRespawnDelayMs));
          label.hidden = true;
          continue;
        }
        if (Math.abs(screen.x - flag.x) < 0.09 && Math.abs(screen.y - flag.y) < 0.1) obscured = true;
        screen.set(px, 76, py).project(camera);
        label.hidden = Math.abs(screen.x) > 1 || Math.abs(screen.y) > 1;
        if (label.hidden) continue;
        const width = label.offsetWidth;
        const left = THREE.MathUtils.clamp((screen.x + 1) * parent.clientWidth / 2, width / 2, parent.clientWidth - width / 2);
        let top = (1 - screen.y) * parent.clientHeight / 2;
        while (labels.some(other => Math.abs(other.x - left) < (other.width + width) / 2 && Math.abs(other.y - top) < 17)) top -= 18;
        labels.push({ x: left, y: top, width });
        label.style.left = left + "px";
        label.style.top = top + "px";
      }
      banner.material.opacity = obscured ? 0.22 : 1;
      hitEffects.draw(now, renderTick, camera);
      if (now - lastSend >= tickMs - 1) send();
      renderer.render(scene, camera);
    });
    return () => {
      renderer.setAnimationLoop(null);
      predict.dispose();
      events.abort();
      window.clearInterval(countdown);
      room.onStateChange.remove(receive);
      stopHits();
      hitEffects.dispose();
      for (const { label } of models.values()) label.remove();
      field.dispose();
    };
  }, [room, provinceId]);

  const carried: Slot[] = hud.gear ? hud.gear.split(",").map(item => isItem(item) ? item : "") : emptyLoadout();
  return <>
    <div className="arena-canvas" ref={host} aria-label="3D battlefield">
      <svg ref={cursorRef} className="attack-cursor" aria-hidden="true"
        width="64" height="64" viewBox="-20 -20 40 40" fill="currentColor">
        <circle r="8" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <path className="cut-left" d="M -10 -4 L -17 0 L -10 4 Z" />
        <path className="cut-right" d="M 10 -4 L 17 0 L 10 4 Z" />
      </svg>
    </div>
    {failed && <p className="battle-error" role="alert">The battlefield needs WebGL 2. Check browser graphics acceleration.</p>}
    <div className="battle-gear">
      <span ref={hint} className="pickup-hint" />
      {hud.covering && <span className="pickup-hint">Covering</span>}
      <GearSlots key={hud.life + ":" + hud.gear} slots={carried} disabled={!hud.health || hud.attacking || hud.covering}
        move={(from, to) => room.send("gear", { life: hud.life, from, to, expected: hud.gear })} />
      <span className={hud.safe ? "safe-exit" : ""}>
        {hud.safe ? "Safe exit" : carried.some(Boolean) ? "Exit at edge or friendly flag" : ""}
      </span>
    </div>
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
  </>;
}

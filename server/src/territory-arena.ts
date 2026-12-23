import { ErrorCode, Room, ServerError, type Client } from "colyseus";
import {
  arenaCaptureRadius, arenaCaptureTicks, arenaMaxHealth, arenaRespawnDelayMs, arenaTickRate,
  angleDelta, attackTicks, stepArenaMovement, strikeEnd, windupTicks, type ArenaHit, type ArenaInput, type ArenaPoint, type Pose,
} from "../../shared/src/arena.ts";
import { ArenaPlayer, ArenaState, MovementInput } from "../../shared/src/arena-schema.ts";
import { getProvinceArena, type ProvinceArena } from "../../shared/src/province-arena.ts";
import { bladeContact, validInput } from "./melee.ts";
import { emptyLoadout, inHand, isItem, safeExit, validMove } from "../../shared/src/gear.ts";
import type { InventoryStore } from "./inventory.ts";
import { BattleLoot } from "./loot.ts";
import { pickAttackSpawn } from "../../shared/src/arena-spawn.ts";

type ArenaMember = { guestSessionId: string; displayName: string; factionId: string; color: string };
type ArenaClient = Client<{ auth: ArenaMember }>;

type Player = InstanceType<typeof ArenaPlayer>;

function controls() {
  return {
    sequence: 0, expires: 0,
    input: undefined as ArenaInput | undefined,
    strike: undefined as ArenaInput | undefined,
    holding: false,
    strikeTurn: { total: 0, net: 0 },
    hit: new Set<number>(),
  };
}

export class TerritoryArena extends Room<{ client: ArenaClient; state: ArenaState; input: MovementInput }> {
  // The world room reuses the same arena even when all players return to the map.
  autoDispose = false;
  state = new ArenaState();
  inputs = this.defineInput(MovementInput, {
    bufferMaxSize: 6,
    sanitize: { moveX: [-1, 1], moveY: [-1, 1] },
  });
  patchRate = 1000 / arenaTickRate;
  inventory?: InventoryStore;
  private readonly loot = new BattleLoot();
  private readonly controls = new Map<string, ReturnType<typeof controls>>();
  private readonly edgeSpawns = new Map<string, ArenaPoint>();
  private layout!: ProvinceArena;
  private readonly pendingRespawns = new Map<string, Pose & { respawnAt: number }>();
  private nextLife = 1;
  onArenaEmpty?: () => void;
  onFactionLeft?: (factionId: string) => void;
  onSideCountsChanged?: (counts: Record<string, number>) => void;
  getEntryError?: (factionId: string) => string | undefined;
  getAttackOrigin?: (factionId: string) => string | undefined;
  onTerritoryCaptured?: (factionId: string, formerOwnerStillPresent: boolean) => void;

  messages = {
    gear: (client: ArenaClient, payload: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player?.health || player.attack || player.cover !== -1 || this.controls.get(client.sessionId)?.strike
        || !payload || typeof payload !== "object" || !("life" in payload) || payload.life !== player.life) return;
      if ("pickup" in payload && typeof payload.pickup === "string") {
        this.loot.pickup(this.state, this.layout, player, payload.pickup, this.clock.elapsedTime);
      } else if (validMove(payload, player.gear.length)) {
        const { from, to } = payload;
        if (!player.gear[from] || !("expected" in payload) || payload.expected !== player.gear.join(",")) return;
        if (to === -1) this.loot.drop(this.state, this.layout, player, from);
        else {
          const item = player.gear[from];
          player.gear[from] = player.gear[to];
          player.gear[to] = item;
        }
      }
    },
    exit: (client: ArenaClient, abandon: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return true;
      if (player.gear.some(Boolean) && abandon !== true && !safeExit(this.layout, player, this.state.ownerFactionId)) return false;
      this.removePlayer(client);
      return true;
    },
    control: (client: ArenaClient, input: unknown) => {
      const player = this.state.players.get(client.sessionId);
      const state = this.controls.get(client.sessionId);
      if (!player?.health || !state || !validInput(input) || input.life !== player.life
        || input.sequence <= state.sequence) return;
      state.sequence = input.sequence;
      state.input = input;
      state.expires = this.clock.elapsedTime + 300;
      // Only the original press can hold a strike. Releasing commits it even between ticks.
      if (!input.holding) state.holding = false;
      const equipped = inHand(player.gear, input.hand ?? 0);
      if (input.attack && equipped?.category === "weapon" && (equipped.swings || input.attack === "jab") && !player.attack && !state.strike) {
        state.strike = input;
        state.holding = !!input.holding;
      }
    },
  };

  static override async onAuth() {
    // Arena seats are issued by the world room after checking faction eligibility.
    return false;
  }

  async onCreate({ territoryId, ownerFactionId = null }: { territoryId: string; ownerFactionId?: string | null }) {
    this.layout = getProvinceArena(territoryId);
    this.state.ownerFactionId = ownerFactionId ?? "";
    await this.setPrivate();
    this.setFixedTimestep(({ dt, tick }) => {
      if (!this.state.players.size) return;
      this.state.simulationTick = tick;
      this.stepPlayers(dt);
      this.stepCapture();
      this.loot.update(this.state, this.clock.elapsedTime);
    }, arenaTickRate);
  }

  private stepCapture() {
    const state = this.state;
    let holdingFactionId = "";
    for (const player of state.players.values()) {
      if (player.health === 0) continue;
      const dx = player.x - this.layout.capturePoint.x;
      const dy = player.y - this.layout.capturePoint.y;
      if (dx * dx + dy * dy > arenaCaptureRadius ** 2) continue;
      if (holdingFactionId && holdingFactionId !== player.factionId) {
        state.captureContested = true;
        return;
      }
      holdingFactionId = player.factionId;
    }

    state.captureContested = false;
    if (!holdingFactionId || holdingFactionId === state.ownerFactionId) {
      state.captureFactionId = "";
      state.captureTicks = 0;
      return;
    }
    if (state.captureFactionId !== holdingFactionId) {
      state.captureFactionId = holdingFactionId;
      state.captureTicks = 0;
    }
    state.captureTicks++;
    if (state.captureTicks < arenaCaptureTicks) return;

    this.onTerritoryCaptured?.(holdingFactionId, this.hasFactionPlayers(state.ownerFactionId));
    this.edgeSpawns.delete(state.ownerFactionId);
    this.edgeSpawns.delete(holdingFactionId);
    state.ownerFactionId = holdingFactionId;
    this.loot.refresh(state, this.layout);
    state.captureFactionId = "";
    state.captureTicks = 0;
  }

  private stepPlayers(dt: number) {
    const now = this.clock.elapsedTime;
    const previous = new Map<Player, Pose>();
    for (const [id, player] of this.state.players) {
      const movement = this.inputs.get(id).next();
      if (!player.health) {
        const member = this.clients.getById(id)?.auth;
        if (member && now >= player.respawnAt) {
          Object.assign(player, this.getSpawn(member), {
            aim: 0, vx: 0, vy: 0, health: arenaMaxHealth, respawnAt: 0, life: this.nextLife++,
          });
          player.gear[0] = "spear";
          this.controls.set(id, controls());
        }
        continue;
      }
      const state = this.controls.get(id)!;
      const { x, y, aim } = player;
      previous.set(player, { x, y, aim });
      const input = now < state.expires ? state.input : undefined;
      if (!input) state.holding = false;
      if (player.attack) {
        if (!state.holding || player.attackTick !== windupTicks) player.attackTick++;
        if (player.attackTick >= attackTicks) {
          player.attack = "";
          player.attackTick = 0;
        }
      } else if (input && state.strike?.attack) {
        player.attack = state.strike.attack;
        player.attackHand = state.strike.hand ?? 0;
        state.hit.clear();
        state.strikeTurn.total = 0;
        state.strikeTurn.net = 0;
      }
      if (input) player.aim = state.strike?.aim ?? input.aim;
      state.strike = undefined;
      const hand = input?.hand ?? 0;
      player.cover = !player.attack && input?.covering && inHand(player.gear, hand)?.category === "shield" ? hand : -1;
      const axes = movement?.life === player.life
        ? { moveX: movement.moveX, moveY: movement.moveY, covering: player.cover !== -1 }
        : { moveX: 0, moveY: 0 };
      Object.assign(player, stepArenaMovement(player, axes, dt, this.layout));
    }

    // Resolve simultaneous contacts against the same tick before applying deaths.
    const damage = new Map<Player, number>();
    for (const [id, attacker] of this.state.players) {
      if (!attacker.attack || attacker.attackTick <= windupTicks || attacker.attackTick > strikeEnd) continue;
      const state = this.controls.get(id)!;
      const equipped = inHand(attacker.gear, attacker.attackHand === 1 ? 1 : 0);
      if (equipped?.category !== "weapon") continue;
      const attackerBefore = previous.get(attacker)!;
      for (const [target, oldTarget] of previous) {
        if (target.factionId === attacker.factionId || state.hit.has(target.life)) continue;
        const contact = bladeContact(this.layout, attackerBefore, attacker, oldTarget, target, state.strikeTurn);
        if (!contact) continue;
        state.hit.add(target.life);
        if (target.cover !== -1) {
          const incoming = Math.atan2(attacker.y - target.y, attacker.x - target.x);
          if (Math.abs(angleDelta(target.aim, incoming)) <= Math.PI / 3) continue;
        }
        const pendingDamage = damage.get(target) ?? 0;
        const amount = Math.round(contact.damage * equipped.damage);
        const appliedDamage = Math.min(amount, target.health - pendingDamage);
        damage.set(target, pendingDamage + appliedDamage);
        const hit: ArenaHit = {
          ...contact, damage: appliedDamage, attackerId: id, simulationTick: this.state.simulationTick,
        };
        this.broadcast("arenaHit", hit, { afterNextPatch: true });
      }
      const turn = angleDelta(attackerBefore.aim, attacker.aim);
      state.strikeTurn.total += Math.abs(turn);
      state.strikeTurn.net += turn;
    }
    for (const [target, amount] of damage) {
      target.health = Math.max(0, target.health - amount);
      if (!target.health) {
        this.loot.dropAll(this.state, this.layout, target);
        target.cover = -1;
        target.attack = "";
        target.attackTick = 0;
        target.respawnAt = now + arenaRespawnDelayMs;
      }
    }
  }

  private getSpawn({ factionId }: ArenaMember): ArenaPoint {
    if (this.state.ownerFactionId === factionId) return this.layout.capturePoint;
    const known = this.edgeSpawns.get(factionId);
    if (known) return known;
    const spawn = pickAttackSpawn(this.layout, this.getAttackOrigin?.(factionId));
    if (!spawn) throw new Error(`No playable edge spawn for faction ${factionId}.`);
    this.edgeSpawns.set(factionId, spawn);
    return spawn;
  }

  onJoin(client: ArenaClient) {
    if (!client.auth) throw new Error("Missing arena reservation identity.");
    const { guestSessionId, displayName, factionId, color } = client.auth;
    const entryError = this.getEntryError?.(factionId);
    if (entryError) throw new ServerError(ErrorCode.APPLICATION_ERROR, entryError);
    for (const sessionId of this.state.players.keys()) {
      if (this.clients.getById(sessionId)?.auth?.guestSessionId === guestSessionId) {
        throw new ServerError(ErrorCode.APPLICATION_ERROR, "Leave the arena before joining again.");
      }
    }

    const pending = this.pendingRespawns.get(guestSessionId);
    const fallen = pending && pending.respawnAt > this.clock.elapsedTime ? pending : undefined;
    const player = new ArenaPlayer({
      factionId, color, displayName, life: this.nextLife++,
      health: fallen ? 0 : arenaMaxHealth,
      ...(fallen ?? { ...this.getSpawn(client.auth), aim: 0, respawnAt: 0 }),
    });
    const gear = this.inventory ? this.inventory.enter(guestSessionId, client.sessionId, !!fallen) : emptyLoadout();
    if (!gear) throw new ServerError(ErrorCode.APPLICATION_ERROR, "Your inventory is already in battle.");
    if (!fallen && !gear.some(Boolean)) gear[0] = "spear";
    player.gear.push(...gear);
    this.controls.set(client.sessionId, controls());
    this.state.players.set(client.sessionId, player);
    this.loot.refresh(this.state, this.layout);
    this.publishSideCounts();
  }

  private publishSideCounts() {
    const counts: Record<string, number> = {};
    for (const { factionId } of this.state.players.values()) {
      counts[factionId] = (counts[factionId] ?? 0) + 1;
    }
    this.onSideCountsChanged?.(counts);
  }

  private hasFactionPlayers(factionId: string) {
    for (const player of this.state.players.values()) {
      if (player.factionId === factionId) return true;
    }
    return false;
  }

  onLeave(client: ArenaClient) {
    this.removePlayer(client);
  }

  private removePlayer(client: ArenaClient) {
    const player = this.state.players.get(client.sessionId);
    const guestSessionId = client.auth?.guestSessionId;
    const now = this.clock.elapsedTime;
    if (!player || !guestSessionId) return;
    if (!player.health || !safeExit(this.layout, player, this.state.ownerFactionId)) {
      this.loot.dropAll(this.state, this.layout, player);
    }
    this.inventory?.leave(guestSessionId, client.sessionId, [...player.gear].map(item => isItem(item) ? item : ""));
    if (player.respawnAt > now) {
      const { x, y, aim, respawnAt } = player;
      const fallen = { x, y, aim, respawnAt };
      this.pendingRespawns.set(guestSessionId, fallen);
      this.clock.setTimeout(() => {
        if (this.pendingRespawns.get(guestSessionId) === fallen) {
          this.pendingRespawns.delete(guestSessionId);
        }
      }, respawnAt - now);
    }
    this.controls.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.loot.refresh(this.state, this.layout);
    if (this.state.players.size === 0) {
      this.edgeSpawns.clear();
      this.state.captureFactionId = "";
      this.state.captureTicks = 0;
      this.state.captureContested = false;
      this.onArenaEmpty?.();
    } else if (!this.hasFactionPlayers(player.factionId)) {
      this.edgeSpawns.delete(player.factionId);
      this.onFactionLeft?.(player.factionId);
    }
    this.publishSideCounts();
  }
}

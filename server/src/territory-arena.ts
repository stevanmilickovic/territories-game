import { ErrorCode, Room, ServerError, type Client } from "colyseus";
import {
  arenaCaptureRadius, arenaCaptureTicks, arenaMaxHealth, arenaRespawnDelayMs, arenaTickRate,
  attackTicks, stepArenaMovement, type ArenaInput, type ArenaPoint, type Pose,
} from "../../shared/src/arena.ts";
import { ArenaPlayer, ArenaState } from "../../shared/src/arena-schema.ts";
import { getProvinceArena, type ProvinceArena } from "../../shared/src/province-arena.ts";
import { bladeDamage, validInput } from "./melee.ts";
import { pickAttackSpawn } from "../../shared/src/arena-spawn.ts";

type ArenaMember = { guestSessionId: string; displayName: string; factionId: string; color: string };
type ArenaClient = Client<{ auth: ArenaMember }>;

type Player = InstanceType<typeof ArenaPlayer>;

function controls() {
  return {
    vx: 0, vy: 0, sequence: 0, expires: 0,
    input: undefined as ArenaInput | undefined,
    strike: undefined as ArenaInput | undefined,
    hit: new Set<number>(),
  };
}

export class TerritoryArena extends Room<{ client: ArenaClient; state: ArenaState }> {
  // The world room reuses the same arena even when all players return to the map.
  autoDispose = false;
  state = new ArenaState();
  patchRate = 1000 / arenaTickRate;
  private readonly controls = new Map<string, ReturnType<typeof controls>>();
  private readonly edgeSpawns = new Map<string, ArenaPoint>();
  private layout!: ProvinceArena;
  private readonly pendingRespawns = new Map<string, number>();
  private nextLife = 1;
  onArenaEmpty?: () => void;
  onFactionLeft?: (factionId: string) => void;
  onSideCountsChanged?: (counts: Record<string, number>) => void;
  getEntryError?: (guestSessionId: string, factionId: string) => string | undefined;
  getAttackOrigin?: (factionId: string) => string | undefined;
  onTerritoryCaptured?: (factionId: string, formerOwnerStillPresent: boolean) => void;

  messages = {
    control: (client: ArenaClient, input: unknown) => {
      const player = this.state.players.get(client.sessionId);
      const state = this.controls.get(client.sessionId);
      if (!player?.health || !state || !validInput(input) || input.life !== player.life
        || input.sequence <= state.sequence) return;
      state.sequence = input.sequence;
      state.input = input;
      state.expires = this.clock.elapsedTime + 300;
      if (input.attack && !player.attack && !state.strike) state.strike = input;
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
    this.setFixedTimestep(({ dt }) => {
      this.stepPlayers(dt);
      this.stepCapture();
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
    state.captureFactionId = "";
    state.captureTicks = 0;
  }

  private stepPlayers(dt: number) {
    const now = this.clock.elapsedTime;
    const previous = new Map<Player, Pose>();
    for (const [id, player] of this.state.players) {
      if (!player.health) {
        const member = this.clients.getById(id)?.auth;
        if (member && now >= player.respawnAt) {
          Object.assign(player, this.getSpawn(member), {
            aim: 0, health: arenaMaxHealth, respawnAt: 0, life: this.nextLife++,
          });
          this.controls.set(id, controls());
        }
        continue;
      }
      const state = this.controls.get(id)!;
      const { x, y, aim } = player;
      previous.set(player, { x, y, aim });
      const input = now < state.expires ? state.input : undefined;
      if (player.attack) {
        player.attackTick++;
        if (player.attackTick >= attackTicks) {
          player.attack = "";
          player.attackTick = 0;
        }
      } else if (input && state.strike?.attack) {
        player.attack = state.strike.attack;
        state.hit.clear();
      }
      const command = input ? { ...input, aim: state.strike?.aim ?? input.aim } : { moveX: 0, moveY: 0, aim };
      state.strike = undefined;
      const next = stepArenaMovement({ x, y, aim, vx: state.vx, vy: state.vy }, command, dt, this.layout, !!player.attack);
      state.vx = next.vx;
      state.vy = next.vy;
      player.x = next.x;
      player.y = next.y;
      player.aim = next.aim;
    }

    // Resolve simultaneous contacts against the same tick before applying deaths.
    const damage = new Map<Player, number>();
    for (const [id, attacker] of this.state.players) {
      if (!attacker.attack) continue;
      const { hit } = this.controls.get(id)!;
      for (const [target, oldTarget] of previous) {
        if (target.factionId === attacker.factionId || hit.has(target.life)) continue;
        const amount = bladeDamage(this.layout, previous.get(attacker)!, attacker, oldTarget, target);
        if (!amount) continue;
        hit.add(target.life);
        damage.set(target, (damage.get(target) ?? 0) + amount);
      }
    }
    for (const [target, amount] of damage) {
      target.health = Math.max(0, target.health - amount);
      if (!target.health) {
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
    const entryError = this.getEntryError?.(guestSessionId, factionId);
    if (entryError) throw new ServerError(ErrorCode.APPLICATION_ERROR, entryError);
    for (const sessionId of this.state.players.keys()) {
      if (this.clients.getById(sessionId)?.auth?.guestSessionId === guestSessionId) {
        throw new ServerError(ErrorCode.APPLICATION_ERROR, "Leave the arena before joining again.");
      }
    }

    const deadline = this.pendingRespawns.get(guestSessionId) ?? 0;
    const respawnAt = deadline > this.clock.elapsedTime ? deadline : 0;
    this.controls.set(client.sessionId, controls());
    this.state.players.set(client.sessionId, new ArenaPlayer({
      factionId, color, displayName, ...this.getSpawn(client.auth), aim: 0,
      health: respawnAt ? 0 : arenaMaxHealth,
      respawnAt, life: this.nextLife++,
    }));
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
    const player = this.state.players.get(client.sessionId);
    const guestSessionId = client.auth?.guestSessionId;
    const now = this.clock.elapsedTime;
    if (guestSessionId && player && player.respawnAt > now) {
      const deadline = player.respawnAt;
      this.pendingRespawns.set(guestSessionId, deadline);
      this.clock.setTimeout(() => {
        if (this.pendingRespawns.get(guestSessionId) === deadline) {
          this.pendingRespawns.delete(guestSessionId);
        }
      }, deadline - now);
    }
    this.controls.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
    if (!player) return;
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

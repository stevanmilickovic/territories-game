import { createHash, randomUUID } from "node:crypto";
import { defineRoom, defineServer, ErrorCode, matchMaker, Room, ServerError, type Client } from "colyseus";
import type {
  ArenaEntryResult,
  StartChallengeResult,
  TerritoryActivity,
  TerritoryChallenge,
} from "../../shared/src/challenges.ts";
import { flagCellCount, type Faction, type FactionFlag, type FactionResult } from "../../shared/src/factions.ts";
import { worldMap } from "../../shared/src/world-map.ts";
import { canAttackTerritory } from "../../shared/src/attack-eligibility.ts";
import { selectAttackOrigin } from "../../shared/src/arena-spawn.ts";
import { getProvinceArena } from "../../shared/src/province-arena.ts";
import { fileURLToPath } from "node:url";
import { InventoryStore } from "./inventory.ts";
import { TerritoryArena } from "./territory-arena.ts";

type WorldClient = Client<{ auth: { displayName: string; inventoryId: string } }>;
type ArenaReservation = Awaited<ReturnType<typeof matchMaker.reserveSeatFor>>;
const hexColor = /^#[0-9a-f]{6}$/i;
const invalidFlag = `Use ${flagCellCount} six-digit hex colors for the flag.`;

function readFlag(value: unknown): FactionFlag | undefined {
  if (!Array.isArray(value) || value.length !== flagCellCount) return;
  const flag: string[] = [];
  for (const cell of value) {
    if (typeof cell !== "string" || cell.length !== 7 || !hexColor.test(cell)) return;
    flag.push(cell.toLowerCase());
  }
  return flag;
}

class WorldRoom extends Room {
  autoDispose = false;
  private nextGuestNumber = 1;
  private readonly factionsByFounder = new Map<string, Faction>();
  private readonly ownership = new Map<string, string | null>(
    worldMap.territories.map(({ id, ownerFactionId }) => [id, ownerFactionId]),
  );
  private readonly challengesByTerritory = new Map<string, Map<string, TerritoryChallenge>>();
  private readonly sideCounts = new Map<string, Record<string, number>>();
  private readonly arenasByTerritory = new Map<string, ReturnType<typeof matchMaker.createRoom>>();

  private readonly inventory = new InventoryStore(process.env.INVENTORY_PATH ?? fileURLToPath(new URL("../inventory.sqlite", import.meta.url)));

  onCreate() {
    this.inventory.onChange = (id, inventory) => {
      for (const client of this.clients) {
        if (client.auth?.inventoryId === id) client.send("inventory", inventory);
      }
    };
  }

  onDispose() {
    this.inventory.close();
  }

  messages = {
    moveItem: (client: WorldClient, move: unknown) =>
      !!client.auth && this.inventory.move(client.auth.inventoryId, move),

    declareAndEnter: async (client: WorldClient, territoryId: unknown): Promise<ArenaEntryResult<ArenaReservation>> => {
      if (!client.auth) return { ok: false, error: "Join the world again before entering an arena." };
      if (this.inventory.inBattle(client.auth.inventoryId)) return { ok: false, error: "Leave your current battle first." };
      const result = this.recordChallenge(client, territoryId);
      if (!result.ok) return result;
      return this.enterArena(client, result.challenge.territoryId, result.challenge.challengerFactionId);
    },

    enterArena: async (client: WorldClient, payload: unknown): Promise<ArenaEntryResult<ArenaReservation>> => {
      if (!client.auth) return { ok: false, error: "Join the world again before entering an arena." };
      if (typeof payload !== "object" || payload === null || !("territoryId" in payload)
        || typeof payload.territoryId !== "string" || !this.ownership.has(payload.territoryId)) {
        return { ok: false, error: "Choose a valid territory." };
      }
      return this.enterArena(client, payload.territoryId, "factionId" in payload ? payload.factionId : undefined);
    },

    createFaction: (client: WorldClient, payload: unknown): FactionResult => {
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        return { ok: false, error: "Provide a faction name and color." };
      }

      const name = "name" in payload && typeof payload.name === "string" ? payload.name.trim() : "";
      if (name.length < 1 || name.length > 40) {
        return { ok: false, error: "Use a faction name between 1 and 40 characters." };
      }

      const color = "color" in payload ? payload.color : undefined;
      if (typeof color !== "string" || color.length !== 7 || !hexColor.test(color)) {
        return { ok: false, error: "Use a six-digit hex color such as #369b72." };
      }

      if (this.factionsByFounder.has(client.sessionId)) {
        return { ok: false, error: "You already founded a faction in this session." };
      }

      const flag = "flag" in payload ? readFlag(payload.flag) : undefined;
      if ("flag" in payload && !flag) return { ok: false, error: invalidFlag };
      return this.saveFaction(client.sessionId, { id: randomUUID(), name, color: color.toLowerCase(), ...(flag ? { flag } : {}) });
    },

    updateFactionFlag: (client: WorldClient, payload: unknown): FactionResult => {
      const faction = this.factionsByFounder.get(client.sessionId);
      if (!faction || typeof payload !== "object" || payload === null || Array.isArray(payload)
        || !("factionId" in payload) || payload.factionId !== faction.id) {
        return { ok: false, error: "You can only edit your own faction flag." };
      }
      const flag = "flag" in payload ? readFlag(payload.flag) : undefined;
      if (!flag) return { ok: false, error: invalidFlag };
      const color = "color" in payload ? payload.color : faction.color;
      if (typeof color !== "string" || !hexColor.test(color)) {
        return { ok: false, error: "Use a six-digit hex color such as #369b72." };
      }
      return this.saveFaction(client.sessionId, { ...faction, flag, color: color.toLowerCase() });
    },
  };

  private recordChallenge(client: WorldClient, territoryId: unknown): StartChallengeResult {
    const faction = this.factionsByFounder.get(client.sessionId);
    if (!faction) return { ok: false, error: "Found a faction before challenging a territory." };
    const territory = worldMap.territories.find(({ id }) => id === territoryId);
    if (!territory) return { ok: false, error: "Choose a valid territory." };

    const challenges = this.challengesByTerritory.get(territory.id) ?? new Map<string, TerritoryChallenge>();
    const existing = challenges.get(faction.id);
    if (existing) return { ok: true, challenge: existing };
    if (!canAttackTerritory(faction.id, territory, this.ownership)) {
      return { ok: false, error: "Choose an adjacent territory your faction does not own." };
    }

    const owned = new Set([...this.ownership].flatMap(([id, owner]) => owner === faction.id ? [id] : []));
    const originTerritoryId = owned.size ? selectAttackOrigin(getProvinceArena(territory.id), owned) : undefined;
    if (owned.size && !originTerritoryId) return { ok: false, error: "There is no usable spawn along your shared border." };
    const challenge = { territoryId: territory.id, challengerFactionId: faction.id, originTerritoryId };
    challenges.set(faction.id, challenge);
    this.challengesByTerritory.set(territory.id, challenges);
    this.broadcast("territoryActivity", this.getTerritoryActivity());
    return { ok: true, challenge };
  }

  private async enterArena(client: WorldClient, territoryId: string, factionId: unknown): Promise<ArenaEntryResult<ArenaReservation>> {
    if (!client.auth) return { ok: false, error: "Join the world again before entering an arena." };
    if (this.inventory.inBattle(client.auth.inventoryId)) return { ok: false, error: "Leave your current battle first." };
    const faction = [...this.factionsByFounder.values()].find(({ id }) => id === factionId);
    if (!faction) return { ok: false, error: "Choose a valid faction." };
    const entryError = this.getArenaEntryError(territoryId, faction.id);
    if (entryError) return { ok: false, error: entryError };

    let arena = this.arenasByTerritory.get(territoryId);
    if (!arena) {
      arena = matchMaker.createRoom("territoryArena", {
        territoryId,
        ownerFactionId: this.ownership.get(territoryId),
      }).then((listing) => {
        const room = matchMaker.getLocalRoomById(listing.roomId);
        if (!(room instanceof TerritoryArena)) throw new Error("Territory arena must be local.");
        room.inventory = this.inventory;
        room.onTerritoryCaptured = (factionId, formerOwnerStillPresent) => {
          this.applyCapture(territoryId, factionId, formerOwnerStillPresent);
        };
        room.onFactionLeft = (factionId) => {
          const challenges = this.challengesByTerritory.get(territoryId);
          if (!challenges?.delete(factionId)) return;
          if (!challenges.size) this.challengesByTerritory.delete(territoryId);
        };
        room.onArenaEmpty = () => {
          this.challengesByTerritory.delete(territoryId);
        };
        room.onSideCountsChanged = counts => {
          if (Object.keys(counts).length) this.sideCounts.set(territoryId, counts);
          else this.sideCounts.delete(territoryId);
          this.broadcast("territoryActivity", this.getTerritoryActivity());
        };
        room.getEntryError = factionId => this.getArenaEntryError(territoryId, factionId);
        room.getAttackOrigin = (factionId) => this.challengesByTerritory.get(territoryId)?.get(factionId)?.originTerritoryId;
        return listing;
      }).catch((error: unknown) => {
        this.arenasByTerritory.delete(territoryId);
        throw error;
      });
      this.arenasByTerritory.set(territoryId, arena);
    }

    try {
      const reservation = await matchMaker.reserveSeatFor(await arena, {}, {
        guestSessionId: client.auth.inventoryId,
        displayName: client.auth.displayName,
        factionId: faction.id,
        color: faction.color,
      });
      return { ok: true, reservation };
    } catch {
      return { ok: false, error: "Could not reserve an arena seat. Try entering again." };
    }
  }

  private saveFaction(founderId: string, faction: Faction): FactionResult {
    this.factionsByFounder.set(founderId, faction);
    this.broadcast("factions", [...this.factionsByFounder.values()]);
    return { ok: true, faction };
  }

  private getArenaEntryError(territoryId: string, factionId: string) {
    if (this.ownership.get(territoryId) === factionId) return;
    if (!this.challengesByTerritory.get(territoryId)?.has(factionId)) {
      return "That faction is not contesting this territory.";
    }
  }

  private applyCapture(territoryId: string, factionId: string, formerOwnerStillPresent: boolean) {
    const formerOwner = this.ownership.get(territoryId);
    if (formerOwner === factionId) return;

    const challenges = this.challengesByTerritory.get(territoryId)
      ?? new Map<string, TerritoryChallenge>();
    challenges.delete(factionId);
    if (formerOwner && formerOwnerStillPresent) {
      // The former defender can keep contesting the arena after losing ownership.
      challenges.set(formerOwner, {
        territoryId,
        challengerFactionId: formerOwner,
      });
    }
    if (challenges.size) this.challengesByTerritory.set(territoryId, challenges);
    else this.challengesByTerritory.delete(territoryId);
    this.ownership.set(territoryId, factionId);
    this.broadcast("territoryActivity", this.getTerritoryActivity());
  }

  private getTerritoryActivity(): TerritoryActivity {
    return {
      owners: Object.fromEntries(this.ownership),
      sideCounts: Object.fromEntries(this.sideCounts),
      challenges: Array.from(this.challengesByTerritory.values()).flatMap(
        (challenges) => [...challenges.values()],
      ),
    };
  }

  onAuth(_client: WorldClient, options: { username?: unknown; inventoryKey?: unknown }) {
    const key = options.inventoryKey;
    if (key !== undefined && (typeof key !== "string" || !/^[a-f0-9-]{36}$/.test(key))) {
      throw new ServerError(ErrorCode.AUTH_FAILED, "Invalid inventory key.");
    }
    const inventoryId = createHash("sha256").update(key ?? randomUUID()).digest("hex");
    if (options.username === undefined) {
      return { inventoryId, displayName: `Guest ${this.nextGuestNumber++}` };
    }

    const displayName = typeof options.username === "string" ? options.username.trim().normalize("NFC") : "";
    const length = [...displayName].length;
    if (length < 3 || length > 24) {
      throw new ServerError(ErrorCode.AUTH_FAILED, "Use a username between 3 and 24 characters.");
    }
    if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_ -]*$/u.test(displayName)) {
      throw new ServerError(ErrorCode.AUTH_FAILED, "Start with a letter or number and use only letters, numbers, spaces, hyphens, or underscores.");
    }
    return { displayName, inventoryId };
  }

  onJoin(client: WorldClient) {
    if (!client.auth) throw new Error("Missing world display name.");
    client.send("inventory", this.inventory.read(client.auth.inventoryId));
    client.send("displayName", client.auth.displayName);
    client.send("factions", [...this.factionsByFounder.values()]);
    client.send("territoryActivity", this.getTerritoryActivity());
  }
}

const server = defineServer({
  rooms: {
    world: defineRoom(WorldRoom),
    territoryArena: defineRoom(TerritoryArena),
  },
});

await server.listen(2567, "127.0.0.1");

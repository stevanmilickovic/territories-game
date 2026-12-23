import { arenaPlayerRadius, type ArenaPoint } from "../../shared/src/arena.ts";
import { GroundItem, type ArenaPlayer, type ArenaState } from "../../shared/src/arena-schema.ts";
import { isItem, pickupError, type Item } from "../../shared/src/gear.ts";
import { canTraverseArena, containsArenaPoint, type ProvinceArena } from "../../shared/src/province-arena.ts";

type Player = InstanceType<typeof ArenaPlayer>;
const respawnMs = 30_000;

export class BattleLoot {
  private serial = 0;
  private readonly spawns = new Map<string, { point: ArenaPoint; item: Item }>();
  private readonly pending = new Map<string, number>();

  private place(state: ArenaState, point: ArenaPoint, item: Item) {
    const id = String(++this.serial);
    state.loot.set(id, new GroundItem({ x: point.x, y: point.y, item }));
    return id;
  }

  // A defending garrison alone does not start a battle.
  refresh(state: ArenaState, layout: ProvinceArena) {
    const attacker = [...state.players.values()].find(p => p.factionId !== state.ownerFactionId);
    if (!state.players.size) state.loot.clear();
    if (state.battle === !!attacker) return;
    state.battle = !!attacker;
    if (!attacker) {
      for (const id of this.spawns.keys()) state.loot.delete(id);
      this.spawns.clear();
      this.pending.clear();
      return;
    }
    // Keep a pair near the first approach and another near the flag.
    for (let i = 0; i < 16; i++) {
      const anchor = i < 2 ? attacker : layout.capturePoint;
      for (let attempt = 0; attempt < 200; attempt++) {
        const nearby = i < 4 && attempt < 100;
        const point = nearby
          ? { x: anchor.x + Math.random() * 340 - 170, y: anchor.y + Math.random() * 340 - 170 }
          : { x: Math.random() * layout.width, y: Math.random() * layout.height };
        if (!containsArenaPoint(layout.edges, point, 50)) continue;
        if (nearby && !canTraverseArena(layout.edges, anchor, point, arenaPlayerRadius, layout.trees)) continue;
        if (layout.trees.some(t => Math.hypot(point.x - t.x, point.y - t.y) < t.radius + 24)) continue;
        if ([layout.capturePoint, attacker, ...state.loot.values()].some(p => Math.hypot(point.x - p.x, point.y - p.y) < 60)) continue;
        const item = i % 2 ? "shield" : "sword";
        this.spawns.set(this.place(state, point, item), { point, item });
        break;
      }
    }
  }

  update(state: ArenaState, now: number) {
    for (const [id, due] of this.pending) {
      if (due > now) continue;
      const spawn = this.spawns.get(id)!;
      this.spawns.delete(id);
      this.pending.delete(id);
      this.spawns.set(this.place(state, spawn.point, spawn.item), spawn);
    }
  }

  pickup(state: ArenaState, layout: ProvinceArena, player: Player, id: string, now: number) {
    const drop = state.loot.get(id);
    if (!drop || pickupError(layout, player, drop)) return false;
    player.gear[player.gear.indexOf("")] = drop.item;
    state.loot.delete(id);
    if (this.spawns.has(id)) this.pending.set(id, now + respawnMs);
    return true;
  }

  drop(state: ArenaState, layout: ProvinceArena, player: Player, index: number) {
    const item = player.gear[index];
    if (!isItem(item)) return;
    const angle = player.aim + (index ? -1 : 1) * Math.PI / 2;
    const point = { x: player.x + Math.cos(angle) * 20, y: player.y + Math.sin(angle) * 20 };
    this.place(state, canTraverseArena(layout.edges, player, point, 2, layout.trees) ? point : player, item);
    player.gear[index] = "";
  }

  dropAll(state: ArenaState, layout: ProvinceArena, player: Player) {
    for (let i = player.gear.length - 1; i >= 0; i--) this.drop(state, layout, player, i);
  }
}

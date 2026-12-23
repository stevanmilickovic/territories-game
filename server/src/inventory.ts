import { DatabaseSync } from "node:sqlite";
import { emptyLoadout, fits, isItem, loadoutLimit, stashSize, validMove, type Inventory, type Item, type Slot } from "../../shared/src/gear.ts";

const total = stashSize + loadoutLimit;

function fillStash(inventory: Inventory, item: Item) {
  const index = inventory.slots.indexOf("", loadoutLimit);
  if (index < 0) return false;
  inventory.slots[index] = item;
  return true;
}

function migrate(old?: { stock: Record<Item, number>; loadout: Item[] }): Inventory {
  const inventory: Inventory = { slots: Array(total).fill(""), revision: 0, overflow: [] };
  if (old) {
    old.loadout.forEach((item, index) => {
      inventory.slots[index] = item;
      old.stock[item]--;
    });
    for (const [item, count] of Object.entries(old.stock)) {
      if (!isItem(item)) continue;
      for (let i = 0; i < count; i++) {
        if (!fillStash(inventory, item)) inventory.overflow.push(item);
      }
    }
  }
  return inventory;
}

// One world server owns all local arenas. Only the stash survives a server restart.
export class InventoryStore {
  private readonly db: DatabaseSync;
  private readonly active = new Map<string, string>();
  onChange?: (id: string, inventory: Inventory) => void;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS inventory (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  }

  read(id: string): Inventory {
    const row = this.db.prepare("SELECT data FROM inventory WHERE id = ?").get(id);
    const data = row && JSON.parse(String(row.data));
    return data?.slots ? data : migrate(data);
  }

  private save(id: string, inventory: Inventory) {
    while (inventory.overflow.length && fillStash(inventory, inventory.overflow[0])) inventory.overflow.shift();
    inventory.revision++;
    this.db.prepare("INSERT OR REPLACE INTO inventory (id, data) VALUES (?, ?)").run(id, JSON.stringify(inventory));
    this.onChange?.(id, inventory);
  }

  inBattle(id: string) {
    return this.active.has(id);
  }

  move(id: string, move: unknown) {
    if (this.active.has(id) || !validMove(move, total) || !("revision" in move)) return false;
    const inventory = this.read(id);
    const { from, to } = move;
    const slots = inventory.slots;
    if (inventory.revision !== move.revision || !slots[from]) return false;
    if (to === -1) slots[from] = "";
    else [slots[from], slots[to]] = [slots[to], slots[from]];
    if (!fits(slots.slice(0, loadoutLimit))) return false;
    this.save(id, inventory);
    return true;
  }

  // Debit on actual admission, never on a reservation that may expire unused.
  enter(id: string, session: string, fallen: boolean) {
    if (this.active.has(id)) return;
    const inventory = this.read(id);
    const gear = fallen ? emptyLoadout() : inventory.slots.slice(0, loadoutLimit);
    if (gear.some(Boolean)) {
      inventory.slots.fill("", 0, loadoutLimit);
      this.save(id, inventory);
    }
    this.active.set(id, session);
    return gear;
  }

  leave(id: string, session: string, recovered: Slot[]) {
    if (this.active.get(id) !== session) return;
    if (recovered.some(Boolean)) {
      const inventory = this.read(id);
      // Full stash: leave remaining items equipped in their original slots.
      recovered.forEach((item, index) => {
        if (!item || fillStash(inventory, item)) return;
        if (inventory.slots[index]) inventory.overflow.push(item);
        else inventory.slots[index] = item;
      });
      this.save(id, inventory);
    }
    this.active.delete(id);
  }

  close() {
    this.db.close();
  }
}

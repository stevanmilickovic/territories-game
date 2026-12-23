import { useState } from "react";
import type { Room } from "@colyseus/sdk";
import { loadoutLimit, type Inventory } from "../../shared/src/gear";
import { GearSlots } from "./GearSlots";

export function InventoryPanel({ inventory, room }: { inventory: Inventory; room: Room }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { slots, revision, overflow } = inventory;
  const count = slots.slice(0, loadoutLimit).filter(Boolean).length;

  async function move(from: number, to: number) {
    if (to === -1 && !window.confirm(`Permanently discard this ${slots[from]}?`)) return;
    setPending(true);
    setError("");
    try {
      if (!await room.request("moveItem", { from, to, revision })) {
        setError("Cannot move item. Check your free hands and available slots.");
      }
    } catch {
      setError("Could not save your loadout.");
    } finally {
      setPending(false);
    }
  }

  return <details className="world-overlay inventory-panel">
    <summary>Inventory · {count}/{loadoutLimit} equipped</summary>
    <div className="overlay-content">
      <strong>Next battle</strong>
      <GearSlots key={revision} slots={slots} disabled={pending} move={move} />
      {!count && <p>An empty loadout gives you a short spear.</p>}
      {error && <p role="alert">{error}</p>}
      {overflow.length > 0 && <p>{overflow.length} saved items will fill open stash slots.</p>}
      <p>Drag to swap or drag outside to discard. Two hands and up to three clothing items.</p>
      <p>Saved for this browser. Clearing site data loses access.</p>
    </div>
  </details>;
}

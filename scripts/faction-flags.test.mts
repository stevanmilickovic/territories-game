import { expect, it } from "vitest";
import { editableFactionFlag, factionFlag, flagSize } from "../shared/src/factions.ts";

it("preserves existing flags until their art is copied into the larger editor", () => {
  const legacy = Array.from({ length: 36 }, (_, index) => `#${index.toString(16).padStart(6, "0")}`);
  const faction = { flag: legacy };
  expect(factionFlag(faction)).toBe(legacy);

  const expanded = editableFactionFlag(faction);
  expect(expanded).toHaveLength(81);
  for (let row = 0; row < 6; row++) {
    const start = (row + 1) * flagSize + 1;
    expect(expanded.slice(start, start + 6)).toEqual(legacy.slice(row * 6, (row + 1) * 6));
  }
  expect(expanded[0]).toBe("#808080");
  expect(expanded[80]).toBe("#808080");
});

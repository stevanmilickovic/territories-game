const legacyFlagSize = 6;
export const flagSize = 9;
export const flagCellCount = flagSize ** 2;
const blankFlagColor = "#808080";

// Cells are stored left to right, starting with the top row.
export type FactionFlag = readonly string[];
export type Faction = { id: string; name: string; color: string; flag?: FactionFlag };

export function factionFlag(faction: Pick<Faction, "flag"> = {}): FactionFlag {
  return faction.flag ?? Array<string>(flagCellCount).fill(blankFlagColor);
}

export function editableFactionFlag(faction: Pick<Faction, "flag">): FactionFlag {
  const flag = factionFlag(faction);
  if (flag.length !== legacyFlagSize ** 2) return flag;

  const expanded = Array<string>(flagCellCount).fill(blankFlagColor);
  const inset = Math.floor((flagSize - legacyFlagSize) / 2);
  for (const [index, color] of flag.entries()) {
    const column = inset + index % legacyFlagSize;
    const row = inset + Math.floor(index / legacyFlagSize);
    expanded[row * flagSize + column] = color;
  }
  return expanded;
}

export type FactionResult =
  | { ok: true; faction: Faction }
  | { ok: false; error: string };

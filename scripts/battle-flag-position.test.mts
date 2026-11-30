import { describe, expect, it } from "vitest";
import { battleFlagSize, groupBattleFlags } from "../client/src/battle-flag-position.ts";

describe("map battle flags", () => {
  it("groups a chain of overlapping attacker buttons", () => {
    const flags = [
      { id: "first", x: 20, y: 80, defender: false },
      { id: "second", x: 40, y: 80, defender: false },
      { id: "third", x: 60, y: 80, defender: false },
      { id: "separate", x: 120, y: 80, defender: false },
    ];

    const groups = groupBattleFlags(flags, 320);
    expect(groups.map(marker => marker.flags.map(flag => flag.id))).toEqual([
      ["first", "second", "third"], ["separate"],
    ]);
  });

  it("keeps the defender separate from attackers sharing its position", () => {
    const attacker = { x: 80, y: 80, defender: false };
    const defender = { ...attacker, defender: true };
    const [group, center] = groupBattleFlags([attacker, attacker, defender], 240);

    expect(group.flags).toEqual([attacker, attacker]);
    expect(center).toEqual({ x: 120, y: 120, flags: [defender] });
    expect(Math.max(Math.abs(group.x - center.x), Math.abs(group.y - center.y)))
      .toBeGreaterThanOrEqual(battleFlagSize);
  });

  it("keeps edge buttons inside the square and below the map controls", () => {
    const [top, bottom] = groupBattleFlags([
      { x: 0, y: 0, defender: false },
      { x: 160, y: 160, defender: false },
    ], 220);

    expect(top.x - battleFlagSize / 2).toBe(0);
    expect(top.y - battleFlagSize / 2).toBeGreaterThanOrEqual(52);
    expect(bottom.x + battleFlagSize / 2).toBe(220);
    expect(bottom.y + battleFlagSize / 2).toBe(220);
  });
});

import type { TerritoryChallenge } from "../../shared/src/challenges";
import { worldMap } from "../../shared/src/world-map";

type Province = (typeof worldMap.territories)[number];

export function battleFlagPosition(province: Province, challenge?: TerritoryChallenge, index = 0, total = 1) {
  const [centerX, centerY] = province.seed;
  if (!challenge) return { x: centerX, y: centerY };
  const origin = challenge.originTerritoryId;
  const border = origin && worldMap.borderPaths.find(({ kind, territoryIds }) =>
    kind === "shared" && territoryIds.some(id => id === origin) && territoryIds.some(id => id === province.id));
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", border ? border.path : province.path);
  const fraction = border ? 0.5 : (index + 0.5) / total;
  const point = shape.getPointAtLength(shape.getTotalLength() * fraction);
  return { x: point.x * 0.85 + centerX * 0.15, y: point.y * 0.85 + centerY * 0.15 };
}

export const battleFlagSize = 44;
const mapControlClearance = 56;

export function groupBattleFlags<T extends { x: number; y: number; defender: boolean }>(
  flags: readonly T[], viewportSize: number,
) {
  const half = battleFlagSize / 2;
  const clamp = (position: number) => Math.max(half, Math.min(viewportSize - half, position));
  const clampY = (position: number) => clamp(Math.max(
    Math.min(mapControlClearance + half, viewportSize - half), position,
  ));
  const positioned = flags.map(flag => ({
    flag,
    x: clamp(flag.x / worldMap.width * viewportSize),
    y: (flag.defender ? clamp : clampY)(flag.y / worldMap.height * viewportSize),
  }));
  const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) < battleFlagSize && Math.abs(a.y - b.y) < battleFlagSize;
  const defender = positioned.find(({ flag }) => flag.defender);
  const attackers = positioned.filter(({ flag }) => !flag.defender);
  const groups = [];
  while (attackers.length) {
    const first = attackers.shift()!;
    const group = [first];
    for (const member of group) {
      for (let index = attackers.length - 1; index >= 0; index--) {
        if (overlaps(member, attackers[index])) group.push(attackers.splice(index, 1)[0]);
      }
    }
    groups.push(group);
  }

  const markers = groups.map(group => {
    const anchor = group.find(position => !defender || !overlaps(position, defender)) ?? group[0];
    return { x: anchor.x, y: anchor.y, flags: group.map(({ flag }) => flag) };
  });
  if (defender) {
    for (const marker of markers) {
      if (!overlaps(marker, defender)) continue;
      const candidates = [
        { x: defender.x - battleFlagSize, y: marker.y },
        { x: defender.x + battleFlagSize, y: marker.y },
        { x: marker.x, y: defender.y - battleFlagSize },
        { x: marker.x, y: defender.y + battleFlagSize },
      ].filter(({ x, y }) => x === clamp(x) && y === clampY(y));
      const clear = candidates.filter(point => markers.every(other => other === marker || !overlaps(point, other)));
      const nearest = (clear.length ? clear : candidates).sort((a, b) =>
        Math.hypot(a.x - marker.x, a.y - marker.y) - Math.hypot(b.x - marker.x, b.y - marker.y));
      if (nearest[0]) Object.assign(marker, nearest[0]);
    }
    // Moving away from the defender can bring separate attacker groups together.
    for (let index = markers.length - 1; index >= 0; index--) {
      const marker = markers[index];
      const other = markers.find((candidate, prior) => prior < index && overlaps(marker, candidate));
      if (!other) continue;
      other.flags.push(...marker.flags);
      markers.splice(index, 1);
    }
    markers.push({ x: defender.x, y: defender.y, flags: [defender.flag] });
  }
  return markers;
}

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

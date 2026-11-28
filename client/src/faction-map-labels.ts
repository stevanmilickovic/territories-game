import type { Faction } from "../../shared/src/factions";
import { worldMap } from "../../shared/src/world-map";
import type { MapLabel } from "./MapLabels";

export function factionMapLabels(
  owners: Readonly<Record<string, string | null>>,
  factions: readonly Faction[],
): MapLabel[] {
  const provinces = new Map(worldMap.territories.map(province => [province.id, province]));
  const factionsById = new Map(factions.map(faction => [faction.id, faction]));
  const visited = new Set<string>();
  const labels: MapLabel[] = [];
  for (const province of provinces.values()) {
    const ownerId = owners[province.id];
    const faction = ownerId ? factionsById.get(ownerId) : undefined;
    if (!faction || visited.has(province.id)) continue;
    const region = [province];
    visited.add(province.id);
    for (const member of region) {
      for (const neighborId of member.neighborIds) {
        const neighbor = provinces.get(neighborId);
        if (!neighbor || owners[neighborId] !== ownerId || visited.has(neighborId)) continue;
        visited.add(neighborId);
        region.push(neighbor);
      }
    }
    const anchors = region.map(({ labelAnchor: [x, y] }) => [x, y] as const);
    const anchor: [number, number] = [
      anchors.reduce((sum, [x]) => sum + x, 0) / anchors.length,
      anchors.reduce((sum, [, y]) => sum + y, 0) / anchors.length,
    ];
    labels.push({
      id: province.id,
      name: faction.name,
      anchor,
      alternateAnchors: anchors,
      outlineIds: region.map(({ id }) => id),
      fontSize: Math.min(11, 5.5 + Math.sqrt(region.length - 1) * 2.5),
      factionId: faction.id,
    });
  }
  return labels;
}

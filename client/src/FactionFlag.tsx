import { factionFlag, type Faction } from "../../shared/src/factions";

export function FactionFlag({ faction }: { faction: Pick<Faction, "name" | "flag"> }) {
  const flag = factionFlag(faction);
  const size = Math.sqrt(flag.length);
  return (
    <svg className="faction-flag" viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={`${faction.name} flag`} shapeRendering="crispEdges">
      {flag.map((color, index) => (
        <rect key={index} x={index % size} y={Math.floor(index / size)} width="1" height="1" fill={color} />
      ))}
    </svg>
  );
}

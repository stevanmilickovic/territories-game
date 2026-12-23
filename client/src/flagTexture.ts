import * as THREE from "three";
import { factionFlag, type Faction } from "../../shared/src/factions";

export function flagTexture(owner?: Faction) {
  const cells = factionFlag(owner);
  const size = Math.sqrt(cells.length);
  const data = new Uint8Array(cells.length * 4);
  cells.forEach((cell, index) => {
    const color = parseInt(cell.slice(1), 16);
    data.set([color >> 16, color >> 8, color, 255], index * 4);
  });
  const texture = new THREE.DataTexture(data, size, size);
  texture.flipY = true;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

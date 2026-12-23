import * as THREE from "three";
import { arenaCaptureRadius } from "../../shared/src/arena";
import { factionFlag, type Faction } from "../../shared/src/factions";
import { containsArenaPoint, type ProvinceArena } from "../../shared/src/province-arena";
import { seededRandom } from "../../shared/src/seeded-random";
import { disposeMeshes, part } from "./Soldier";

// Use the same even-odd fill as the minimap, including islands inside holes.
export function provinceFloor(rings: ProvinceArena["rings"]) {
  const contours = rings.map(ring => ({
    ring,
    edges: ring.slice(1).map((to, index) => ({ from: ring[index], to })),
    shape: new THREE.Shape(ring.slice(0, -1).map(p => new THREE.Vector2(p.x, -p.y))),
  }));
  const nesting = contours.map(contour => ({
    ...contour,
    parents: contours.filter(other => other !== contour && containsArenaPoint(other.edges, contour.ring[0])),
  }));
  const shapes = [];
  for (const contour of nesting) {
    if (contour.parents.length % 2) continue;
    for (const hole of nesting) {
      if (hole.parents.length === contour.parents.length + 1 && hole.parents.some(p => p.shape === contour.shape)) {
        contour.shape.holes.push(hole.shape);
      }
    }
    shapes.push(contour.shape);
  }
  return new THREE.ShapeGeometry(shapes).rotateX(-Math.PI / 2);
}

function meadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const random = seededRandom(41);
  ctx.fillStyle = "#8fa75c";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 1250; i++) {
    const x = random() * 512, y = random() * 512;
    const size = i < 350 ? 8 + random() * 32 : 1 + random() * 3;
    ctx.fillStyle = i < 350 ? (i % 2 ? "#405b2512" : "#ffe48319") : (i % 3 ? "#4d672958" : "#ffffa775");
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + size, y + size * 0.15);
    ctx.lineTo(x + random() * size, y + size * 0.72);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / 300);
  return texture;
}

export function battlefield(parent: HTMLDivElement, layout: ProvinceArena) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const canvas = renderer.domElement;
  parent.append(canvas);
  const camera = new THREE.OrthographicCamera(-220, 220, 220, -220, 1, 1600);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = parent;
    if (!width || !height) return;
    const halfWidth = camera.top * width / height;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(parent);
  resize();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#347983");
  const sun = new THREE.DirectionalLight("#fff1d1", 2.15);
  sun.position.set(-4, 8, 3);
  scene.add(sun, new THREE.HemisphereLight("#fffdf2", "#b8bda2", 1.95));
  const floor = part(scene, provinceFloor(layout.rings), "#ffffff", 0, 0, 0);
  floor.material.map = meadow();
  const rim = [];
  for (const { from, to } of layout.edges) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const dx = Math.sin(angle) * 1.6, dz = -Math.cos(angle) * 1.6;
    const a = [from.x + dx, 0.1, from.y + dz], b = [from.x - dx, 0.1, from.y - dz];
    const c = [to.x + dx, 0.1, to.y + dz], d = [to.x - dx, 0.1, to.y - dz];
    rim.push(...a, ...b, ...c, ...c, ...b, ...d);
  }
  const coast = new THREE.BufferGeometry();
  coast.setAttribute("position", new THREE.Float32BufferAttribute(rim, 3));
  coast.computeVertexNormals();
  part(scene, coast, "#e2c988", 0, 0, 0);
  const random = seededRandom(16);
  const trees = new THREE.Group();
  for (const tree of layout.trees) {
    const pine = new THREE.Group();
    pine.position.set(tree.x, 0, tree.y);
    pine.scale.y = 0.8 + random() * 0.45;
    trees.add(pine);
    part(pine, new THREE.CylinderGeometry(4, 7, 18, 7), "#775636", 0, 9, 0);
    for (const [level, shade] of ["#215844", "#317454", "#539055"].entries()) {
      part(pine, new THREE.ConeGeometry(18 - level * 3, 29, 7), shade, 0, 24 + level * 10, 0);
    }
    const shadow = part(pine, new THREE.CircleGeometry(17, 10), "#647b42", 5, 0.1, -4);
    shadow.rotation.x = -Math.PI / 2;
  }
  scene.add(trees);
  const { x, y } = layout.capturePoint;
  part(scene, new THREE.RingGeometry(arenaCaptureRadius - 1, arenaCaptureRadius, 64),
    "#fff2ab", x, 0.25, y).rotation.x = -Math.PI / 2;
  part(scene, new THREE.CylinderGeometry(1, 1.5, 56, 8), "#81522a", x, 28, y);
  part(scene, new THREE.OctahedronGeometry(3), "#ffca60", x, 57, y);
  const banner = part(scene, new THREE.PlaneGeometry(22, 22), "#ffffff", x + 12, 44, y);
  banner.material.transparent = true;
  banner.material.depthWrite = false;
  banner.rotation.x = -Math.PI / 4;
  let previousOwner: Faction | undefined;
  function setOwner(owner?: Faction) {
    if (banner.material.map && previousOwner === owner) return;
    previousOwner = owner;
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
    banner.material.map?.dispose();
    banner.material.map = texture;
    banner.material.needsUpdate = true;
  }

  return { renderer, camera, scene, canvas, setOwner, banner, dispose() {
    observer.disconnect();
    disposeMeshes(scene);
    renderer.dispose();
    canvas.remove();
  }};
}

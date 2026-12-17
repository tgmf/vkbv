// Parts (build/parts.ts) to geometry: each primitive in low poly, flat shaded, with two vertex colours,
// the sunny one (`color`) and the rain one (`colorRain`), in linear space. Parts of one layer and region
// are merged into one geometry, so the static world costs a few draw calls.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Matrix4,
  SphereGeometry,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Part, Shape } from './build/parts';
import { EXTRA, RAIN_GREY, RAIN_MIX, WORLD, type ColourKey } from './palette';

/** A shape to draw with its colours, as sRGB hex. */
export interface Solid {
  shape: Shape;
  at: readonly [number, number, number];
  size: readonly [number, number, number];
  rot: number;
  sunny: string;
  rain: string;
  tint: number;
}

/** A palette key's sunny and rain colours. */
export function coloursOf(key: ColourKey): { sunny: string; rain: string } {
  if (key in WORLD) {
    const w = WORLD[key as keyof typeof WORLD];
    return { sunny: w.sunny, rain: w.rain };
  }
  const sunny = EXTRA[key as keyof typeof EXTRA];
  return {
    sunny,
    rain: '#' + new Color(sunny).lerp(new Color(RAIN_GREY), RAIN_MIX).getHexString(),
  };
}

export const solidOf = (p: Part): Solid => ({ ...p, ...coloursOf(p.colour) });

/** Unit shapes with their base at y = 0, non-indexed so normals stay flat. */
const UNIT: Record<Shape, BufferGeometry> = {
  box: new BoxGeometry(1, 1, 1).translate(0, 0.5, 0).toNonIndexed(),
  cylinder: new CylinderGeometry(0.5, 0.5, 1, 10).translate(0, 0.5, 0).toNonIndexed(),
  cone: new ConeGeometry(0.5, 1, 10).translate(0, 0.5, 0).toNonIndexed(),
  sphere: new SphereGeometry(0.5, 10, 7).translate(0, 0.5, 0).toNonIndexed(),
  gable: gable(),
};

/** A triangular prism: base 1 × 1 at y = 0, ridge at y = 1 along z. */
function gable(): BufferGeometry {
  const a = [-0.5, 0, -0.5];
  const b = [0.5, 0, -0.5];
  const t = [0, 1, -0.5];
  const a2 = [-0.5, 0, 0.5];
  const b2 = [0.5, 0, 0.5];
  const t2 = [0, 1, 0.5];
  const tris = [
    [a2, b2, t2], // front
    [b, a, t], // back
    [a, a2, t2], // left slope
    [a, t2, t],
    [b2, b, t], // right slope
    [b2, t, t2],
    [a, b, b2], // bottom
    [a, b2, a2],
  ];
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(tris.flat(2)), 3));
  return g;
}

const m = new Matrix4();
const s = new Matrix4();
const r = new Matrix4();
const sunny = new Color();
const rain = new Color();

/** One geometry for a list of shapes (null for none). */
export function geometryOf(solids: readonly Solid[]): BufferGeometry | null {
  if (solids.length === 0) return null;
  const parts = solids.map((p) => {
    const g = UNIT[p.shape].clone();
    m.makeTranslation(p.at[0], p.at[1], p.at[2])
      .multiply(r.makeRotationY(p.rot))
      .multiply(s.makeScale(p.size[0], p.size[1], p.size[2]));
    g.applyMatrix4(m);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    sunny.set(p.sunny).multiplyScalar(p.tint);
    rain.set(p.rain).multiplyScalar(p.tint);
    const cs = new Float32Array(n * 3);
    const cr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      cs.set([sunny.r, sunny.g, sunny.b], i * 3);
      cr.set([rain.r, rain.g, rain.b], i * 3);
    }
    g.setAttribute('color', new BufferAttribute(cs, 3));
    g.setAttribute('colorRain', new BufferAttribute(cr, 3));
    return g;
  });
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

/** The parts grouped by layer and region, in first-seen order. */
export function groups(parts: readonly Part[]): Map<string, Part[]> {
  const out = new Map<string, Part[]>();
  for (const p of parts) {
    const key = p.layer === 'static' ? `static|${p.region}|${p.cast ? 1 : 0}` : p.layer;
    const list = out.get(key);
    if (list) list.push(p);
    else out.set(key, [p]);
  }
  return out;
}

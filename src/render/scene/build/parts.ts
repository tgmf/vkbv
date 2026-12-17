// The alpha scene's world as plain data (M8.6): a list of parts, each one primitive shape with a palette
// colour. No three.js here, so the generator is a pure function a unit test can compare; ../mesh.ts turns
// the parts into merged geometry.
import type { ColourKey } from '../palette';

export type Shape = 'box' | 'gable' | 'cylinder' | 'cone' | 'sphere';

/**
 * Where a part goes: `static` is merged per region; `puddle` fades in with the rain; `sea` waves;
 * `object:<id>` is one object's prop (pulses, opacity = P(visible)); `closed:<edge>` a barrier across an
 * edge with a `when` (opacity = P(closed)).
 */
export type Layer = 'static' | 'puddle' | 'sea' | `object:${string}` | `closed:${string}`;

export interface Part {
  /** What it belongs to: `node:<id>`, `object:<id>`, `edge:<id>`, `decor:<i>` or `ground`. */
  owner: string;
  region: string;
  layer: Layer;
  shape: Shape;
  /** The centre of its base, in metres (x east, y up, z south). */
  at: [number, number, number];
  /** Width (x), height (y), depth (z); a cylinder, cone or sphere spans them as an ellipse. */
  size: [number, number, number];
  /** Turn about y, radians. */
  rot: number;
  colour: ColourKey;
  /** A lightness factor on the colour (a roof's small variation); 1 = as the palette says. */
  tint: number;
  /** Casts a shadow (everything but flat ground). */
  cast: boolean;
}

/** A part in a prop's own space: base centre at the origin, front toward +z. */
export interface Local {
  shape: Shape;
  at: [number, number, number];
  size: [number, number, number];
  rot?: number;
  colour: ColourKey;
  tint?: number;
}

/** Places local parts at (x, z), turned by `rot` radians, raised by `y`. */
export function place(
  parts: readonly Local[],
  x: number,
  z: number,
  rot: number,
  base: Omit<Part, 'shape' | 'at' | 'size' | 'rot' | 'colour' | 'tint' | 'cast'>,
  y = 0,
): Part[] {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return parts.map((p) => ({
    ...base,
    shape: p.shape,
    // a turn by `rot` about y: x' = x cos + z sin, z' = -x sin + z cos (three.js's rotation.y)
    at: [
      round(x + p.at[0] * cos + p.at[2] * sin),
      round(y + p.at[1]),
      round(z - p.at[0] * sin + p.at[2] * cos),
    ],
    size: [round(p.size[0]), round(p.size[1]), round(p.size[2])],
    rot: round(rot + (p.rot ?? 0)),
    colour: p.colour,
    tint: round(p.tint ?? 1),
    cast: true,
  }));
}

/** Six decimals: the same content gives the same numbers on every engine. */
export const round = (v: number) => Math.round(v * 1e6) / 1e6;

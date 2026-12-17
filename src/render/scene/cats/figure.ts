// A cat as a simple 3D figure (docs/art-brief.md §A): a rounded body on four small legs, a head with two
// ears, two dot eyes and a muzzle, a tail of a few segments, in its `look` colours, with its accessories
// (glasses, a scarf, a hard hat, long whiskers, a bag, an apron, a torn ear) as simple shapes. Three
// pieces so poses can move them: the body (origin on the ground under its middle, facing +z), the head
// (origin at the neck) and the tail (origin at its root). A ghost is the same figure without eyes.
import type { BufferGeometry } from 'three/webgpu';
import { MAGIC } from '../palette';
import { geometryOf, type Solid } from '../mesh';
import type { Shape } from '../build/parts';

/** Where the head and tail hang on the body. */
export const NECK: [number, number, number] = [0, 0.66, 0.42];
export const TAIL_ROOT: [number, number, number] = [0, 0.55, -0.48];
/** The figure's height, for labels, bubbles and picking. */
export const CAT_H = 1.15;

export interface FigureGeometry {
  body: BufferGeometry;
  head: BufferGeometry;
  tail: BufferGeometry;
}

type Look = Readonly<Record<string, string | boolean>>;

export function figureGeometry(look: Look, ghost: boolean): FigureGeometry {
  const fur = typeof look['fur'] === 'string' ? look['fur'] : '#888888';
  const accent = typeof look['accent'] === 'string' ? look['accent'] : '#ffffff';
  const ink = MAGIC.ink;
  const part = (
    shape: Shape,
    at: [number, number, number],
    size: [number, number, number],
    colour: string,
  ): Solid => ({ shape, at, size, rot: 0, sunny: colour, rain: colour, tint: 1 });

  const body: Solid[] = [
    part('sphere', [0, 0.24, 0], [0.62, 0.52, 1.0], fur),
    part('sphere', [0, 0.3, 0.36], [0.42, 0.36, 0.24], accent),
    ...[-0.18, 0.18].flatMap((x) => [
      part('cylinder', [x, 0, 0.28], [0.14, 0.32, 0.14], fur),
      part('cylinder', [x, 0, -0.28], [0.14, 0.32, 0.14], fur),
    ]),
  ];
  if (typeof look['scarf'] === 'string')
    body.push(
      part('cylinder', [0, 0.56, 0.38], [0.5, 0.14, 0.36], look['scarf']),
      part('box', [0.12, 0.3, 0.52], [0.12, 0.3, 0.04], look['scarf']),
    );
  if (look['apron']) body.push(part('box', [0, 0.22, 0.47], [0.44, 0.36, 0.05], accent));
  if (look['bag']) body.push(part('box', [0.34, 0.36, -0.05], [0.12, 0.28, 0.34], '#8a6a4c'));

  // the head, its origin at the neck
  const head: Solid[] = [
    part('sphere', [0, -0.06, 0.1], [0.56, 0.48, 0.5], fur),
    part('sphere', [0, 0.02, 0.3], [0.24, 0.15, 0.12], accent),
    part('cone', [-0.15, 0.32, 0.06], [0.18, look['ear'] === 'torn' ? 0.13 : 0.22, 0.12], fur),
    part('cone', [0.15, 0.32, 0.06], [0.18, 0.22, 0.12], fur),
  ];
  if (!ghost)
    head.push(
      ...[-0.11, 0.11].map((x) => part('sphere', [x, 0.13, 0.33], [0.07, 0.09, 0.05], ink)),
    );
  if (look['glasses'])
    head.push(
      part('box', [-0.11, 0.1, 0.36], [0.15, 0.12, 0.02], ink),
      part('box', [0.11, 0.1, 0.36], [0.15, 0.12, 0.02], ink),
      part('box', [0, 0.15, 0.36], [0.08, 0.02, 0.02], ink),
    );
  if (look['hat'] === 'hardhat')
    head.push(
      part('sphere', [0, 0.2, 0.08], [0.5, 0.32, 0.48], accent),
      part('box', [0, 0.32, 0.27], [0.4, 0.03, 0.14], accent),
    );
  if (look['whiskers'] === 'long')
    head.push(
      part('box', [-0.28, 0.02, 0.3], [0.42, 0.015, 0.015], ink),
      part('box', [0.28, 0.02, 0.3], [0.42, 0.015, 0.015], ink),
    );

  // the tail: segments rising up and back from its root
  const tail: Solid[] = [];
  for (let i = 0; i < 5; i++)
    tail.push(
      part(
        'box',
        [0, i * 0.1, -0.05 - i * 0.07 + (i > 2 ? (i - 2) * 0.05 : 0)],
        [0.11, 0.14, 0.13],
        i === 4 ? accent : fur,
      ),
    );

  const g = (s: Solid[]): BufferGeometry => {
    const out = geometryOf(s);
    if (!out) throw new Error('empty figure part');
    return out;
  };
  return { body: g(body), head: g(head), tail: g(tail) };
}

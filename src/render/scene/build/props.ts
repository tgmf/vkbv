// The props the alpha scene draws (docs/art-brief.md §A: simple, chunky shapes that read from their
// silhouette), each a few primitives in its own space: base centre at the origin, front toward +z, in
// metres. `rnd` is the render-only generator seeded by the prop's owner, for small variation.
import type { PropKind } from '../../../content/schemas/scenery';
import type { ExtraKey } from '../palette';
import type { Local } from './parts';

const box = (
  at: [number, number, number],
  size: [number, number, number],
  colour: Local['colour'],
  rot = 0,
): Local => ({ shape: 'box', at, size, colour, rot });
const cyl = (
  at: [number, number, number],
  d: number,
  h: number,
  colour: Local['colour'],
): Local => ({ shape: 'cylinder', at, size: [d, h, d], colour });
const ball = (
  at: [number, number, number],
  size: [number, number, number],
  colour: Local['colour'],
): Local => ({ shape: 'sphere', at, size, colour });

const CLOTH: ExtraKey[] = ['clothWhite', 'clothRed', 'clothBlue', 'clothYellow'];

/** A prop's parts. Props a small object sits on are not included (see `stand`). */
export function propParts(kind: PropKind, rnd: () => number): Local[] {
  switch (kind) {
    case 'awning':
      return [
        box([0, 2.25, 0.2], [3.4, 0.12, 1.6], 'clothRed', 0),
        box([0, 2.37, -0.3], [3.4, 0.06, 0.6], 'clothWhite'),
        cyl([-1.55, 0, 0.9], 0.12, 2.25, 'woodDark'),
        cyl([1.55, 0, 0.9], 0.12, 2.25, 'woodDark'),
      ];
    case 'barrier':
      return [
        box([-1.1, 0, 0], [0.12, 0.95, 0.45], 'woodDark'),
        box([1.1, 0, 0], [0.12, 0.95, 0.45], 'woodDark'),
        box([0, 0.72, 0], [2.6, 0.24, 0.1], 'barrierRed'),
        box([0, 0.42, 0], [2.6, 0.18, 0.1], 'barrierWhite'),
      ];
    case 'basket':
      return [
        cyl([-0.3, 0, 0], 0.7, 0.45, 'wood'),
        ball([-0.3, 0.32, 0], [0.6, 0.3, 0.6], 'clothWhite'),
        cyl([0.45, 0, 0.2], 0.6, 0.4, 'woodDark'),
      ];
    case 'bed':
      return [
        box([0, 0, 0], [1.3, 0.35, 2.1], 'woodDark'),
        box([0, 0.35, 0.1], [1.2, 0.16, 1.9], 'clothWhite'),
        box([0, 0.51, 0.35], [1.22, 0.08, 1.3], 'clothBlue'),
        box([0, 0.51, -0.75], [0.8, 0.14, 0.4], 'clothWhite'),
        box([0, 0, -1.05], [1.3, 0.8, 0.1], 'woodDark'),
      ];
    case 'bench':
      return [
        box([0, 0.42, 0], [1.7, 0.08, 0.5], 'wood'),
        box([0, 0.5, -0.22], [1.7, 0.4, 0.06], 'wood'),
        box([-0.7, 0, 0], [0.08, 0.42, 0.45], 'woodDark'),
        box([0.7, 0, 0], [0.08, 0.42, 0.45], 'woodDark'),
      ];
    case 'boat':
      // upturned: the keel on top, a gable over a low hull
      return [
        box([0, 0, 0], [2.2, 0.35, 5.2], 'woodDark'),
        { shape: 'gable', at: [0, 0.35, 0], size: [2.4, 0.9, 5.4], colour: 'wood' },
        box([0, 1.2, 0], [0.12, 0.08, 5.5], 'woodDark'),
      ];
    case 'bottle':
      return [cyl([0, 0, 0], 0.18, 0.32, 'bottle'), cyl([0, 0.32, 0], 0.07, 0.14, 'bottle')];
    case 'box':
      return [box([0, 0, 0], [0.8, 0.55, 0.65], 'cardboard', 0.2)];
    case 'bush':
      return [ball([0, 0, 0], [1.8, 1.2, 1.6], rnd() < 0.5 ? 'leaf' : 'leafDark')];
    case 'chain': {
      const links: Local[] = [];
      for (let i = 0; i < 6; i++)
        links.push(box([i * 0.32 - 0.8, 0, 0], [0.34, 0.1, i % 2 ? 0.08 : 0.2], 'rust'));
      links.push(cyl([-1.05, 0, 0], 0.45, 0.5, 'rust'));
      return links;
    }
    case 'comb':
      return [box([0, 0, 0], [0.34, 0.06, 0.12], 'clothWhite')];
    case 'cone':
      return [
        box([0, 0, 0], [0.55, 0.06, 0.55], 'cone'),
        { shape: 'cone', at: [0, 0.06, 0], size: [0.45, 0.65, 0.45], colour: 'cone' },
      ];
    case 'counter':
      return [
        box([0, 0, 0], [2.2, 0.9, 0.7], 'wood'),
        box([0, 0.9, 0], [2.3, 0.07, 0.78], 'plaster'),
      ];
    case 'crate':
      return [box([0, 0, 0], [0.85, 0.75, 0.85], 'wood', rnd() * 0.3)];
    case 'crates':
      return [
        box([-0.5, 0, 0], [0.85, 0.75, 0.85], 'wood', 0.1),
        box([0.45, 0, 0.1], [0.85, 0.75, 0.85], 'woodDark', -0.15),
        box([0, 0.75, 0], [0.85, 0.75, 0.85], 'wood', 0.3),
      ];
    case 'fence': {
      const out: Local[] = [
        box([0, 0.45, 0], [4, 0.1, 0.06], 'wood'),
        box([0, 0.85, 0], [4, 0.1, 0.06], 'wood'),
      ];
      for (let i = 0; i < 4; i++)
        out.push(box([-1.95 + i * 1.3, 0, 0], [0.12, 1.1, 0.12], 'woodDark'));
      return out;
    }
    case 'jar':
      return [cyl([0, 0, 0], 0.3, 0.34, 'glass'), cyl([0, 0.34, 0], 0.32, 0.06, 'woodDark')];
    case 'junk': {
      const out: Local[] = [];
      for (let i = 0; i < 5; i++) {
        const colour: ExtraKey =
          (['metal', 'rust', 'cardboard', 'woodDark', 'clothBlue'] as const)[i] ?? 'metal';
        const s = 0.35 + rnd() * 0.45;
        out.push(
          i % 2
            ? cyl([rnd() * 1.4 - 0.7, 0, rnd() * 1.2 - 0.6], s, s * 0.8, colour)
            : box(
                [rnd() * 1.4 - 0.7, 0, rnd() * 1.2 - 0.6],
                [s, s * 0.7, s * 0.9],
                colour,
                rnd() * 3,
              ),
        );
      }
      return out;
    }
    case 'kettle':
      return [
        cyl([0, 0, 0], 0.36, 0.3, 'metal'),
        cyl([0, 0.3, 0], 0.16, 0.08, 'metalDark'),
        box([0.24, 0.12, 0], [0.18, 0.06, 0.06], 'metal', 0),
      ];
    case 'lamp':
      return [
        cyl([0, 0, 0], 0.14, 3, 'metalDark'),
        box([0, 3, 0], [0.4, 0.45, 0.4], 'glass'),
        { shape: 'cone', at: [0, 3.45, 0], size: [0.55, 0.3, 0.55], colour: 'metalDark' },
      ];
    case 'laundry_line': {
      const out: Local[] = [
        cyl([-2, 0, 0], 0.1, 2, 'woodDark'),
        cyl([2, 0, 0], 0.1, 2, 'woodDark'),
        box([0, 1.86, 0], [4, 0.03, 0.03], 'clothWhite'),
      ];
      for (let i = 0; i < 3; i++)
        out.push(
          box(
            [-1.2 + i * 1.2, 1.05, 0],
            [0.7, 0.8, 0.04],
            CLOTH[(i + Math.floor(rnd() * 4)) % 4] ?? 'clothWhite',
          ),
        );
      return out;
    }
    case 'nets':
      return [
        ball([0, 0, 0], [1.6, 0.5, 1.2], 'sack'),
        ball([0.6, 0.2, 0.2], [0.8, 0.4, 0.8], 'clothBlue'),
      ];
    case 'oven':
      return [box([0, 0, 0], [1, 1.1, 0.8], 'stone'), box([0, 0.3, 0.4], [0.6, 0.45, 0.04], 'ink')];
    case 'pier': {
      const out: Local[] = [box([0, 0.45, 0], [2.2, 0.15, 12], 'wood')];
      for (let i = 0; i < 5; i++) {
        out.push(cyl([-1, 0, -5.5 + i * 2.75], 0.22, 0.5, 'woodDark'));
        out.push(cyl([1, 0, -5.5 + i * 2.75], 0.22, 0.5, 'woodDark'));
      }
      return out;
    }
    case 'rock': {
      const s = 0.8 + rnd() * 0.8;
      return [ball([0, 0, 0], [s * 1.4, s * 0.7, s], 'stone')];
    }
    case 'sacks':
      return [
        ball([0, 0, 0], [0.7, 0.8, 0.6], 'sack'),
        ball([0.55, 0, 0.15], [0.65, 0.7, 0.55], 'sack'),
        ball([0.25, 0.6, 0.05], [0.6, 0.6, 0.5], 'sack'),
      ];
    case 'shelf': {
      const out: Local[] = [box([0, 0, 0], [1.4, 1.7, 0.35], 'woodDark')];
      for (let row = 0; row < 3; row++)
        for (let i = 0; i < 4; i++)
          out.push(
            box(
              [-0.5 + i * 0.3 + rnd() * 0.05, 0.25 + row * 0.5, 0.12],
              [0.18, 0.3 + rnd() * 0.08, 0.2],
              CLOTH[(row + i) % 4] ?? 'clothRed',
            ),
          );
      return out;
    }
    case 'sign':
      return [
        cyl([0, 0, 0], 0.12, 2.2, 'woodDark'),
        box([0, 1.6, 0.1], [1.3, 0.6, 0.08], 'wood'),
        box([0, 1.72, 0.15], [1.0, 0.3, 0.02], 'clothRed'),
      ];
    case 'sock':
      return [box([0, 0, 0], [0.3, 0.08, 0.14], 'clothRed', 0.4)];
    case 'table':
      return [
        box([0, 0.7, 0], [1.2, 0.08, 0.8], 'wood'),
        box([-0.5, 0, -0.3], [0.08, 0.7, 0.08], 'woodDark'),
        box([0.5, 0, -0.3], [0.08, 0.7, 0.08], 'woodDark'),
        box([-0.5, 0, 0.3], [0.08, 0.7, 0.08], 'woodDark'),
        box([0.5, 0, 0.3], [0.08, 0.7, 0.08], 'woodDark'),
      ];
    case 'teacup':
      return [cyl([0, 0, 0], 0.2, 0.14, 'clothWhite'), cyl([0, 0, 0], 0.3, 0.02, 'clothWhite')];
    case 'tools':
      return [
        box([-0.3, 0, 0], [0.08, 1.4, 0.08], 'wood', 0.2),
        box([-0.3, 0, 0.05], [0.3, 0.35, 0.04], 'metal', 0.2),
        box([0.3, 0, 0], [1.2, 0.08, 0.08], 'wood'),
        box([0.85, 0, 0], [0.1, 0.12, 0.5], 'metalDark'),
        cyl([0.2, 0, 0.5], 0.5, 0.45, 'metalDark'),
      ];
    case 'tree': {
      const s = 0.85 + rnd() * 0.4;
      return [
        cyl([0, 0, 0], 0.4 * s, 1.8 * s, 'trunk'),
        ball([0, 1.5 * s, 0], [2.8 * s, 2.4 * s, 2.8 * s], 'leaf'),
        ball([0.5 * s, 2.9 * s, 0.2 * s], [1.8 * s, 1.6 * s, 1.8 * s], 'leafDark'),
      ];
    }
    case 'trench':
      return [
        box([0, 0, 0], [3.4, 0.05, 1.3], 'ink'),
        ball([-1.9, 0, 0.9], [1.3, 0.5, 0.9], 'earth'),
        ball([1.6, 0, -0.9], [1.1, 0.45, 0.8], 'earth'),
      ];
    case 'wall':
      return [
        box([0, 0, 0], [5, 1.8, 0.45], 'plaster'),
        box([0, 1.8, 0], [5.2, 0.12, 0.55], 'roof'),
      ];
    case 'whistle':
      return [cyl([0, 0, 0], 0.12, 0.3, 'metal'), box([0, 0.3, 0], [0.04, 0.1, 0.04], 'metalDark')];
    case 'window':
      return [
        box([0, 0.9, 0], [1.1, 1.0, 0.18], 'wood'),
        box([0, 1.0, 0.02], [0.85, 0.8, 0.18], 'glass'),
      ];
    case 'window_seat':
      return [
        box([0, 0, 0], [1.0, 0.45, 1.7], 'wood'),
        box([0, 0.45, 0], [0.95, 0.12, 1.6], 'clothBlue'),
      ];
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** Small objects in a room stand on a little table so they read as things (an object's own prop sits on it). */
export const STAND_KINDS: ReadonlySet<PropKind> = new Set([
  'whistle',
  'teacup',
  'jar',
  'comb',
  'kettle',
]);
export const STAND_H = 0.6;
export const stand = (): Local[] => [box([0, 0, 0], [0.6, STAND_H, 0.55], 'wood')];

/** Props a place's tags imply when the scenery gives it none (M8.6 item 2). */
export function tagProps(
  tags: readonly string[],
  outdoor: boolean,
): { kind: PropKind; at: [number, number] }[] {
  const out: { kind: PropKind; at: [number, number] }[] = [];
  if (tags.includes('sheltered')) out.push({ kind: 'awning', at: [0, -2] });
  if (tags.includes('box')) out.push({ kind: 'box', at: [1.8, -1.2] });
  if (tags.includes('curio')) out.push({ kind: outdoor ? 'junk' : 'shelf', at: [-1.8, -1.2] });
  if (tags.includes('kettle') && !outdoor) out.push({ kind: 'counter', at: [0, -1.6] });
  return out;
}

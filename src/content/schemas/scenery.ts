// The alpha scene's scenery (M8.6): presentation only, read by the main thread's renderer, never by
// the worker, src/sim or src/player. Per place, overrides of what its tags imply; per object, the prop
// that draws it; decoration not tied to a place. Lengths in metres, angles in degrees; x east, z south.
import { z } from 'zod';

/** The props the alpha scene knows how to draw (src/render/scene/build/props.ts). */
export const PROP_KINDS = [
  'awning',
  'barrier',
  'basket',
  'bed',
  'bench',
  'boat',
  'bottle',
  'box',
  'bush',
  'chain',
  'comb',
  'cone',
  'counter',
  'crate',
  'crates',
  'fence',
  'jar',
  'junk',
  'kettle',
  'lamp',
  'laundry_line',
  'nets',
  'oven',
  'pier',
  'rock',
  'sacks',
  'shelf',
  'sign',
  'sock',
  'table',
  'teacup',
  'tools',
  'tree',
  'trench',
  'wall',
  'whistle',
  'window',
  'window_seat',
] as const;
export const PropKind = z.enum(PROP_KINDS);
export type PropKind = z.infer<typeof PropKind>;

const note = z.string().optional();
const xz = z.tuple([z.number(), z.number()]);

export const PlaceKind = z.enum(['room', 'building', 'street', 'yard', 'steps', 'shore', 'water']);
export type PlaceKind = z.infer<typeof PlaceKind>;

/** A prop at a place, `at` relative to the place's position. */
export const PlacedProp = z.strictObject({ kind: PropKind, at: xz, rot: z.number().optional() });

export const SceneryPlace = z.strictObject({
  note,
  kind: PlaceKind.optional(),
  /** Width (x) and depth (z) before `facing` turns it. */
  footprint: xz.optional(),
  height: z.number().positive().optional(),
  roof: z.enum(['gable', 'flat', 'none']).optional(),
  /** The way a building's front faces: 0 south (+z), 90 east (+x), 180 north, 270 west. */
  facing: z.number().optional(),
  props: z.array(PlacedProp).optional(),
});
export type SceneryPlace = z.infer<typeof SceneryPlace>;

export const ScenerySchema = z.strictObject({
  note,
  nodes: z.record(z.string(), SceneryPlace),
  objects: z.record(z.string(), PropKind),
  /** Decoration not tied to a place, `at` in world metres. */
  decor: z.array(z.strictObject({ kind: PropKind, at: xz, rot: z.number().optional() })),
});
export type Scenery = z.infer<typeof ScenerySchema>;

// Poses by activity (M8.6 item 4): how a cat's body, head and tail sit for what it is doing. Unknown
// activities stand. Angles in radians, lengths in metres, on the figure of figure.ts.

export interface Pose {
  /** The body's scale and lift (negative sinks the legs out of sight). */
  scale: [number, number, number];
  lift: number;
  /** The body's front raised (sitting) or lowered. */
  pitch: number;
  /** The head's offset from the neck, its nod (down +) and turn. */
  head: [number, number, number];
  nod: number;
  turn: number;
  /** The tail's tilt back from upright (π/2 lies flat behind). */
  tail: number;
  /** Bobbing over a task: amplitude in metres (0: still). */
  bob: number;
  /** Which way it faces at rest: along its path, out (south, toward the camera and the sea), or toward the nearest cat. */
  face: 'path' | 'out' | 'cat';
  /** Sits in a box (a box is drawn around it). */
  box: boolean;
}

const STAND: Pose = {
  scale: [1, 1, 1],
  lift: 0,
  pitch: 0,
  head: [0, 0, 0],
  nod: 0,
  turn: 0,
  tail: 0.3,
  bob: 0,
  face: 'path',
  box: false,
};
const SIT: Pose = {
  ...STAND,
  pitch: -0.5,
  lift: 0.02,
  head: [0, 0.08, -0.16],
  tail: 1.4,
  face: 'out',
};
const CURL: Pose = {
  ...STAND,
  scale: [1.15, 0.72, 0.82],
  lift: -0.24,
  head: [0.12, -0.38, -0.05],
  nod: 0.55,
  turn: 0.5,
  tail: 1.5,
};
const WORK: Pose = { ...STAND, nod: 0.35, bob: 0.05 };

export const POSES: Readonly<Record<string, Pose>> = {
  sleep: CURL,
  doze: CURL,
  nap_sunbeam: {
    ...STAND,
    scale: [0.95, 0.62, 1.35],
    lift: -0.22,
    head: [0, -0.3, 0.18],
    nod: 0.2,
    turn: 0.3,
    tail: 1.3,
  },
  sit_in_box: { ...SIT, box: true },
  groom: { ...SIT, nod: 0.6, turn: 0.55, face: 'path' },
  look_out_window: SIT,
  watch_rain: SIT,
  listen_to_sea: SIT,
  chat: { ...STAND, face: 'cat', tail: 0.1 },
  make_tea: WORK,
  read_old_books: { ...SIT, nod: 0.45, face: 'path' },
  tinker_salvage: WORK,
  shop_tea: { ...SIT, face: 'path' },
  work_road: { ...WORK, bob: 0.08 },
  tea_break: { ...SIT, face: 'cat' },
  keep_shop: { ...STAND, face: 'out' },
  bake: WORK,
  hang_laundry: { ...WORK, nod: -0.3 },
  deliver_post: STAND,
  hoard_junk: WORK,
  flee_rain: { ...STAND, tail: 1.0, nod: 0.2 },
};

export const poseOf = (activity: string): Pose => POSES[activity] ?? STAND;

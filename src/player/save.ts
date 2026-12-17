// Saving (04 §9): the player's state and the settings as one string, validated on the way back in.
// Wave results are never saved: they are recomputed from the seed, the pins and the watched facts.
// Storage is passed in, so tests use a fake and `src/player` never touches `localStorage`.
import { z } from 'zod';
import type { Content } from '../content/schemas/content';
import type { PlayerState } from './state';

export const SAVE_KEY = 'acfw.ch1.v2';

/** The settings of 06 §8. */
export interface Settings {
  lang: 'en' | 'ru';
  textSize: 100 | 125 | 150;
  reducedMotion: 'system' | 'on' | 'off';
  focusLayer: boolean;
  assist: boolean;
  volume: number; // 0..100, unused until M9
  telemetry: boolean; // the remote sink's off switch (07 §6); absent in saves before M8: on
  journalPinned: boolean; // the journal drawer kept open (06 §8, M8.7); absent in saves before M8.7: off
}

export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const int = z.int();
const ids = z.array(z.string());

const SummarySchema = z.strictObject({
  self: z.strictObject({
    node: z.string(),
    activity: z.string(),
    interrupt: z.string().nullable(),
  }),
  cats: z.array(z.strictObject({ cat: z.string(), node: z.string(), activity: z.string() })),
  storylets: ids,
  detectors: ids,
  factsSet: ids,
  events: ids,
  nodesSeen: ids,
  paidBy: z.record(z.string(), ids),
  totalPressure: int,
  weather: z.enum(['dry', 'rain']),
});

const FactSchema = z.strictObject({
  tick: int,
  cat: z.string(),
  digest: int,
  summary: SummarySchema,
});

const TargetSchema = z.union([
  z.strictObject({ cat: z.string() }),
  z.strictObject({ object: z.string() }),
  z.strictObject({ place: z.string() }),
]);

const PinSchema = z.union([
  z.strictObject({
    id: z.string(),
    seq: int,
    tick: int,
    kind: z.literal('card'),
    card: z.string(),
    target: TargetSchema,
    special: z.boolean(),
  }),
  z.strictObject({
    id: z.string(),
    seq: int,
    tick: int,
    kind: z.literal('power'),
    power: z.string(),
    place: z.string(),
  }),
]);

const PlayerShape = {
  v: z.literal(4),
  seedRequested: int,
  seed: int,
  pins: z.array(PinSchema),
  nextSeq: int,
  cards: z.record(
    z.string(),
    z.strictObject({
      zone: z.enum(['unfound', 'hand', 'pinned', 'spent', 'draw', 'discard']),
      pin: z.string().optional(),
    }),
  ),
  drawPile: ids,
  reshuffles: int,
  specialsUsed: ids,
  charge: int,
  afterglow: int,
  paid: ids,
  watched: z.array(FactSchema),
  followed: ids,
  revealed: ids,
  journal: z.strictObject({ hooks: ids, stories: ids }),
  frontier: z.strictObject({ story: int, pastTicks: int, storylets: ids, played: int }),
  anchorWatched: z.boolean(),
  playhead: int,
  marks: z.strictObject({ changedUnwatched: z.array(int) }),
  seen: ids,
};
const PlayerSchema = z.strictObject(PlayerShape);
const FrontierV3 = z.strictObject({ story: int, pastTicks: int, storylets: ids });
/** A save from M8.4: no `frontier.played` (04 §9). */
const PlayerV3Schema = z.strictObject({ ...PlayerShape, v: z.literal(3), frontier: FrontierV3 });
/** A save from before M8.4: no afterglow, unique cards spent (04 §9). */
const PlayerV2Schema = z.strictObject({
  ...PlayerShape,
  v: z.literal(2),
  afterglow: z.undefined().optional(),
  frontier: FrontierV3,
});

const SettingsSchema = z.strictObject({
  lang: z.enum(['en', 'ru']),
  textSize: z.union([z.literal(100), z.literal(125), z.literal(150)]),
  reducedMotion: z.enum(['system', 'on', 'off']),
  focusLayer: z.boolean(),
  assist: z.boolean(),
  volume: int.min(0).max(100),
  telemetry: z.boolean().default(true),
  journalPinned: z.boolean().default(false),
});

const SaveSchema = z.strictObject({
  player: z.union([PlayerSchema, PlayerV3Schema, PlayerV2Schema]),
  settings: SettingsSchema,
});

type V2 = z.infer<typeof PlayerV2Schema>;
type V3 = z.infer<typeof PlayerV3Schema>;
type V4 = z.infer<typeof PlayerSchema>;

/**
 * An older save as `v: 4` (04 §9). `v: 3` → 4: `frontier.played` is the latest watched fact's tick
 * (0 without one). `v: 2` → 3: afterglow 0; each unique card in `spent` moves to `pinned` when its pin
 * is in the log, otherwise to `hand`.
 */
function migrate(p: V2 | V3 | V4, c: Content): PlayerState {
  if (p.v === 4) return p as PlayerState;
  const v3 = p.v === 3 ? p : toV3(p, c);
  const played = v3.watched.reduce((a, f) => Math.max(a, f.tick), 0);
  return { ...v3, v: 4, frontier: { ...v3.frontier, played } } as PlayerState;
}

function toV3(p: V2, c: Content): V3 {
  const cards = { ...p.cards };
  for (const [id, held] of Object.entries(p.cards)) {
    if (held.zone !== 'spent' || !c.card[id]?.unique) continue;
    const pin = p.pins.find((x) => x.kind === 'card' && x.card === id);
    cards[id] = pin ? { zone: 'pinned', pin: pin.id } : { zone: 'hand' };
  }
  return { ...p, v: 3, afterglow: 0, cards };
}

export const serialize = (player: PlayerState, settings: Settings): string =>
  JSON.stringify({ player, settings });

/** The saved player and settings, or null for anything that is not a valid save. */
export function deserialize(
  s: string,
  c: Content,
): { player: PlayerState; settings: Settings } | null {
  let data: unknown;
  try {
    data = JSON.parse(s);
  } catch {
    return null;
  }
  const r = SaveSchema.safeParse(data);
  return r.success ? { player: migrate(r.data.player, c), settings: r.data.settings } : null;
}

export const store = (storage: SaveStorage, player: PlayerState, settings: Settings): void =>
  storage.setItem(SAVE_KEY, serialize(player, settings));

export function load(
  storage: SaveStorage,
  c: Content,
): { player: PlayerState; settings: Settings } | null {
  const s = storage.getItem(SAVE_KEY);
  return s === null ? null : deserialize(s, c);
}

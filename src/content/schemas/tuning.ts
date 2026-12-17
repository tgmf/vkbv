// Schema for src/content/data/tuning.json: every engine knob that is not content (spec 05 §4).
// The .describe() texts are the knobs' documentation; the debug panel shows them.
import { z } from 'zod';

const int = (description: string) => z.int().describe(description);
const ppm = (description: string) => z.int().min(0).max(1_000_000).describe(description);
const bool = (description: string) => z.boolean().describe(description);

export const TuningSchema = z.strictObject({
  version: z.string().describe('Tuning set id, recorded with bug reports and telemetry'),
  content: z.strictObject({
    castMode: z
      .enum(['full', 'core'])
      .describe('"full" = all 12 cats; "core" = only cats marked core: true (05 §3)'),
  }),
  waves: z.strictObject({
    checkpointEvery: int('Ticks between checkpoints of the lantern (03 §17)').min(1),
    anchorConditioning: bool(
      'Treat the anchor as already seen: case weights lean toward reaching it (03 §14)',
    ),
    streamEveryMs: int(
      'During a re-run the worker posts the frames computed so far, and takes newer requests, this often (ms; 02 §3)',
    ).min(1),
  }),
  fog: z.strictObject({
    stepTicks: int('Ticks per fog step (03 §13.2)').min(1),
    minStatePpm: ppm('Chain states below this are dropped and the chain renormalised'),
    bands: int('Bands per changing gauge (03 §13.2)').min(1),
    boredomWhole: bool(
      'Fog boredom moves whole bands: each chain state carries its exact boredom, so no mass splits (docs/questions.md M2-7; off = 03 §13.2 as written)',
    ),
    counterByChain: bool(
      "Each chain state carries what its mass has added to counters through activities' `while` effects (mean and variance), so a counter's spread keeps how long cats keep at an activity (docs/questions.md M2-8, M2-23); off: each step's work is an independent term (03 §13.6 as written)",
    ),
    saturatedBandFrom: int(
      'Banded gauges: n − 1 equal bands below this value, one saturated band from it to 1 000 (03 §13.2)',
    )
      .min(1)
      .max(1000),
    ppmQuantum: int(
      'Fog probabilities in decision keys and fog decisions are rounded down to this (03 §8.2)',
    ).min(1),
    maxBandedGauges: int('Banded gauges per cat; the rest are mean-field').min(0),
    gateThresholdPpm: ppm('A gate holds in the fog at this probability (03 §13.3)'),
    maxLinks: int('Links besides the weather (03 §13.5)').min(0),
    linkFloorPpm: ppm('A lasting meeting effect becomes a link above this, about 5%'),
    contributors: int('Contributor heap size per fact, flag and heard (03 §13.5)').min(1),
    exactTolerancePpm: ppm('Tiny-world exactness test tolerance (03 §18)'),
  }),
  behaviour: z.strictObject({
    boredomWeight: int('Score taken from the current activity at full boredom (03 §8.2)').min(0),
  }),
  lantern: z.strictObject({
    releaseAfterTicks: int('Ticks unperceived before a live cat returns to the fog (03 §13.4)').min(
      1,
    ),
    dwellTicks: int('Ticks a placed cat keeps its activity before deciding (03 §15.1)').min(0),
  }),
  observation: z.strictObject({
    reopenBelowPpm: ppm(
      'A watched fact reopens if its forced parts fall below this probability; 0 = only when impossible (open question, keep 0)',
    ),
  }),
  sifting: z.strictObject({
    maxMatchesPerPattern: int('Partial matches kept per detector pool (03 §10.4)').min(1),
  }),
  pressure: z.strictObject({
    decayPerTick: int('Pressure lost by every cat each tick').min(0),
    cap: int('Most pressure a cat can hold').min(0),
  }),
  voice: z.strictObject({
    cooldownTicks: int('Ticks before the same hook can voice a line again (03 §10.3)').min(0),
    radiusM: int('Metres a voiced line carries').min(0),
  }),
  charge: z.strictObject({
    floorOn: bool('Apply the charge floor at rain start (economy.json)'),
    multCapPm: int('Cap on the pressure multiplier for payouts, per mille').min(1000),
    afterglowReturnPerMille: int(
      'Afterglow: the share of a withdrawn or moved power pin\'s cost that returns in playback, per mille (04 §3.2)',
    )
      .min(0)
      .max(1000),
    afterglowPerTick: int('Afterglow: charge returned per playback tick, at most (04 §7)').min(0),
  }),
  frontier: z.strictObject({
    countAtPpm: ppm('A requirement counts toward frontier progress at this probability'),
  }),
  construction: z.strictObject({
    guaranteed: z
      .array(z.string())
      .describe('The guaranteed solutions: pin sets of 05 §5.1 that must solve every seed (04 §2)'),
    seeds: int('npm run construction runs seeds 1 to this many (04 §2)').min(1),
    quickSeeds: int('Seeds in the quick construction check (04 §2)').min(1),
    minReachPerMille: int(
      'A guaranteed solution passes when it reaches the anchor on at least this share of the seeds, per mille (04 §2)',
    )
      .min(0)
      .max(1000),
  }),
  vetting: z.strictObject({
    solutions: z
      .array(z.string())
      .min(1)
      .describe('The recorded solutions vetting runs: pin sets of 05 §5.1 (04 §2)'),
    requireFacts: z.array(z.string()).describe('Facts a vetted seed must make likely (04 §2)'),
    minPpm: ppm('Probability each required fact must reach for a seed to pass vetting'),
    minStorylets: int(
      "The solutions' runs must enter at least the smaller of this many authored storylets… (04 §2)",
    ).min(0),
    minStoryletSharePerMille: int('… and this share of them, rounded up (04 §2)').min(0).max(1000),
    maxCandidates: int('Seeds tried before vetting gives up').min(1),
  }),
  player: z.strictObject({
    playedCardRule: z
      .enum(['pinned', 'spent', 'discard'])
      .describe('What happens to a card once played (04 §3)'),
    shuttleTps: z
      .array(z.int().min(1))
      .min(1)
      .describe('Shuttle speeds, ticks per real second in either direction (06 §3)'),
    observeMaxTps: int(
      'Forward at up to this speed is playback and observes; faster behind the edge is a scrub (06 §3)',
    ).min(1),
  }),
  timeline: z.strictObject({
    minSpanTicks: int(
      'The bar spans at least this many ticks, then rescales to keep the lantern edge on the right (06 §3)',
    ).min(1),
  }),
  end: z.strictObject({
    afterAnchorTicks: int('Ticks shown after the meeting').min(0),
  }),
  runs: z.strictObject({
    horizonTicks: int(
      'Where offline runs, single histories and projections stop when the anchor is not reached: time has no end (03 §2, §13.1)',
    ).min(1),
  }),
  render: z.strictObject({
    focusLayerHz: int('Focus layer refresh rate, at most 3 (06 §2)').min(1).max(3),
    focusSamples: int('Coherent trajectories offered to the focus layer (03 §16)').min(1),
    displayBudget: int('Most cat markers drawn at rest (06 §2)').min(1),
    pixelRatioMax: int('Alpha scene (M8.6): the canvas pixel ratio is capped at this').min(1),
    msaaSamples: int(
      'Alpha scene: MSAA samples of the scene pass (0 or 4; applies on reload)',
    ).min(0),
    shadowMapSize: int('Alpha scene: the sun shadow map size in pixels (applies on reload)').min(
      256,
    ),
    softShadows: z
      .enum(['pcf', 'pcfsoft', 'vsm'])
      .describe('Alpha scene: how shadows are softened (applies on reload)'),
    ao: bool('Alpha scene: ambient occlusion, GTAO (applies on reload)'),
    aoHalfRes: bool('Alpha scene: ambient occlusion at half resolution (applies on reload)'),
    bloom: bool('Alpha scene: bloom on magic only: ghosts, the lure, Gaze (applies on reload)'),
    bloomStrength: int('Alpha scene: bloom strength, per mille').min(0),
    bloomThreshold: int('Alpha scene: bloom threshold on the emissive target, per mille')
      .min(0)
      .max(1000),
    fogBlurPx: int(
      'Alpha scene: how far the fog outside the lanterns is blurred, in pixels at half resolution (applies on reload)',
    ).min(1),
    fogWashPm: int('Alpha scene: how far the fog is washed toward paper, per mille')
      .min(0)
      .max(1000),
    tiltShift: bool('Alpha scene: a slight tilt-shift blur at the top and bottom (applies on reload)'),
    rainStreaks: int('Alpha scene: rain streaks drawn in full rain (scaled by P(rain))').min(0),
    sunByClock: bool('Alpha scene: the sun follows the clock (dawn, noon, evening, night)'),
  }),
  flow: z.strictObject({
    teaserMs: int('How long the teaser shows before the day starts, unless skipped (06 §9)').min(0),
    saveEveryMs: int('During playback the game is saved this often, in real ms (04 §9)').min(1),
    hintMs: int('A hint stays this long unless dismissed, in real ms (06 §7)').min(1),
    ghostsAfterMs: int('Hint `ghosts`: real ms of playback before it shows (06 §7)').min(0),
    inspectAfterTicks: int(
      'Hint `inspect`: ticks played after the first scroll back with no object inspected (06 §7)',
    ).min(0),
    barelyAfterMs: int(
      'Hint `barely`: real ms after the first card lands on a protagonist (06 §7)',
    ).min(0),
    scrollCards: int('Hint `scroll`: cards found before it shows (06 §7)').min(1),
    scrollAfterTick: int('Hint `scroll`: or the playhead past this tick (06 §7)').min(0),
    notreadyOn: z
      .array(z.string())
      .describe(
        'Hint `notready`: shows when one of these storylet states is first watched (06 §7)',
      ),
    morningOn: z
      .array(z.string())
      .describe('Hint `morning`: shows when one of these storylet states is first watched (06 §7)'),
    outOn: z
      .array(z.string())
      .describe(
        'Telemetry: the storylet states that mean "Marti is out", for `luresBeforeFirstMartiOut` (docs/playtest-kit.md §4)',
      ),
  }),
  assist: z.strictObject({
    cycleTicks: z
      .tuple([z.int().min(1), z.int().min(1)])
      .describe(
        "Assist mode: each story marker's pulse cycle is drawn once from this range, in ticks (06 §2)",
      ),
    disruptSharePm: int(
      "Assist mode: an edit that drops a forming story's chance by more than this share (per mille) lists it in the break alert (06 §2)",
    )
      .min(0)
      .max(1000),
  }),
  budgets: z.strictObject({
    recomputeMs: int('Median time from an edit to the re-run’s first streamed frames (07 §4)').min(
      1,
    ),
    rerunTps: int('Ticks per second a re-run streams at, at least (07 §4)').min(1),
    observeMs: int('Median time of one observe at the lantern edge, in playback (07 §4)').min(1),
    patchMs: int(
      'Most main-thread time applying one streamed re-run patch, in ms (07 §4)',
    ).min(1),
  }),
  calibration: z.strictObject({
    seeds: int('Seeds in the full calibration run (07 §3)').min(1),
    seedsQuick: int(
      'Seeds in the quick calibration (npm run calibrate -- --quick; not in npm run check, docs/questions.md M2-23)',
    ).min(1),
    minPerBucket: int('Pairs a probability bucket needs to be checked').min(1),
    tolerancePpm: ppm('Largest allowed gap between predicted and observed frequency'),
    observedPpm: ppm(
      "An event counts as observed in a run once the protagonists' perception moves its chance by at least this; its forecast is the chance just before (07 §3, docs/questions.md M2-26)",
    ),
  }),
  flags: z.strictObject({
    telemetry: bool('Send telemetry when VITE_TELEMETRY_URL is set'),
    assist: bool('Assist-mode highlights on by default'),
    jumpToEdge: bool('A "jump to the edge" button and End key, for playtests only (06 §3)'),
    forceWebGL: bool(
      'Alpha scene (M8.6): use the WebGL2 backend even where WebGPU is available (?flag.forceWebGL=1)',
    ),
  }),
});

export type Tuning = z.infer<typeof TuningSchema>;

export interface TuningRow {
  key: string; // dotted path, e.g. "waves.cap"
  value: string; // JSON of the current value
  description: string;
}

/** Flattens tuning into rows with their schema descriptions, for the debug panel. */
export function tuningRows(tuning: Tuning): TuningRow[] {
  const rows: TuningRow[] = [];
  const walk = (schema: z.ZodType, value: unknown, path: string): void => {
    if (schema instanceof z.ZodObject) {
      for (const [k, child] of Object.entries<unknown>(schema.shape))
        if (child instanceof z.ZodType)
          walk(child, (value as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
    } else {
      rows.push({ key: path, value: JSON.stringify(value), description: schema.description ?? '' });
    }
  };
  walk(TuningSchema, tuning, '');
  return rows;
}

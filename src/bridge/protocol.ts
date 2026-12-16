// The single source of truth for every message between the main thread and the worker (spec 02 §3).
import type { Tuning } from '../content/schemas/tuning';
import type {
  CatId,
  FramesPatch,
  Frontier,
  GazeFact,
  Pin,
  RecomputeResult,
  SamplesPatch,
  SimEvent,
  SimState,
  WatchedFact,
} from '../sim/types';

export type MainToWorker =
  | { kind: 'init'; reqId: number; tuning?: Partial<Tuning> }
  | { kind: 'vet'; reqId: number; requestedSeed: number }
  | {
      kind: 'recompute';
      reqId: number;
      seed: number;
      pins: Pin[];
      watched: WatchedFact[];
      frontier: Frontier;
      preview: boolean; // true: kept apart until `commit`; false: becomes the current wave at once
      strain?: boolean; // also compute strain (a projection from the edge): debug panel only
    } // a re-run (03 §17) against the current (committed) wave
  | { kind: 'commit'; reqId: number } // make the last finished preview the current wave; replies `ready`
  | { kind: 'observe'; reqId: number; tick: number; cat: CatId }
  | { kind: 'debugHistory'; reqId: number; tick: number; index: number }
  // The dev page's state panel (M1.5 inspector, merged into `?dev=1` in M5): the current timeline's
  // lantern at `tick` (index 0), or the reference history of stream `index` with the current pins.
  | { kind: 'inspect'; reqId: number; tick: number; index: number; cat?: CatId }
  // The debug panel's Events tab (M8): the current timeline's lantern events, tick 0 to the edge.
  | { kind: 'events'; reqId: number };

/** Simulation types the UI reads in replies (src/ui may not import src/sim, 02 §2). */
export type {
  Frame,
  FrameLine,
  FrayCause,
  Pin,
  RecomputeResult,
  RerunStats,
  TickSamples,
  WatchedFact,
} from '../sim/types';

/** A request as the caller writes it: any MainToWorker message without its reqId. */
export type Request = MainToWorker extends infer M
  ? M extends unknown
    ? Omit<M, 'reqId'>
    : never
  : never;

/**
 * The typed client the UI sends requests through (client.ts makes it over the worker). Its type lives
 * here, with the messages, so code that only holds a client (the controller, its tests in Node) does
 * not depend on the worker.
 */
export interface SimClient {
  request(
    msg: Request,
    onRerun?: (patch: Extract<WorkerToMain, { kind: 'rerun' }>) => void,
  ): Promise<WorkerToMain>;
  dispose(): void;
}

export type WorkerToMain =
  | { kind: 'ready'; reqId: number }
  | { kind: 'vetted'; reqId: number; seed: number }
  // Streamed while a re-run runs: frames from `frames.from` (the replayed checkpoint) to `upTo`. Frames
  // before the first patch's `from` are the current wave's; nothing past `upTo` exists yet.
  | { kind: 'rerun'; reqId: number; upTo: number; frames: FramesPatch }
  | { kind: 'result'; reqId: number; result: RecomputeResult }
  // A watched fact (03 §15.2). At the lantern edge the edge moves one tick: `frames` holds the new
  // edge's frame, `gazeFacts` what Gaze fixed there, and `edge` and `end` say where the timeline now
  // stands; behind it both are empty. `samples` holds the focus layer's samples that changed: the
  // new edge's, or every tick's when a placement drew them again (03 §16).
  | {
      kind: 'observed';
      reqId: number;
      fact: WatchedFact;
      frames: FramesPatch;
      samples: SamplesPatch;
      gazeFacts: GazeFact[];
      edge: number;
      end: RecomputeResult['end'];
      frayCauses: RecomputeResult['frayCauses'];
    }
  | { kind: 'history'; reqId: number; state: SimState; events: SimEvent[] }
  | { kind: 'inspected'; reqId: number; view: InspectView }
  | { kind: 'events'; reqId: number; events: EventLine[] }
  | { kind: 'error'; reqId: number; message: string };

/** One lantern event as the Events tab lists it (M8): its tick, type and details. */
export interface EventLine {
  tick: number;
  type: string;
  text: string;
}

/** A fog case as the debug panel shows it (06 §10): its weight in ppm and its links' values. */
export interface CaseView {
  index: number;
  weightPpm: number;
  links: string[];
}

/** What the debug panel's State and Wave tabs show at one tick. Plain data; floats never occur. */
export interface InspectView {
  tick: number;
  lastTick: number;
  clock: string; // HH:MM
  end: { kind: string; tick: number; clock: string }; // a history's or a timeline's end
  weather: 'dry' | 'rain';
  cats: {
    id: CatId;
    live: boolean; // false: a fogged cat, its lantern copy stale
    pos: [number, number];
    node: string;
    activity: string;
    place: string | null;
    control: string;
    interrupt: string | null;
    route: string[];
    hooks: [string, number][]; // gauge values, hooks only
    pressure: number;
    touchedBy: string[];
  }[];
  storylets: { id: string; state: string; ended: boolean; roles: string }[];
  facts: string[];
  flags: string[];
  counters: [string, number][];
  closedEdges: string[];
  effects: { kind: string; place: string; radiusM: number; left: number; source: string }[];
  events: string[]; // trace lines of the ticks before this one (what led to this state), oldest first
  pools: string[]; // each detector's live partial matches (06 §10)
  // M8, the lantern only (empty for a reference history):
  cases: CaseView[]; // the fog's cases at this tick, with their links (06 §10, Wave)
  /** The picked fogged cat's chain per case (06 §10, State); null when none is picked or it is live. */
  chain: { cat: CatId; cases: (CaseView & { states: { p: number; text: string }[] })[] } | null;
  /** The current timeline's per-tick counts, tick 0 to its edge (06 §10, Wave). */
  stats: { cases: number[]; live: number[]; states: number[]; localCauses: number };
}

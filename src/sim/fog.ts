// The fog: cat chains and world quantities per case, computed, never simulated (spec 03 §13).
import type { StoryletDef } from '../content/schemas/chapter';
import type { Condition, Effect, Prim, Score } from '../content/schemas/dsl';
import {
  BOREDOM,
  bandMidOf,
  bandWidthOf,
  boredomRate,
  choices,
  clampBase,
  conditionVector,
  gaugeBand,
  initialGauges,
  nearestOutside,
  placeOptions,
  reaches,
  readsOf,
} from './cats';
import { cats as catsOf, chance, flagKey } from './conditions';
import {
  addCounter,
  addFactChance,
  conditionCounter,
  contribute,
  raiseFactPart,
  setFact,
  addHeard,
  clearFlag,
  dropFactSources,
  counterOf,
  flagChance,
  INACTIVE,
  initialQuantities,
  mixQuantities,
  mixWork,
  or,
  renormalise,
  setFlag,
  times,
  type FogEffect,
  type FogEvent,
  type FogMod,
  type Quantities,
  type Work,
} from './fog-quantities';
import { initialState, uniformStreams } from './history';
import { mulPm, PPM } from './math';
import {
  buildPerceptionTable,
  buildReaders,
  gateCounter,
  mainStorylets,
  requirementFacts,
  storyletCats,
  tablePerceives,
} from './readers';
import type { Link, PerceptionTable } from './readers';
import { detectorCats, namedCats } from './sifting';
import {
  catNode,
  catPos,
  edgeBetween,
  nodePos,
  path,
  within,
  type PathMemo,
} from './space';
import { bindRoles, choiceOptions, exitOptions } from './storylets';
import type {
  CatId,
  CatState,
  Content,
  Ctx,
  FogReader,
  NodeId,
  Pin,
  RunningEffect,
  Scope,
  SimEvent,
  SimState,
  StandIns,
} from './types';
import { need, newDecisionMemo, type DecisionMemo } from './types';
import { rainStartPpm, rainStopPpm } from './weather';

/** One possible state of a fogged cat (03 §13.2). Walking and durations count fog steps. */
export interface ChainState {
  activity: string;
  place: NodeId;
  walk: null | { from: NodeId; path: NodeId[]; leftSteps: number; ofSteps: number };
  bands: Record<string, number>;
  /** With `fog.boredomWhole`: the exact boredom; its band is in `bands` (docs/questions.md M2-7). */
  bored?: number;
  interrupt: null | { action: string; leftSteps: number };
  control: 'free' | 'storylet' | 'forced';
  /**
   * A card's `delay` (03 §9.3): fog steps left before control returns. Kept apart from `interrupt`
   * because a delayed cat stands and performs its activity, while an interrupted one does nothing.
   */
  forced?: number;
  /**
   * Its decision key changed since its last decision, on a step without a decision tick: it decides
   * at the next step that holds one (03 §8.2). Only when `fog.stepTicks` is finer than decisions.
   */
  due?: true;
  /**
   * `storylet.state` of the storylet state that last directed this cat (decisions.md, M2-8): a
   * storylet's effects move the mass that belongs to their source state, and a choice blocks the
   * mass that belongs to its state, so the cat's chain stays correlated with the storylet.
   */
  sl?: string;
  /**
   * The absorbing state of a cat that left (`leave`, 03 §9.3, §13.2): never stepped, placed, drawn
   * or perceived, and never dropped by the state floor, so its mass never decreases going forward.
   */
  gone?: true;
}

export interface Entry {
  s: ChainState;
  p: number; // ppm within the cat's chain in this case
  /**
   * Transient, within one step, never stored (03 §8.2, §13.3): `d` — this mass decides at once
   * (it arrived, control came back to it, an offer reached it); `k` — its decision key changed or
   * its interrupt ended, which triggers only on a step that holds a decision tick.
   */
  d?: boolean;
  k?: boolean;
  /** With `fog.counterByChain`: what this state's mass has added to counters (`Work`). */
  w?: Work;
}

/** Entries made from `from` carry the work its mass has done (the first stamp wins). */
const carry = (from: Entry, outs: Entry[]): Entry[] => {
  const w = from.w;
  return w ? outs.map((x) => (x.w ? x : { ...x, w })) : outs;
};

/**
 * Moves a case's counters by the change of one cat's work mixture between two chains of it
 * (`fog.counterByChain`): its mean and its variance (never below 0), in the counters' units.
 */
function workDelta(q: Quantities, before: readonly Entry[], after: readonly Entry[]): void {
  const a = mixWork(before) ?? {};
  const b = mixWork(after) ?? {};
  for (const k of Object.keys(b).sort()) {
    const [m0, v0] = a[k] ?? [0, 0];
    const [m1, v1] = b[k] ?? [0, 0];
    const cur = q.counters[k] ?? { mean: 0, variance: 0 };
    q.counters[k] = {
      mean: cur.mean + (m1 - m0) * 1000,
      variance: Math.max(0, cur.variance + (v1 - v0) * 1000),
    };
  }
}

/** A fogged cat in one case: its chain and its mean-field gauges (expected values). */
export interface FogCat {
  chain: Entry[];
  mean: Record<string, number>;
  /** The cat's decision conditions at its last step, hashed (03 §13.3); -1 = none yet. */
  conds: number;
}

export type Weather = 'dry' | 'rain' | 'stopped';

export interface FogCase {
  weight: number; // out of WAVE_TOTAL
  weather: Weather;
  /** While raining in a projection: the start tick's distribution, [tick, ppm] by tick (03 §13.5). */
  rainStart: [number, number][];
  /** While stopped in a projection: the last stop tick's distribution, [tick, ppm] by tick (03 §7). */
  rainStop: [number, number][];
  /** Each link's value in this case: 0 (not yet) or 1 (03 §13.5), by link key. */
  links: Record<string, 0 | 1>;
  cats: Record<CatId, FogCat>;
  q: Quantities;
}

export interface Fog {
  tick: number; // the tick the next fog step starts at
  cases: FogCase[];
}

export const WAVE_TOTAL = 1_000_000_000;

/** What the fog derives once per content and seed. */
export interface FogSetup {
  c: Content;
  seed: number;
  /** Banded gauges per cat, in hooks.json order (03 §13.2). */
  banded: Record<CatId, string[]>;
  /** The seeded stats of every cat (03 §5): traits, and hooks at tick 0. */
  seeded: Record<CatId, Record<string, number>>;
  /** The state the fog's skeletons start from: tick 0 of the seed, stream 0. */
  base: SimState;
  memo: PathMemo;
  /** The decision cache shared by every case and step (03 §8.2). */
  decisions: DecisionMemo;
  links: Link[];
  table: PerceptionTable;
  /** Per cat, the gauges its decisions read (boredom included): a band move of one is a trigger. */
  reads: Record<CatId, string[]>;
  /** The counters whose race holds a link: their auto exits open with any chance (03 §13.6). */
  races: readonly string[];
  /**
   * With `fog.counterByChain`: each race counter and the storylet that races on it (its first auto
   * exit gated on the counter, in file order); the storylet's states carry the work it has seen.
   */
  raceStorylets: [string, string][];
  /** Detectors the fog estimates: those something reads or a requirement names (03 §13.6). */
  detectors: string[];
  nodeIndex: Record<NodeId, number>;
  /** The main storylets (03 §12.2), derived once: only they stop a re-run (04 §6). */
  main: string[];
}

export const linkKey = (l: Link): string =>
  l.kind === 'fact' ? `fact:${l.fact}` : `state:${l.storylet}.${l.state}`;

// --- setup --------------------------------------------------------------------------------------

const gaugeName = (ref: string): string => ref.slice(ref.indexOf('.') + 1);

/** Gauge names a condition reads (`who.g`). */
function condGauges(cond: Condition | undefined, out: string[]): void {
  if (!cond) return;
  if ('all' in cond) cond.all.forEach((y) => condGauges(y, out));
  else if ('any' in cond) cond.any.forEach((y) => condGauges(y, out));
  else if ('not' in cond) condGauges(cond.not, out);
  else if ('gauge' in cond) out.push(gaugeName(cond.gauge));
}

/** Gauge names a score reads, in its terms and their conditions. */
function scoreGauges(sc: Score | undefined, out: string[]): void {
  for (const t of sc?.terms ?? []) {
    if ('gauge' in t) out.push(gaugeName(t.gauge));
    if ('if' in t) condGauges(t.if, out);
  }
}

export function fogSetup(c: Content, seed: number): FogSetup {
  const banded: Record<CatId, string[]> = {};
  const seeded: Record<CatId, Record<string, number>> = {};
  for (const def of c.cats) {
    const read: string[] = [];
    for (const a of def.activities) {
      const ad = need(c.activity, a, 'activity');
      condGauges(ad.gate, read);
      scoreGauges(ad.score, read);
    }
    for (const sl of c.storylets) {
      if (!storyletCats(c, sl).includes(def.id)) continue;
      condGauges(sl.trigger, read);
      for (const st of Object.values(sl.states))
        for (const e of st.exits) {
          condGauges(e.gate, read);
          scoreGauges(e.score, read);
        }
    }
    banded[def.id] = c.hooks
      .map((h) => h.id)
      .filter((g) => g in def.hooks && read.includes(g))
      .slice(0, c.tuning.fog.maxBandedGauges);
    seeded[def.id] = initialGauges(c, seed, `s0:${def.id}`, def.id);
  }
  const memo: PathMemo = {};
  const decisions = newDecisionMemo();
  const reads: Record<CatId, string[]> = {};
  for (const def of c.cats) {
    const names = [BOREDOM];
    for (const a of def.activities)
      for (const ref of readsOf(c, decisions, a).gauges) {
        const [who, g] = ref.includes('.')
          ? [ref.slice(0, ref.indexOf('.')), gaugeName(ref)]
          : ['self', ref];
        if ((who === 'self' || who === def.id) && !names.includes(g)) names.push(g);
      }
    reads[def.id] = names;
  }
  const readers = buildReaders(c);
  const required = requirementFacts(c);
  return {
    c,
    seed,
    banded,
    seeded,
    base: initialState(c, seed, uniformStreams(c, 0), memo),
    memo,
    decisions,
    reads,
    links: readers.links,
    races: readers.raceCounters,
    raceStorylets: c.tuning.fog.counterByChain
      ? readers.raceCounters.flatMap((k): [string, string][] => {
          const sl = c.storylets.find((d) =>
            Object.values(d.states).some((st) =>
              st.exits.some((e) => e.kind === 'auto' && gateCounter(e.gate)?.counter === k),
            ),
          );
          return sl ? [[k, sl.id]] : [];
        })
      : [],
    table: buildPerceptionTable(c),
    detectors: c.detectors
      .filter((d) => required.includes(d.emits) || readers.of[`fact:${d.emits}`] !== undefined)
      .map((d) => d.id),
    nodeIndex: Object.fromEntries(c.nodes.map((n, i) => [n.id, i])),
    main: mainStorylets(c),
  };
}

// --- bands --------------------------------------------------------------------------------------

/** The band of a hook value (03 §13.2: equal bands up to `fog.saturatedBandFrom`, then one more). */
export const bandOf = (c: Content, v: number): number => gaugeBand(c, '', v);
/** The midpoint of a hook band. */
export const bandMid = (c: Content, b: number): number => bandMidOf(c, '', b);

/**
 * A gauge change of `add` on one state (03 §13.2), scaled by `ppm`: the mass walks toward `limit`,
 * crossing each whole band whose width the change covers, then `trunc(rest × 1e6 / width)` ppm of
 * it moves one band further. Bands may differ in width (the saturated top band is narrow).
 */
function bandMove(
  c: Content,
  e: Entry,
  g: string,
  add: number,
  ppm: number,
  limit?: number,
  mark = false,
): Entry[] {
  const b = e.s.bands[g];
  if (b === undefined || add === 0 || ppm === 0) return [e];
  const dir = add > 0 ? 1 : -1;
  const lim = limit ?? (dir > 0 ? c.tuning.fog.bands - 1 : 0);
  if ((dir > 0 && b >= lim) || (dir < 0 && b <= lim)) return [e];
  const top = c.tuning.fog.bands - 1;
  const width = (x: number) => bandWidthOf(c, g, Math.min(top, x)); // a virtual band past the top is as wide as the top
  let rest = Math.abs(add) * ppm; // gauge units in millionths
  let cur = b;
  while (cur !== lim && rest >= width(cur) * PPM) {
    rest -= width(cur) * PPM;
    cur += dir;
  }
  const at = (to: number, p: number): Entry => ({
    s: { ...e.s, bands: { ...e.s.bands, [g]: to } },
    p,
    ...(e.d === true && { d: true }),
    ...((e.k === true || (mark && to !== b)) && { k: true }),
  });
  if (cur === lim) return [at(cur, e.p)];
  const frac = Math.min(PPM, Math.trunc(rest / width(cur)));
  const stay = times(e.p, PPM - frac);
  return frac > 0 ? [at(cur, stay), at(cur + dir, e.p - stay)] : [at(cur, e.p)];
}

/** A gauge set to `v` on a fraction `ppm` of one state's mass (`mark`: a band change is a trigger). */
function bandSet(c: Content, e: Entry, g: string, v: number, ppm: number, mark = false): Entry[] {
  const b = e.s.bands[g];
  if (b === undefined) return [e];
  const moved = times(e.p, ppm);
  const to = bandOf(c, clampBase(c, g, v));
  const set: Entry = {
    s: { ...e.s, bands: { ...e.s.bands, [g]: to } },
    p: moved,
    ...(e.d === true && { d: true }),
    ...((e.k === true || (mark && to !== b)) && { k: true }),
  };
  return moved === e.p ? [set] : [{ s: e.s, p: e.p - moved }, set];
}

/** A gauge effect on a cat's mean-field value with probability `ppm`. */
function meanEffect(
  c: Content,
  fc: { mean: Record<string, number> },
  g: string,
  add: number | null,
  set: number | null,
  ppm: number,
) {
  const v = fc.mean[g];
  if (v === undefined) return;
  if (set !== null) fc.mean[g] = v + times(clampBase(c, g, set) - v, ppm);
  else if (add !== null) fc.mean[g] = clampBase(c, g, v + times(add, ppm));
}

// --- chain states as cats ---------------------------------------------------------------------------

/** A cat state that stands in for a chain state, so the shared decision code can read it. */
export function standIn(
  setup: FogSetup,
  id: CatId,
  s: ChainState,
  mean: Record<string, number>,
): CatState {
  const { c } = setup;
  const seeded = need(setup.seeded, id, 'cat');
  const base: Record<string, number> = { ...seeded };
  for (const g of Object.keys(mean)) base[g] = mean[g] ?? 0;
  for (const g of Object.keys(s.bands)) if (g !== BOREDOM) base[g] = bandMid(c, s.bands[g] ?? 0);
  let pos: CatState['pos'] = { at: s.walk ? s.walk.from : s.place };
  let route: NodeId[] = [];
  if (s.walk) {
    const w = s.walk;
    const nodes = [w.from, ...w.path];
    let elapsed = Math.trunc(((w.ofSteps - w.leftSteps) * pathTicks(c, nodes)) / w.ofSteps);
    for (let i = 0; i + 1 < nodes.length; i++) {
      const a = nodes[i] ?? '';
      const b = nodes[i + 1] ?? '';
      const of = edgeTicks(c, a, b);
      // a tick standing at `a`, then `of` ticks on the edge
      if (elapsed < of + 1) {
        pos =
          elapsed === 0
            ? { at: a }
            : { from: a, to: b, edge: edgeBetween(c, a, b) ?? '', left: of - elapsed + 1, of };
        route = nodes.slice(elapsed === 0 ? i + 1 : i + 2);
        break;
      }
      elapsed -= of + 1;
      pos = { at: b };
      route = nodes.slice(i + 2);
    }
  }
  return {
    pos,
    route,
    activity: s.activity,
    boredom: s.bored ?? bandMidOf(c, BOREDOM, s.bands[BOREDOM] ?? 0),
    forcedLeft: (s.forced ?? 0) * c.tuning.fog.stepTicks,
    lastKey: -1,
    activityStart: 0,
    activityPlace: s.place,
    control: s.control,
    interrupt: s.interrupt && {
      action: s.interrupt.action,
      left: s.interrupt.leftSteps,
      by: 'fog',
    },
    base,
    initial: seeded,
    mods: [],
    pressure: 0,
    touchedBy: [],
    knowsClosed: [],
    heard: [],
    voiceAt: {},
    gone: s.gone === true,
  };
}

/** Ticks of an edge, as the lantern walks it (03 §6 phase 3e). */
const edgeTicks = (c: Content, a: NodeId, b: NodeId): number =>
  Math.max(
    1,
    Math.trunc(need(c.edge, edgeBetween(c, a, b) ?? '', 'edge').minutes / c.world.tickMinutes),
  );

/**
 * Ticks to walk a path as a live cat does: each edge starts on the tick after the cat stands at its
 * first node (03 §6 phase 3e), so an edge costs its ticks plus one.
 */
function pathTicks(c: Content, nodes: readonly NodeId[]): number {
  let sum = 0;
  for (let i = 0; i + 1 < nodes.length; i++)
    sum += edgeTicks(c, nodes[i] ?? '', nodes[i + 1] ?? '') + 1;
  return sum;
}

/** The node a chain state stands at for perception: a walking cat at the nearer end of its edge. */
const stateNode = (setup: FogSetup, id: CatId, s: ChainState): NodeId =>
  s.walk ? catNode(standIn(setup, id, s, {})) : s.place;

// --- one case's context -------------------------------------------------------------------------------

/** Whether the lantern holds a flag set and unexpired at tick t. */
const liveFlag = (s: SimState, key: string, t: number): boolean => {
  const f = s.flags[key];
  return f !== undefined && f.value !== 0 && (f.until === null || f.until > t);
};

/**
 * A step context over one case: a skeleton state, and a fog reader over the case's chains.
 * `finished` gives P(the cat finished the activity in this step) to `activityFinished`, on the
 * step's first tick only.
 */
interface CaseCtx {
  ctx: Ctx;
  /** The case's fog reader (also `ctx.fog`). */
  fog: FogReader;
  standIns: Record<CatId, StandIns>;
  deciding: { id: CatId | null };
  /** A chain state's stand-in, built once per fog step (shared by every case of the step). */
  stand: (id: CatId, s: ChainState, mean: Record<string, number>) => CatState;
  /** A chain state's canonical key, built once per fog step. */
  key: (s: ChainState) => string;
}

/**
 * What one fog step shares between its cases: stand-ins by cat, state and mean-field values, and
 * the canonical keys of the states and mean-field records it has seen (by object, so never stale).
 */
interface StepMemo {
  /** The lantern's state at the step's start, when cats are live (03 §13.4, §14); else null. */
  live: SimState | null;
  /** The storylets the fog holds; the others are the lantern's, read from `live`. */
  held: readonly string[];
  stands: Record<string, CatState>;
  keys: WeakMap<ChainState, string>;
  means: WeakMap<Record<string, number>, string>;
}

const newStepMemo = (live: SimState | null = null, held: readonly string[] = []): StepMemo => ({
  live,
  held,
  stands: {},
  keys: new WeakMap(),
  means: new WeakMap(),
});

function caseCtx(
  setup: FogSetup,
  fc: FogCase,
  t: number,
  step: StepMemo,
  finished: Record<CatId, Record<string, number>> = {},
): CaseCtx {
  const { c } = setup;
  // a skeleton: only `tick`, `weather.now` and whole cats are ever replaced, nothing deeper
  const s: SimState = {
    ...setup.base,
    tick: t,
    weather: { ...setup.base.weather, now: fc.weather === 'rain' ? 'rain' : 'dry' },
    cats: { ...(step.live ?? setup.base).cats }, // live cats as the lantern has them
    // the running effects of this step, for offers and `pin`/`power` conditions (03 §13.6): the
    // lantern's (they exist), then the fog's. QUESTION(M2-10): an effect that exists with P < 1
    // counts when P reaches the gate threshold.
    effects: [
      ...(step.live?.effects ?? []),
      ...fc.q.effects.filter(
        (e) =>
          e.born < t + c.tuning.fog.stepTicks &&
          t < effectUntil(e) &&
          e.p >= c.tuning.fog.gateThresholdPpm,
      ),
    ],
  };
  const key = (cs: ChainState): string => {
    let k = step.keys.get(cs);
    if (k === undefined) {
      k = keyOf(cs);
      step.keys.set(cs, k);
    }
    return k;
  };
  const meanKey = (mean: Record<string, number>): string => {
    let k = step.means.get(mean);
    if (k === undefined) {
      k = JSON.stringify(mean);
      step.means.set(mean, k);
    }
    return k;
  };
  const stand = (id: CatId, cs: ChainState, mean: Record<string, number>): CatState => {
    const k = `${id}|${key(cs)}|${meanKey(mean)}`;
    return (step.stands[k] ??= standIn(setup, id, cs, mean));
  };
  const standIns: Record<CatId, StandIns> = {};
  for (const def of c.cats) {
    const cat = fc.cats[def.id];
    if (cat)
      standIns[def.id] = cat.chain.map((e) => ({ cat: stand(def.id, e.s, cat.mean), p: e.p }));
  }
  const deciding: { id: CatId | null } = { id: null };
  const likely: Record<CatId, CatState> = {};
  for (const def of c.cats) {
    let best: StandIns[number] | undefined;
    for (const x of standIns[def.id] ?? []) if (best === undefined || x.p > best.p) best = x;
    if (best) {
      likely[def.id] = best.cat;
      s.cats[def.id] = best.cat; // reads that do not mix (role binding, gauges in scores) see it
    }
  }
  const { q } = fc;
  const fog: FogReader = {
    chain: (id) => (id === deciding.id ? null : (standIns[id] ?? null)),
    likely: (id) => likely[id] ?? null,
    quantity: (key) => {
      // what the lantern fixed is fact (03 §14); the rest is the fog's
      const live = step.live;
      if (key.startsWith('fact:'))
        return live?.facts.includes(key.slice(5)) ? PPM : (q.facts[key.slice(5)] ?? 0);
      if (key.startsWith('flag:'))
        return live && liveFlag(live, key.slice(5), ctx.t)
          ? PPM
          : flagChance(q, key.slice(5), ctx.t);
      const dot = key.indexOf('.');
      const sl = key.slice(6, dot);
      if (live && !step.held.includes(sl))
        return live.storylets[sl]?.state === key.slice(dot + 1) ? PPM : 0;
      return q.storylets[sl]?.p[key.slice(dot + 1)] ?? 0;
    },
    counter: (name) => {
      // the fog's share of a counter plus what the lantern's cats added to it
      if (!step.live) return counterOf(q, name);
      const start = c.world.counters[name]?.start ?? 0;
      const added = (step.live.counters[name] ?? start) - start;
      const fog = q.counters[name] ?? { mean: start * PPM, variance: 0 };
      return counterOf(
        { ...q, counters: { [name]: { ...fog, mean: fog.mean + added * PPM } } },
        name,
      );
    },
    heard: (id, event) => q.heard[id]?.[event] ?? 0,
    finished: (id, a) => (ctx.t === t ? (finished[id]?.[a] ?? 0) : 0),
  };
  const ctx: Ctx = {
    c,
    seed: setup.seed,
    streams: uniformStreams(c, 0),
    s,
    prev: s,
    t,
    events: [],
    pins: [],
    pick: () => {
      throw new Error('the fog never samples');
    },
    chanceN: 0,
    memo: setup.memo,
    decisions: setup.decisions,
    fog,
    partsMemo: {},
  };
  return { ctx, fog, standIns, deciding, stand, key };
}

/** A fogged cat's states over the cases: chain state, stand-in, mean-field values, mixture mass. */
export function fogStates(setup: FogSetup, fog: Fog, id: CatId) {
  const out: { s: ChainState; mean: Record<string, number>; cat: CatState; p: number }[] = [];
  for (const fc of fog.cases) {
    const fcat = fc.cats[id];
    if (!fcat) continue;
    for (const e of fcat.chain) {
      const cat = standIn(setup, id, e.s, fcat.mean);
      out.push({ s: e.s, mean: fcat.mean, cat, p: Math.trunc((e.p * fc.weight) / WAVE_TOTAL) });
    }
  }
  return out;
}

/**
 * The fog as the lantern reads it at tick t (03 §13.3, §14): fogged cats as their chains and fog
 * quantities as probabilities, over the cases by weight. Only the fog's part: the lantern's step
 * reads what the lantern holds from its own state as it changes (`fogLeaf`).
 */
export function lanternReader(setup: FogSetup, fog: Fog, t: number): FogReader {
  const step = newStepMemo();
  const parts = fog.cases.map((fc) => ({ w: fc.weight, r: caseCtx(setup, fc, t, step) }));
  const mix = (get: (r: FogReader) => number) =>
    parts.reduce((a, x) => a + Math.trunc((get(x.r.fog) * x.w) / WAVE_TOTAL), 0);
  const chains: Record<CatId, { cat: CatState; p: number }[]> = {};
  for (const x of parts)
    for (const [id, list] of Object.entries(x.r.standIns))
      for (const e of list)
        (chains[id] ??= []).push({ cat: e.cat, p: Math.trunc((e.p * x.w) / WAVE_TOTAL) });
  return {
    chain: (id) => chains[id] ?? null,
    likely: (id) => {
      let best: { cat: CatState; p: number } | undefined;
      for (const x of chains[id] ?? []) if (best === undefined || x.p > best.p) best = x;
      return best?.cat ?? null;
    },
    quantity: (key) => mix((r) => r.quantity(key)),
    counter: (name) => {
      // the mixture's mean, and its variance: the mean variance plus the spread of the means
      const each = parts.map((x) => ({ w: x.w, c: x.r.fog.counter(name) }));
      const mean = each.reduce((a, x) => a + Math.trunc((x.c.mean * x.w) / WAVE_TOTAL), 0);
      const variance = each.reduce((a, x) => {
        const d = x.c.mean - mean;
        return a + Math.trunc(((x.c.variance + d * d) * x.w) / WAVE_TOTAL);
      }, 0);
      return { mean, variance };
    },
    heard: (id, event) => mix((r) => r.heard(id, event)),
    finished: () => 0, // within a fog step the lantern sees no fogged cat finish
  };
}

/** Evaluates `fn` with `id` standing as the given chain state (the cat deciding, not mixed). */
function as<T>(cc: CaseCtx, id: CatId, cat: CatState, fn: () => T): T {
  const saved = cc.ctx.s.cats[id];
  cc.ctx.s.cats[id] = cat;
  cc.deciding.id = id;
  try {
    return fn();
  } finally {
    if (saved) cc.ctx.s.cats[id] = saved;
    cc.deciding.id = null;
  }
}

// --- starting an activity -------------------------------------------------------------------------------

const ceilDiv = (a: number, b: number) => Math.trunc((a + b - 1) / b);

/** Splits 1 000 000 ppm by integer shares; the remainder goes to the first. */
function split<T>(shares: [T, number][], total: number): [T, number][] {
  const out = shares.map(([x, k]): [T, number] => [x, Math.trunc((k * PPM) / total)]);
  const first = out[0];
  if (first) first[1] += PPM - out.reduce((a, [, p]) => a + p, 0);
  return out;
}

/** The walk from `here` to `place` (null: already there; undefined: no path). */
function walkTo(
  c: Content,
  memo: PathMemo,
  here: NodeId,
  place: NodeId,
  opts: { via?: string[] | undefined; edgesTagged?: string | undefined } = {},
): ChainState['walk'] | undefined {
  if (place === here) return null;
  const route = path(c, here, place, { avoid: [], memo, ...opts });
  if (route === null) return undefined;
  const steps = Math.max(1, ceilDiv(pathTicks(c, [here, ...route]), c.tuning.fog.stepTicks));
  return { from: here, path: route, leftSteps: steps, ofSteps: steps };
}

/**
 * The chain states a cat may enter by starting `activity` from `from` (03 §13.2, §13.3): one per
 * place option (split evenly), walking first when the place is elsewhere, boredom at 0.
 */
function starts(
  cc: CaseCtx,
  id: CatId,
  from: CatState,
  activity: string,
  bands: Record<string, number>,
  control: ChainState['control'],
): [ChainState, number][] {
  const { c, memo } = cc.ctx;
  const ad = c.activity[activity];
  const here = 'at' in from.pos ? from.pos.at : from.pos.to;
  const fresh = { ...bands, [BOREDOM]: 0 }; // a switch resets boredom (03 §8.2)
  const whole = c.tuning.fog.boredomWhole ? { bored: 0 } : {};
  if (!ad)
    return [
      [
        { activity, place: here, walk: null, bands: fresh, ...whole, interrupt: null, control },
        PPM,
      ],
    ];
  const places = as(cc, id, from, () => placeOptions(cc.ctx, id, ad.at));
  const out: [ChainState, number][] = [];
  for (const [place, pp] of split(
    places.map((n): [NodeId, number] => [n, 1]),
    places.length,
  )) {
    const walk = walkTo(c, memo, here, place);
    if (walk === undefined) continue;
    out.push([{ activity, place, walk, bands: fresh, ...whole, interrupt: null, control }, pp]);
  }
  return out;
}

/**
 * The chain state a cat enters by taking an offer (03 §9.3): `attracted` walks to the effect's
 * place, `repelled` to the nearest place outside its radius; none when there is nowhere to go.
 */
function offerStarts(
  cc: CaseCtx,
  id: CatId,
  from: CatState,
  e: RunningEffect,
): [ChainState, number][] {
  const { c, memo } = cc.ctx;
  const here = 'at' in from.pos ? from.pos.at : from.pos.to;
  const place =
    e.kind === 'attract' ? e.place : as(cc, id, from, () => nearestOutside(cc.ctx, id, e));
  const walk = place === null ? undefined : walkTo(c, memo, here, place);
  if (place === null || walk === undefined) return [];
  const activity = e.kind === 'attract' ? 'attracted' : 'repelled';
  const whole = c.tuning.fog.boredomWhole ? { bored: 0 } : {};
  const bands = { [BOREDOM]: 0 };
  return [[{ activity, place, walk, bands, ...whole, interrupt: null, control: 'free' }, PPM]];
}

// --- initial fog ---------------------------------------------------------------------------------------

/** The fog at tick 0: one case, each fogged cat at its start with its seeded stats (03 §13.2). */
export function initialFog(setup: FogSetup, fogged: readonly CatId[]): Fog {
  const { c } = setup;
  const links: Record<string, 0 | 1> = {};
  for (const l of setup.links) links[linkKey(l)] = 0;
  const fc: FogCase = {
    weight: WAVE_TOTAL,
    weather: c.world.weather.initial === 'rain' ? 'rain' : 'dry',
    rainStart: c.world.weather.initial === 'rain' ? [[0, PPM]] : [],
    rainStop: [],
    links,
    cats: {},
    q: initialQuantities(c),
  };
  const cc = caseCtx(setup, fc, 0, newStepMemo());
  for (const def of c.cats) {
    if (!fogged.includes(def.id)) continue;
    const seeded = need(setup.seeded, def.id, 'cat');
    const bands: Record<string, number> = { [BOREDOM]: 0 };
    for (const g of need(setup.banded, def.id, 'cat')) bands[g] = bandOf(c, seeded[g] ?? 0);
    const mean: Record<string, number> = {};
    for (const h of c.hooks)
      if (h.id in def.hooks && !(h.id in bands)) mean[h.id] = seeded[h.id] ?? 0;
    const at: ChainState = {
      activity: 'none',
      place: def.start,
      walk: null,
      bands,
      interrupt: null,
      control: 'free',
    };
    const first = standIn(setup, def.id, at, mean);
    const chain = starts(cc, def.id, first, def.startActivity ?? 'none', bands, 'free').map(
      ([s, p]) => ({ s, p }),
    );
    fc.cats[def.id] = { chain: normalise(c, chain), mean, conds: -1 };
  }
  return { tick: 0, cases: [fc] };
}

// --- normalising -----------------------------------------------------------------------------------------

const keyOf = (s: ChainState): string => JSON.stringify(s);
/** A chain state's key, as chains merge states by it (03 §13.2). */
export const stateKey = keyOf;

/** Whether a condition reads a gauge anywhere in it. */
const readsGauge = (cond: Condition): boolean =>
  'all' in cond
    ? cond.all.some(readsGauge)
    : 'any' in cond
      ? cond.any.some(readsGauge)
      : 'not' in cond
        ? readsGauge(cond.not)
        : 'gauge' in cond;

/**
 * Merges equal states, drops states below `fog.minStatePpm`, renormalises to 1 000 000 and sorts by
 * canonical key; the remainder goes to the first state (03 §13.2).
 */
export function normalise(c: Content, chain: readonly Entry[]): Entry[] {
  const byKey: Record<string, Entry> = {};
  const keys: string[] = [];
  // with work on the states (fog.counterByChain), equal states mix their work
  const work = chain.some((e) => e.w !== undefined);
  const parts: Record<string, Entry[]> = {};
  for (const e of chain) {
    if (e.p <= 0) continue;
    const k = keyOf(e.s);
    const seen = byKey[k];
    if (seen) seen.p += e.p;
    else {
      byKey[k] = { s: e.s, p: e.p };
      keys.push(k);
    }
    if (work) (parts[k] ??= []).push(e);
  }
  keys.sort();
  let kept = keys.map((k) => {
    const e = need(byKey, k, 'state');
    const w = work ? mixWork(parts[k] ?? []) : undefined;
    return w ? { ...e, w } : e;
  });
  const floor = c.tuning.fog.minStatePpm;
  // the absorbing `gone` state is never dropped, so its mass never decreases (03 §18)
  if (kept.some((e) => e.p >= floor)) kept = kept.filter((e) => e.p >= floor || e.s.gone);
  const total = kept.reduce((a, e) => a + e.p, 0);
  const out = kept.map((e): Entry => ({
    s: e.s,
    p: Math.trunc((e.p * PPM) / total),
    ...(e.w && { w: e.w }),
  }));
  const first = out[0];
  if (first) first.p += PPM - out.reduce((a, e) => a + e.p, 0);
  return out;
}

// --- effects in the fog -------------------------------------------------------------------------------------

/** What a case's step collects: events, and storylet effects on fogged cats to apply to chains. */
/**
 * Where a storylet effect comes from: the transition `from` → `to` of a storylet, and the source
 * state's probability before it (`from` '' = the transition happened for sure, as in a link split).
 */
interface Via {
  storylet: string;
  from: string;
  pFrom: number;
  to: string;
}

interface Sink {
  events: FogEvent[];
  /** How many of `events` came from the lantern; the rest are the fog's own. */
  own: number;
  catFx: { cat: CatId; mass: number; effect: Effect; scope: Scope; via: Via | null }[];
  finished: Record<CatId, Record<string, number>>;
  /** With `fog.counterByChain`: `${counter}|${storylet.state}` → this step's work (mass × units) by tag. */
  worked: Record<string, number>;
}

/** P(the cat stands at each node), from its chain (a live cat: its node). */
function nodeMass(setup: FogSetup, cc: CaseCtx, id: CatId): [NodeId, number][] {
  const chain = cc.standIns[id];
  if (!chain) {
    const cs = cc.ctx.s.cats[id];
    return cs ? [[catNode(cs), PPM]] : [];
  }
  const out: [NodeId, number][] = [];
  for (const x of chain) {
    if (x.cat.gone) continue; // a cat that left stands nowhere (03 §9.3)
    const n = catNode(x.cat);
    const seen = out.find((y) => y[0] === n);
    if (seen) seen[1] += x.p;
    else out.push([n, x.p]);
  }
  return out;
}

/**
 * World effects with probability `m` (03 §13.6): facts and flags gain `m`, counters a Bernoulli term,
 * events `m` at their place, triggers activate with `m`; effects on fogged cats are queued for the
 * chains. `here` is where `self` stands (an activity's own state). Effects on live cats are left to
 * the lantern (decisions.md, M2). Facts and flags record `by` in their contributor heaps (03 §13.5).
 */
function fogEffects(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  list: readonly Effect[],
  scope: Scope,
  m: number,
  sink: Sink,
  here: NodeId | null,
  source: string,
  via: Via | null,
  by: { source: string; cats: CatId[] },
): void {
  const { c } = setup;
  const ctx = cc.ctx;
  const size = c.tuning.fog.contributors;
  // where the effect happens, for the heap: the activity's place, or where its cat most likely is
  const who = scope.self ?? scope.origin;
  const likely = who ? (ctx.fog?.likely(who) ?? ctx.s.cats[who]) : undefined;
  const place = here ?? (likely ? catNode(likely) : null);
  const fogged = (id: CatId) => cc.standIns[id] !== undefined;
  const atSelf = (id: CatId | null | undefined): [NodeId, number][] =>
    !id ? [] : id === scope.self && here !== null ? [[here, PPM]] : nodeMass(setup, cc, id);
  for (const e of list) {
    const mass = e.chance === undefined ? m : times(m, e.chance * 1000);
    if (mass <= 0) continue;
    if (
      'goTo' in e ||
      'startActivity' in e ||
      'stop' in e ||
      'leave' in e ||
      'interrupt' in e ||
      'gauge' in e
    ) {
      const who =
        'goTo' in e
          ? e.goTo[0]
          : 'startActivity' in e
            ? e.startActivity[0]
            : 'stop' in e
              ? e.stop
              : 'leave' in e
                ? e.leave
                : 'interrupt' in e
                  ? e.interrupt[0]
                  : e.gauge.slice(0, e.gauge.indexOf('.'));
      for (const id of catsOf(ctx, scope, who))
        if (fogged(id)) sink.catFx.push({ cat: id, mass, effect: e, scope, via });
    } else if ('emit' in e) {
      const source =
        (e.from ? catsOf(ctx, scope, e.from)[0] : undefined) ?? scope.self ?? scope.origin ?? null;
      const to = e.to ? (catsOf(ctx, scope, e.to)[0] ?? null) : null;
      const where: [NodeId, number][] = e.at ? [[e.at, PPM]] : source ? atSelf(source) : atSelf(to);
      for (const [node, p] of where)
        sink.events.push({
          name: e.emit,
          node,
          p: times(mass, p),
          radiusM: e.radiusM ?? null,
          source,
          to,
          global: false,
          factIfPerceivedBy: e.factIfPerceivedBy ?? null,
          hops: 0,
          storylet: scope.storylet ?? null,
          state: via?.to ?? null,
        });
    } else if ('trigger' in e) {
      activateMass(setup, cc, q, need(c.storylet, e.trigger, 'storylet'), mass, sink);
    } else if ('flag' in e) {
      const value =
        e.value === undefined ? 1 : typeof e.value === 'boolean' ? Number(e.value) : e.value;
      const nodes: [NodeId | null, number][] =
        e.at === undefined
          ? [[null, PPM]]
          : c.node[e.at]
            ? [[e.at, PPM]]
            : atSelf(catsOf(ctx, scope, e.at)[0]);
      for (const [node, p] of nodes) {
        const key = flagKey(e.flag, node);
        if (value === 0) clearFlag(q, key, times(mass, p));
        else {
          setFlag(q, key, times(mass, p), e.ttl === undefined ? null : ctx.t + e.ttl);
          contribute(q, `flag:${key}`, { ...by, place: node }, ctx.t, times(mass, p), size);
        }
      }
    } else if ('counter' in e) {
      addCounter(q, e.counter, e.add, mass);
    } else if ('fact' in e) {
      addFactChance(q, e.fact, mass, source);
      contribute(q, `fact:${e.fact}`, { ...by, place }, ctx.t, mass, size);
    } else {
      const never: never = e;
      throw new Error(`unknown effect ${JSON.stringify(never)}`);
    }
  }
}

/** The absorbing state a chain state moves to when its cat leaves (03 §9.3, §13.2). */
export const goneState = (s: ChainState, place: NodeId): ChainState => ({
  activity: 'none',
  place,
  walk: null,
  bands: s.bands,
  ...(s.bored !== undefined && { bored: s.bored }),
  interrupt: null,
  control: 'free',
  ...(s.sl !== undefined && { sl: s.sl }),
  gone: true,
});

/** A storylet effect on a fraction `mass` of a fogged cat's chain (03 §13.6, independence assumed). */
function catEffect(
  setup: FogSetup,
  cc: CaseCtx,
  id: CatId,
  fc: FogCat,
  mass: number,
  e: Effect,
  via: Via | null,
  q: Quantities,
): FogCat {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  if ('gauge' in e) {
    const g = gaugeName(e.gauge);
    const mean = { ...fc.mean };
    const out = { chain: fc.chain, mean, conds: fc.conds };
    meanEffect(c, out, g, e.add ?? null, e.set ?? null, mass);
    // a held mod shifts back at its expiry (03 §13.2)
    if (e.add !== undefined && e.set === undefined && e.holdTicks !== undefined && e.add !== 0)
      q.mods = [
        ...q.mods,
        {
          cat: id,
          gauge: g,
          left: e.add,
          leftSteps: Math.max(1, ceilDiv(e.holdTicks, K)),
          mass,
          hold: true,
        },
      ];
    out.chain = fc.chain.flatMap((x) =>
      x.s.gone
        ? [x]
        : carry(
            x,
            e.set !== undefined
              ? bandSet(c, x, g, e.set, mass)
              : bandMove(c, x, g, e.add ?? 0, mass),
          ),
    );
    return out;
  }
  // A storylet's effect moves the mass that belongs to its source state, with the transition's
  // probability given that state (decisions.md, M2-8): mass the storylet last directed from another
  // of its states is not touched. Without such mass (or a source), every state moves by `mass`.
  const prefix = via ? `${via.storylet}.` : '';
  let fromSource = (s: ChainState) =>
    !via || via.from === '' || !s.sl?.startsWith(prefix) || s.sl === prefix + via.from;
  let share = via?.from === '' ? PPM : mass;
  if (via && via.from !== '') {
    const sel = fc.chain.reduce((a, x) => a + (fromSource(x.s) ? x.p : 0), 0);
    if (sel > 0 && via.pFrom > 0) share = Math.min(PPM, Math.trunc((mass * PPM) / via.pFrom));
    else fromSource = () => true;
  }
  const tag = via ? { sl: prefix + via.to } : {};
  const chain: Entry[] = [];
  for (const x of fc.chain) {
    // a cat that left takes no effect (03 §9.3)
    if (!fromSource(x.s) || x.s.gone) {
      chain.push(x);
      continue;
    }
    const from = chain.length;
    const moved = times(x.p, share);
    if (moved < x.p) chain.push({ ...x, p: x.p - moved });
    if (moved === 0) continue;
    const me = cc.stand(id, x.s, fc.mean);
    const here = 'at' in me.pos ? me.pos.at : me.pos.to;
    if ('goTo' in e) {
      const walk = walkTo(c, cc.ctx.memo, here, e.goTo[1], {
        via: e.route === 'via' ? e.via : undefined,
        edgesTagged: e.route === 'edgesTagged' ? e.tag : undefined,
      });
      if (walk === undefined) chain.push({ s: x.s, p: moved });
      else
        chain.push({
          s: {
            ...x.s,
            activity: 'goTo',
            place: e.goTo[1],
            walk,
            bands: { ...x.s.bands, [BOREDOM]: 0 },
            ...(c.tuning.fog.boredomWhole && { bored: 0 }),
            control: 'storylet',
            ...tag,
          },
          p: moved,
          // a goTo to where the cat stands ends at once, and the cat decides (03 §8.3, §9.3)
          ...(walk === null && { d: true }),
        });
    } else if ('startActivity' in e) {
      const next = starts(cc, id, me, e.startActivity[1], x.s.bands, 'storylet');
      if (next.length === 0) chain.push({ s: x.s, p: moved });
      for (const [s, p] of next) chain.push({ s: { ...s, ...tag }, p: times(moved, p) });
    } else if ('stop' in e) {
      chain.push({
        s: { ...x.s, activity: 'none', place: here, walk: null, control: 'free', ...tag },
        d: true,
        p: moved,
      });
    } else if ('leave' in e) {
      chain.push({ s: { ...goneState(x.s, here), ...tag }, p: moved });
    } else if ('interrupt' in e) {
      chain.push({
        s: {
          ...x.s,
          interrupt: { action: e.interrupt[1], leftSteps: Math.max(1, ceilDiv(e.interrupt[2], K)) },
        },
        p: moved,
      });
    } else chain.push({ s: x.s, p: moved });
    if (x.w) chain.splice(from, chain.length - from, ...carry(x, chain.slice(from)));
  }
  return { chain, mean: fc.mean, conds: fc.conds };
}

// --- pins in the fog (03 §11, §13.6) ---------------------------------------------------------------------

/** The first tick a running effect is gone: phase 1 counts it down from its first tick (03 §9.3). */
const effectUntil = (e: RunningEffect): number => e.born + e.left - 1;

/** A state no longer waiting for a decision tick. */
const withoutDue = (s: ChainState): ChainState => {
  const out = { ...s };
  delete out.due;
  return out;
};

/** A state with its delay countdown removed. */
const unforced = (s: ChainState): ChainState => {
  const out = { ...s };
  delete out.forced;
  return out;
};

/**
 * A pin's primitives and P(it is valid now) in this case (03 §11): cards on cats, places and powers
 * are valid or not whatever the state; an object card is valid with P(the object is visible).
 */
function fogResolve(
  setup: FogSetup,
  cc: CaseCtx,
  pin: Pin,
): { v: number; prims: readonly Prim[]; node: NodeId | null; cat: CatId | null } {
  const { c } = setup;
  const none = { v: 0, prims: [], node: null, cat: null };
  if (pin.kind === 'power')
    return { v: PPM, prims: need(c.power, pin.power, 'power').effects, node: pin.place, cat: null };
  const card = need(c.card, pin.card, 'card');
  const tg = pin.target;
  if ('cat' in tg) {
    if (!card.on.cat || (card.bound !== null && card.bound !== tg.cat) || !c.cat[tg.cat])
      return none;
    return { v: PPM, prims: card.on.cat, node: null, cat: tg.cat };
  }
  if ('place' in tg)
    return card.on.place ? { v: PPM, prims: card.on.place, node: tg.place, cat: null } : none;
  const object = need(c.object, tg.object, 'object');
  const v = object.visibleWhen ? chance(cc.ctx, object.visibleWhen, {}) : PPM;
  if (pin.special && card.special?.on === object.id)
    return { v, prims: card.special.effects, node: object.node, cat: null };
  const prims = card.on.object;
  if (
    !prims ||
    prims.some((p) => p.prim === 'setFlag' && p.onlyObjects && !p.onlyObjects.includes(object.id))
  )
    return none;
  return { v, prims, node: object.node, cat: null };
}

/**
 * Moves `share(state)` ppm of each state of a fogged cat into the states `to` gives, split by their
 * ppm; a state `to` cannot move keeps its mass (03 §13.6, independence assumed). The `gone` state
 * never moves.
 */
function moveMass(
  fcat: FogCat,
  share: (s: ChainState) => number,
  to: (s: ChainState) => [ChainState, number][],
): FogCat {
  const chain: Entry[] = [];
  for (const x of fcat.chain) {
    const moved = x.s.gone ? 0 : times(x.p, share(x.s)); // a cat that left takes nothing (03 §9.3)
    if (moved < x.p) chain.push({ ...x, p: x.p - moved });
    if (moved === 0) continue;
    const next = to(x.s);
    if (next.length === 0) chain.push({ s: x.s, p: moved });
    for (const [s, p] of next) chain.push({ s, p: times(moved, p) });
  }
  return { ...fcat, chain };
}

/**
 * A sampled duration as fog steps (03 §13.2): `d` uniform in [lo, hi] ticks, times `keep` per mille
 * (willpower, §8.4), becomes `max(1, ceil(d / K))` steps; each step count with its ppm.
 */
function durationSteps(range: readonly [number, number], keep: number, K: number) {
  const [lo, hi] = range;
  const counts: [number, number][] = [];
  for (let d = lo; d <= hi; d++) {
    const n = Math.max(1, ceilDiv(mulPm(d, keep), K));
    const seen = counts.find((x) => x[0] === n);
    if (seen) seen[1] += 1;
    else counts.push([n, 1]);
  }
  counts.sort((a, b) => a[0] - b[0]);
  return split(counts, hi - lo + 1);
}

/** The node a chain state stands at or is heading into on its current edge (as the lantern's `pos`). */
function hereOf(cc: CaseCtx, id: CatId, s: ChainState, mean: Record<string, number>): NodeId {
  const me = cc.stand(id, s, mean);
  return 'at' in me.pos ? me.pos.at : me.pos.to;
}

/**
 * Pins in a projection's step (03 §13.6), in log order: pins of this step fire, pending ones are
 * checked again. A pin fires in the share of the case where it is valid and has not fired yet; its
 * primitives act with that mass. Every pin seen is recorded with P(fired) and P(fizzled).
 */
function firePins(
  setup: FogSetup,
  cc: CaseCtx,
  fc: FogCase,
  t: number,
  pins: readonly Pin[],
  sink: Sink,
  lantern: { live: SimState; held: readonly string[] } | null,
): void {
  const K = setup.c.tuning.fog.stepTicks;
  const q = fc.q;
  for (const pin of pins) {
    if (pin.tick >= t + K) continue;
    const seen = q.pins[pin.id];
    // a pin before this fog began is the lantern's; a fired one is done
    if ((!seen && pin.tick < t) || (seen && seen.fired >= PPM)) continue;
    const r = fogResolve(setup, cc, pin);
    if (lantern) {
      // with a lantern (03 §13.6, §14): a card on a fogged cat is the fog's; a card on a live cat
      // the lantern's; any other pin the lantern fires, and the fog then applies the parts that
      // act on fogged cats and held storylets
      if (pin.kind === 'card' && 'cat' in pin.target) {
        if (!fc.cats[pin.target.cat]) continue;
      } else {
        if (lantern.live.pins[pin.id] !== 'fired') continue;
        q.pins = { ...q.pins, [pin.id]: { fired: PPM, fizzled: 0 } };
        pinPrims(setup, cc, fc, pin, r, PPM, Math.max(t, pin.tick), sink, lantern.held);
        continue;
      }
    }
    const fired = seen?.fired ?? 0;
    const m = times(PPM - fired, r.v);
    q.pins = { ...q.pins, [pin.id]: { fired: fired + m, fizzled: seen?.fizzled ?? PPM - r.v } };
    if (m > 0) pinPrims(setup, cc, fc, pin, r, m, Math.max(t, pin.tick), sink, null);
  }
}

/** A fired pin's primitives with mass `m` at tick `u` (03 §9.3 in the fog, §13.6). */
function pinPrims(
  setup: FogSetup,
  cc: CaseCtx,
  fc: FogCase,
  pin: Pin,
  r: ReturnType<typeof fogResolve>,
  m: number,
  u: number,
  sink: Sink,
  /** With a lantern: the storylets the fog holds; the lantern did the pin's world parts. */
  held: readonly string[] | null,
): void {
  const { c } = setup;
  const ctx = cc.ctx;
  const K = c.tuning.fog.stepTicks;
  const world = held === null;
  const q = fc.q;
  const power = pin.kind === 'power' ? need(c.power, pin.power, 'power') : null;
  const source = pin.kind === 'power' ? { power: pin.power } : { card: pin.card };
  const whole = c.tuning.fog.boredomWhole ? { bored: 0 } : {};
  // P(each cat was reached by the pin's primitives so far), for `triggerStorylet.ifTarget`
  const reached: Record<CatId, number> = {};
  const reach = (id: CatId, p: number) => {
    reached[id] = Math.max(reached[id] ?? 0, p);
  };
  const fogged = c.cats.map((x) => x.id).filter((id) => fc.cats[id] !== undefined);
  /** P(a fogged cat's state passes `test`), over its chain. */
  const massWhere = (id: CatId, test: (cs: CatState) => boolean) =>
    (cc.standIns[id] ?? []).reduce(
      (a, x) => a + (as(cc, id, x.cat, () => test(x.cat)) ? x.p : 0),
      0,
    );

  r.prims.forEach((p, index) => {
    // `target: "marti"` inside a special points at that cat; it is not a direct play (03 §8.4)
    const cat = p.target ?? r.cat;
    const direct = r.cat !== null && p.target === undefined;
    const fcat = cat ? fc.cats[cat] : undefined;
    if (cat && !fcat) return; // a live target is the lantern's (M2 step 6)
    const keep = (id: CatId) => (direct ? 1000 - need(c.cat, id, 'cat').willpower : 1000);
    // where a place-like primitive acts: the place, or where the target cat stands
    const where: [NodeId, number][] = cat ? nodeMass(setup, cc, cat) : [[r.node ?? '', PPM]];
    const effect = (
      kind: RunningEffect['kind'],
      node: NodeId,
      pp: number,
      more: Partial<RunningEffect>,
    ) => {
      const e: FogEffect = {
        id: where.length > 1 ? `${pin.id}:${index}@${node}` : `${pin.id}:${index}`,
        kind,
        pin: pin.id,
        source,
        place: node,
        left: 0,
        born: u,
        radiusM: 0,
        strength: 0,
        scale: null,
        affects: null,
        ...more,
        p: times(m, pp),
      };
      if (world) q.effects = [...q.effects, e]; // with a lantern, its own effect is the one
      return e;
    };

    switch (p.prim) {
      case 'interrupt': {
        const into = (steps: [number, number][]) => (s: ChainState) =>
          steps.map(([n, sp]): [ChainState, number] => [
            { ...s, interrupt: { action: p.action, leftSteps: n } },
            sp,
          ]);
        if (cat && fcat) {
          fc.cats[cat] = moveMass(fcat, () => m, into(durationSteps(p.ticks, keep(cat), K)));
          reach(cat, m);
        } else if (p.radiusM !== undefined && r.node !== null) {
          const centre = nodePos(c, r.node);
          const radius = p.radiusM;
          for (const id of fogged) {
            const x = need(fc.cats, id, 'cat');
            const inside = (s: ChainState) =>
              within(catPos(c, cc.stand(id, s, x.mean)), centre, radius) ? m : 0;
            fc.cats[id] = moveMass(x, inside, into(durationSteps(p.ticks, keep(id), K)));
            reach(
              id,
              times(
                m,
                massWhere(id, (cs) => within(catPos(c, cs), centre, radius)),
              ),
            );
          }
        }
        break;
      }
      case 'gaugeShift': {
        if (!cat || !fcat || !(p.gauge in need(setup.seeded, cat, 'cat'))) break;
        const g = p.gauge;
        const mark = need(setup.reads, cat, 'cat').includes(g);
        const mean = { ...fcat.mean };
        let chain = fcat.chain;
        if (p.set !== undefined) {
          const set = p.set;
          meanEffect(c, { mean }, g, null, set, m);
          chain = chain.flatMap((x) => (x.s.gone ? [x] : carry(x, bandSet(c, x, g, set, m, mark))));
        } else {
          const add = mulPm(p.add ?? 0, keep(cat));
          if (add === 0) break;
          meanEffect(c, { mean }, g, add, null, m);
          chain = chain.flatMap((x) =>
            x.s.gone ? [x] : carry(x, bandMove(c, x, g, add, m, undefined, mark)),
          );
          // a temporary mod shifts back: a decaying one in equal parts, a held one at its end
          const mod = { cat, gauge: g, left: add, mass: m };
          if (p.decayPerTick !== undefined)
            q.mods = [
              ...q.mods,
              {
                ...mod,
                leftSteps: Math.max(1, ceilDiv(ceilDiv(Math.abs(add), p.decayPerTick), K)),
                hold: false,
              },
            ];
          else if (p.holdWhileRunning)
            q.mods = [
              ...q.mods,
              { ...mod, leftSteps: Math.max(1, ceilDiv(p.ticks ?? 1, K)), hold: true },
            ];
        }
        fc.cats[cat] = { ...fcat, chain, mean };
        reach(cat, m);
        break;
      }
      case 'attract':
      case 'repel':
        for (const [node, pp] of where) {
          const e = effect(p.prim, node, pp, {
            left: p.ticks,
            radiusM: p.radiusM,
            strength: p.strength,
            scale: p.prim === 'attract' ? (p.scale ?? null) : null,
            affects: power?.affects ?? null,
          });
          for (const id of fogged)
            reach(
              id,
              times(
                e.p,
                massWhere(id, () => reaches(ctx, e, id)),
              ),
            );
        }
        break;
      case 'socialSpread':
        if (!world) break; // the lantern emitted it; fogged cats perceive the lantern's events
        for (const [node, pp] of where)
          sink.events.push({
            name: p.event,
            node,
            p: times(m, pp),
            radiusM: p.radiusM,
            source: cat,
            to: null,
            global: false,
            factIfPerceivedBy: null,
            hops: p.hops,
            storylet: null,
            state: null,
          });
        break;
      case 'delay': {
        if (!cat || !fcat) break;
        const steps = durationSteps(p.ticks, 1000, K);
        fc.cats[cat] = moveMass(
          fcat,
          () => m,
          (s) => {
            const place = hereOf(cc, cat, s, fcat.mean);
            const bands = { ...s.bands, [BOREDOM]: 0 };
            return steps.map(([n, sp]): [ChainState, number] => [
              {
                ...s,
                activity: p.action,
                place,
                walk: null,
                bands,
                ...whole,
                control: 'forced',
                forced: n,
              },
              sp,
            ]);
          },
        );
        reach(cat, m);
        break;
      }
      case 'move': {
        if (!cat || !fcat) break;
        fc.cats[cat] = moveMass(
          fcat,
          () => m,
          (s) => {
            const walk = walkTo(c, ctx.memo, hereOf(cc, cat, s, fcat.mean), p.to);
            if (walk === undefined) return [];
            const bands = { ...s.bands, [BOREDOM]: 0 };
            const next = { ...unforced(s), activity: 'goTo', place: p.to, walk, bands, ...whole };
            return [[{ ...next, control: 'forced' }, PPM]];
          },
        );
        reach(cat, m);
        break;
      }
      case 'triggerStorylet': {
        if (held && !held.includes(p.storylet)) break; // a storylet the lantern runs
        const mass = p.ifTarget === undefined ? m : (reached[p.ifTarget] ?? 0);
        activateMass(setup, cc, q, need(c.storylet, p.storylet, 'storylet'), mass, sink);
        break;
      }
      case 'setFlag':
        if (!world) break; // the lantern's flag; the fog reads it
        for (const [node, pp] of where) {
          const key = p.at === '$target' ? `${p.flag}@${node}` : p.flag;
          setFlag(q, key, times(m, pp), p.ticks === undefined ? null : u + p.ticks);
          const by = { source: `pin:${pin.id}`, cats: cat ? [cat] : [], place: node };
          contribute(q, `flag:${key}`, by, u, times(m, pp), c.tuning.fog.contributors);
          if (p.ticks !== undefined) effect('flag', node, pp, { left: p.ticks });
        }
        break;
      case 'collapse':
        break; // Gaze schedules observation, not a state change (03 §15.4, M2 step 8)
      default: {
        const never: never = p;
        throw new Error(`unknown primitive ${JSON.stringify(never)}`);
      }
    }
  });
}

/**
 * Temporary mods shift back (03 §13.2): a decaying mod by an equal part each step, a held mod all at
 * once when it ends, on the same fraction of the chain it moved.
 */
function shiftBack(setup: FogSetup, fc: FogCase): void {
  const { c } = setup;
  const kept: FogMod[] = [];
  for (const mod of fc.q.mods) {
    const leftSteps = mod.leftSteps - 1;
    const back = leftSteps === 0 ? mod.left : mod.hold ? 0 : Math.trunc(mod.left / mod.leftSteps);
    const cat = fc.cats[mod.cat];
    if (cat && back !== 0) {
      const mean = { ...cat.mean };
      meanEffect(c, { mean }, mod.gauge, -back, null, mod.mass);
      const mark = need(setup.reads, mod.cat, 'cat').includes(mod.gauge);
      const chain = cat.chain.flatMap((x) =>
        x.s.gone ? [x] : carry(x, bandMove(c, x, mod.gauge, -back, mod.mass, undefined, mark)),
      );
      fc.cats[mod.cat] = { ...cat, chain, mean };
    }
    if (leftSteps > 0) kept.push({ ...mod, left: mod.left - back, leftSteps });
  }
  fc.q.mods = kept;
}

/**
 * What a projection's step does before the chains move (03 §6 phase 1): last step's socialSpread
 * echoes, expired running effects, mods shifting back, then pins. Returns the case with new chains.
 */
function preStep(
  setup: FogSetup,
  fc: FogCase,
  t: number,
  step: StepMemo,
  pins: readonly Pin[],
  sink: Sink,
): FogCase {
  const q = fc.q;
  const cur: FogCase = { ...fc, cats: { ...fc.cats } };
  q.effects = q.effects.filter((e) => effectUntil(e) > t);
  sink.events.push(...q.echoes);
  q.echoes = [];
  shiftBack(setup, cur);
  const lantern = step.live && { live: step.live, held: step.held };
  if (pins.length > 0) firePins(setup, caseCtx(setup, cur, t, step), cur, t, pins, sink, lantern);
  return cur;
}

// --- storylets in the fog --------------------------------------------------------------------------------

const isTerminal = (def: StoryletDef, st: string) => (def.states[st]?.exits.length ?? 0) === 0;

const origin = (def: StoryletDef, roles: Record<string, CatId[]>): CatId | undefined => {
  for (const name of Object.keys(def.roles)) {
    const first = roles[name]?.[0];
    if (first) return first;
  }
  return undefined;
};

/** Enters `state` with mass `m`: moves it in the distribution, runs onEnter, emits the storylet event. */
function enterMass(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  def: StoryletDef,
  roles: Record<string, CatId[]>,
  state: string,
  m: number,
  sink: Sink,
  via: Via | null = null,
): void {
  if (m <= 0) return;
  const scope: Scope = { roles, storylet: def.id, origin: origin(def, roles) };
  const onEnter = need(def.states, state, 'storylet state').onEnter ?? [];
  // a once-storylet enters a state by disjoint masses, so its facts add up (03 §13.6)
  const source = def.once ? `sl:${def.id}.${state}` : '';
  const by = {
    source: `sl:${def.id}.${state}`,
    cats: Object.values(roles)
      .flat()
      .filter((x, i, all) => all.indexOf(x) === i),
  };
  fogEffects(setup, cc, q, onEnter, scope, m, sink, null, source, via, by);
  for (const [node, p] of nodeMass(setup, cc, scope.origin ?? ''))
    sink.events.push({
      name: `storylet:${def.id}.${state}`,
      node,
      p: times(m, p),
      radiusM: null,
      source: scope.origin ?? null,
      to: null,
      global: false,
      factIfPerceivedBy: null,
      hops: 0,
      storylet: def.id,
      state,
    });
}

/** Activates a fog storylet with probability `m` of its inactive mass (a trigger effect). */
function activateMass(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  def: StoryletDef,
  m: number,
  sink: Sink,
): void {
  const sl = q.storylets[def.id];
  if (!sl) return;
  const roles = sl.roles ?? bindRoles(cc.ctx, def);
  if (!roles) return;
  const inactive = sl.p[INACTIVE] ?? 0;
  const moved = times(inactive, m);
  if (moved <= 0) return;
  sl.roles = roles;
  sl.p[INACTIVE] = inactive - moved;
  sl.p[def.start] = (sl.p[def.start] ?? 0) + moved;
  const via = { storylet: def.id, from: INACTIVE, pFrom: inactive, to: def.start };
  enterMass(setup, cc, q, def, roles, def.start, moved, sink, via);
}

/** P(the actor is available and chooses each option), averaged over its chain (03 §13.6). */
function fogChoice(
  cc: CaseCtx,
  def: StoryletDef,
  state: string,
  choices: Parameters<typeof choiceOptions>[3],
  actor: CatId,
  scope: Scope,
): number[] {
  const n = choices.length + 1;
  const chain = cc.standIns[actor];
  const one = (cs: CatState): number[] =>
    !('at' in cs.pos) || cs.interrupt
      ? Array.from({ length: n }, () => 0)
      : choiceOptions(cc.ctx, def, state, choices, actor, scope).map((o) => o.ppm);
  if (!chain) {
    const cs = cc.ctx.s.cats[actor];
    return cs ? one(cs) : Array.from({ length: n }, () => 0);
  }
  const sum = Array.from({ length: n }, () => 0);
  for (const x of chain) {
    const opts = as(cc, actor, x.cat, () => one(x.cat));
    for (let i = 0; i < n; i++) sum[i] = (sum[i] ?? 0) + times(x.p, opts[i] ?? 0);
  }
  return sum;
}

/** A storylet transition that sets a link still false in this case, with its mass this step. */
interface LinkFire {
  storylet: string;
  state: string;
  fact: string;
  m: number;
  roles: Record<string, CatId[]>;
}

/** The link fact a state's onEnter sets for sure, if that link is still 0 in the case. */
function linkFact(
  setup: FogSetup,
  def: StoryletDef,
  state: string,
  links: Readonly<Record<string, 0 | 1>>,
): string | null {
  for (const e of def.states[state]?.onEnter ?? [])
    if ('fact' in e && e.chance === undefined && links[`fact:${e.fact}`] === 0) return e.fact;
  return null;
}

/**
 * One fog step of every storylet the fog holds (03 §13.6): transitions, then activation. Gates
 * and triggers are read at the step's first tick; hazards compound over its ticks; choices happen
 * when the step holds a decision tick; at most one transition per step (decisions.md, M2).
 */
function storyletsTick(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  held: readonly string[],
  sink: Sink,
  links: Readonly<Record<string, 0 | 1>>,
): LinkFire | null {
  const { c } = setup;
  const ctx = cc.ctx;
  const K = c.tuning.fog.stepTicks;
  const decisionStep = hits(ctx.t, K, c.decisionEveryTicks) > 0;
  let fire: LinkFire | null = null;
  for (const def of c.storylets) {
    if (!held.includes(def.id)) continue;
    const sl = need(q.storylets, def.id, 'storylet');
    const roles = sl.roles;
    const before = { ...sl.p };
    const entered: [string, number, string][] = [];
    const move = (from: string, to: string, m: number) => {
      if (m <= 0) return;
      if (sl.w) {
        // a race storylet's work moves with its mass (fog.counterByChain)
        const wt = sl.w[to];
        const wf = sl.w[from];
        const mixed = mixWork([
          { p: sl.p[to] ?? 0, ...(wt && { w: wt }) },
          { p: m, ...(wf && { w: wf }) },
        ]);
        if (mixed) sl.w = { ...sl.w, [to]: mixed };
      }
      sl.p[from] = (sl.p[from] ?? 0) - m;
      sl.p[to] = (sl.p[to] ?? 0) + m;
      entered.push([to, m, from]);
    };
    if (roles) {
      const scope: Scope = { roles, storylet: def.id, origin: origin(def, roles) };
      for (const state of Object.keys(def.states)) {
        const m = before[state] ?? 0;
        if (m <= 0 || isTerminal(def, state)) continue;
        const { autos, hazard, choices, actor } = exitOptions(ctx, def, state, scope, setup.races);
        let rest = m;
        // auto exits in order: each takes its chance of the mass the earlier ones left (03 §9.2:
        // the first whose gate holds fires)
        for (const auto of autos) {
          const mv = times(rest, auto.ppm);
          move(state, auto.to, mv);
          rest -= mv;
        }
        // hazards compound over the step's ticks: P(none) = stay^K, shared by rate
        const stay = hazard[hazard.length - 1]?.ppm ?? PPM;
        let none = PPM;
        for (let k = 0; k < K; k++) none = times(none, stay);
        const fired = times(rest, PPM - none);
        for (const h of hazard.slice(0, -1)) {
          const mv = PPM === stay ? 0 : Math.trunc((fired * h.ppm) / (PPM - stay));
          move(state, h.label, mv);
          rest -= mv;
        }
        if (decisionStep && actor && choices.length > 0) {
          const ppm = fogChoice(cc, def, state, choices, actor, scope);
          const avail = rest;
          choices.forEach((e, i) => {
            const mv = times(avail, ppm[i] ?? 0);
            move(state, e.to, mv);
            rest -= mv;
          });
        }
      }
    }
    // activation: the running maximum of the trigger's chance (03 §13.6)
    const bound = roles ?? bindRoles(ctx, def);
    const inactive = sl.p[INACTIVE] ?? 0;
    if (bound && inactive > 0) {
      const trig = chance(ctx, def.trigger, { roles: bound });
      const m = def.once
        ? Math.min(inactive, Math.max(0, trig - (PPM - inactive)))
        : times(trig, inactive);
      if (m > 0) {
        sl.roles = bound;
        move(INACTIVE, def.start, m);
      }
    }
    const r = sl.roles;
    if (r)
      for (const [state, m, from] of entered) {
        // The first transition this step that sets a link still false splits the case (03 §13.5)
        const fact: string | null = fire === null ? linkFact(setup, def, state, links) : null;
        if (fact !== null) {
          const same = entered.filter(([st]) => st === state).reduce((a, [, x]) => a + x, 0);
          fire = { storylet: def.id, state, fact, m: same, roles: r };
        }
        if (fire?.storylet === def.id && fire.state === state) continue;
        const via = { storylet: def.id, from, pFrom: before[from] ?? 0, to: state };
        enterMass(setup, cc, q, def, r, state, m, sink, via);
      }
    if (!def.once)
      for (const state of Object.keys(def.states))
        if (isTerminal(def, state)) move(state, INACTIVE, sl.p[state] ?? 0);
    for (const k of Object.keys(sl.p)) if ((sl.p[k] ?? 0) <= 0) delete sl.p[k];
  }
  return fire;
}

// --- one fog step ---------------------------------------------------------------------------------------

/** Ticks in [t, t + K) that `perTicks` divides. */
const hits = (t: number, K: number, perTicks: number): number => {
  let n = 0;
  for (let u = t; u < t + K; u++) if (u % perTicks === 0) n++;
  return n;
};

/** Hook rules over one step (03 §13.2): banded gauges move mass between bands; mean-field ones shift. */
function hooksStep(cc: CaseCtx, setup: FogSetup, id: CatId, fc: FogCat, t: number): FogCat {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  const seeded = need(setup.seeded, id, 'cat');
  let chain = fc.chain;
  const mean = { ...fc.mean };
  // A rule's condition per state; states that differ only in steps left share it.
  const seen = new WeakMap<Condition, Record<string, number>>();
  const whenPpm = (e: Entry, cond: Condition | undefined): number => {
    if (!cond) return PPM;
    const memo = seen.get(cond) ?? {};
    seen.set(cond, memo);
    // a condition that reads no gauge depends only on where the cat is and what it does
    const key = readsGauge(cond)
      ? cc.key(e.s)
      : JSON.stringify([e.s.place, e.s.walk, e.s.activity, e.s.interrupt, e.s.control]);
    const hit = memo[key];
    if (hit !== undefined) return hit;
    const p = as(cc, id, cc.stand(id, e.s, fc.mean), () => chance(cc.ctx, cond, { self: id }));
    memo[key] = p;
    return p;
  };

  for (const h of c.hooks) {
    if (!(h.id in seeded)) continue;
    const rules: { when: Condition | undefined; perTicks: number; add: number; toward: boolean }[] =
      [];
    for (const r of h.rise)
      if ('perTicks' in r)
        rules.push({ when: r.when, perTicks: r.perTicks, add: r.add, toward: false });
    if (h.decay)
      rules.push({
        when: h.decay.when,
        perTicks: h.decay.perTicks,
        add: h.decay.add,
        toward: h.decay.toward === 'initial',
      });
    const init = seeded[h.id] ?? 0;
    for (const r of rules) {
      const add = r.add * hits(t, K, r.perTicks);
      if (add === 0) continue;
      if (h.id in mean) {
        let p = 0;
        for (const e of chain) if (!e.s.gone) p += times(e.p, whenPpm(e, r.when));
        const v = mean[h.id] ?? 0;
        let next = clampBase(c, h.id, v + times(add, p));
        if (r.toward)
          next = add < 0 ? Math.max(Math.min(v, init), next) : Math.min(Math.max(v, init), next);
        mean[h.id] = next;
        continue;
      }
      const initBand = bandOf(c, init);
      const lim = (dir: number) => {
        const l = dir > 0 ? c.tuning.fog.bands - 1 : 0;
        return r.toward ? (dir > 0 ? Math.min(l, initBand) : Math.max(l, initBand)) : l;
      };
      const mark = need(setup.reads, id, 'cat').includes(h.id);
      // a cat that left is never stepped (03 §9.3)
      chain = chain.flatMap((e) =>
        e.s.gone ? [e] : carry(e, bandMove(c, e, h.id, add, whenPpm(e, r.when), lim(add), mark)),
      );
    }
  }
  return { chain, mean, conds: fc.conds };
}

/** What one cat's decisions reuse within a step: results by state, and starts by place and activity. */
interface DecideMemo {
  decided: Record<string, ReturnType<typeof choices>>;
  begun: Record<string, [ChainState, number][]>;
}

const selfGaugeOf = (e: Effect) =>
  'gauge' in e && e.gauge.slice(0, e.gauge.indexOf('.')) === 'self' ? gaugeName(e.gauge) : null;

/**
 * A free, standing state's mass `p0` decides (03 §8.2, §13.3): the share that is the actor of an
 * open storylet choice stays, the rest leaves its activity (its `onFinish`) and is split over
 * `better` by the shared decision function, or stays when nothing beats it. Returns the entries.
 */
function decideMass(
  cc: CaseCtx,
  setup: FogSetup,
  id: CatId,
  s: ChainState,
  p0: number,
  mean: Record<string, number>,
  q: Quantities,
  sink: Sink,
  blocks: Blocks[string] | undefined,
  memo: DecideMemo,
): Entry[] {
  const { c } = setup;
  const scope: Scope = { self: id };
  const out: Entry[] = [];
  const sk = cc.key(s);
  const { cands, ppm } = (memo.decided[sk] ??= as(cc, id, cc.stand(id, s, mean), () =>
    choices(cc.ctx, id),
  ));
  // the actor of an open storylet choice makes no free decision (03 §8.3)
  const moving = cands.length === 0 ? 0 : p0 - times(p0, blockedShare(blocks, s));
  if (p0 - moving > 0) out.push({ s, p: p0 - moving });
  if (moving === 0) return out;
  // leaving: the old activity's onFinish on the leaving mass (gauges on the state, the rest on the world)
  let leaving: Entry[] = [{ s, p: moving }];
  const ad = c.activity[s.activity];
  if (ad) {
    for (const f of ad.onFinish ?? []) {
      const g = selfGaugeOf(f);
      const pm = f.chance === undefined ? PPM : f.chance * 1000;
      if (g !== null && 'gauge' in f) {
        meanEffect(c, { mean }, g, f.add ?? null, f.set ?? null, times(moving, pm));
        leaving = leaving.flatMap((x) =>
          f.set !== undefined ? bandSet(c, x, g, f.set, pm) : bandMove(c, x, g, f.add ?? 0, pm),
        );
      } else
        fogEffects(setup, cc, q, [f], scope, moving, sink, s.place, '', null, {
          source: `act:${s.activity}`,
          cats: [id],
        });
    }
    const fin = (sink.finished[id] ??= {});
    fin[s.activity] = (fin[s.activity] ?? 0) + moving;
  }
  for (const l of leaving)
    cands.forEach((cand, i) => {
      const p = times(l.p, ppm[i] ?? 0);
      if (p === 0) return;
      const offer = cand.effect;
      const k = `${s.place}|${cand.activity}${offer ? `|${offer.id}` : ''}`;
      const from = cc.stand(id, l.s, mean);
      const next = (memo.begun[k] ??= offer
        ? offerStarts(cc, id, from, offer)
        : starts(cc, id, from, cand.activity, {}, 'free'));
      if (next.length === 0 && offer) out.push({ s: l.s, p }); // nowhere to go: it stays
      for (const [n, q2] of next)
        out.push({
          // a free choice keeps the storylet tag: the mass still belongs to that state
          s: { ...n, bands: { ...l.s.bands, [BOREDOM]: 0 }, ...(l.s.sl && { sl: l.s.sl }) },
          p: times(p, q2),
        });
    });
  return out;
}

/**
 * Advances one cat's chain one fog step in one case (03 §13.2, §13.3): interrupts and walks count
 * down; at its place an activity runs its `while` effects and tires (boredom moves bands). There
 * are no activity timers: only mass whose decision key changed decides (a band move of a gauge
 * its decision reads, its conditions changing bucket, an arrival, an ended interrupt, control
 * handed back), by the shared decision function with hysteresis. Leaving an activity runs its
 * `onFinish` on the leaving mass.
 */
function catStep(
  cc: CaseCtx,
  setup: FogSetup,
  id: CatId,
  fc: FogCat,
  t: number,
  q: Quantities,
  sink: Sink,
  blocks?: Blocks[string],
): FogCat {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  const top = c.tuning.fog.bands - 1;
  // key changes trigger only on a step that holds a decision tick (03 §8.2); the conditions the
  // decision reads are compared between such steps: a changed bucket triggers all mass
  const decisionStep = hits(t, K, c.decisionEveryTicks) > 0;
  const conds = decisionStep ? conditionVector(cc.ctx, id) : fc.conds;
  const all = decisionStep && conds !== fc.conds;
  const hooked = hooksStep(cc, setup, id, fc, t);
  const mean = { ...hooked.mean };
  const out: Entry[] = [];
  const scope: Scope = { self: id };
  const counted: Record<string, number> = {}; // `${counter}|${add}` → this cat's mass doing it
  const selfGauge = (e: Effect) =>
    'gauge' in e && e.gauge.slice(0, e.gauge.indexOf('.')) === 'self' ? gaugeName(e.gauge) : null;
  const memo: DecideMemo = { decided: {}, begun: {} }; // decisions by state, starts by place, this step
  const effects = cc.ctx.s.effects;
  // offers born this step: the mass they reach decides at once (03 §9.3)
  const fresh = effects.filter((x) => (x.kind === 'attract' || x.kind === 'repel') && x.born >= t);

  const byChain = c.tuning.fog.counterByChain;
  for (const lead of hooked.chain) {
    // a cat that left is never stepped and decides nothing (03 §9.3)
    if (lead.s.gone) {
      out.push(lead);
      continue;
    }
    const from = out.length;
    const worked: Record<string, number> = {}; // counter → units this lead's mass added this step
    let first = lead;
    // `attracted` lasts until its attract effect ends (03 §9.3): the cat stands, free
    if (
      !lead.s.interrupt &&
      lead.s.activity === 'attracted' &&
      !effects.some((x) => x.kind === 'attract' && x.place === lead.s.place)
    ) {
      const place = hereOf(cc, id, lead.s, mean);
      first = {
        s: { ...lead.s, activity: 'none', place, walk: null, control: 'free' },
        p: lead.p,
        d: true,
      };
    }
    const s0 = first.s;
    let entries: Entry[] = [first];
    if (s0.interrupt) {
      const left = s0.interrupt.leftSteps - 1;
      entries = [
        {
          s: { ...s0, interrupt: left > 0 ? { ...s0.interrupt, leftSteps: left } : null },
          p: first.p,
          ...(first.d === true && { d: true }),
          ...((first.k === true || left === 0) && { k: true }),
        },
      ];
    } else if (s0.walk) {
      const left = s0.walk.leftSteps - 1;
      entries = [
        {
          s: { ...s0, walk: left > 0 ? { ...s0.walk, leftSteps: left } : null },
          p: first.p,
          ...((first.d === true || left === 0) && { d: true }),
          ...(first.k === true && { k: true }),
        },
      ];
    } else {
      const ad = c.activity[s0.activity];
      // at its place: `while` effects, then boredom; a storylet's activity hands control back
      // with the share that tires past the top band (03 §8.3, decisions.md)
      for (const w of ad?.while ?? []) {
        const n = hits(t, K, w.everyTicks ?? 1);
        if (n === 0) continue;
        const g = selfGauge(w);
        if (g !== null && 'gauge' in w) {
          if (w.add !== undefined) {
            meanEffect(c, { mean }, g, w.add * n, null, first.p);
            const mark = need(setup.reads, id, 'cat').includes(g);
            entries = entries.flatMap((e) =>
              bandMove(c, e, g, (w.add ?? 0) * n, PPM, undefined, mark),
            );
          }
        } else if ('counter' in w) {
          if (byChain) {
            worked[w.counter] = (worked[w.counter] ?? 0) + w.add * n;
            if (lead.s.sl) {
              const k = `${w.counter}|${lead.s.sl}`;
              sink.worked[k] = (sink.worked[k] ?? 0) + lead.p * w.add * n;
            }
          } else {
            const k = `${w.counter}|${w.add * n}`;
            counted[k] = (counted[k] ?? 0) + first.p;
          }
        } else
          fogEffects(setup, cc, q, [w], scope, first.p, sink, s0.place, '', null, {
            source: `act:${s0.activity}`,
            cats: [id],
          });
      }
      const rate = boredomRate(c, s0.activity) * K;
      const storylet = s0.control === 'storylet' && s0.activity !== 'goTo';
      if (c.tuning.fog.boredomWhole) {
        // whole bands (docs/questions.md M2-7): exact boredom, no split; a band change is a trigger
        entries = entries.map((e) => {
          const was = e.s.bored ?? 0;
          const bored = Math.min(1000, was + rate);
          const band = gaugeBand(c, BOREDOM, bored);
          const back = storylet && bored >= 1000; // a storylet's activity hands control back
          return {
            s: {
              ...e.s,
              bored,
              bands: { ...e.s.bands, [BOREDOM]: band },
              ...(back && { control: 'free' as const }),
            },
            p: e.p,
            ...((e.d === true || back) && { d: true }),
            ...((e.k === true || band !== e.s.bands[BOREDOM]) && { k: true }),
          };
        });
      } else
        entries = entries.flatMap((e) =>
          bandMove(c, e, BOREDOM, rate, PPM, storylet ? top + 1 : undefined, true).map((x) =>
            (x.s.bands[BOREDOM] ?? 0) > top
              ? {
                  s: { ...x.s, bands: { ...x.s.bands, [BOREDOM]: top }, control: 'free' as const },
                  p: x.p,
                  d: true,
                }
              : x,
          ),
        );
      // a card's `delay` counts down while the cat performs; at its end the cat decides (03 §8.3)
      if (s0.control === 'forced')
        entries = entries.map((e) => {
          const left = (e.s.forced ?? 0) - 1;
          return left > 0
            ? { ...e, s: { ...e.s, forced: left } }
            : { s: { ...unforced(e.s), control: 'free' }, p: e.p, d: true };
        });
    }
    for (const e0 of entries) {
      // a goTo that has arrived ends (03 §9.3): the cat stands, free
      let e = e0;
      if (e.s.activity === 'goTo' && !e.s.walk && !e.s.interrupt) {
        const fin = (sink.finished[id] ??= {});
        fin['goTo'] = (fin['goTo'] ?? 0) + e.p;
        e = { s: { ...e.s, activity: 'none', control: 'free' }, p: e.p, d: true };
      }
      if (
        fresh.length > 0 &&
        e.d !== true &&
        e.s.control === 'free' &&
        !e.s.walk &&
        !e.s.interrupt &&
        as(cc, id, cc.stand(id, e.s, mean), () => fresh.some((x) => reaches(cc.ctx, x, id)))
      )
        e = { ...e, d: true };
      const keyed = e.k === true || e.s.due === true;
      const s = keyed && decisionStep ? withoutDue(e.s) : e.s;
      const free = s.control === 'free' && !s.walk && !s.interrupt;
      if (!free || !(e.d === true || (decisionStep && (all || keyed)))) {
        // a key change between decision ticks waits for the next one
        out.push({ s: free && e.k === true && !decisionStep ? { ...s, due: true } : s, p: e.p });
        continue;
      }
      out.push(...decideMass(cc, setup, id, s, e.p, mean, q, sink, blocks, memo));
    }
    // what this lead's mass has done goes with every state made from it, plus this step's work
    if (byChain && (lead.w || Object.keys(worked).length > 0)) {
      const w: Work = { ...lead.w };
      for (const k of Object.keys(worked).sort()) {
        const [m, v] = w[k] ?? [0, 0];
        w[k] = [m + (worked[k] ?? 0) * 1000, v];
      }
      for (let i = from; i < out.length; i++) {
        const x = out[i];
        if (x) out[i] = { ...x, w };
      }
    }
  }
  // the cat's states are exclusive: one Bernoulli term per counter and amount
  for (const k of Object.keys(counted).sort()) {
    const bar = k.lastIndexOf('|');
    addCounter(q, k.slice(0, bar), Number(k.slice(bar + 1)), counted[k] ?? 0);
  }
  // with work on the states, a counter moves by the change of the cat's work mixture (the work its
  // mass did stays with the states that did it: a cat that keeps at it keeps its own total)
  if (byChain) workDelta(q, fc.chain, out);
  return { chain: out, mean, conds };
}

/**
 * Fogged cats perceive the step's events (03 §13.6): `heard`, hook `onEvent` and
 * `factIfPerceivedBy`, through the place perception table. A cat hearing a socialSpread event for
 * the first time re-emits it next step from where it stands, while hops are left (03 §9.3).
 */
function perceive(setup: FogSetup, fc: FogCase, events: readonly FogEvent[], t: number): void {
  const { c, table } = setup;
  const size = c.tuning.fog.contributors;
  const weather = fc.weather === 'rain' ? 'rain' : 'dry';
  const index = (n: NodeId) => setup.nodeIndex[n] ?? -1;
  for (const def of c.cats) {
    const cat = fc.cats[def.id];
    if (!cat) continue;
    let chain = cat.chain;
    const mean = { ...cat.mean };
    const at: Record<string, number> = {};
    const nodeOf = (s: ChainState) => {
      const k = s.walk ? JSON.stringify(s.walk) : s.place;
      return (at[k] ??= index(stateNode(setup, def.id, s)));
    };
    // where the cat's mass stands: band moves below never move it between places; a cat that left
    // perceives nothing (03 §9.3)
    const byNode: [number, number][] = [];
    for (const e of chain) {
      if (e.s.gone) continue;
      const n = nodeOf(e.s);
      const seen = byNode.find((x) => x[0] === n);
      if (seen) seen[1] += e.p;
      else byNode.push([n, e.p]);
    }
    for (const ev of events) {
      const j = index(ev.node);
      // a cat also perceives every event of a storylet it holds a role in (03 §4, QUESTION M1-2)
      // (a storylet's own state events are the fog's bookkeeping, not emitted events)
      const roles =
        ev.storylet === null || ev.name.startsWith('storylet:')
          ? null
          : fc.q.storylets[ev.storylet]?.roles;
      const always =
        ev.global ||
        ev.to === def.id ||
        ev.source === def.id ||
        (roles != null && Object.values(roles).some((list) => list.includes(def.id)));
      const sense = ev.radiusM === null ? 'sight' : 'hearing';
      const seesNode = (n: number) =>
        always || tablePerceives(table, def.id, sense, weather, n, j, ev.radiusM);
      const sees = (s: ChainState) => !s.gone && seesNode(nodeOf(s));
      let pp = 0;
      for (const [n, mass] of byNode) if (seesNode(n)) pp += mass;
      const m = times(ev.p, pp);
      if (m === 0) continue;
      const before = fc.q.heard[def.id]?.[ev.name] ?? 0;
      addHeard(fc.q, def.id, ev.name, m);
      // heard from whoever emitted it, where (03 §13.5)
      const by = { source: `ev:${ev.name}`, cats: ev.source ? [ev.source] : [], place: ev.node };
      contribute(fc.q, `heard:${def.id}:${ev.name}`, by, t, m, size);
      const first = (fc.q.heard[def.id]?.[ev.name] ?? 0) - before;
      if (ev.hops > 0 && first > 0)
        for (const [n, mass] of byNode) {
          const p = times(first, mass);
          const node = c.nodes[n]?.id;
          if (p > 0 && node !== undefined)
            fc.q.echoes = [
              ...fc.q.echoes,
              {
                ...ev,
                node,
                p,
                source: def.id,
                to: null,
                hops: ev.hops - 1,
                storylet: null,
                state: null,
              },
            ];
        }
      const fact = ev.factIfPerceivedBy?.[def.id];
      if (fact) {
        // a once-storylet emits it from disjoint entering masses, so those shares add (as its facts)
        const once = ev.storylet !== null && c.storylet[ev.storylet]?.once === true;
        addFactChance(fc.q, fact, m, once ? `ev:${ev.storylet}:${ev.name}` : '');
        contribute(fc.q, `fact:${fact}`, { ...by, cats: [...by.cats, def.id] }, t, m, size);
      }
      for (const h of c.hooks) {
        if (!(h.id in def.hooks)) continue;
        for (const r of h.rise) {
          if (!('onEvent' in r) || r.onEvent !== ev.name) continue;
          meanEffect(c, { mean }, h.id, r.add, null, m);
          chain = chain.flatMap((e) =>
            sees(e.s) ? carry(e, bandMove(c, e, h.id, r.add, ev.p)) : [e],
          );
        }
      }
    }
    fc.cats[def.id] = { chain: normalise(c, chain), mean, conds: cat.conds };
  }
}

/** Detectors the fog estimates (03 §13.6): the product of each clause's highest chance so far. */
function detectorsStep(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  events: readonly FogEvent[],
  lantern: boolean,
): void {
  const { c } = setup;
  for (const id of setup.detectors) {
    const d = c.detectors.find((x) => x.id === id);
    if (!d) continue;
    // the fog's when it names a fogged cat; one naming no cat is the lantern's when there is one
    const named = namedCats(c, d);
    if (named.length > 0 ? !named.some((x) => cc.standIns[x] !== undefined) : lantern) continue;
    const best = q.detectors[id] ?? d.kernel.map(() => 0);
    d.kernel.forEach((clause, i) => {
      let p: number;
      if ('holds' in clause) p = chance(cc.ctx, clause.holds, {});
      else {
        p = 0;
        for (const ev of events)
          if (ev.name === clause.event && (clause.at === undefined || clause.at === ev.node))
            p = or(p, ev.p);
      }
      best[i] = Math.max(best[i] ?? 0, p);
    });
    q.detectors[id] = best;
    const est = best.reduce((a, x) => times(a, x), PPM);
    raiseFactPart(q, d.emits, `det:${id}`, est);
    const by = { source: `det:${id}`, cats: detectorCats(c, d), place: null };
    contribute(q, `fact:${d.emits}`, by, cc.ctx.t, est, c.tuning.fog.contributors, 'max');
  }
}

/** P(each cat is the actor of an open choice exit) in the storylets the fog holds (03 §8.3). */
/** For each cat, per storylet: the states where it is the actor of an open choice, and their mass. */
type Blocks = Record<CatId, { storylet: string; states: string[]; p: number }[]>;

function choiceActors(
  setup: FogSetup,
  cc: CaseCtx,
  q: Quantities,
  held: readonly string[],
): Blocks {
  const out: Blocks = {};
  for (const def of setup.c.storylets) {
    const sl = q.storylets[def.id];
    if (!held.includes(def.id) || !sl?.roles) continue;
    const scope: Scope = { roles: sl.roles, storylet: def.id, origin: origin(def, sl.roles) };
    for (const state of Object.keys(def.states)) {
      const m = sl.p[state] ?? 0;
      if (m <= 0 || isTerminal(def, state)) continue;
      const { choices, actor } = exitOptions(cc.ctx, def, state, scope);
      if (!actor || choices.length === 0) continue;
      const list = (out[actor] ??= []);
      let b = list.find((x) => x.storylet === def.id);
      if (!b) list.push((b = { storylet: def.id, states: [], p: 0 }));
      b.states.push(state);
      b.p = or(b.p, m);
    }
  }
  return out;
}

/**
 * The share of a chain state's mass that is the actor of an open choice (03 §8.3): for a storylet
 * that last directed the state, whether its state there is a choice state; otherwise the chance
 * that the storylet is in one (decisions.md, M2-8).
 */
function blockedShare(blocks: Blocks[string] | undefined, s: ChainState): number {
  let free = PPM;
  for (const b of blocks ?? []) {
    const mine = s.sl?.startsWith(`${b.storylet}.`) === true;
    const p = mine ? (b.states.includes(s.sl?.slice(b.storylet.length + 1) ?? '') ? PPM : 0) : b.p;
    free = times(free, PPM - p);
  }
  return PPM - free;
}

/**
 * The work fogged cats did this step, credited to the race storylet's states (`fog.counterByChain`):
 * the work of mass a state last directed, per unit of the storylet's mass in that state, so the
 * storylet's mass that spent long in a state where nobody works keeps a lower total. The spread this
 * adds between the storylet's states is work the cats share (a break the whole crew takes); the
 * counter gains it less the part each cat's own carried work already counts (its share, by mean work).
 */
function storyletWork(
  setup: FogSetup,
  q: Quantities,
  cats: Record<CatId, FogCat>,
  sink: Sink,
): void {
  for (const [counter, id] of setup.raceStorylets) {
    const sl = q.storylets[id];
    if (!sl) continue;
    const states = Object.keys(sl.p).sort();
    const before = sl.w ?? {};
    const after: Record<string, Work> = { ...before };
    let credited = false;
    for (const st of states) {
      const done = sink.worked[`${counter}|${id}.${st}`] ?? 0;
      const p = sl.p[st] ?? 0;
      if (done <= 0 || p <= 0) continue;
      const [m, v] = before[st]?.[counter] ?? [0, 0];
      after[st] = { ...before[st], [counter]: [m + Math.trunc((done * 1000) / p), v] };
      credited = true;
    }
    if (!credited) continue;
    sl.w = after;
    const spread = (w: Record<string, Work>) =>
      mixWork(states.map((st) => ({ p: sl.p[st] ?? 0, ...(w[st] && { w: w[st] }) })))?.[
        counter
      ]?.[1] ?? 0;
    const shared = spread(after) - spread(before); // units² × 1000
    // the part of it each cat's own carried work counts: Σ m_i² / (Σ m_i)², by mean work
    let sum = 0;
    let sq = 0;
    for (const def of setup.c.cats) {
      const chain = cats[def.id]?.chain;
      const m = chain ? (mixWork(chain)?.[counter]?.[0] ?? 0) : 0;
      sum += m;
      sq += m * m;
    }
    const own =
      sum > 0 ? Math.min(PPM, Math.trunc(sq / Math.max(1, Math.trunc((sum * sum) / PPM)))) : PPM;
    const cur = q.counters[counter] ?? { mean: 0, variance: 0 };
    q.counters[counter] = {
      ...cur,
      variance: Math.max(0, cur.variance + times(shared, PPM - own) * 1000),
    };
  }
}

/** The states of a storylet from which `target` can be reached by its exits, `target` included. */
function statesReaching(def: StoryletDef, target: string): string[] {
  const out = [target];
  for (let grew = true; grew;) {
    grew = false;
    for (const [st, d] of Object.entries(def.states))
      if (!out.includes(st) && d.exits.some((e) => out.includes(e.to))) {
        out.push(st);
        grew = true;
      }
  }
  return out;
}

/** One case through one step: chains, storylets, effects on chains, perception, detectors. */
function caseStep(
  setup: FogSetup,
  fc: FogCase,
  t: number,
  held: readonly string[],
  step: StepMemo,
  pins: readonly Pin[],
  lanternEvents: readonly FogEvent[],
  lanternFx: NonNullable<Ctx['fogFx']>,
): FogCase[] {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  const q = cloneQ(fc.q);
  const sink: Sink = {
    events: [...lanternEvents],
    own: lanternEvents.length,
    catFx: lanternFx.map((x) => ({ ...x, mass: PPM, via: null })),
    finished: {},
    worked: {},
  };
  const due =
    q.echoes.length > 0 ||
    q.mods.length > 0 ||
    q.effects.length > 0 ||
    pins.some((p) => p.tick < t + K && (p.tick >= t || (q.pins[p.id]?.fired ?? PPM) < PPM));
  const cur = due ? preStep(setup, { ...fc, q }, t, step, pins, sink) : { ...fc, q };
  const cc = caseCtx(setup, cur, t, step);
  const cats: Record<CatId, FogCat> = {};
  const actors = choiceActors(setup, cc, q, held);
  for (const def of c.cats) {
    const cat = cur.cats[def.id];
    if (cat) cats[def.id] = catStep(cc, setup, def.id, cat, t, q, sink, actors[def.id]);
  }
  if (setup.raceStorylets.length > 0) storyletWork(setup, q, cats, sink);
  // storylets read the new chains; `activityFinished` sees this step's finishes on its first tick
  const next: FogCase = { ...cur, q, cats };
  const cc2 = caseCtx(setup, next, t, step, sink.finished);
  const fire = storyletsTick(setup, cc2, q, held, sink, fc.links);
  if (fire === null || fire.m <= 0)
    return [finishStep(setup, cc2, next, sink, held, step.live !== null)];
  // Split exactly at the transition (03 §13.5): it happened in one case and not in the other.
  const def = need(setup.c.storylet, fire.storylet, 'storylet');
  const yes: FogCase = { ...next, cats: { ...next.cats }, q: cloneQ(next.q) };
  const yesSink = structuredClone(sink);
  yes.weight = times(fc.weight, fire.m);
  yes.links = { ...fc.links, [`fact:${fire.fact}`]: 1 };
  // where it happened, the storylet never entered a state from which this one cannot be reached
  // (a competing exit this step, an outcome it excludes): those states' facts go (a once-storylet
  // keeps them by source state)
  if (def.once) {
    const reaching = statesReaching(def, fire.state);
    dropFactSources(
      yes.q,
      Object.keys(def.states)
        .filter((st) => !reaching.includes(st))
        .map((st) => `sl:${def.id}.${st}`),
    );
  }
  const ysl = need(yes.q.storylets, def.id, 'storylet');
  ysl.p = { [fire.state]: PPM };
  const yw = ysl.w?.[fire.state];
  if (ysl.w) ysl.w = yw ? { [fire.state]: yw } : {};
  const ccYes = caseCtx(setup, yes, t, step);
  const sure = { storylet: def.id, from: '', pFrom: PPM, to: fire.state };
  enterMass(setup, ccYes, yes.q, def, fire.roles, fire.state, PPM, yesSink, sure);
  const no = next;
  no.weight = fc.weight - yes.weight;
  const sl = need(no.q.storylets, def.id, 'storylet');
  const rest = { ...sl.p };
  rest[fire.state] = (rest[fire.state] ?? 0) - fire.m;
  if ((rest[fire.state] ?? 0) <= 0) delete rest[fire.state];
  sl.p = renormalise(rest);
  // a race on a counter (03 §13.5): each case holds its own side of the threshold
  const race = Object.values(def.states)
    .flatMap((st) => st.exits)
    .find((e) => e.to === fire.state && e.kind === 'auto' && gateCounter(e.gate) !== null);
  const leaf = race ? gateCounter(race.gate) : null;
  const bound =
    leaf?.gte !== undefined
      ? { atLeast: leaf.gte, yes: true }
      : leaf?.lt !== undefined
        ? { atLeast: leaf.lt, yes: false }
        : null;
  if (leaf && bound) {
    // the fog holds its share of the counter; the lantern's cats added the rest
    const start = setup.c.world.counters[leaf.counter]?.start ?? 0;
    const added = (step.live?.counters[leaf.counter] ?? start) - start;
    conditionCounter(yes.q, leaf.counter, bound.atLeast - added, bound.yes);
    conditionCounter(no.q, leaf.counter, bound.atLeast - added, !bound.yes);
  }
  return [
    ...(yes.weight > 0 ? [finishStep(setup, ccYes, yes, yesSink, held, step.live !== null)] : []),
    ...(no.weight > 0 ? [finishStep(setup, cc2, no, sink, held, step.live !== null)] : []),
  ];
}

/** The rest of a case's step: storylet effects on chains, perception, detectors. */
function finishStep(
  setup: FogSetup,
  cc: CaseCtx,
  fc: FogCase,
  sink: Sink,
  held: readonly string[],
  lantern: boolean,
): FogCase {
  const { c } = setup;
  for (const fx of sink.catFx) {
    const cat = fc.cats[fx.cat];
    if (cat) fc.cats[fx.cat] = catEffect(setup, cc, fx.cat, cat, fx.mass, fx.effect, fx.via, fc.q);
  }
  // Mass a storylet effect hands back at once (a goTo to where it stands, a stop) decides now, in
  // the step the effect lands, as a live cat decides on the tick its control returns (03 §8.2).
  let actors: Blocks | null = null;
  for (const def of c.cats) {
    const cat = fc.cats[def.id];
    if (!cat?.chain.some((e) => e.d === true)) continue;
    actors ??= choiceActors(setup, cc, fc.q, held);
    const mean = { ...cat.mean };
    const memo: DecideMemo = { decided: {}, begun: {} };
    const chain = cat.chain.flatMap((e0): Entry[] => {
      if (e0.d !== true) return [e0];
      let s = e0.s;
      if (s.activity === 'goTo' && !s.walk && !s.interrupt) {
        const fin = (sink.finished[def.id] ??= {});
        fin['goTo'] = (fin['goTo'] ?? 0) + e0.p;
        s = { ...s, activity: 'none', control: 'free' };
      }
      if (s.control !== 'free' || s.walk || s.interrupt) return carry(e0, [{ s, p: e0.p }]);
      return carry(
        e0,
        decideMass(cc, setup, def.id, s, e0.p, mean, fc.q, sink, actors?.[def.id], memo),
      );
    });
    fc.cats[def.id] = { ...cat, chain, mean };
  }
  for (const def of c.cats) {
    const cat = fc.cats[def.id];
    if (cat) fc.cats[def.id] = { chain: normalise(c, cat.chain), mean: cat.mean, conds: cat.conds };
  }
  perceive(setup, fc, sink.events, cc.ctx.t);
  detectorsStep(setup, cc, fc.q, sink.events, lantern);
  fc.q.stepEvents = sink.events.slice(sink.own); // what the lantern may perceive (03 §15.1)
  return fc;
}

/** A copy of a case's quantities, deep only where they are records of records (03 §13.6). */
function cloneQ(q: Quantities): Quantities {
  const parts: Quantities['factParts'] = {};
  for (const k of Object.keys(q.factParts)) parts[k] = { ...q.factParts[k] };
  const flags: Quantities['flags'] = {};
  for (const k of Object.keys(q.flags)) flags[k] = (q.flags[k] ?? []).map((x) => ({ ...x }));
  const storylets: Quantities['storylets'] = {};
  for (const k of Object.keys(q.storylets)) {
    const sl = q.storylets[k];
    if (sl) storylets[k] = { p: { ...sl.p }, roles: sl.roles, ...(sl.w && { w: { ...sl.w } }) };
  }
  const heard: Quantities['heard'] = {};
  for (const k of Object.keys(q.heard)) heard[k] = { ...q.heard[k] };
  const detectors: Quantities['detectors'] = {};
  for (const k of Object.keys(q.detectors)) detectors[k] = [...(q.detectors[k] ?? [])];
  return {
    facts: { ...q.facts },
    factParts: parts,
    flags,
    counters: { ...q.counters },
    storylets,
    heard,
    detectors,
    pins: { ...q.pins },
    effects: [...q.effects],
    echoes: [...q.echoes],
    mods: [...q.mods],
    heaps: { ...q.heaps },
    stepEvents: q.stepEvents,
  };
}

// --- weather cases, links, merging (03 §13.5) ---------------------------------------------------------

/** Copies a case with a new weight and weather (chains and quantities shared until changed). */
const withWeather = (
  fc: FogCase,
  weight: number,
  weather: Weather,
  rainStart: [number, number][],
  rainStop: [number, number][],
): FogCase => ({
  ...fc,
  weight,
  weather,
  rainStart,
  rainStop,
  q: cloneQ(fc.q),
});

const total = (xs: readonly [unknown, number][]): number => xs.reduce((a, [, p]) => a + p, 0);

/**
 * Splits cases where the weather changes during the step [t, t + K) (projections only), by the
 * hazards of 03 §7. A raining case tracks its start tick's distribution (for the stop), a stopped one
 * its last stop's (for hazard rain after a dry spell); a case that never rained has none.
 */
function weatherSplit(setup: FogSetup, cases: readonly FogCase[], t: number): FogCase[] {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  const out: FogCase[] = [];
  /** From each [tick, ppm] entry: the mass changing at each tick of the step, and the rest kept. */
  const hazards = (
    from: readonly [number | null, number][],
    ppmAt: (u: number, at: number | null) => number,
  ) => {
    const at: [number, number][] = [];
    const left: [number, number][] = [];
    let changed = 0;
    for (const [x, r] of from) {
      let surv = PPM;
      for (let u = t; u < t + K; u++) {
        const p = times(surv, ppmAt(u, x));
        if (p === 0) continue;
        const seen = at.find((y) => y[0] === u);
        if (seen) seen[1] += times(r, p);
        else at.push([u, times(r, p)]);
        surv -= p;
      }
      changed += times(r, PPM - surv);
      if (surv > 0 && x !== null) left.push([x, times(r, surv)]);
    }
    at.sort((a, b) => a[0] - b[0]);
    return { at: at.filter(([, p]) => p > 0), left, changed };
  };
  for (const fc of cases) {
    if (fc.weather === 'rain') {
      // a rain whose start is unknown (no projection before) is taken as just started
      const from = fc.rainStart.length > 0 ? fc.rainStart : ([[t, PPM]] as [number, number][]);
      const { at, left, changed } = hazards(from, (u, s) => rainStopPpm(c, u, s ?? t));
      const w = left.length === 0 ? fc.weight : times(fc.weight, changed);
      if (w === 0 || at.length === 0) {
        out.push(fc);
        continue;
      }
      if (fc.weight - w > 0)
        out.push({ ...fc, weight: fc.weight - w, rainStart: split(left, total(left)) });
      const dry = withWeather(fc, w, 'stopped', [], split(at, total(at)));
      setFact(dry.q, 'rainStopped', PPM);
      for (const def of c.cats) addHeard(dry.q, def.id, 'rainStopped', PPM);
      out.push(dry);
    } else {
      // never rained: one entry, no last stop; stopped: the last stop's distribution
      const from: [number | null, number][] =
        fc.weather === 'dry' ? [[null, PPM]] : fc.rainStop.length > 0 ? fc.rainStop : [[t, PPM]];
      const { at, left, changed } = hazards(from, (u, last) => rainStartPpm(c, u, last));
      const w = left.length === 0 && fc.weather !== 'dry' ? fc.weight : times(fc.weight, changed);
      if (w === 0 || at.length === 0) {
        out.push(fc);
        continue;
      }
      if (fc.weight - w > 0)
        out.push({
          ...fc,
          weight: fc.weight - w,
          ...(fc.weather === 'stopped' && { rainStop: split(left, total(left)) }),
        });
      const rain = withWeather(fc, w, 'rain', split(at, total(at)), []);
      setFact(rain.q, 'rainStarted', PPM);
      for (const def of c.cats) addHeard(rain.q, def.id, 'rainStarted', PPM);
      out.push(rain);
    }
  }
  return out;
}

/**
 * Splits cases on links that rose during the step (03 §13.5): where a link is still 0 and its
 * quantity rose to m, a new case with the link true takes weight × m; the rest keeps it false.
 */
function linkSplit(setup: FogSetup, cases: readonly FogCase[]): FogCase[] {
  let out = [...cases];
  for (const l of setup.links) {
    const key = linkKey(l);
    const next: FogCase[] = [];
    for (const fc of out) {
      if (fc.links[key] === 1) {
        next.push(fc);
        continue;
      }
      const sl = l.kind === 'state' ? fc.q.storylets[l.storylet] : undefined;
      const m = l.kind === 'fact' ? (fc.q.facts[l.fact] ?? 0) : (sl?.p[l.state] ?? 0);
      if (m === 0) {
        next.push(fc);
        continue;
      }
      const w = times(fc.weight, m);
      const yes: FogCase = { ...fc, cats: { ...fc.cats }, q: cloneQ(fc.q) };
      const no = fc;
      yes.weight = w;
      yes.links = { ...fc.links, [key]: 1 };
      no.weight = fc.weight - w;
      if (l.kind === 'fact') {
        setFact(yes.q, l.fact, PPM);
        setFact(no.q, l.fact, 0);
      } else {
        const ys = yes.q.storylets[l.storylet];
        if (ys) {
          ys.p = { [l.state]: PPM };
          const yw = ys.w?.[l.state];
          if (ys.w) ys.w = yw ? { [l.state]: yw } : {};
        }
        const ns = no.q.storylets[l.storylet];
        if (ns) {
          const rest = { ...ns.p };
          delete rest[l.state];
          ns.p = renormalise(rest);
        }
      }
      if (yes.weight > 0) next.push(yes);
      if (no.weight > 0) next.push(no);
    }
    out = next;
  }
  return out;
}

const caseKey = (fc: FogCase): string => JSON.stringify([fc.weather, fc.links]);

/** Merges cases with the same weather and link values (03 §13.5): weights add, the rest mixes. */
export function mergeCases(setup: FogSetup, cases: readonly FogCase[]): FogCase[] {
  const { c } = setup;
  const groups: Record<string, FogCase[]> = {};
  const keys: string[] = [];
  for (const fc of cases) {
    const k = caseKey(fc);
    const g = groups[k];
    if (g) g.push(fc);
    else {
      groups[k] = [fc];
      keys.push(k);
    }
  }
  keys.sort();
  return keys.map((k) => {
    const g = need(groups, k, 'case');
    const first = g[0];
    if (!first) throw new Error('empty case group');
    if (g.length === 1) return first;
    const weight = g.reduce((a, x) => a + x.weight, 0);
    const share = (x: FogCase) => Math.trunc((x.weight * PPM) / weight);
    const cats: Record<CatId, FogCat> = {};
    for (const def of c.cats) {
      const parts = g.flatMap((x) => {
        const cat = x.cats[def.id];
        return cat ? [{ cat, s: share(x) }] : [];
      });
      if (parts.length === 0) continue;
      const mean: Record<string, number> = {};
      for (const gauge of Object.keys(parts[0]?.cat.mean ?? {}))
        mean[gauge] = Math.trunc(
          parts.reduce((a, x) => a + (x.cat.mean[gauge] ?? 0) * x.s, 0) / PPM,
        );
      cats[def.id] = {
        chain: normalise(
          c,
          parts.flatMap((x) =>
            x.cat.chain.map((e) => ({ s: e.s, p: times(e.p, x.s), ...(e.w && { w: e.w }) })),
          ),
        ),
        mean,
        // the decision conditions of the heaviest part: a sliver merged in first must not
        // overwrite them, or the case's mass would decide on every decision step
        conds: parts.reduce((a, x) => (x.s > a.s ? x : a), { s: -1, cat: { conds: -1 } }).cat.conds,
      };
    }
    /** A tick distribution of the group, mixed by weight. */
    const mixTicks = (of: (x: FogCase) => [number, number][]): [number, number][] => {
      const out: [number, number][] = [];
      for (const x of g)
        for (const [s, p] of of(x)) {
          const seen = out.find((y) => y[0] === s);
          if (seen) seen[1] += times(p, share(x));
          else out.push([s, times(p, share(x))]);
        }
      out.sort((a, b) => a[0] - b[0]);
      return out.length > 0 ? split(out, total(out)) : [];
    };
    return {
      weight,
      weather: first.weather,
      rainStart: mixTicks((x) => x.rainStart),
      rainStop: mixTicks((x) => x.rainStop),
      links: first.links,
      cats,
      q: mixQuantities(
        c,
        g.map((x) => ({ w: x.weight, q: x.q })),
      ),
    };
  });
}

/**
 * Advances the fog one step of `fog.stepTicks` ticks (03 §13.2, §13.5, §13.6). `held` lists the
 * storylets the fog runs (all of them in a projection). The weather changes by case only in a
 * projection (`projection: true`); up to the lantern edge it is the lantern's, read from `live`
 * with the live cats. Without a lantern (`live` null) the fog applies `pins` itself; with one,
 * the pins are shared (`firePins`), `events` (the lantern's events of the step's ticks) reach
 * the fogged cats, and `fx` (the lantern's storylet effects on fogged cats) act on their chains
 * (03 §13.4, §14).
 */
export function fogStep(
  setup: FogSetup,
  fog: Fog,
  held: readonly string[] = setup.c.storylets.map((s) => s.id),
  projection = true,
  live: SimState | null = null,
  pins: readonly Pin[] = [],
  events: readonly SimEvent[] = [],
  fx: NonNullable<Ctx['fogFx']> = [],
): Fog {
  const t = fog.tick;
  // up to the lantern edge the weather is the lantern's: one weather case (03 §13.5)
  const weather: Weather | null = live
    ? live.weather.now === 'rain'
      ? 'rain'
      : live.weather.startedAt === null
        ? 'dry'
        : 'stopped'
    : null;
  const split1 = projection
    ? weatherSplit(setup, fog.cases, t)
    : fog.cases.map((fc) => (weather && fc.weather !== weather ? { ...fc, weather } : fc));
  const step = newStepMemo(live, held);
  const ordered = [...pins].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  const heardFrom = events.flatMap(asFogEvent);
  const stepped = split1.flatMap((fc) =>
    caseStep(setup, fc, t, held, step, ordered, heardFrom, fx),
  );
  const cases = mergeCases(setup, linkSplit(setup, stepped));
  return { tick: t + setup.c.tuning.fog.stepTicks, cases };
}

/** A lantern event as the fog perceives it: it happened, at its node (03 §14). */
function asFogEvent(e: SimEvent): FogEvent[] {
  if (e.type === 'emit')
    return [
      {
        name: e.name,
        node: e.node,
        p: PPM,
        radiusM: e.radiusM,
        source: e.source,
        to: e.to,
        global: e.global,
        factIfPerceivedBy: e.factIfPerceivedBy,
        hops: e.hops,
        storylet: e.storylet,
        state: null,
      },
    ];
  if (e.type === 'voice')
    return [
      {
        name: 'voice',
        node: e.node,
        p: PPM,
        radiusM: e.radiusM,
        source: e.cat,
        to: null,
        global: false,
        factIfPerceivedBy: null,
        hops: 0,
        storylet: null,
        state: null,
      },
    ];
  return [];
}

// --- live cats as chains --------------------------------------------------------------------------------

/**
 * A live cat as a point mass (03 §13.1, §13.4): its activity, place and remaining walk, banded
 * gauges in the band holding their value, the rest as exact expected values.
 */
export function pointMass(setup: FogSetup, id: CatId, cs: CatState): FogCat {
  const { c } = setup;
  const K = c.tuning.fog.stepTicks;
  const value = (g: string) => {
    let v = cs.base[g] ?? 0;
    for (const m of cs.mods) if (m.gauge === g) v += m.add;
    return clampBase(c, g, v);
  };
  const bands: Record<string, number> = { [BOREDOM]: gaugeBand(c, BOREDOM, cs.boredom) };
  const whole = c.tuning.fog.boredomWhole ? { bored: cs.boredom } : {};
  for (const g of need(setup.banded, id, 'cat')) bands[g] = bandOf(c, value(g));
  const mean: Record<string, number> = {};
  for (const h of c.hooks) if (h.id in cs.base && !(h.id in bands)) mean[h.id] = value(h.id);
  const from = 'at' in cs.pos ? cs.pos.at : cs.pos.from;
  const rest = 'at' in cs.pos ? cs.route : [cs.pos.to, ...cs.route];
  const ticks = rest.length === 0 ? 0 : pathTicks(c, [from, ...rest]);
  const walkSteps = ticks === 0 ? 0 : Math.max(1, ceilDiv(ticks, K));
  const s: ChainState = {
    activity: cs.activity,
    place: cs.activityPlace ?? (rest.length > 0 ? (rest[rest.length - 1] ?? from) : from),
    walk: walkSteps === 0 ? null : { from, path: rest, leftSteps: walkSteps, ofSteps: walkSteps },
    bands,
    ...whole,
    interrupt: cs.interrupt && {
      action: cs.interrupt.action,
      leftSteps: ceilDiv(cs.interrupt.left, K),
    },
    control: cs.control,
    ...(cs.control === 'forced' && cs.forcedLeft > 0 && { forced: ceilDiv(cs.forcedLeft, K) }),
  };
  return { chain: [{ s: cs.gone ? goneState(s, s.place) : s, p: PPM }], mean, conds: -1 };
}

/** The decision function called by the fog for one chain state in one case (for tests). */
export function fogChoices(setup: FogSetup, fc: FogCase, t: number, id: CatId, s: ChainState) {
  const cc = caseCtx(setup, fc, t, newStepMemo());
  const mean = fc.cats[id]?.mean ?? {};
  const me = standIn(setup, id, s, mean);
  return as(cc, id, me, () => choices(cc.ctx, id));
}

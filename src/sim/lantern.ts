// The lantern (03 §13.4, §14, §15.1): Marti and the cats he perceives, simulated by `step` on one
// concrete state, inside the fog. One tick: the lantern's step (reading the fog), the fog's step when
// a step boundary passes (reading the lantern), then the lantern edge: placement or negative evidence
// for every fogged cat, release of cats unseen for long, storylets moving between fog and lantern.
// Fog events a protagonist would perceive are drawn into the lantern (03 §15.1): drawn ones happen
// (and a fog-held storylet that emitted one runs live from there, its unperceived roles staying in the
// fog), the rest are negative evidence. A re-run imposes watched facts at their ticks (03 §15.5) and
// Gaze fixes what its circle holds (§15.4).
import { aliveChance, applyEvidence } from './backward';
import { bandEdges, BOREDOM } from './cats';
import {
  fogStates,
  fogStep,
  initialFog,
  lanternReader,
  pointMass,
  standIn,
  WAVE_TOTAL,
  type ChainState,
  type Fog,
  type FogSetup,
} from './fog';
import { INACTIVE, sourceKey, type FogEvent } from './fog-quantities';
import { sample } from './math';
import { gaze, imposed, matching, pickState, shows } from './observe';
import { perceives } from './perception';
import { storyletCats } from './readers';
import { rand } from './rng';
import { catNode, catPos, nodePos } from './space';
import { step, type StepResult } from './step';
import { uniformStreams } from './history';
import type {
  CatId,
  CatState,
  GazeFact,
  Pin,
  SeenCat,
  SimEvent,
  SimState,
  WatchedFact,
  WouldLink,
} from './types';
import { need } from './types';

/**
 * The lantern state (03 §13.4). `unseen` (not in the spec's list) counts the ticks since a
 * protagonist last saw each live cat, for release.
 */
export interface LanternState {
  sim: SimState;
  live: CatId[]; // cast order
  dwell: Record<CatId, number>;
  heldStorylets: string[]; // file order
  unseen: Record<CatId, number>;
}

/**
 * The wave: the lantern inside the fog; the lantern's events and its storylets' effects on fogged
 * cats that the fog has not taken in yet; fog events drawn for the lantern's next tick.
 */
export interface Wave {
  lantern: LanternState;
  fog: Fog;
  events: SimEvent[];
  fogFx: NonNullable<StepResult['fogFx']>;
  incoming: SimEvent[];
  localCauses: number;
  /** Lasting effects placements showed with their cause only in the fog (03 §15.3), in order. */
  wouldLink: WouldLink[];
  /** The tick the lantern frayed (03 §16), or null. */
  fray: number | null;
  /** The last step's own events, for the watched fact of its tick (03 §15.2). */
  tickEvents: SimEvent[];
  /** Watched facts that could not hold (03 §15.5), in the order they were met. */
  reopened: WatchedFact[];
  /** What Gaze fixed (03 §15.4), in tick order. */
  gazeFacts: GazeFact[];
}

const inCast = (setup: FogSetup, ids: readonly CatId[]): CatId[] =>
  setup.c.cats.map((x) => x.id).filter((id) => ids.includes(id));

/** The cats a storylet binds or could bind; null when a role binds by distance (`nearCat`). */
function roleCats(setup: FogSetup, id: string, sim: SimState): CatId[] | null {
  const def = need(setup.c.storylet, id, 'storylet');
  const run = sim.storylets[id];
  if (run && run.state !== null) return Object.values(run.roles).flat();
  if (Object.values(def.roles).some((r) => 'nearCat' in r)) return null;
  return storyletCats(setup.c, def);
}

/**
 * The wave at tick 0 (03 §13.1): the `live` cats (the followed protagonists, by default) live at
 * their start, every other cat in the fog; storylets that could bind a fogged cat held by the fog.
 */
export function initialWave(setup: FogSetup, followed: readonly CatId[], live = followed): Wave {
  const { c } = setup;
  const liveCats = inCast(setup, live);
  const fog = initialFog(
    setup,
    c.cats.map((x) => x.id).filter((id) => !liveCats.includes(id)),
  );
  // the lantern holds the world's starting flags; the fog adds only what fogged cats set
  for (const fc of fog.cases) fc.q.flags = {};
  const held = c.storylets
    .filter((sl) => {
      // a role bound by distance could bind any cat: held while any cat is fogged
      const cats = roleCats(setup, sl.id, setup.base) ?? c.cats.map((x) => x.id);
      return cats.some((id) => !liveCats.includes(id));
    })
    .map((sl) => sl.id);
  const unseen: Record<CatId, number> = {};
  for (const id of liveCats) unseen[id] = 0;
  return {
    lantern: { sim: setup.base, live: liveCats, dwell: {}, heldStorylets: held, unseen },
    fog,
    events: [],
    fogFx: [],
    incoming: [],
    localCauses: 0,
    wouldLink: [],
    fray: null,
    tickEvents: [],
    reopened: [],
    gazeFacts: [],
  };
}

/**
 * A placed cat (03 §15.1): position and activity from its state; boredom and each banded gauge drawn
 * uniformly within its band, mean-field gauges at their expected value, traits seeded; `heard` where
 * its probability is at least 500 000.
 */
function placedCat(
  setup: FogSetup,
  fog: Fog,
  id: CatId,
  s: ChainState,
  mean: Record<string, number>,
  t: number,
): CatState {
  const { c, seed } = setup;
  const cs = standIn(setup, id, s, mean);
  const within = (g: string, band: number) => {
    const edges = bandEdges(c, g);
    const lo = edges[band] ?? 0;
    const hi = Math.min(1001, edges[band + 1] ?? 1001);
    return lo + rand(seed, 'obs', t, `gauge:${id}:${g}`, Math.max(1, hi - lo));
  };
  const base = { ...cs.base };
  for (const g of Object.keys(s.bands)) if (g !== BOREDOM) base[g] = within(g, s.bands[g] ?? 0);
  const heard: string[] = [];
  const names: string[] = [];
  for (const fc of fog.cases)
    for (const n of Object.keys(fc.q.heard[id] ?? {})) if (!names.includes(n)) names.push(n);
  for (const n of names.sort()) {
    const p = fog.cases.reduce(
      (a, fc) => a + Math.trunc(((fc.q.heard[id]?.[n] ?? 0) * fc.weight) / WAVE_TOTAL),
      0,
    );
    if (p >= 500_000) heard.push(n);
  }
  return {
    ...cs,
    boredom: s.bored ?? within(BOREDOM, s.bands[BOREDOM] ?? 0),
    activityStart: t,
    base,
    heard,
    interrupt: cs.interrupt && {
      ...cs.interrupt,
      left: cs.interrupt.left * c.tuning.fog.stepTicks,
    },
  };
}

/**
 * Links on demand, deferred (03 §15.3; docs/questions.md M3-1): every `heard` a placed cat takes from
 * the fog whose contributor heap has a source is a consequence with its cause only in the fog. It is
 * explained by a local cause; the heap's largest source (its ppm mixed over the cases) is recorded as
 * what would have been a link. `heard` is never a link, so no case already carries its cause. A
 * storylet's own state events (`storylet:…`) are left out: they reach only its role holders, and the
 * storylet's state collapses with evidence when it goes live (03 §13.4).
 */
function wouldLinks(fog: Fog, id: CatId, heard: readonly string[], t: number): WouldLink[] {
  const out: WouldLink[] = [];
  for (const n of heard) {
    if (n.startsWith('storylet:')) continue;
    const quantity = `heard:${id}:${n}`;
    const mix = (x: number, w: number) => Math.trunc((x * w) / WAVE_TOTAL);
    const sources: Record<string, WouldLink['top']> = {};
    const keys: string[] = [];
    for (const fc of fog.cases)
      for (const e of fc.q.heaps[quantity] ?? []) {
        const k = sourceKey(e);
        const was = sources[k];
        if (!was) keys.push(k);
        sources[k] = {
          source: e.source,
          cats: e.cats,
          place: e.place,
          from: Math.min(was?.from ?? e.from, e.from),
          to: Math.max(was?.to ?? e.to, e.to),
          ppm: (was?.ppm ?? 0) + mix(e.ppm, fc.weight),
        };
      }
    let top: WouldLink['top'] | undefined;
    for (const k of keys.sort()) {
      const s = sources[k];
      if (s && (!top || s.ppm > top.ppm)) top = s;
    }
    if (!top) continue;
    const p = fog.cases.reduce((a, fc) => a + mix(fc.q.heard[id]?.[n] ?? 0, fc.weight), 0);
    out.push({ tick: t, cat: id, quantity, p, top });
  }
  return out;
}

/** Removes a cat from every case of the fog: it is live now. */
const withoutCat = (fog: Fog, id: CatId): Fog => ({
  tick: fog.tick,
  cases: fog.cases.map((fc) => {
    const cats = { ...fc.cats };
    delete cats[id];
    return { ...fc, cats };
  }),
});

/** Test hooks (03 §18, one pass): called as a tick's lantern step and a fog step (its start tick) run. */
export interface StepHooks {
  lantern?(t: number): void;
  fog?(t: number): void;
}

/**
 * Advances the wave one tick (03 §14, §15.1). `followed` are the protagonists whose perception
 * places cats; `watched` the watched facts a re-run imposes (§15.5), each at the step from its tick.
 * The draws use scope `obs`, keyed by who, whom and when, never by the log. `beforeEvidence`, if
 * given, sees the fog after its own step and before anything the protagonists perceive conditions it
 * (calibration reads a forecast there, 07 §3); it changes nothing.
 */
export function advance(
  setup: FogSetup,
  wave: Wave,
  pins: readonly Pin[],
  followed: readonly CatId[],
  watched: readonly WatchedFact[] = [],
  beforeEvidence?: (fog: Fog) => void,
  hooks?: StepHooks,
): Wave {
  const { c, seed } = setup;
  const K = c.tuning.fog.stepTicks;
  const lan = wave.lantern;
  const t0 = lan.sim.tick;
  hooks?.lantern?.(t0);
  // 1. the lantern's step, reading the fog
  const streams = uniformStreams(c, 0);
  const r = step(
    c,
    seed,
    streams,
    lan.sim,
    pins,
    (bp) =>
      sample(
        bp.options.map((o) => o.ppm),
        rand(seed, 's0:branch', t0, bp.key, 1_000_000),
      ),
    setup.memo,
    {
      live: lan.live,
      held: lan.heldStorylets,
      dwell: Object.keys(lan.dwell).filter((id) => (lan.dwell[id] ?? 0) > 0),
      fog: lanternReader(setup, wave.fog, t0),
      incoming: wave.incoming,
    },
    setup.decisions,
  );
  if (!r.state) throw new Error('a sampled step cannot stop at a branch point');
  let sim = r.state;
  const t = sim.tick;
  const dwell: Record<CatId, number> = {};
  for (const [id, d] of Object.entries(lan.dwell)) if (d > 1) dwell[id] = d - 1;
  let live = [...lan.live];
  let held = [...lan.heldStorylets];
  const unseen = { ...lan.unseen };
  // the fog already holds the events it gave the lantern
  let events = [...wave.events, ...r.events.filter((e) => !wave.incoming.includes(e))];
  let fogFx = [...wave.fogFx, ...(r.fogFx ?? [])];
  const incoming: SimEvent[] = [];
  let fog = wave.fog;
  let localCauses = wave.localCauses;
  let wouldLink = wave.wouldLink;

  // 2. the fog's step when a step boundary passes, reading the lantern; then release (03 §13.4)
  const stepped = fog.tick + K <= t;
  if (!stepped) beforeEvidence?.(fog);
  if (stepped) {
    hooks?.fog?.(fog.tick);
    fog = fogStep(setup, fog, held, false, sim, pins, events, fogFx);
    beforeEvidence?.(fog);
    events = [];
    fogFx = [];
    // the step's fog events each protagonist would perceive: drawn, collapsed or ruled out
    for (const P of followed) {
      const drawn = drawEvents(setup, fog, sim, held, P, t);
      fog = drawn.fog;
      incoming.push(...drawn.incoming);
      for (const [id, state] of drawn.live) {
        // the storylet runs live from the state that emitted what P perceived (03 §13.4)
        if (!fogRuns(sim, held, id)) continue;
        const roles =
          fog.cases.find((fc) => fc.q.storylets[id]?.roles)?.q.storylets[id]?.roles ?? {};
        const after = applyEvidence(setup, fog, {
          kind: 'state',
          storylet: id,
          state,
          holds: true,
        });
        if (after) fog = after;
        const def = need(c.storylet, id, 'storylet');
        const ended = (def.states[state]?.exits.length ?? 0) === 0;
        sim = {
          ...sim,
          storylets: { ...sim.storylets, [id]: { state, enteredAt: t, roles, ended } },
        };
        held = held.filter((x) => x !== id);
      }
    }
    for (const id of live) {
      if (followed.includes(id) || (unseen[id] ?? 0) < c.tuning.lantern.releaseAfterTicks) continue;
      const cs = need(sim.cats, id, 'cat');
      fog = {
        tick: fog.tick,
        cases: fog.cases.map((fc) => ({
          ...fc,
          cats: { ...fc.cats, [id]: pointMass(setup, id, cs) },
        })),
      };
      live = live.filter((x) => x !== id);
      delete unseen[id];
      delete dwell[id];
      // a storylet whose role's cat leaves returns to the fog as a point mass at its state
      for (const sl of c.storylets) {
        const run = sim.storylets[sl.id];
        if (held.includes(sl.id) || !run || !Object.values(run.roles).flat().includes(id)) continue;
        held = inStorylets(setup, [...held, sl.id]);
        const st = run.state ?? INACTIVE;
        fog = {
          tick: fog.tick,
          cases: fog.cases.map((fc) => ({
            ...fc,
            q: {
              ...fc.q,
              storylets: {
                ...fc.q.storylets,
                [sl.id]: { p: { [st]: 1_000_000 }, roles: run.roles },
              },
            },
          })),
        };
      }
    }
  }

  // 3. the lantern edge (03 §15.1): each protagonist sees, places, or sees nothing
  const place = (id: CatId, chosen: { s: ChainState; mean: Record<string, number> }) => {
    const after = applyEvidence(setup, fog, {
      kind: 'cat',
      cat: id,
      states: [chosen.s],
      holds: true,
    });
    if (!after) localCauses += 1; // no consistent past: placed as seen, nothing else changes
    const cs = placedCat(setup, after ?? fog, id, chosen.s, chosen.mean, t);
    const shown = wouldLinks(fog, id, cs.heard, t);
    localCauses += shown.length;
    wouldLink = [...wouldLink, ...shown];
    fog = withoutCat(after ?? fog, id);
    sim = { ...sim, cats: { ...sim.cats, [id]: cs } };
    live = inCast(setup, [...live, id]);
    dwell[id] = c.tuning.lantern.dwellTicks;
    unseen[id] = 0;
  };
  // a re-run's watched facts of this tick (§15.5): one that cannot hold reopens; the fogged cats one
  // saw are forced into the watched state where the ordinary draw would not place them so
  const reopened = [...wave.reopened];
  const forced: { P: CatId; seen: SeenCat; fact: WatchedFact }[] = [];
  for (const fact of watched) {
    if (fact.tick !== t0 || !followed.includes(fact.cat)) continue;
    const check = imposed(setup, fog, sim, live, fact);
    if (check.holds) forced.push(...check.force.map((seen) => ({ P: fact.cat, seen, fact })));
    else reopened.push(fact);
  }
  for (const P of followed) {
    for (const id of live)
      if (id !== P) {
        const cs = need(sim.cats, id, 'cat');
        const seen = perceives(
          c,
          sim,
          P,
          { pos: catPos(c, cs), node: catNode(cs), radiusM: null },
          'sight',
        );
        unseen[id] = seen ? 0 : (unseen[id] ?? 0) + 1;
      }
    for (const def of c.cats) {
      const id = def.id;
      if (live.includes(id) || !fog.cases.some((fc) => fc.cats[id])) continue;
      const states = fogStates(setup, fog, id);
      const sees = states.filter((x) =>
        perceives(
          c,
          sim,
          P,
          { pos: catPos(c, x.cat), node: catNode(x.cat), radiusM: null },
          'sight',
        ),
      );
      const q = sees.reduce((a, x) => a + x.p, 0);
      const force = forced.find((x) => x.P === P && x.seen.cat === id);
      if (q === 0 && !force) continue;
      const draw = rand(seed, 'obs', t, `place:${P}:${id}`, 1_000_000);
      // place: a perceivable state in proportion to its mass
      const drawn = draw < q ? pickState(setup, sees, t, `pick:${P}:${id}`) : undefined;
      if (force && !(drawn && shows(drawn.cat, force.seen))) {
        const chosen = pickState(setup, matching(setup, fog, force.seen), t, `impose:${P}:${id}`);
        if (chosen) place(id, chosen);
        else if (!reopened.includes(force.fact)) reopened.push(force.fact);
      } else if (drawn) place(id, drawn);
      else {
        // negative evidence: P does not see it
        const after = applyEvidence(setup, fog, {
          kind: 'cat',
          cat: id,
          states: sees.map((x) => x.s),
          holds: false,
        });
        if (after) fog = after;
      }
    }
  }

  // Gaze: what a collapse power's circle holds this tick, fixed as evidence; the cats stay fogged
  const gazed = gaze(setup, fog, pins, t);
  fog = gazed.fog;

  // 4. held storylets whose roles are all live run in the lantern from a drawn state (03 §13.4)
  for (const id of held) {
    const cats = roleCats(setup, id, sim);
    const bound = fog.cases.find((fc) => fc.q.storylets[id]?.roles)?.q.storylets[id]?.roles ?? null;
    const needed = bound ? Object.values(bound).flat() : cats;
    if (needed === null || needed.length === 0 || !needed.every((x) => live.includes(x))) continue;
    const dist: Record<string, number> = {};
    for (const fc of fog.cases)
      for (const [st, p] of Object.entries(fc.q.storylets[id]?.p ?? {}))
        dist[st] = (dist[st] ?? 0) + Math.trunc((p * fc.weight) / WAVE_TOTAL);
    const names = Object.keys(dist).sort();
    const st =
      names[
        sample(
          names.map((n) => dist[n] ?? 0),
          rand(
            seed,
            'obs',
            t,
            `storylet:${id}`,
            Math.max(
              1,
              names.reduce((a, n) => a + (dist[n] ?? 0), 0),
            ),
          ),
        )
      ] ?? INACTIVE;
    const after = applyEvidence(setup, fog, {
      kind: 'state',
      storylet: id,
      state: st,
      holds: true,
    });
    if (after) fog = after;
    const def = need(c.storylet, id, 'storylet');
    const terminal = st !== INACTIVE && (def.states[st]?.exits.length ?? 0) === 0;
    sim = {
      ...sim,
      storylets: {
        ...sim.storylets,
        [id]: {
          state: st === INACTIVE ? null : st,
          enteredAt: t,
          roles: bound ?? {},
          ended: terminal,
        },
      },
    };
    held = held.filter((x) => x !== id);
  }

  // 5. the fray (03 §16): `fraysIf` on the lantern's own facts, or the fog's chance that the
  // anchor can still be reached below the floor, or the chapter's end without the anchor
  let fray = wave.fray;
  if (fray === null && sim.anchor.reachedAt === null) {
    if (sim.anchor.deadAt !== null) fray = sim.anchor.deadAt;
    else if (aliveChance(fog) < c.tuning.fog.frayBelowPpm || t >= c.world.ticks) fray = t;
  }

  return {
    lantern: { sim, live, dwell, heldStorylets: held, unseen },
    fog,
    events,
    fogFx,
    incoming,
    localCauses,
    wouldLink,
    fray,
    tickEvents: r.events,
    reopened,
    gazeFacts: [...wave.gazeFacts, ...gazed.facts],
  };
}

/**
 * Whether protagonist P would perceive a fog event (03 §4): everyone perceives global events; P those
 * addressed to it and every event of a storylet it holds a role in (QUESTION M1-2); otherwise by
 * range, a sound by hearing. A storylet's own state events reach only its role holders.
 */
function perceivable(setup: FogSetup, fog: Fog, sim: SimState, P: CatId, e: FogEvent): boolean {
  if (e.global || e.to === P) return true;
  if (e.storylet !== null) {
    const run = sim.storylets[e.storylet];
    const roles =
      run && run.state !== null
        ? run.roles
        : (fog.cases.find((fc) => fc.q.storylets[e.storylet ?? '']?.roles)?.q.storylets[e.storylet]
            ?.roles ?? {});
    if (Object.values(roles).some((list) => list.includes(P))) return true;
  }
  if (e.name.startsWith('storylet:')) return false;
  const src = { pos: nodePos(setup.c, e.node), node: e.node, radiusM: e.radiusM };
  return perceives(setup.c, sim, P, src, e.radiusM === null ? 'sight' : 'hearing');
}

/**
 * The fog's last-step events P would perceive, each name and place drawn once with its chance over
 * the cases (03 §15.1, purpose `event:<name>:<node>`): a drawn one becomes evidence and, unless it is
 * a storylet's state event, an event of the lantern's next tick; the rest are negative evidence. Also
 * returns the fog-held storylets that emitted what was drawn, with the state that emitted it.
 */
export function drawEvents(
  setup: FogSetup,
  fog: Fog,
  sim: SimState,
  held: readonly string[],
  P: CatId,
  t: number,
): { fog: Fog; incoming: SimEvent[]; live: [string, string][] } {
  const { c, seed } = setup;
  const keys: string[] = [];
  const best: Record<string, FogEvent> = {};
  const q: Record<string, number> = {};
  for (const fc of fog.cases)
    for (const e of fc.q.stepEvents) {
      if (!perceivable(setup, fog, sim, P, e)) continue;
      const k = `${e.name}|${e.node}`;
      if (!keys.includes(k)) keys.push(k);
      const m = Math.trunc((e.p * fc.weight) / WAVE_TOTAL);
      q[k] = Math.min(1_000_000, (q[k] ?? 0) + m);
      const b = best[k];
      if (!b || e.p > b.p) best[k] = e;
    }
  let f = fog;
  const incoming: SimEvent[] = [];
  const live: [string, string][] = [];
  for (const k of keys) {
    const e = best[k];
    const p = q[k] ?? 0;
    if (!e || p === 0) continue;
    const happened = rand(seed, 'obs', t, `event:${e.name}:${e.node}`, 1_000_000) < p;
    const after = applyEvidence(setup, f, {
      kind: 'event',
      name: e.name,
      node: e.node,
      holds: happened,
    });
    if (after) f = after;
    if (!happened) continue;
    if (e.storylet !== null && e.state !== null && fogRuns(sim, held, e.storylet))
      live.push([e.storylet, e.state]);
    if (e.name.startsWith('storylet:')) continue;
    incoming.push({
      tick: t,
      type: 'emit',
      name: e.name,
      pos: nodePos(c, e.node),
      node: e.node,
      radiusM: e.radiusM,
      source: e.source,
      to: e.to,
      storylet: e.storylet,
      global: e.global,
      hops: e.hops,
      factIfPerceivedBy: e.factIfPerceivedBy,
    });
  }
  return { fog: f, incoming, live };
}

/**
 * Whether a storylet's present is the fog's: it holds it, or the lantern's own copy is inactive (a
 * fog effect set it going, e.g. a fog-held storylet's `trigger`).
 */
const fogRuns = (sim: SimState, held: readonly string[], id: string): boolean =>
  held.includes(id) || (sim.storylets[id]?.state ?? null) === null;

/** Storylets in file order. */
const inStorylets = (setup: FogSetup, ids: readonly string[]): string[] =>
  setup.c.storylets.map((s) => s.id).filter((id) => ids.includes(id));

/** The tick the lantern frayed (03 §16), or null. */
export const lanternFray = (wave: Wave): number | null => wave.fray;

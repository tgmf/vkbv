// The re-run (03 §17, 04 §6): the frontier limit (with the furthest tick played), the anchor's end,
// checkpoints, facts past the edge, the 03 §18 invariants about re-runs; the whole-day run and the
// projection from the edge.
import { describe, expect, it } from 'vitest';
import { anchorChance, projectToEnd } from '../../src/sim/backward';
import { fogSetup, type FogSetup } from '../../src/sim/fog';
import { frameOf } from '../../src/sim/frames';
import { canonicalJson, hashState } from '../../src/sim/hash';
import { advance, initialWave, type Wave } from '../../src/sim/lantern';
import { PPM } from '../../src/sim/math';
import { watch } from '../../src/sim/observe';
import {
  editTick,
  projectFrom,
  projectionFog,
  rerun,
  rerunAll,
  wholeDayRun,
  type RerunRequest,
} from '../../src/sim/recompute';
import { hash32 } from '../../src/sim/rng';
import type { Frame, Frontier, Pin, RecomputeResult, WatchedFact } from '../../src/sim/types';
import { tiny } from './helpers';

const glowAt = (tick: number, id = 'glow'): Pin => ({
  id,
  seq: 1,
  tick,
  kind: 'power',
  power: 'glow',
  place: 'home.room',
});

/** A frontier that never limits before the tiny world's horizon: every main storylet seen, the story
 * limit out of reach, played to tick 120 (04 §6: the re-run then stops there). */
const open = (setup: FogSetup): Frontier => ({
  story: 1000,
  pastTicks: 0,
  storylets: setup.main,
  played: 120,
});

const req = (pins: Pin[], frontier: Frontier, watched: WatchedFact[] = []): RerunRequest => ({
  pins,
  watched,
  frontier,
});

/** The hero's watched facts of a run from tick 0, one per tick, until `until`. */
function factsOf(setup: FogSetup, pins: Pin[], until: number): WatchedFact[] {
  const facts: WatchedFact[] = [];
  let w = initialWave(setup, ['hero']);
  while (w.lantern.sim.tick < until) {
    w = advance(setup, w, pins, ['hero']);
    facts.push(watch(setup, w.lantern.sim, w.tickEvents, w.lantern.live, 'hero'));
  }
  return facts;
}

const shows = (f: WatchedFact | undefined, storylet: string): boolean =>
  (f?.summary.storylets ?? []).some((k) => k.startsWith(`${storylet}.`));

describe('the re-run stops at the frontier limit (04 §6)', () => {
  it('at the tick whose step shows a never-watched main storylet to the hero (M3-2)', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(10)];
    const r = rerunAll(setup, null, req(pins, { story: 1000, pastTicks: 0, storylets: [], played: 120 }));
    const facts = factsOf(setup, pins, 60);
    const first = facts.findIndex((f) => shows(f, 'lured'));
    expect(first).toBeGreaterThan(0);
    // playback at the edge watches it (docs/questions.md M3-2, Tagir 2026-11-25)
    expect(r.result.end).toEqual({ kind: 'limit', tick: first });
    expect(r.result.edge).toBe(first);
    expect(r.result.frames.length).toBe(first + 1); // ticks 0..edge, nothing past it
    expect(r.views[first]?.['hero']).toEqual(facts[first]);
    // once watched, the same storylet does not stop it
    const seen = rerunAll(
      setup,
      null,
      req(pins, { story: 1000, pastTicks: 0, storylets: ['lured'], played: 120 }),
    );
    expect(seen.result.edge).toBeGreaterThan(first);
  });

  it('just before progress passes the story limit', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const all = rerunAll(setup, null, req(pins, open(setup))).result.frames;
    const over = all.findIndex((f) => f.progress > 0);
    expect(over).toBeGreaterThan(0);
    const r = rerunAll(
      setup,
      null,
      req(pins, { story: 0, pastTicks: 10_000, storylets: setup.main, played: 0 }),
    );
    expect(r.result.end).toEqual({ kind: 'limit', tick: over - 1 });
  });

  it('pastTicks ticks after reach', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const all = rerunAll(setup, null, req(pins, open(setup))).result.frames;
    const reach = all.findIndex((f) => f.progress >= 50);
    expect(reach).toBeGreaterThan(0);
    // the story limit holds over the stretch (no new progress before reach + 7)
    expect(all.slice(reach, reach + 8).every((f) => f.progress === 50)).toBe(true);
    const r = rerunAll(
      setup,
      null,
      req(pins, { story: 50, pastTicks: 7, storylets: setup.main, played: 120 }),
    );
    expect(r.result.end).toEqual({ kind: 'limit', tick: reach + 7 });
  });

  it('a new game: story 0, pastTicks 0 gives the edge at 0', () => {
    const setup = fogSetup(tiny, 1);
    const r = rerunAll(setup, null, req([], { story: 0, pastTicks: 0, storylets: [], played: 0 }));
    expect(r.result.edge).toBe(0);
    expect(r.result.frames.length).toBe(1);
  });

  it('a side storylet the hero perceives does not stop it', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const facts = factsOf(setup, pins, 120);
    const side = facts.findIndex((f) => shows(f, 'shift'));
    expect(side).toBeGreaterThan(0);
    const r = rerunAll(setup, null, req(pins, open(setup)));
    expect(r.result.edge).toBeGreaterThan(side);
  });
});

describe('the furthest tick played (04 §6, Q-1216-6)', () => {
  it('when the story limit is not reached by then, the re-run stops at the furthest tick played', () => {
    for (const seed of [1, 2, 3]) {
      const setup = fogSetup(tiny, seed);
      for (const played of [0, 30, 90]) {
        const r = rerunAll(setup, null, req([glowAt(0)], { ...open(setup), played }));
        expect(r.result.end).toEqual({ kind: 'limit', tick: played });
        expect(r.result.edge).toBe(played);
        expect(r.result.frames.length).toBe(played + 1); // nothing past the stop is computed
        expect(r.edgeWave.lantern.sim.tick).toBe(played);
      }
    }
  });

  it('a story limit reached after the furthest tick played: the stop is still that tick', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const all = rerunAll(setup, null, req(pins, open(setup))).result.frames;
    const reach = all.findIndex((f) => f.progress >= 50);
    expect(reach).toBeGreaterThan(2);
    const short = { story: 50, pastTicks: 7, storylets: setup.main };
    // reached by the furthest tick played (or at it): pastTicks after reach, as before
    for (const played of [reach, reach + 3, 100])
      expect(rerunAll(setup, null, req(pins, { ...short, played })).result.end).toEqual({
        kind: 'limit',
        tick: reach + 7,
      });
    // not yet reached at the furthest tick played: stops there, and live playback goes on from it
    expect(
      rerunAll(setup, null, req(pins, { ...short, played: reach - 2 })).result.end,
    ).toEqual({ kind: 'limit', tick: reach - 2 });
  });
});

// --- properties over random pin sets ----------------------------------------------------------------

const NODES = ['home.room', 'home.door', 'street.a', 'street.b', 'street.c', 'street.d'];
const TEMPLATES: ((n: (k: number) => number, tick: number, id: string) => Pin)[] = [
  (n, tick, id) => ({ ...glowAt(tick, id), place: NODES[n(NODES.length)] ?? 'home.room' }),
  (n, tick, id) => ({
    id,
    seq: 0,
    tick,
    kind: 'card',
    card: ['scare', 'rumour', 'mark', 'magnet', 'poke'][n(5)] ?? 'scare',
    target: { place: NODES[n(NODES.length)] ?? 'street.a' },
    special: false,
  }),
  (n, tick, id) => ({
    id,
    seq: 0,
    tick,
    kind: 'card',
    card: ['hold', 'send', 'poke', 'shift', 'nap_now'][n(5)] ?? 'hold',
    target: { cat: ['hero', 'pal', 'bystander'][n(3)] ?? 'pal' },
    special: false,
  }),
  (n, tick, id) => ({
    id,
    seq: 0,
    tick,
    kind: 'card',
    card: 'magnet',
    target: { object: ['bell', 'crate', 'mat'][n(3)] ?? 'crate' },
    special: false,
  }),
];

/** A pin set from a number: 1 to 3 pins at ticks 0..59, ordered by tick, with sequence numbers. */
function randomPins(set: number): Pin[] {
  let draws = 0;
  const n = (k: number) => hash32(`pins|${set}|${draws++}`) % k;
  const count = 1 + n(3);
  const pins: Pin[] = [];
  for (let i = 0; i < count; i++) {
    const make = TEMPLATES[n(TEMPLATES.length)];
    if (make) pins.push(make(n, n(60), `r${set}.${i}`));
  }
  return pins
    .sort((a, b) => a.tick - b.tick || (a.id < b.id ? -1 : 1))
    .map((p, i) => ({ ...p, seq: i + 1 }));
}

describe('re-run properties (20 random pin sets)', () => {
  it('a re-run from a checkpoint gives byte-identical results to one from tick 0', () => {
    let replayed = 0;
    for (let set = 1; set <= 20; set++) {
      const setup = fogSetup(tiny, 1 + (set % 3));
      const pins = randomPins(set);
      const last = pins[pins.length - 1];
      if (!last) throw new Error('no pin');
      const base = pins.slice(0, -1);
      const full = rerunAll(setup, null, req(pins, open(setup)));
      const before = rerunAll(setup, null, req(base, open(setup)));
      expect(editTick(before, setup.seed, pins, [])).toBe(Math.min(last.tick, before.result.edge));
      const edited = rerunAll(setup, before, req(pins, open(setup)));
      // the same result; only the work differs: from a checkpoint, fewer ticks computed (03 §17)
      const work = (r: RecomputeResult) => ({ ...r, stats: { ...r.stats, ticks: 0 } });
      expect(canonicalJson(work(edited.result))).toBe(canonicalJson(work(full.result)));
      expect(edited.result.stats.ticks).toBe(
        full.result.stats.ticks -
          Math.trunc(
            Math.max(0, editTick(before, setup.seed, pins, []) - 1) /
              tiny.tuning.waves.checkpointEvery,
          ) *
            tiny.tuning.waves.checkpointEvery,
      );
      expect(canonicalJson(edited.edgeWave)).toBe(canonicalJson(full.edgeWave));
      expect(canonicalJson(edited.checkpoints)).toBe(canonicalJson(full.checkpoints));
      if (last.tick >= tiny.tuning.waves.checkpointEvery) replayed += 1;
    }
    expect(replayed).toBeGreaterThan(0); // some edits really started from a later checkpoint
  }, 30_000);

  it('a re-run in one go gives the same lantern as one advanced a tick at a time', () => {
    let extended = 0;
    for (let set = 1; set <= 20; set++) {
      const setup = fogSetup(tiny, 1 + (set % 3));
      const pins = randomPins(set);
      const near = rerunAll(
        setup,
        null,
        req(pins, { story: 0, pastTicks: 10, storylets: setup.main, played: 0 }),
      );
      const far = rerunAll(
        setup,
        null,
        req(pins, { story: 0, pastTicks: 40, storylets: setup.main, played: 0 }),
      );
      const from = near.result.edge;
      const to = far.result.edge;
      expect(to).toBeGreaterThanOrEqual(from);
      // tick by tick from the shorter re-run's edge, as live playback would
      let w: Wave = near.edgeWave;
      while (w.lantern.sim.tick < to) {
        const next = advance(setup, w, pins, ['hero']);
        expect(frameOf(setup, w, next, undefined, pins)).toEqual(
          far.result.frames[w.lantern.sim.tick],
        );
        w = next;
      }
      expect(hashState(w.lantern.sim)).toBe(hashState(far.edgeWave.lantern.sim));
      expect(canonicalJson(w.fog)).toBe(canonicalJson(far.edgeWave.fog));
      expect(far.result.frames.slice(0, from + 1)).toEqual(near.result.frames);
      if (to > from) extended += 1;
    }
    expect(extended).toBeGreaterThan(0);
  }, 30_000);
});

// --- 03 §18 -------------------------------------------------------------------------------------------

describe('re-run invariants (03 §18)', () => {
  it('same seed, pins, watched facts and frontier give identical results', () => {
    const pins = randomPins(7);
    const a = rerunAll(fogSetup(tiny, 2), null, req(pins, open(fogSetup(tiny, 2))));
    const b = rerunAll(fogSetup(tiny, 2), null, req(pins, open(fogSetup(tiny, 2))));
    expect(canonicalJson(b.result)).toBe(canonicalJson(a.result));
    expect(JSON.parse(JSON.stringify(a.result))).toEqual(a.result);
  });

  it('streams one frame per tick from the replayed checkpoint to the edge, in order', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const before = rerunAll(setup, null, req([], open(setup)));
    const it = rerun(setup, before, req(pins, open(setup)));
    const streamed: { tick: number; frame: Frame }[] = [];
    let r = it.next();
    while (!r.done) {
      streamed.push(r.value);
      r = it.next();
    }
    const ticks = streamed.map((x) => x.tick);
    expect(ticks).toEqual(ticks.map((_, i) => i)); // the edit is at 0: everything streams
    expect(streamed.map((x) => x.frame)).toEqual(r.value.result.frames);
  });

  it('adding a pin at t leaves every frame before t unchanged', () => {
    for (let set = 1; set <= 10; set++) {
      const setup = fogSetup(tiny, 1 + (set % 3));
      const pins = randomPins(set);
      const last = pins[pins.length - 1];
      if (!last) throw new Error('no pin');
      const a = rerunAll(setup, null, req(pins.slice(0, -1), open(setup))).result.frames;
      const b = rerunAll(setup, null, req(pins, open(setup))).result.frames;
      const t = Math.min(last.tick, a.length, b.length);
      expect(b.slice(0, t)).toEqual(a.slice(0, t));
    }
  });

  it('a pin invalid in every state leaves the wave as it was, apart from its fizzle', () => {
    const setup = fogSetup(tiny, 1);
    // nap_now is bound to pal: on the hero it is wrongCat everywhere; scare has no cat branch
    const invalid: Pin[] = [
      {
        id: 'x1',
        seq: 5,
        tick: 12,
        kind: 'card',
        card: 'nap_now',
        target: { cat: 'hero' },
        special: false,
      },
      {
        id: 'x2',
        seq: 6,
        tick: 20,
        kind: 'card',
        card: 'scare',
        target: { cat: 'pal' },
        special: false,
      },
    ];
    const pins = [glowAt(0)];
    const a = rerunAll(setup, null, req(pins, open(setup)));
    const b = rerunAll(setup, null, req([...pins, ...invalid], open(setup)));
    // a frame's pin status of the invalid pins is their fizzle (06 §3); everything else is unchanged
    const without = (f: Frame): Frame => {
      const pins = Object.fromEntries(
        Object.entries(f.pins).filter(([id]) => id !== 'x1' && id !== 'x2'),
      );
      return { ...f, pins };
    };
    expect(b.result.frames.map(without)).toEqual(a.result.frames);
    expect(b.result.frames.slice(21).every((f) => f.pins['x1'] === 0 && f.pins['x2'] === 0)).toBe(
      true,
    );
    expect(b.result.end).toEqual(a.result.end);
    expect(canonicalJson(b.edgeWave.fog)).toBe(canonicalJson(a.edgeWave.fog));
    const strip = (w: Wave) => ({ ...w.lantern.sim, pins: {} });
    expect(hashState(strip(b.edgeWave))).toBe(hashState(strip(a.edgeWave)));
    const states = b.edgeWave.lantern.sim.pins;
    expect([states['x1'], states['x2']]).toEqual(['pending', 'pending']);
  });
});

describe('watched facts past the new edge (03 §15.5, 04 §4)', () => {
  it('are reopened without a test; paid ones are breaks', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const watched = factsOf(setup, pins, 40);
    // the same pins: every fact up to the edge holds; the edge at 20 by pastTicks
    const cut = rerunAll(
      setup,
      null,
      req(pins, { story: 50, pastTicks: 20 - 6, storylets: setup.main, played: 40 }, watched),
    );
    const edge = cut.result.edge;
    expect(edge).toBe(20); // reach is tick 6 on seed 1 (the probe in the frontier tests)
    expect(cut.result.reopened).toEqual(watched.filter((f) => f.tick > edge));
    expect(cut.result.breaks).toEqual([]);
    // a paid fact past the edge is a break
    const paid = watched.map((f) =>
      f.tick === 30 ? { ...f, summary: { ...f.summary, paidBy: { 'x.y': ['p1'] } } } : f,
    );
    const r = rerunAll(
      setup,
      null,
      req(pins, { story: 50, pastTicks: 14, storylets: setup.main, played: 40 }, paid),
    );
    expect(r.result.breaks.map((f) => f.tick)).toEqual([30]);
  });
});

describe('the whole-day run and the projection from the edge (03 §13.1, §14)', () => {
  it('the whole-day run is the re-run with no frontier limit, to the horizon', () => {
    for (const seed of [1, 3]) {
      const setup = fogSetup(tiny, seed);
      const w = wholeDayRun(setup, [glowAt(0)]);
      expect(w.lantern.sim.anchor.reachedAt).toBeNull();
      expect(w.lantern.sim.tick).toBe(tiny.tuning.runs.horizonTicks);
      // the re-run played to the same tick stops there, on the same wave
      const r = rerunAll(setup, null, req([glowAt(0)], open(setup)));
      expect(r.result.end).toEqual({ kind: 'limit', tick: w.lantern.sim.tick });
      expect(canonicalJson(r.edgeWave)).toBe(canonicalJson(w));
    }
  });

  it('shows each tick’s fog before evidence to `beforeEvidence`, changing nothing', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    let seen = 0;
    const w = wholeDayRun(setup, pins, undefined, () => (seen += 1));
    expect(canonicalJson(w)).toBe(canonicalJson(wholeDayRun(setup, pins)));
    expect(seen).toBe(w.lantern.sim.tick); // one fog a tick, before that tick's evidence
  });

  it('shows every wave and every projected fog to `each`, changing nothing', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const ticks: number[] = [];
    const w = wholeDayRun(setup, pins, (x) => ticks.push(x.lantern.sim.tick));
    expect(canonicalJson(w)).toBe(canonicalJson(wholeDayRun(setup, pins)));
    expect(ticks).toEqual(Array.from({ length: w.lantern.sim.tick + 1 }, (_, t) => t));
    const start = projectionFog(setup, initialWave(setup, ['hero']));
    const fogTicks: number[] = [];
    const p = projectToEnd(setup, start, pins, (f) => fogTicks.push(f.tick));
    expect(canonicalJson(p)).toBe(canonicalJson(projectToEnd(setup, start, pins)));
    const k = tiny.tuning.fog.stepTicks;
    expect(fogTicks).toEqual(fogTicks.map((_, i) => start.tick + (i + 1) * k));
    expect(fogTicks.at(-1)).toBe(p.fog.tick);
  });

  it('projects with every live cat a point mass and the lantern’s facts fixed; strain is its P(anchor)', () => {
    const setup = fogSetup(tiny, 1);
    const pins = [glowAt(0)];
    const r = rerunAll(setup, null, {
      ...req(pins, { story: 50, pastTicks: 10, storylets: setup.main, played: 120 }),
      strain: true,
    });
    const w = r.edgeWave;
    expect(w.lantern.sim.facts).toContain('heroOut');
    const proj = projectFrom(setup, w, pins);
    // from the edge's fog (its last step boundary) over the horizon
    expect(proj.fog.tick).toBeGreaterThanOrEqual(w.fog.tick + tiny.tuning.runs.horizonTicks);
    for (const fc of proj.fog.cases) {
      for (const f of w.lantern.sim.facts) expect(fc.q.facts[f]).toBe(PPM);
      for (const id of w.lantern.live) expect(fc.cats[id]).toBeDefined();
    }
    expect(proj.anchor).toBe(anchorChance(setup, proj.fog));
    expect(r.result.stats.strain).toBe(proj.anchor);
    expect(rerunAll(setup, null, req(pins, open(setup))).result.stats.strain).toBeNull();
  });
});

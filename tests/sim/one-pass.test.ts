// The log is the re-run's input only, and a re-run is one pass (03 §17, §18; Tagir, 2026-12-16). A test hook
// passed to `advance` counts each tick's lantern step and each fog step: every tick from the replay's
// start to the edge is stepped exactly once (the step from the edge makes the wave live playback continues
// from), and nothing after it. The tiny world, seed 1: the glow at 0 makes progress reach 50 at tick 6.
import { describe, expect, it } from 'vitest';
import { fogSetup } from '../../src/sim/fog';
import { rerunAll, type RerunRequest, type Timeline } from '../../src/sim/recompute';
import type { Pin, WatchedFact } from '../../src/sim/types';
import { tiny } from './helpers';

const glow: Pin = { id: 'g', seq: 1, tick: 0, kind: 'power', power: 'glow', place: 'home.room' };
const poke = (tick: number): Pin => ({
  id: 'p',
  seq: 2,
  tick,
  kind: 'card',
  card: 'poke',
  target: { cat: 'hero' },
  special: false,
});
const frontier = (pastTicks: number) => ({
  story: 50,
  pastTicks,
  storylets: fogSetup(tiny, 1).main,
  played: pastTicks,
});
const K = tiny.tuning.fog.stepTicks;

/** A re-run counted: how many times each tick's lantern step and each fog step ran. */
function counted(prev: Timeline | null, req: RerunRequest) {
  const lantern: number[] = [];
  const fog: number[] = [];
  const tl = rerunAll(fogSetup(tiny, 1), prev, req, {
    lantern: (t) => lantern.push(t),
    fog: (t) => fog.push(t),
  });
  return { tl, lantern, fog };
}

/** Each tick from `from` to `to` exactly once, in order. */
const once = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The protagonist's watched facts of ticks 0 .. n − 1, as playback would have recorded them. */
const watchedOf = (tl: Timeline, n: number): WatchedFact[] =>
  tl.views.slice(0, n).flatMap((v) => Object.values(v));

describe('the log is the re-run’s input only (03 §17)', () => {
  it('the timeline’s pins and watched facts deep-equal the request’s; the request is untouched', () => {
    const first = rerunAll(fogSetup(tiny, 1), null, {
      pins: [glow],
      watched: [],
      frontier: frontier(14),
    });
    const watched = watchedOf(first, 18);
    expect(watched.length).toBe(18);
    for (const req of [
      { pins: [glow, poke(12)], watched, frontier: frontier(14) },
      { pins: [glow, poke(30)], watched, frontier: frontier(4) },
      { pins: [], watched, frontier: frontier(14) },
    ]) {
      const before = structuredClone(req);
      for (const prev of [null, first]) {
        const tl = rerunAll(fogSetup(tiny, 1), prev, req);
        expect(tl.pins).toEqual(before.pins);
        expect(tl.watched).toEqual(before.watched);
        expect(req).toEqual(before);
      }
    }
  });
});

describe('one pass (03 §17)', () => {
  it('from scratch: each tick to the edge stepped once, the fog at each boundary once, nothing after', () => {
    for (const pastTicks of [0, 4, 14, 40]) {
      const { tl, lantern, fog } = counted(null, {
        pins: [glow],
        watched: [],
        frontier: frontier(pastTicks),
      });
      const { edge, end } = tl.result;
      // at the frontier limit the step from the edge makes the wave live playback continues from; at
      // the fray it is the step that frayed; at an end with no step after it, there is none
      const last = lantern.length - 1;
      expect(lantern).toEqual(once(0, last));
      expect(last).toBe(end.kind === 'limit' ? edge : last);
      expect(last).toBeGreaterThanOrEqual(edge - 1);
      expect(last).toBeLessThanOrEqual(edge);
      // a fog step runs when the lantern's step reaches the next boundary; the hook gives its start tick
      expect(fog).toEqual(once(0, Math.trunc(lantern.length / K) - 1).map((i) => i * K));
      if (end.kind === 'limit') expect(tl.result.stats.ticks).toBe(lantern.length);
    }
  });

  it('an edit: from the checkpoint before it to the new edge, once each', () => {
    const every = tiny.tuning.waves.checkpointEvery;
    const base = rerunAll(fogSetup(tiny, 1), null, {
      pins: [glow],
      watched: [],
      frontier: frontier(30),
    });
    const watched = watchedOf(base, 18);
    const prev = rerunAll(fogSetup(tiny, 1), null, {
      pins: [glow],
      watched,
      frontier: frontier(30),
    });
    expect(prev.result.end.kind).toBe('limit');
    expect(prev.result.edge).toBeGreaterThan(every + 2);
    for (const at of [3, 12, every + 2]) {
      const { tl, lantern } = counted(prev, {
        pins: [glow, poke(at)],
        watched,
        frontier: frontier(30),
      });
      const start = Math.trunc((at - 1) / every) * every;
      expect(lantern).toEqual(once(start, tl.result.edge));
    }
  });
});

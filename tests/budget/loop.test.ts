// The loop does not slow down (07 §4; 03 §17, §18; Tagir, 2026-12-16), through the worker's own code
// (`createHost`) in Node, Chapter 1, seed 1, the lantern edge fixed at 12:00:
// - ten successive edits at 08:00, each previewed and committed, with a watched fact on every tick before
//   the edge: the tenth re-run's ms per tick within 1.5× of the first's;
// - the same re-run with 0 and 300 watched facts, and with 0 and 20 pins: within 1.5×;
// - observe at the edge, median and 90th percentile, at ticks 100–199 and 600–699: within 1.5×.
// Run alone: `npm run bench`.
import { beforeAll, describe, expect, it } from 'vitest';
import { createHost } from '../../src/bridge/host';
import type { Request, WorkerToMain } from '../../src/bridge/protocol';
import { CHAPTER1_FILES, PINSETS_FILE, TUNING_FILE } from '../../src/content/chapter1';
import { parsePinSets } from '../../src/content/load';
import { mainStorylets } from '../../src/sim/readers';
import type { Pin, RecomputeResult, WatchedFact } from '../../src/sim/types';
import { c, knobs, more } from './knobs';

const SEED = 1;
const EDIT = 140; // 08:00
const EDGE = 380; // 12:00
const RATIO = 1.5;
const card = parsePinSets({ sets: { x: [`box@town.roadworks@${EDIT}`] } }, c)['x']?.[0];
const edgeFixed = { story: 0, pastTicks: EDGE, storylets: mainStorylets(c), played: EDGE };
const quantile = (xs: number[], q: number) =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length * q)] ?? 0;

/** A worker host called in place, every scheduled job run at once. */
function host() {
  let last: WorkerToMain | null = null;
  const queue: (() => void)[] = [];
  const h = createHost(
    { chapter: CHAPTER1_FILES, tuning: TUNING_FILE, pinsets: PINSETS_FILE },
    { post: (m) => (last = m), schedule: (fn) => queue.push(fn), now: () => performance.now() },
  );
  let id = 0;
  const send = (m: Request): WorkerToMain | null => {
    h.receive({ ...m, reqId: ++id });
    for (let fn = queue.shift(); fn; fn = queue.shift()) fn();
    return last;
  };
  send({ kind: 'init', tuning: more });
  const recompute = (pins: Pin[], watched: WatchedFact[], preview: boolean): RecomputeResult => {
    const r = send({ kind: 'recompute', seed: SEED, pins, watched, frontier: edgeFixed, preview });
    if (r?.kind !== 'result') throw new Error(`recompute: ${JSON.stringify(r)}`);
    return r.result;
  };
  return { send, recompute };
}

/** A new game played (observed) at the edge up to `ticks`: each observe's time and watched fact. */
function playback(ticks: number): { ms: number[]; watched: WatchedFact[] } {
  const { send } = host();
  send({
    kind: 'recompute',
    seed: SEED,
    pins: [],
    watched: [],
    frontier: { story: 0, pastTicks: 0, storylets: [], played: 0 },
    preview: false,
  });
  const ms: number[] = [];
  const watched: WatchedFact[] = [];
  for (let t = 0; t < ticks; t++) {
    const t0 = performance.now();
    const r = send({ kind: 'observe', tick: t, cat: 'marti' });
    ms.push(performance.now() - t0);
    if (r?.kind !== 'observed' || r.edge !== t + 1)
      throw new Error(`observe ${t}: ${JSON.stringify(r)}`);
    watched.push(r.fact);
  }
  return { ms, watched };
}

const edit = (i: number): Pin => {
  if (!card) throw new Error('no card');
  return { ...card, id: `edit${i}`, seq: 1000 + i };
};

/** The ms per tick of one edit at 08:00, previewed over `pins` and `watched` committed. */
function oneEdit(pins: Pin[], watched: WatchedFact[]): number {
  const { recompute } = host();
  recompute(pins, watched, false);
  const r = recompute([...pins, edit(0)], watched, true);
  expect(r.edge).toBe(EDGE);
  return r.stats.ms / Math.max(1, r.stats.ticks);
}

describe('the loop does not slow down (07 §4)', () => {
  let played: { ms: number[]; watched: WatchedFact[] } = { ms: [], watched: [] };
  beforeAll(() => {
    played = playback(EDGE);
  }, 600_000);

  it('ten successive edits at 08:00, each previewed and committed: the tenth’s ms per tick', () => {
    const { send, recompute } = host();
    const watched = played.watched;
    recompute([], watched, false);
    const perTick: number[] = [];
    for (let i = 1; i <= 10; i++) {
      const r = recompute([edit(i)], watched, true);
      expect(send({ kind: 'commit' })?.kind).toBe('ready');
      expect(r.edge).toBe(EDGE);
      perTick.push(r.stats.ms / Math.max(1, r.stats.ticks));
    }
    const [first = 0, tenth = 0] = [perTick[0], perTick[9]];
    console.log(
      `loop budget, ${knobs}: ten edits at ${EDIT}, ms per tick ${perTick.map((x) => x.toFixed(1)).join(', ')}`,
    );
    expect(tenth).toBeLessThanOrEqual(RATIO * first);
  }, 600_000);

  it('the same re-run with 0 and 300 watched facts, and with 0 and 20 pins', () => {
    if (!card) throw new Error('no card');
    const pins = Array.from({ length: 20 }, (_, i) => ({
      ...card,
      id: `p${i}`,
      seq: 1 + i,
      tick: EDIT + 10 + 10 * i,
    }));
    const none = oneEdit([], []);
    const facts = oneEdit([], played.watched.slice(0, 300));
    const many = oneEdit(pins, []);
    console.log(
      `loop budget, ${knobs}: ms per tick ${none.toFixed(1)} bare, ${facts.toFixed(1)} with 300 watched facts, ` +
        `${many.toFixed(1)} with 20 pins`,
    );
    expect(facts).toBeLessThanOrEqual(RATIO * none);
    expect(many).toBeLessThanOrEqual(RATIO * none);
  }, 600_000);

  it('observe at the edge, ticks 100–199 against 600–699: median and 90th percentile', () => {
    const { ms } = playback(700);
    const early = ms.slice(100, 200);
    const late = ms.slice(600, 700);
    const [m0, m1, p0, p1] = [
      quantile(early, 0.5),
      quantile(late, 0.5),
      quantile(early, 0.9),
      quantile(late, 0.9),
    ];
    console.log(
      `loop budget, ${knobs}: observe median ${m0.toFixed(1)} → ${m1.toFixed(1)} ms, ` +
        `90th percentile ${p0.toFixed(1)} → ${p1.toFixed(1)} ms (ticks 100–199 → 600–699)`,
    );
    expect(m1).toBeLessThanOrEqual(RATIO * m0);
    expect(p1).toBeLessThanOrEqual(RATIO * p0);
  }, 600_000);
});

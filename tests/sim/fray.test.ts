// Fray causes (03 §16.1, §18): a pure function of the frames, on hand-made requirement probabilities over the
// tiny world's three requirement items (heroOut, soaked or bellNoted, anchor.met); then the timelines.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINSETS_FILE } from '../../src/content/chapter1';
import { parsePinSets } from '../../src/content/load';
import { fogSetup } from '../../src/sim/fog';
import { frayCauses } from '../../src/sim/fray';
import { requirementItems } from '../../src/sim/frames';
import { extendEdge, rerunAll, type Timeline } from '../../src/sim/recompute';
import type { Content, Frame, Pin, WatchedFact } from '../../src/sim/types';
import { viewOf } from '../player/helpers';
import { ch1, tiny } from './helpers';

const base = viewOf(tiny).frames[0];
/** Frames 0 .. n − 1 with the given probabilities per item: `items[i][t]`. */
function frames(items: number[][]): Frame[] {
  if (!base) throw new Error('no frame');
  const n = Math.max(...items.map((x) => x.length));
  return Array.from({ length: n }, (_, t) => ({
    ...base,
    tick: t,
    requirements: items.map((x) => x[t] ?? 0),
  }));
}
const tuned = (causeMarks: number, causeWindowTicks: number): Content => ({
  ...tiny,
  tuning: { ...tiny.tuning, fray: { causeMarks, causeWindowTicks } },
});
const pin = (id: string, tick: number): Pin => ({
  id,
  seq: tick + 1,
  tick,
  kind: 'power',
  power: 'glow',
  place: 'home.room',
});
const fact = (tick: number): WatchedFact => ({
  tick,
  cat: 'hero',
  digest: tick,
  summary: {
    self: { node: 'home.room', activity: 'idle', interrupt: null },
    cats: [],
    storylets: [],
    detectors: [],
    factsSet: [],
    events: [],
    nodesSeen: [],
    paidBy: {},
    totalPressure: 0,
    weather: 'dry',
  },
});

describe('fray causes (03 §16.1)', () => {
  const fs = frames([
    [0, 0, 500_000, 1_000_000, 1_000_000, 1_000_000], // holds at the fray: no cause
    [0, 100, 300, 300, 200, 0], // highest 300, last at tick 3
    [0, 0, 0, 0, 0, 0], // never came close
  ]);
  const pins = [pin('a', 0), pin('b', 1), pin('c', 3), pin('d', 4)];
  const watched = [0, 1, 2, 3, 4, 5].map(fact);

  it('items that do not hold at the fray, in tree order: the latest tick of the highest chance', () => {
    expect(frayCauses(tuned(3, 2), fs, pins, watched, 5)).toEqual([
      {
        item: 1,
        tick: 3,
        pins: [
          { id: 'b', tick: 1 },
          { id: 'c', tick: 3 },
        ],
        watched: [1, 2, 3].map((tick) => ({ tick, cat: 'hero' })),
      },
      { item: 2, tick: null, pins: [], watched: [] },
    ]);
  });

  it('at most causeMarks with a tick; every one that never came close', () => {
    const two = frames([
      [0, 10, 0],
      [0, 0, 20],
      [0, 0, 0],
    ]);
    expect(frayCauses(tuned(1, 30), two, [], [], 2).map((x) => [x.item, x.tick])).toEqual([
      [0, 1],
      [2, null],
    ]);
    expect(frayCauses(tuned(0, 30), two, [], [], 2).map((x) => [x.item, x.tick])).toEqual([
      [2, null],
    ]);
  });

  it('the same frames give the same list, and nothing is changed', () => {
    const before = structuredClone({ fs, pins, watched });
    const a = frayCauses(tiny, fs, pins, watched, 5);
    expect(frayCauses(tiny, structuredClone(fs), pins, watched, 5)).toEqual(a);
    expect({ fs, pins, watched }).toEqual(before);
  });
});

describe('fray causes of a timeline (03 §16.1)', () => {
  it('live playback to the fray lists the causes a re-run to it lists (the tiny world, no pins)', () => {
    const setup = fogSetup(tiny, 1);
    const open = { story: 100_000, pastTicks: 0, storylets: setup.main };
    const ran = rerunAll(setup, null, { pins: [], watched: [], frontier: open });
    expect(ran.result.end.kind).toBe('fray');
    let tl: Timeline = rerunAll(setup, null, {
      pins: [],
      watched: [],
      frontier: { story: 0, pastTicks: 0, storylets: [] },
    });
    expect(tl.result.frayCauses).toEqual([]);
    for (let next = extendEdge(setup, tl); next; next = extendEdge(setup, tl)) tl = next;
    expect(tl.result.end).toEqual(ran.result.end);
    expect(tl.result.frayCauses).toEqual(ran.result.frayCauses);
    expect(ran.result.frayCauses.length).toBeGreaterThan(0);
  });

  it('late_lure on golden seed 1, where it frays: printed for the handoff', () => {
    const golden = join(import.meta.dirname, '..', 'golden', 'late_lure.s1.expected.json');
    const { vettedSeed } = JSON.parse(readFileSync(golden, 'utf8')) as { vettedSeed: number };
    const pins = parsePinSets(PINSETS_FILE, ch1)['late_lure'] ?? [];
    const setup = fogSetup(ch1, vettedSeed);
    const open = { story: 100_000, pastTicks: 0, storylets: setup.main };
    const { result } = rerunAll(setup, null, { pins, watched: [], frontier: open });
    expect(result.end.kind).toBe('fray');
    const causes = result.frayCauses;
    expect(causes).toEqual(frayCauses(ch1, result.frames, pins, [], result.end.tick));
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.filter((x) => x.tick !== null).length).toBeLessThanOrEqual(
      ch1.tuning.fray.causeMarks,
    );
    for (const x of causes) expect(x.tick ?? 0).toBeLessThanOrEqual(result.end.tick);
    const items = requirementItems(ch1);
    console.log(
      `late_lure, seed ${vettedSeed}, fray at ${result.end.tick}: ` +
        causes
          .map(
            (x) =>
              `${JSON.stringify(items[x.item])} ${x.tick === null ? 'never close' : `closest at ${x.tick} (${result.frames[x.tick]?.requirements[x.item]} ppm)`}` +
              `, pins ${x.pins.map((p) => `${p.id}@${p.tick}`).join(' ') || 'none'}`,
          )
          .join('; '),
    );
  }, 120_000);
});

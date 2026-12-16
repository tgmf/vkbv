// The construction check (04 §2): the static rules a guaranteed solution must keep, on the tiny world
// (region home revealed at start: `shift` from the mat is certain, `poke` from the bell in the street is
// not; `hold` comes from the hook `itch`; the charge floor at the rain is 10), and one seed's run.
import { describe, expect, it } from 'vitest';
import { constructionRun, staticRules } from '../../src/sim/construction';
import type { Pin } from '../../src/sim/types';
import { tiny } from './helpers';

const card = (id: string, c: string, tick: number, special = false): Pin => ({
  id,
  seq: tick + 1,
  tick,
  kind: 'card',
  card: c,
  target: { cat: 'hero' },
  special,
});
const power = (id: string, p: string, tick: number): Pin => ({
  id,
  seq: tick + 1,
  tick,
  kind: 'power',
  power: p,
  place: 'home.room',
});

describe('the construction check (04 §2)', () => {
  it('cards certain by their tick: a source in a region revealed at start, or a hook voiced before', () => {
    expect(staticRules(tiny, [card('a', 'shift', 5)], 50, {})).toEqual([]);
    expect(staticRules(tiny, [card('b', 'poke', 5)], 50, {})).toEqual([
      'b: poke not certain by tick 5',
    ]);
    expect(staticRules(tiny, [card('c', 'hold', 5)], 50, { itch: 4 })).toEqual([]);
    expect(staticRules(tiny, [card('c', 'hold', 5)], 50, { itch: 5 })).toEqual([
      'c: hold not certain by tick 5',
    ]);
    expect(staticRules(tiny, [card('d', 'shift', 5, true)], 50, {})).toEqual([
      "d: shift's special",
    ]);
  });

  it('no power before the rain; the powers after it within the charge floor', () => {
    expect(staticRules(tiny, [power('g', 'glow', 49)], 50, {})).toEqual([
      'g: glow before the rain (50)',
    ]);
    expect(staticRules(tiny, [power('g', 'glow', 3)], null, {})).toEqual([
      'g: glow before the rain (no rain)',
    ]);
    expect(staticRules(tiny, [power('g', 'glow', 50)], 50, {})).toEqual([]); // cost 10, floor 10
    expect(staticRules(tiny, [power('g', 'glow', 50), power('z', 'gaze', 60)], 50, {})).toEqual([
      'powers after the rain cost 15 > floor 10',
    ]);
  });

  it('a seed’s run: reached, or the first requirement item it did not hold', () => {
    const r = constructionRun(tiny, [power('g', 'glow', 0)], 1);
    expect(r.seed).toBe(1);
    // reached and no item missed, or not reached and stopped at an item
    expect(r.stoppedAt === null).toBe(r.reached);
    expect(r.broken.some((x) => x.startsWith('g: glow before the rain'))).toBe(true);
    expect(constructionRun(tiny, [power('g', 'glow', 0)], 1)).toEqual(r);
  });
});

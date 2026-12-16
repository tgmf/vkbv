// Fog quantities and cases (03 §13.5, §13.6).
import { describe, expect, it } from 'vitest';
import {
  addCounter,
  addFactChance,
  conditionCounter,
  contribute,
  counterOf,
  clearFlag,
  flagChance,
  initialQuantities,
  mixQuantities,
  or,
  setFlag,
} from '../../src/sim/fog-quantities';
import { fogSetup, fogStep, initialFog, linkKey, WAVE_TOTAL, type Fog } from '../../src/sim/fog';
import { runHistory } from '../../src/sim/history';
import { cardPin, ch1, ch1Coarse, tiny } from './helpers';

describe('contributor heaps (03 §13.5)', () => {
  const a = { source: 'sl:s.x', cats: ['pal'], place: 'street.b' };
  const b = { source: 'act:work', cats: ['bystander'], place: 'street.c' };
  const d = { source: 'ev:shout', cats: ['pal'], place: 'street.a' };

  it('lists each source once, widening its window; keeps the top N by ppm, ties by source', () => {
    const q = initialQuantities(tiny);
    contribute(q, 'fact:f', a, 10, 200_000, 2);
    contribute(q, 'fact:f', b, 12, 300_000, 2);
    contribute(q, 'fact:f', a, 15, 200_000, 2);
    expect(q.heaps['fact:f']).toEqual([
      { ...a, from: 10, to: 15, ppm: or(200_000, 200_000) },
      { ...b, from: 12, to: 12, ppm: 300_000 },
    ]);
    contribute(q, 'fact:f', d, 16, 300_000, 2); // ties with b: the smaller source key stays
    expect(q.heaps['fact:f']?.map((x) => x.source)).toEqual(['sl:s.x', 'act:work']);
    contribute(q, 'fact:f', b, 17, 900_000, 2, 'max');
    expect(q.heaps['fact:f']?.[0]).toEqual({ ...b, from: 12, to: 17, ppm: 900_000 });
  });

  it('merging cases mixes each source by weight', () => {
    const x = initialQuantities(tiny);
    const y = initialQuantities(tiny);
    contribute(x, 'heard:hero:shout', a, 10, 400_000, 4);
    contribute(y, 'heard:hero:shout', a, 20, 800_000, 4);
    contribute(y, 'heard:hero:shout', b, 21, 100_000, 4);
    const m = mixQuantities(tiny, [
      { w: 3, q: x },
      { w: 1, q: y },
    ]);
    expect(m.heaps['heard:hero:shout']).toEqual([
      { ...a, from: 10, to: 20, ppm: 500_000 },
      { ...b, from: 21, to: 21, ppm: 25_000 },
    ]);
  });

  it('the fog records pins, perception and storylet effects as sources', () => {
    const setup = fogSetup(tiny, 1);
    const pin = cardPin('mark', { place: 'street.b' }, 2);
    let fog = initialFog(setup, ['hero', 'pal', 'bystander']);
    for (let i = 0; i < 8; i++) fog = fogStep(setup, fog, undefined, true, null, [pin]);
    const heaps = fog.cases[0]?.q.heaps ?? {};
    expect(heaps['flag:marked@street.b']).toEqual([
      { source: `pin:${pin.id}`, cats: [], place: 'street.b', from: 2, to: 2, ppm: 1_000_000 },
    ]);
    // shift.chosen sets busy@<boss's node> for pal; its entering events are heard
    expect(heaps['flag:busy@street.c']?.[0]).toMatchObject({
      source: 'sl:shift.chosen',
      cats: ['pal', 'bystander'], // the roles' cats, each once
    });
    expect(heaps['heard:pal:storylet:shift.chosen']?.[0]).toMatchObject({
      source: 'ev:storylet:shift.chosen',
      cats: ['pal'],
    });
    for (const list of Object.values(heaps))
      expect(list.length).toBeLessThanOrEqual(tiny.tuning.fog.contributors);
  });
});

describe('a counter conditioned on its threshold (03 §13.5, a race link)', () => {
  // X ~ N(100, 10²) units; condition on X ≥ 100 (continuity: X > 99.5). β = −0.05:
  // Φ(β) = 480 061 ppm, φ(β) ≈ 398 400 ppm (the table's differences), so above λ ≈ 0.766 and
  // below λ ≈ 0.830 (by hand from the PHI table).
  const q0 = () => {
    const q = initialQuantities(tiny);
    q.counters['n'] = { mean: 100_000_000, variance: 100_000_000 }; // millionths: 100, 10²
    return q;
  };

  it('the side that holds: mean μ + σλ, variance σ²(1 + βλ − λ²)', () => {
    const q = q0();
    conditionCounter(q, 'n', 100, true);
    const c = q.counters['n'];
    expect(Math.abs((c?.mean ?? 0) - 107_660_000)).toBeLessThan(50_000); // 100 + 10 × 0.766
    expect(Math.abs((c?.variance ?? 0) - 37_500_000)).toBeLessThan(500_000); // 100 × 0.375
  });

  it('the side that fails: mean μ − σλ, variance σ²(1 − βλ − λ²)', () => {
    const q = q0();
    conditionCounter(q, 'n', 100, false);
    const c = q.counters['n'];
    expect(Math.abs((c?.mean ?? 0) - 91_700_000)).toBeLessThan(50_000); // 100 − 10 × 0.830
    expect(Math.abs((c?.variance ?? 0) - 35_200_000)).toBeLessThan(500_000); // 100 × 0.352
  });

  it('an almost impossible side pins the counter at the threshold', () => {
    const q = q0();
    conditionCounter(q, 'n', 200, true); // 10 σ above: under 0.1%
    expect(q.counters['n']).toEqual({ mean: 200_000_000, variance: 0 });
  });
});

describe('fog quantities (03 §13.6)', () => {
  it('a once-storylet state adds its disjoint entering masses; other sources combine as independent', () => {
    const q = initialQuantities(tiny);
    addFactChance(q, 'f', 300_000, 'sl:a.s');
    addFactChance(q, 'f', 300_000, 'sl:a.s');
    expect(q.facts['f']).toBe(600_000);
    addFactChance(q, 'f', 500_000);
    expect(q.facts['f']).toBe(or(600_000, 500_000));
    expect(q.facts['f']).toBe(800_000);
  });

  it('a flag expires with its contribution, and clearing scales every contribution', () => {
    const q = initialQuantities(tiny);
    setFlag(q, 'box@x', 400_000, 10);
    setFlag(q, 'box@x', 500_000, null);
    expect(flagChance(q, 'box@x', 5)).toBe(700_000);
    expect(flagChance(q, 'box@x', 10)).toBe(500_000);
    clearFlag(q, 'box@x', 500_000);
    expect(flagChance(q, 'box@x', 10)).toBe(250_000);
  });

  it('a counter gains Bernoulli terms; mixing cases keeps the total variance', () => {
    const a = initialQuantities(tiny);
    const b = initialQuantities(tiny);
    // kept in millionths of a unit, so no fraction is lost
    addCounter(a, 'n', 10, 500_000);
    expect(a.counters['n']).toEqual({ mean: 5_000_000, variance: 25_000_000 });
    expect(counterOf(a, 'n')).toEqual({ mean: 5, variance: 25 });
    addCounter(a, 'n', 5, 960_000); // 4.8 more: whole units would have kept 4
    expect(a.counters['n']?.mean).toBe(9_800_000);
    addCounter(b, 'n', 30, 1_000_000);
    expect(b.counters['n']).toEqual({ mean: 30_000_000, variance: 0 });
    // equal weights: mean (9.8 + 30) / 2 = 19.9; variance = mean variance + spread of the means
    const m = mixQuantities(tiny, [
      { w: 1, q: a },
      { w: 1, q: b },
    ]);
    const va = 25_000_000 + 25 * 38_400; // 5² × 0.96 × 0.04 = 0.96 units² more
    expect(m.counters['n']).toEqual({
      mean: 19_900_000,
      variance: Math.trunc(va / 2) + 10_100 * 10_100, // (9.8 − 19.9)² = (30 − 19.9)² = 102.01
    });
  });
});

/** Runs the whole-day projection, calling `each` after every step. */
function project(c: typeof tiny, ticks: number, each: (fog: Fog) => void): Fog {
  const setup = fogSetup(c, 1);
  let fog = initialFog(
    setup,
    c.cats.map((x) => x.id),
  );
  while (fog.tick < ticks) {
    fog = fogStep(setup, fog);
    each(fog);
  }
  return fog;
}

const mixed = (fog: Fog, fact: string) =>
  fog.cases.reduce(
    (a, fc) => a + Math.trunc(((fc.q.facts[fact] ?? 0) * fc.weight) / WAVE_TOTAL),
    0,
  );

describe('cases (03 §13.5)', () => {
  it('a link splits exactly at the transition that sets it: each case agrees with its link', () => {
    const setup = fogSetup(ch1Coarse, 1);
    const key = linkKey({ kind: 'fact', fact: 'crewArrived' });
    expect(setup.links.map(linkKey)).toContain(key);
    project(ch1Coarse, 120, (fog) => {
      expect(fog.cases.reduce((a, fc) => a + fc.weight, 0)).toBe(WAVE_TOTAL);
      for (const fc of fog.cases) {
        const rd = fc.q.storylets['roadworks_day']?.p ?? {};
        if (fc.links[key] === 1) {
          expect(fc.q.facts['crewArrived']).toBe(1_000_000);
          expect(rd['not_started'] ?? 0).toBe(0);
        } else {
          expect(fc.q.facts['crewArrived'] ?? 0).toBe(0);
          expect(rd['working'] ?? 0).toBe(0);
        }
      }
    });
  }, 60_000);

  it('the weather splits into rain and stopped cases; day 1’s rain has surely started by its window’s end', () => {
    const c = ch1Coarse;
    // past the end of the start window, rounded up to a fog step
    const minutes = (hhmm: string) => {
      const [h = 0, m = 0] = hhmm.split(':').map(Number);
      return h * 60 + m;
    };
    const day1 = c.world.weather.authored.find((a) => a.day === 1);
    if (!day1) throw new Error('no authored rain on day 1');
    const end = minutes(day1.start.window[1]) - minutes(c.world.startClock);
    const K = c.tuning.fog.stepTicks;
    const fog = project(c, Math.ceil((end + 1) / K) * K, () => undefined);
    expect(fog.cases.every((fc) => fc.weather !== 'dry')).toBe(true);
    for (const fc of fog.cases) expect(fc.q.facts['rainStarted']).toBe(1_000_000);
    for (const fc of fog.cases)
      if (fc.weather === 'rain')
        expect(fc.rainStart.reduce((a, [, p]) => a + p, 0)).toBe(1_000_000);
  }, 120_000);

  it('storylets in the fog land near the reference simulation by the end of the day', () => {
    // A smoke check ahead of calibration (07 §3): within 10 points over 200 behaviour streams, at
    // the default fog knobs (npm run calibrate checks the buckets over many seeds).
    const c = ch1;
    const fog = project(c, 1140, () => undefined); // to 19:00 of day 1, the old end of the day
    // 200 behaviour streams: for a 50% event the reference's own noise is then about 3.5 points
    const n = 200;
    const ends = Array.from({ length: n }, (_, i) => {
      const h = runHistory(c, 1, 100_001 + i);
      return h.states[h.states.length - 1]?.facts ?? [];
    });
    for (const fact of ['rokkoOnBeach', 'rokkoUnderBoat', 'shopClosedEarly', 'crewArrived']) {
      const ref = Math.trunc((ends.filter((f) => f.includes(fact)).length * 1_000_000) / n);
      expect(Math.abs(mixed(fog, fact) - ref), fact).toBeLessThanOrEqual(100_000);
    }
  }, 300_000);
});

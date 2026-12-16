// The two kinds of rain (03 §7, §18; Q-1216-6; M8.4.1 acceptance 4): authored rain by day and window,
// hazard rain after a dry spell, in the lantern's rules and in the fog's weather cases.
import { describe, expect, it } from 'vitest';
import { fogSetup, fogStep, initialFog, WAVE_TOTAL, type Fog } from '../../src/sim/fog';
import { advance, initialWave } from '../../src/sim/lantern';
import { PPM } from '../../src/sim/math';
import { projectionFog } from '../../src/sim/recompute';
import { rand } from '../../src/sim/rng';
import type { Content, SimState } from '../../src/sim/types';
import { nextWeather, rainStartPpm, rainStopPpm } from '../../src/sim/weather';
import { ch1, tiny } from './helpers';

type Hazard = NonNullable<Content['world']['weather']['hazard']>;
const withHazard = (c: Content, hazard: Hazard | undefined, horizonTicks?: number): Content => ({
  ...c,
  world: { ...c.world, weather: { ...c.world.weather, hazard } },
  ...(horizonTicks && { tuning: { ...c.tuning, runs: { horizonTicks } } }),
});
const ch1Hazard = (): Hazard => {
  const h = ch1.world.weather.hazard;
  if (!h) throw new Error('Chapter 1 has no hazard rain');
  return h;
};
const PER_DAY = 1440;

/** The weather alone over `days`, rolled as the lantern rolls it (scope s0:branch): its rains. */
function rains(c: Content, seed: number, days: number): { start: number; stop: number | null }[] {
  let w: SimState['weather'] = { now: 'dry', startedAt: null, stoppedAt: null, rains: 0 };
  const out: { start: number; stop: number | null }[] = [];
  for (let t = 0; t < days * PER_DAY; t++) {
    const next = nextWeather(c, w, t, (ppm, key) => rand(seed, 's0:branch', t, key, PPM) < ppm);
    if (next === 'rain') {
      w = { ...w, now: 'rain', startedAt: t, rains: w.rains + 1 };
      out.push({ start: t, stop: null });
    } else if (next === 'dry') {
      w = { ...w, now: 'dry', stoppedAt: t };
      const last = out[out.length - 1];
      if (last) last.stop = t;
    }
  }
  expect(w.rains).toBe(out.length);
  return out;
}

describe('the rules (03 §7)', () => {
  it('authored rain: its day only, inside its windows, certain at their last tick', () => {
    // Chapter 1, day 1: start 16:30-17:30 (ticks 650-710), stop 21:30-22:30 after 110 ticks
    expect([649, 650, 709, 710, 711].map((u) => rainStartPpm(ch1, u, null))).toEqual([
      0,
      25_000,
      25_000,
      PPM,
      0,
    ]);
    // the same clock on day 2 has no authored rain, and the hazard waits for its dry spell
    expect(rainStartPpm(ch1, PER_DAY + 650, null)).toBe(0);
    expect(rainStopPpm(ch1, 949, 650)).toBe(0); // 21:29
    expect([950, 1009, 1010].map((u) => rainStopPpm(ch1, u, 650))).toEqual([18_000, 18_000, PPM]);
    expect(rainStopPpm(ch1, 950, 900)).toBe(0); // under minDurationTicks
  });

  it('hazard rain: after minDryTicks since the last stop (or tick 0), not on an authored day', () => {
    const h = ch1Hazard();
    const stop = 1000;
    expect(rainStartPpm(ch1, stop + h.minDryTicks - 1, stop)).toBe(0);
    expect(rainStartPpm(ch1, stop + h.minDryTicks, stop)).toBe(h.startPpm);
    expect(rainStartPpm(ch1, h.minDryTicks, null)).toBe(h.startPpm); // day 3, none has fallen
    expect(rainStartPpm(ch1, 650, -h.minDryTicks)).toBe(25_000); // day 1 is authored
    const start = 4000;
    expect(rainStopPpm(ch1, start + h.minDurationTicks - 1, start)).toBe(0);
    expect(rainStopPpm(ch1, start + h.minDurationTicks, start)).toBe(h.stopPpm);
    expect(rainStartPpm(withHazard(ch1, undefined), 9000, 1000)).toBe(0); // no hazard, no rain
  });
});

describe('the lantern’s weather (03 §18)', () => {
  it('seeds 1 to 50: day 1 rains; no two rains closer than minDryTicks; later rains are hazard rains', () => {
    const h = ch1Hazard();
    let later = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const rs = rains(ch1, seed, 20);
      const first = rs[0];
      expect(first && first.start >= 650 && first.start <= 710).toBe(true);
      for (let i = 1; i < rs.length; i++) {
        const prev = rs[i - 1];
        const cur = rs[i];
        if (!prev?.stop || !cur) throw new Error('a rain that never stopped before the next');
        expect(cur.start - prev.stop).toBeGreaterThanOrEqual(h.minDryTicks);
        expect(cur.start).toBeGreaterThanOrEqual(PER_DAY); // not on day 1
        later += 1;
      }
    }
    expect(later).toBeGreaterThan(0); // twenty days give hazard rains to check
  });

  it('with startPpm 0 no second rain ever falls', () => {
    const c = withHazard(ch1, { ...ch1Hazard(), startPpm: 0 });
    for (let seed = 1; seed <= 50; seed++) expect(rains(c, seed, 20)).toHaveLength(1);
  });
});

describe('the fog’s weather cases (03 §13.5)', () => {
  // the tiny world's day 1 rain (07:00-07:30, stopping 07:40-08:00: ticks 60-90, 100-120), then a
  // quick hazard on day 2 (day 1 is authored: no hazard rain on it): 20 dry ticks, 10% a tick to
  // start, and to stop after 5
  const hazard: Hazard = { minDryTicks: 20, startPpm: 100_000, stopPpm: 100_000, minDurationTicks: 5 };

  const project = (c: Content, until: number): Fog[] => {
    const setup = fogSetup(c, 1);
    let f = initialFog(setup, ['hero', 'pal', 'bystander']);
    const out = [f];
    while (f.tick < until) {
      f = fogStep(setup, f);
      out.push(f);
    }
    return out;
  };
  const sum = (xs: readonly [number, number][]) => xs.reduce((a, [, p]) => a + p, 0);

  it('rain falls again only after the dry spell; weights and tick distributions stay whole', () => {
    const until = PER_DAY + 200;
    const fogs = project(withHazard(tiny, hazard, until), until);
    let again = 0;
    for (const f of fogs) {
      expect(f.cases.reduce((a, fc) => a + fc.weight, 0)).toBe(WAVE_TOTAL);
      for (const fc of f.cases) {
        if (fc.weather === 'rain') expect(sum(fc.rainStart)).toBe(PPM);
        if (fc.weather === 'stopped') expect(sum(fc.rainStop)).toBe(PPM);
        // day 1's rain stopped by 120 for sure; a second starts on day 2 at the earliest
        if (fc.weather === 'rain' && f.tick > 125) {
          expect(fc.rainStart.every(([s]) => s >= PER_DAY)).toBe(true);
          again += fc.weight;
        }
      }
    }
    expect(again).toBeGreaterThan(0);
  }, 60_000);

  it('with startPpm 0 the fog never rains twice', () => {
    const until = PER_DAY + 200;
    const fogs = project(withHazard(tiny, { ...hazard, startPpm: 0 }, until), until);
    for (const f of fogs.filter((x) => x.tick > 125))
      expect(f.cases.every((fc) => fc.weather === 'stopped')).toBe(true);
  }, 60_000);

  it('a projection from the lantern starts from its weather and the tick its hazards count from', () => {
    // before M8.4.1 a projection from a raining edge had no start tick and stopped the rain at once
    const setup = fogSetup(tiny, 1);
    let w = initialWave(setup, ['hero']);
    while (w.lantern.sim.weather.now !== 'rain') w = advance(setup, w, [], ['hero']);
    const started = w.lantern.sim.weather.startedAt;
    const raining = projectionFog(setup, w);
    for (const fc of raining.cases)
      expect([fc.weather, fc.rainStart, fc.rainStop]).toEqual(['rain', [[started, PPM]], []]);
    // the next step is under its minimum duration (10 ticks) and before its stop window (07:40)
    expect(fogStep(setup, raining).cases.every((fc) => fc.weather === 'rain')).toBe(true);
    while (w.lantern.sim.weather.now !== 'dry') w = advance(setup, w, [], ['hero']);
    const stopped = w.lantern.sim.weather.stoppedAt;
    for (const fc of projectionFog(setup, w).cases)
      expect([fc.weather, fc.rainStart, fc.rainStop]).toEqual(['stopped', [], [[stopped, PPM]]]);
  });
});

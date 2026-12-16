// The two kinds of rain (03 §7, Q-1216-6): authored rain by day and window, and hazard rain after a
// dry spell. The per-tick chances, shared by the lantern's weather phase and the fog's weather cases.
import { PPM } from './math';
import { day, inWindow } from './space';
import type { Content, SimState } from './types';

/** The authored rain of the day of tick t, if any. */
export const authoredOn = (c: Content, t: number) =>
  c.world.weather.authored.find((a) => a.day === day(c, t));

/** Inside a window `perMille` a tick, certain at its last tick (the next is outside). */
const windowHazard = (c: Content, u: number, window: [string, string], perMille: number): number => {
  if (!inWindow(c, u, window)) return 0;
  return inWindow(c, u + 1, window) ? perMille * 1000 : PPM;
};

/**
 * The chance (ppm) that rain starts at tick u while it is dry, the last rain having stopped at
 * `lastStop` (null: none has fallen). On a day with authored rain, its start window; on any other day,
 * the hazard once `minDryTicks` have passed since the last stop (or tick 0).
 */
export function rainStartPpm(c: Content, u: number, lastStop: number | null): number {
  const a = authoredOn(c, u);
  if (a) return windowHazard(c, u, a.start.window, a.start.perMille);
  const h = c.world.weather.hazard;
  if (!h || u - (lastStop ?? 0) < h.minDryTicks) return 0;
  return h.startPpm;
}

/**
 * The chance (ppm) that the rain that started at `startedAt` stops at tick u: an authored rain (one
 * that started on a day with authored rain) inside its stop window once `minDurationTicks` have
 * passed; a hazard rain at `stopPpm` after its `minDurationTicks`.
 */
export function rainStopPpm(c: Content, u: number, startedAt: number): number {
  const a = authoredOn(c, startedAt);
  if (a) {
    if (u - startedAt < a.stop.minDurationTicks) return 0;
    return windowHazard(c, u, a.stop.window, a.stop.perMille);
  }
  const h = c.world.weather.hazard;
  if (!h || u - startedAt < h.minDurationTicks) return 0;
  return h.stopPpm;
}

/**
 * The weather's change at tick t (03 §7), if any: `roll(ppm, key)` says whether a chance of `ppm`
 * comes up (the step's branch point `weather:rain` or `weather:stop`); certain and zero chances are
 * never rolled.
 */
export function nextWeather(
  c: Content,
  w: SimState['weather'],
  t: number,
  roll: (ppm: number, key: string) => boolean,
): 'rain' | 'dry' | null {
  const chance = (ppm: number, key: string) => ppm >= PPM || (ppm > 0 && roll(ppm, key));
  if (w.now === 'dry') return chance(rainStartPpm(c, t, w.stoppedAt), 'weather:rain') ? 'rain' : null;
  return chance(rainStopPpm(c, t, w.startedAt ?? 0), 'weather:stop') ? 'dry' : null;
}

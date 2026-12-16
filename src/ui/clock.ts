// The clock time of a tick as HH:MM (03 §2), for display.
import type { Content } from '../content/schemas/content';

/** The day of a tick, from 1: a day runs from `startClock` to the next (03 §2). */
export const dayOf = (c: Content, tick: number): number =>
  1 + Math.trunc((tick * c.world.tickMinutes) / (24 * 60));

/** The day marks of the bar up to `edge` (06 §3): the first tick of each day after the first. */
export function dayMarks(c: Content, edge: number): { t: number; n: number }[] {
  const out: { t: number; n: number }[] = [];
  const perDay = (24 * 60) / c.world.tickMinutes;
  for (let t = perDay; t <= edge; t += perDay) out.push({ t, n: dayOf(c, t) });
  return out;
}

export function clockText(c: Content, tick: number): string {
  const [h, m] = c.world.startClock.split(':').map(Number);
  const minutes = ((h ?? 0) * 60 + (m ?? 0) + tick * c.world.tickMinutes) % (24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

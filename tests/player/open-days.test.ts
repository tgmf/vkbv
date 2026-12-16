// Open days (Q-1216-6, M8.4.1 acceptance 2): seed 1 untouched plays past 05:40 of day 3 in live
// playback, through the worker's own code. No end; the clock conditions hold again on day 2 (Marti
// sleeps at night and wakes); the bar's day marks.
import { expect, it } from 'vitest';
import { CHAPTER1_FILES, PINSETS_FILE, TUNING_FILE } from '../../src/content/chapter1';
import { clockText, dayMarks, dayOf } from '../../src/ui/clock';
import { driver } from '../helpers/playthrough';
import { VETTED_1 } from './playthrough';

it('seed 1 untouched plays past 05:40 of day 3: no end, Marti sleeps and wakes each day', () => {
  const d = driver({ chapter: CHAPTER1_FILES, tuning: TUNING_FILE, pinsets: PINSETS_FILE });
  d.start(1, VETTED_1);
  const perDay = (24 * 60) / d.c.world.tickMinutes;
  const last = 2 * perDay + 10; // 05:50 on day 3
  d.playTo(last);
  expect([d.player.playhead, d.view.edge]).toEqual([last, last]);
  expect(d.view.end).toEqual({ kind: 'limit', tick: last });
  expect(d.player.frontier.played).toBe(last);
  expect([clockText(d.c, last), dayOf(d.c, last)]).toEqual(['05:50', 3]);
  expect(d.player.watched).toHaveLength(last);

  // Marti's activity by watched tick; a night is 23:00-05:00 and a day 09:00-18:00 of each day
  const activity = (t: number) => d.player.watched[t]?.summary.self.activity;
  const span = (day: number, from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => activity((day - 1) * perDay + from + i));
  const sleeps = (xs: (string | undefined)[]) => xs.filter((a) => a === 'sleep').length;
  const at = (minutesAfter0540: number) => minutesAfter0540 / d.c.world.tickMinutes;
  for (const day of [1, 2]) {
    const night = span(day, at(1040), at(1400)); // 23:00 to 05:00
    const daytime = span(day, at(200), at(740)); // 09:00 to 18:00
    expect(sleeps(night)).toBeGreaterThan(night.length / 2);
    expect(sleeps(daytime)).toBeLessThan(daytime.length / 2);
  }

  // the bar's marks: day 2 at 05:40 the next morning, day 3 a day later
  expect(dayMarks(d.c, d.view.edge)).toEqual([
    { t: perDay, n: 2 },
    { t: 2 * perDay, n: 3 },
  ]);
}, 600_000);

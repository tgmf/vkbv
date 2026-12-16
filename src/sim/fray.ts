// Fray causes (03 §16.1; Tagir, 2026-12-16): where a frayed timeline came closest to each requirement it
// missed, and what the player did just before. Derived from the frames only; never saved.
import { requirementItems } from './frames';
import { PPM } from './math';
import type { Content, Frame, FrayCause, Pin, WatchedFact } from './types';

/**
 * The causes of a fray at `fray`: each requirement item that does not hold there (below 1 000 000), in
 * the tree's order; at most `fray.causeMarks` of them with a tick, every one that never came close.
 */
export function frayCauses(
  c: Content,
  frames: readonly Frame[],
  pins: readonly Pin[],
  watched: readonly WatchedFact[],
  fray: number,
): FrayCause[] {
  const { causeMarks, causeWindowTicks } = c.tuning.fray;
  const last = Math.min(fray, frames.length - 1);
  const out: FrayCause[] = [];
  let marks = 0;
  requirementItems(c).forEach((_, item) => {
    if ((frames[last]?.requirements[item] ?? 0) >= PPM) return;
    let best = 0;
    let tick: number | null = null;
    for (let t = 0; t <= last; t++) {
      const p = frames[t]?.requirements[item] ?? 0;
      if (p > 0 && p >= best) {
        best = p;
        tick = t;
      }
    }
    if (tick === null) {
      out.push({ item, tick, pins: [], watched: [] });
      return;
    }
    if (marks >= causeMarks) return;
    marks += 1;
    const near = (x: number) => tick !== null && x <= tick && x >= tick - causeWindowTicks;
    out.push({
      item,
      tick,
      pins: pins.filter((p) => near(p.tick)).map((p) => ({ id: p.id, tick: p.tick })),
      watched: watched.filter((f) => near(f.tick)).map((f) => ({ tick: f.tick, cat: f.cat })),
    });
  });
  return out;
}

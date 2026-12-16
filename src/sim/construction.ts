// The construction check (04 §2; Tagir, 2026-12-16): a guaranteed solution solves the chapter on every
// seed, using only what every player is certain to have. Per seed: the static rules its pins break, and
// its whole-day run (03 §13.1) with them: whether the lantern reaches the anchor, else the first
// requirement item it did not hold.
import { fogSetup } from './fog';
import { requirementChances } from './frames';
import { PPM } from './math';
import { followedCats } from './readers';
import { wholeDayRun } from './recompute';
import type { Content, Pin } from './types';

export interface ConstructionRun {
  seed: number;
  reached: boolean;
  /** The first requirement item (its index, in the tree's order) the lantern did not hold at the end. */
  stoppedAt: number | null;
  /** The static rules of 04 §2 the pins break on this seed, one line each. */
  broken: string[];
}

/** One seed: the solution's whole-day run, and the static rules read against it. */
export function constructionRun(c: Content, pins: readonly Pin[], seed: number): ConstructionRun {
  const followed = followedCats(c);
  let rainAt: number | null = null;
  const voicedAt: Record<string, number> = {}; // hook → first tick a followed protagonist voiced it
  const end = wholeDayRun(fogSetup(c, seed), pins, (w) => {
    const t = w.lantern.sim.tick;
    if (rainAt === null && w.lantern.sim.weather.now === 'rain') rainAt = t;
    for (const e of w.tickEvents)
      if (e.type === 'voice' && followed.includes(e.cat)) voicedAt[e.hook] ??= e.tick;
  });
  const sim = end.lantern.sim;
  const reached = sim.anchor.reachedAt !== null;
  const held = requirementChances(c, sim, end.fog);
  const stopped = held.findIndex((p) => p < PPM);
  return {
    seed,
    reached,
    stoppedAt: reached || stopped < 0 ? null : stopped,
    broken: staticRules(c, pins, rainAt, voicedAt),
  };
}

/**
 * The static rules (04 §2): cards certain by the pin's tick (a source in a region revealed at start, or
 * a card a followed protagonist's hook gives, voiced before the pin's tick), no special, no power before
 * the rain, and the powers at or after the rain within the charge floor.
 */
export function staticRules(
  c: Content,
  pins: readonly Pin[],
  rainAt: number | null,
  voicedAt: Readonly<Record<string, number>>,
): string[] {
  const out: string[] = [];
  const startRegions = c.regions.filter((r) => r.revealedAtStart).map((r) => r.id);
  const hookGives = c.economy.cardsFromExploring.discoverHook;
  let powerCost = 0;
  for (const p of pins) {
    if (p.kind === 'card') {
      if (p.special) out.push(`${p.id}: ${p.card}'s special`);
      const source = c.card[p.card]?.source;
      const node = source ? c.object[source]?.node : undefined;
      const atStart = node !== undefined && startRegions.includes(c.node[node]?.region ?? '');
      const byHook = Object.entries(hookGives).some(
        ([h, card]) => card === p.card && (voicedAt[h] ?? p.tick) < p.tick,
      );
      if (!atStart && !byHook) out.push(`${p.id}: ${p.card} not certain by tick ${p.tick}`);
    } else if (rainAt === null || p.tick < rainAt) {
      out.push(`${p.id}: ${p.power} before the rain (${rainAt ?? 'no rain'})`);
    } else powerCost += c.power[p.power]?.cost ?? 0;
  }
  const floor = c.economy.charge.floorAtRainStart;
  if (powerCost > floor) out.push(`powers after the rain cost ${powerCost} > floor ${floor}`);
  return out;
}

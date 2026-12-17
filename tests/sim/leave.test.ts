// `leave` (03 §9.3): a cat leaves for good. It is in no frame, cannot be targeted, pins on it fizzle
// `gone`, and in the fog its `gone` mass is absorbing (03 §18).
import { describe, expect, it } from 'vitest';
import { readChapterDir } from '../../src/cli/files';
import { loadChapter } from '../../src/content/load';
import { runEffects } from '../../src/sim/effects';
import { fogSetup, fogStates, type Fog, type FogSetup } from '../../src/sim/fog';
import { frameOf } from '../../src/sim/frames';
import { runHistory } from '../../src/sim/history';
import { advance, initialWave, type Wave } from '../../src/sim/lantern';
import { PPM } from '../../src/sim/math';
import { pinsPhase } from '../../src/sim/pins';
import type { Content } from '../../src/sim/types';
import { cardPin, cat, ch1, makeCtx, place, TINY_DIR, tiny, tuning } from './helpers';

/** The tiny world with a storylet in which pal may choose, every tick from 06:05, to leave. */
function leaving(): Content {
  const files = structuredClone(readChapterDir(TINY_DIR)) as unknown as {
    storylets: { storylets: unknown[] };
  };
  files.storylets.storylets.push({
    id: 'farewell',
    required: false,
    once: true,
    roles: { who: { cat: 'pal' } },
    trigger: { clock: ['06:05', '23:59'] },
    start: 'here',
    states: {
      here: {
        stayScore: 0,
        exits: [{ to: 'away', kind: 'choice', actor: '@who', score: { base: 0 } }],
      },
      away: { onEnter: [{ leave: '@who' }], exits: [] },
    },
  });
  return loadChapter(files as unknown as Parameters<typeof loadChapter>[0], tuning);
}

const goneMass = (setup: FogSetup, fog: Fog, id: string) =>
  fogStates(setup, fog, id).reduce((a, x) => a + (x.cat.gone ? x.p : 0), 0);

describe('leave (03 §9.3)', () => {
  it('clears the route, activity, interrupt and mods, and marks the cat gone', () => {
    const ctx = makeCtx(tiny, { t: 10 });
    place(ctx, 'pal', 'street.b');
    runEffects(ctx, [{ interrupt: ['pal', 'stretch', 5] }, { goTo: ['pal', 'street.d'] }], {});
    runEffects(ctx, [{ gauge: 'pal.itch', add: 100, holdTicks: 4 }], {});
    runEffects(ctx, [{ leave: 'pal' }], {});
    expect(cat(ctx, 'pal')).toMatchObject({
      gone: true,
      activity: 'none',
      route: [],
      interrupt: null,
      forcedLeft: 0,
      mods: [],
    });
  });

  it('a pin on a cat that has left fizzles `gone` and stays pending', () => {
    const ctx = makeCtx(tiny, { t: 10, pins: [cardPin('poke', { cat: 'pal' }, 10)] });
    cat(ctx, 'pal').gone = true;
    pinsPhase(ctx);
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: 'fizzle', reason: 'gone' }));
    expect(Object.values(ctx.s.pins)).toEqual(['pending']);
  });

  it('Chapter 1: after the boat sails Rokko is gone, does nothing, and a pin on him fizzles', () => {
    const pin = cardPin('sudden_flea', { cat: 'rokko' }, 1200);
    const h = runHistory(ch1, 1, 0, [pin]);
    const sailed = h.events.findIndex((es) =>
      es.some((e) => e.type === 'storylet' && e.id === 'rokko_morning' && e.state === 'sails'),
    );
    expect(sailed).toBeGreaterThan(0);
    for (const s of h.states.slice(sailed + 1)) expect(s.cats['rokko']?.gone).toBe(true);
    const after = h.events.slice(sailed + 1).flat();
    expect(
      after.filter((e) => JSON.stringify(e).includes('"rokko"') && e.type !== 'fizzle'),
    ).toEqual([]);
    expect(after).toContainEqual(
      expect.objectContaining({ type: 'fizzle', pin: pin.id, reason: 'gone' }),
    );
    expect(h.states.at(-1)?.pins[pin.id]).toBe('pending');
  });

  it('in the lantern, a cat that left is in no frame', () => {
    const c = leaving();
    const h = runHistory(c, 1, 0);
    const t = h.states.findIndex((s) => s.cats['pal']?.gone);
    expect(t).toBeGreaterThan(0);
    const setup = fogSetup(c, 1);
    let w: Wave = initialWave(setup, ['hero'], ['hero', 'pal', 'bystander']);
    // the lantern's own run: frames show pal until it leaves, then never again
    let seen = false;
    for (let i = 0; i < 400 && w.lantern.sim.tick < c.tuning.runs.horizonTicks; i++) {
      const next = advance(setup, w, [], ['hero']);
      const f = frameOf(setup, w, next);
      const pal = w.lantern.live.includes('pal') ? w.lantern.sim.cats['pal'] : undefined;
      if (pal?.gone) {
        expect(f.cats['pal']).toBeUndefined();
        seen = true;
      }
      w = next;
    }
    expect(seen).toBe(true);
  });

  it('in the fog, the gone mass never decreases and shows in no ghost', () => {
    const c = leaving();
    const setup = fogSetup(c, 1);
    let w: Wave = initialWave(setup, ['hero']);
    let last = 0;
    // pokes on pal now and then: a pin moves no gone mass
    const pins = [30, 60, 90].map((t) => cardPin('poke', { cat: 'pal' }, t));
    for (let i = 0; i < 300; i++) {
      const next = advance(setup, w, pins, ['hero']);
      if (!next.lantern.live.includes('pal')) {
        const g = goneMass(setup, next.fog, 'pal');
        expect(g).toBeGreaterThanOrEqual(last);
        last = g;
        const ghosts = frameOf(setup, next, null).cats['pal'] ?? [];
        expect(ghosts.reduce((a, x) => a + x.p, 0)).toBe(PPM - g);
      }
      w = next;
    }
    expect(last).toBeGreaterThan(0);
  });
});

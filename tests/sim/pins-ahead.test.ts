// Pins ahead of the edge (03 §17, §18; 04 §4; Tagir, 2026-12-16). A pin whose tick is after the tick
// where a re-run stops stays in the log as it is and is reported as `ahead`; live playback that reaches
// its tick applies it (it fires, or fizzles) exactly as a re-run through that tick does. The tiny world,
// seed 1: the glow at 0 makes progress reach 50 at tick 6, so `pastTicks` puts the edge.
import { describe, expect, it } from 'vitest';
import { fogSetup } from '../../src/sim/fog';
import { hashState } from '../../src/sim/hash';
import { extendEdge, rerunAll, type Timeline } from '../../src/sim/recompute';
import type { Pin, PinId } from '../../src/sim/types';
import { tiny } from './helpers';

const glow: Pin = { id: 'g', seq: 1, tick: 0, kind: 'power', power: 'glow', place: 'home.room' };
const card = (id: PinId, seq: number, tick: number, c: string, cat: string): Pin => ({
  id,
  seq,
  tick,
  kind: 'card',
  card: c,
  target: { cat },
  special: false,
});
// a poke on the hero (the followed cat) and a nap on pal, wherever pal is then
const pins = [glow, card('p1', 2, 24, 'poke', 'hero'), card('p2', 3, 26, 'nap_now', 'pal')];
const frontier = (pastTicks: number) => ({
  story: 50,
  pastTicks,
  storylets: fogSetup(tiny, 1).main,
  played: pastTicks,
});

describe('pins ahead of the edge (03 §17)', () => {
  it('stay in the log; playback through their ticks gives the states a re-run through them gives', () => {
    const setup = fogSetup(tiny, 1);
    const stopped = rerunAll(setup, null, { pins, watched: [], frontier: frontier(14) });
    expect(stopped.result.edge).toBe(20);
    expect(stopped.pins).toEqual(pins);
    expect(stopped.result.ahead).toEqual(['p1', 'p2']);

    // live playback at the edge, one tick at a time, to 30
    let tl: Timeline = stopped;
    while (tl.result.edge < 30) {
      const next = extendEdge(setup, tl);
      if (!next) throw new Error(`the timeline ended at ${tl.result.edge}`);
      tl = next;
      expect(tl.result.ahead).toEqual(pins.filter((p) => p.tick > tl.result.edge).map((p) => p.id));
    }
    // a re-run of the same log that stops at 30
    const through = rerunAll(fogSetup(tiny, 1), null, { pins, watched: [], frontier: frontier(24) });
    expect(through.result.edge).toBe(30);
    expect(hashState(tl.edgeWave.lantern.sim)).toBe(hashState(through.edgeWave.lantern.sim));
    expect(tl.result.frames.map((f) => hashState(f))).toEqual(
      through.result.frames.map((f) => hashState(f)),
    );
    expect(tl.events).toEqual(through.events);
    // the poke did fire, at its tick
    expect(tl.events[24]?.some((e) => e.type === 'pinFired' && e.pin === 'p1')).toBe(true);
    expect(tl.edgeWave.lantern.sim.pins['p2']).toBe(through.edgeWave.lantern.sim.pins['p2']);
  });
});

// Afterglow (04 §3.2, §7, §10): a withdrawn or moved power burns part of its cost into afterglow, and only
// playback returns it into charge, a little per tick, never above the cap.
import { describe, expect, it } from 'vitest';
import {
  movePin,
  playbackTick,
  setPlayhead,
  usePower,
  withdraw,
  type ActionResult,
} from '../../src/player/actions';
import type { PlayerState } from '../../src/player/state';
import { mulPm } from '../../src/sim/math';
import { rand } from '../../src/sim/rng';
import { tiny } from '../sim/helpers';
import { game, viewOf } from './helpers';

const view = viewOf(tiny);
const { afterglowReturnPerMille, afterglowPerTick } = tiny.tuning.charge;
const cap = tiny.economy.charge.cap;
const burned = (power: string) => mulPm(tiny.power[power]?.cost ?? 0, afterglowReturnPerMille);
const POWERS = ['glow', 'gaze'];

describe('afterglow (04 §10)', () => {
  it('withdraw and move burn part of the cost into afterglow; neither raises charge', () => {
    const placed = usePower({ ...game(tiny), charge: 30 }, view, tiny, {
      power: 'glow',
      place: 'home.room',
    }).player;
    const pin = placed.pins[0]?.id ?? '';
    const out = withdraw(placed, view, tiny, { pin }).player;
    expect([out.charge, out.afterglow]).toEqual([placed.charge, burned('glow')]);
    const moved = movePin(placed, view, tiny, { pin, tick: 3 }).player;
    expect([moved.charge, moved.afterglow]).toEqual([placed.charge - 10, burned('glow')]);
    expect(burned('glow')).toBeLessThan(10);
  });

  it('playback returns afterglowPerTick at most, never more than there is, never above the cap', () => {
    const p = { ...game(tiny), charge: 50, afterglow: 2 * afterglowPerTick + 1 };
    const t1 = playbackTick(p, tiny);
    expect([t1.charge, t1.afterglow]).toEqual([50 + afterglowPerTick, afterglowPerTick + 1]);
    const t3 = playbackTick(playbackTick(t1, tiny), tiny);
    expect([t3.charge, t3.afterglow]).toEqual([50 + 2 * afterglowPerTick + 1, 0]);
    expect(playbackTick(t3, tiny)).toBe(t3);
    const full = { ...p, charge: cap };
    expect(playbackTick(full, tiny)).toBe(full);
    const near = playbackTick({ ...p, charge: cap - 1 }, tiny);
    expect([near.charge, near.afterglow]).toEqual([cap, p.afterglow - 1]);
  });

  it('place and withdraw in a loop never ends with more charge than it started with', () => {
    for (const power of POWERS) {
      const start = { ...game(tiny), charge: 40 };
      let p = start;
      for (let i = 0; i < 30; i += 1) {
        p = usePower(p, view, tiny, { power, place: 'home.room' }).player;
        const pin = p.pins[0]?.id ?? '';
        p = withdraw(p, view, tiny, { pin }).player;
        for (let k = 0; k < 3; k += 1) p = playbackTick(p, tiny);
        expect(p.charge).toBeLessThanOrEqual(start.charge);
      }
      for (let k = 0; k < 1000; k += 1) p = playbackTick(p, tiny);
      expect(p.charge).toBeLessThanOrEqual(start.charge);
    }
  });

  it('over any sequence of actions, charge returned ≤ the sum burned; scrubbing returns nothing', () => {
    const edge = Math.min(view.edge, 30);
    let everBurned = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      let p: PlayerState = { ...game(tiny), charge: 20 + rand(seed, 'ag', 0, 'charge', 80) };
      let burnedSum = 0;
      let returned = 0;
      for (let step = 1; step <= 120; step += 1) {
        const r = (purpose: string, n: number) => rand(seed, 'ag', step, purpose, n);
        const pick = () => p.pins[r('pin', Math.max(1, p.pins.length))];
        const before = p;
        let res: ActionResult;
        switch (r('act', 5)) {
          case 0: {
            const power = POWERS[r('power', 2)] ?? 'glow';
            res = usePower(p, view, tiny, { power, place: 'home.room' });
            break;
          }
          case 1: {
            const x = pick();
            res = withdraw(p, view, tiny, { pin: x?.id ?? 'none' });
            if (!res.error && x?.kind === 'power') burnedSum += burned(x.power);
            expect(res.player.charge).toBe(before.charge);
            break;
          }
          case 2: {
            const x = pick();
            res = movePin(p, view, tiny, { pin: x?.id ?? 'none', tick: r('tick', edge + 1) });
            if (!res.error && x?.kind === 'power') burnedSum += burned(x.power);
            expect(res.player.charge).toBeLessThanOrEqual(before.charge);
            break;
          }
          case 3: {
            // scrubbing: the playhead moves, charge and afterglow do not
            res = setPlayhead(p, view, tiny, { tick: r('tick', edge + 1) });
            expect([res.player.charge, res.player.afterglow]).toEqual([p.charge, p.afterglow]);
            break;
          }
          default: {
            res = { player: playbackTick(p, tiny) };
            returned += res.player.charge - before.charge;
          }
        }
        p = res.player;
        expect(p.charge).toBeGreaterThanOrEqual(0);
        expect(p.charge).toBeLessThanOrEqual(cap);
        expect(p.afterglow).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(p.afterglow)).toBe(true);
        expect(returned).toBeLessThanOrEqual(burnedSum);
        expect(returned + p.afterglow).toBe(burnedSum);
      }
      everBurned += returned;
    }
    expect(everBurned).toBeGreaterThan(0);
  });
});

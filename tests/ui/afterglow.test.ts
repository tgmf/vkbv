// The controller returns afterglow only on ticks played (04 §7): scrubbing and re-runs return nothing.
import { describe, expect, it } from 'vitest';
import { withdraw } from '../../src/player/actions';
import { day, playToEdge, settle } from './helpers';

describe('afterglow in the controller (04 §7)', () => {
  it('a withdrawn power burns into afterglow; scrubbing returns none of it, playback does', async () => {
    const { game } = await day(10, 50);
    game.act((p, v, c) => withdraw(p, v, c, { pin: 'pin1' }));
    await settle();
    if (game.ui.pending?.phase === 'alert') game.confirm();
    await settle();
    expect(game.ui.pending).toBeNull();
    const { player, view } = game.now();
    const after = { charge: player.charge, afterglow: player.afterglow };
    expect(after.charge).toBe(50);
    expect(after.afterglow).toBeGreaterThan(0);
    expect(view.edge).toBeGreaterThan(after.afterglow);
    game.scrubTo(view.edge);
    game.scrubTo(0);
    await settle();
    expect(game.now().player).toMatchObject(after);
    await playToEdge(game);
    expect(game.now().player).toMatchObject({ charge: 50 + after.afterglow, afterglow: 0 });
  }, 60_000);
});

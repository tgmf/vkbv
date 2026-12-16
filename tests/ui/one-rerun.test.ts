// One edit, one re-run (04 §4, §10; 07 §1): the controller (src/ui/game.ts) with a fake bridge, the
// worker's own code (`createHost`) called in place, on the tiny world. Each player action that edits
// sends exactly one `recompute`; committing sends none, and nothing a reply carries starts another.
import { describe, expect, it } from 'vitest';
import type { Request } from '../../src/bridge/protocol';
import { movePin, playCard, usePower, withdraw } from '../../src/player/actions';
import type { Game } from '../../src/ui/game';
import { day, playToEdge, settle } from './helpers';

const recomputes = (sent: readonly Request[]) => sent.filter((m) => m.kind === 'recompute').length;

/** Runs one action, answers its break alert if one shows, and counts the requests it sent. */
async function editOf(
  game: Game,
  sent: Request[],
  fn: Parameters<Game['act']>[0],
  answer: 'confirm' | 'cancel' = 'confirm',
): Promise<{ recomputes: number; commits: number; alert: boolean }> {
  const n = sent.length;
  game.act(fn);
  await settle();
  const alert = game.ui.pending?.phase === 'alert';
  if (alert) {
    if (answer === 'confirm') game.confirm();
    else game.cancel();
    await settle();
  }
  expect(game.ui.pending).toBeNull();
  const after = sent.slice(n);
  return {
    recomputes: recomputes(after),
    commits: after.filter((m) => m.kind === 'commit').length,
    alert,
  };
}

describe('one edit, one re-run (04 §4)', () => {
  it('playing, withdrawing and moving a card, and placing a power: one recompute each', async () => {
    const { game, sent } = await day(10);
    game.scrubTo(5);
    const played = await editOf(game, sent, (p, v, c) =>
      playCard(p, v, c, { card: 'poke', target: { cat: 'hero' } }),
    );
    expect(played).toEqual({ recomputes: 1, commits: 1, alert: false });
    const card = game.now().player.pins.find((x) => x.kind === 'card');
    if (!card) throw new Error('no card pin');
    const moved = await editOf(game, sent, (p, v, c) =>
      movePin(p, v, c, { pin: card.id, tick: 3 }),
    );
    expect(moved.recomputes).toBe(1);
    const gone = await editOf(game, sent, (p, v, c) => withdraw(p, v, c, { pin: card.id }));
    expect(gone.recomputes).toBe(1);
    const power = await editOf(game, sent, (p, v, c) =>
      usePower(p, v, c, { power: 'gaze', place: 'home.room' }),
    );
    expect(power.recomputes).toBe(1);
  }, 60_000);

  it('an edit whose new edge is earlier, with a pin past it: one recompute, none on commit', async () => {
    const { game, sent } = await day(10);
    const edge = game.now().view.edge;
    game.scrubTo(edge);
    await editOf(game, sent, (p, v, c) =>
      playCard(p, v, c, { card: 'poke', target: { cat: 'hero' } }),
    );
    // glow earlier: progress reaches 50 sooner, so the edge comes before the card's pin
    const r = await editOf(game, sent, (p, v, c) => movePin(p, v, c, { pin: 'pin1', tick: 0 }));
    expect(game.now().view.edge).toBeLessThan(edge);
    expect(r).toEqual({ recomputes: 1, commits: 1, alert: false });
  }, 60_000);

  it('an edit with a break alert, cancelled and then confirmed: one recompute each', async () => {
    const { game, sent } = await day(10);
    await playToEdge(game);
    expect(game.now().player.watched.length).toBeGreaterThan(0);
    const cancelled = await editOf(
      game,
      sent,
      (p, v, c) => withdraw(p, v, c, { pin: 'pin1' }),
      'cancel',
    );
    expect(cancelled).toEqual({ recomputes: 1, commits: 0, alert: true });
    const confirmed = await editOf(game, sent, (p, v, c) => withdraw(p, v, c, { pin: 'pin1' }));
    expect(confirmed).toEqual({ recomputes: 1, commits: 1, alert: true });
  }, 60_000);
});

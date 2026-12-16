// Shared helpers for the controller's tests (src/ui/game.ts): a fake bridge that calls the worker's own
// code (`createHost`) in place, and a day on the tiny world.
import { expect } from 'vitest';
import { createHost } from '../../src/bridge/host';
import type { Request, SimClient, WorkerToMain } from '../../src/bridge/protocol';
import { readChapterDir } from '../../src/cli/files';
import { TUNING_FILE } from '../../src/content/chapter1';
import { newGame, type PlayerState } from '../../src/player/state';
import { mainStorylets } from '../../src/sim/readers';
import type { Pin } from '../../src/sim/types';
import { createGame, type Game } from '../../src/ui/game';
import { tiny, TINY_DIR } from '../sim/helpers';

/** A bridge that hands each request to the host at once and replies with what it posted. */
export function fakeSim(): { sim: SimClient; sent: Request[] } {
  const sent: Request[] = [];
  const queue: (() => void)[] = [];
  let out: WorkerToMain[] = [];
  const host = createHost(
    { chapter: readChapterDir(TINY_DIR), tuning: TUNING_FILE, pinsets: { sets: {} } },
    { post: (m) => out.push(m), schedule: (fn) => queue.push(fn), now: () => performance.now() },
  );
  let id = 0;
  host.receive({ kind: 'init', reqId: ++id });
  const sim: SimClient = {
    request(msg, onRerun) {
      sent.push(msg);
      const reqId = ++id;
      out = [];
      host.receive({ ...msg, reqId });
      for (let fn = queue.shift(); fn; fn = queue.shift()) fn();
      const replies = out;
      out = [];
      for (const r of replies) if (r.kind === 'rerun') onRerun?.(r);
      const last = replies.filter((r) => r.kind !== 'rerun').pop();
      return Promise.resolve(last ?? { kind: 'error', reqId, message: 'no reply' });
    },
    dispose: () => undefined,
  };
  return { sim, sent };
}

/** Lets every reply and timer the controller is waiting on run. */
export const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};

const glow = (tick: number): Pin => ({
  id: 'pin1',
  seq: 1,
  tick,
  kind: 'power',
  power: 'glow',
  place: 'home.room',
});

/** A day on the tiny world with glow at `glowAt`: the edge 7 ticks after progress reaches 50. */
export async function day(glowAt: number, charge = 100): Promise<{ game: Game; sent: Request[] }> {
  const { sim, sent } = fakeSim();
  const game = createGame(tiny, sim);
  const p: PlayerState = {
    ...newGame(tiny, 1, 1),
    pins: [glow(glowAt)],
    nextSeq: 2,
    charge,
    revealed: tiny.nodes.map((n) => n.id).sort(),
    cards: { ...newGame(tiny, 1, 1).cards, poke: { zone: 'hand' }, shift: { zone: 'hand' } },
    // played to tick 120 once (a save after scrolling back): the furthest tick played never stops
    // these re-runs before reach + pastTicks
    frontier: { story: 50, pastTicks: 7, storylets: mainStorylets(tiny), played: 120 },
  };
  game.resume(p);
  await settle();
  expect(game.ui.phase).toBe('play');
  return { game, sent };
}

/** Plays (watches) the day from the playhead to the edge, one tick at a time. */
export async function playToEdge(game: Game): Promise<void> {
  for (let i = 0; i < 200 && game.now().player.playhead < game.now().view.edge; i++) {
    game.stepForward();
    game.frame(16, 16 * i);
    await settle();
  }
}

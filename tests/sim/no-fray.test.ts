// No fray, no end of the day (Q-1216-6, M8.4.1 acceptance 1): nothing in src/ computes a fray, a dead
// history or `fraysIf`; content carrying them is refused; a single history ends `anchor` or `horizon`,
// a re-run `anchor` or `limit`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAPTER1_FILES } from '../../src/content/chapter1';
import { loadChapter } from '../../src/content/load';
import { fogSetup } from '../../src/sim/fog';
import { runHistory } from '../../src/sim/history';
import { rerunAll } from '../../src/sim/recompute';
import { powerPin, tiny, tuning } from './helpers';

const SRC = join(import.meta.dirname, '..', '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );

describe('no fray (Q-1216-6)', () => {
  it('no source file names a fray, a dead history or fraysIf', () => {
    const banned = /fraysIf|deadAt|frayBelowPpm|aliveChance|lanternFray|frayCauses|fray_seen|'fray'|'dead'|ui\.fray\./;
    const hits = files(SRC)
      .filter((f) => /\.(ts|tsx|json|css)$/.test(f))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('content with fraysIf or world.ticks is refused', () => {
    const add = (file: unknown, extra: object) => ({ ...(file as object), ...extra });
    const anchor = add(CHAPTER1_FILES.anchor, { fraysIf: { fact: 'boatLeft' } });
    expect(() => loadChapter({ ...CHAPTER1_FILES, anchor }, tuning)).toThrow();
    const world = add(CHAPTER1_FILES.world, { ticks: 1140 });
    expect(() => loadChapter({ ...CHAPTER1_FILES, world }, tuning)).toThrow();
  });

  it('a single history ends anchor or horizon; a re-run anchor or limit', () => {
    const glow = powerPin('glow', 'home.room', 0);
    for (const seed of [1, 2, 3]) {
      expect(['anchor', 'horizon']).toContain(runHistory(tiny, seed, 0, [glow]).end.kind);
      const r = rerunAll(fogSetup(tiny, seed), null, {
        pins: [glow],
        watched: [],
        frontier: { story: 1000, pastTicks: 0, storylets: [], played: 300 },
      });
      expect(['anchor', 'limit']).toContain(r.result.end.kind);
    }
  });
});

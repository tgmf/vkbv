// `npm run construction` (04 §2, 05 §5.2; Tagir, 2026-12-16): each guaranteed solution of
// `tuning.construction.guaranteed`, its static rules, then its whole-day run on seeds 1 to
// `construction.seeds` (`--quick`: `construction.quickSeeds`) at the game's own fog knobs, over J child
// processes (default: the CPU count). A report only: it exits 0 whatever it finds (M8.4).
//   npm run construction -- [--quick] [--jobs J]
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { answerPart, inChildren } from '../src/cli/parallel';
import { CHAPTER1_FILES, PINSETS_FILE, TUNING_FILE } from '../src/content/chapter1';
import { loadChapter, loadTuning, parsePinSets } from '../src/content/load';
import { constructionRun, type ConstructionRun } from '../src/sim/construction';
import { requirementItems } from '../src/sim/frames';

const { values } = parseArgs({
  options: {
    quick: { type: 'boolean', default: false },
    jobs: { type: 'string' },
    part: { type: 'string' }, // internal: the child's items, "solution:seed,…"
  },
});
const c = loadChapter(CHAPTER1_FILES, loadTuning(TUNING_FILE));
const sets = parsePinSets(PINSETS_FILE, c);
const { guaranteed, seeds, quickSeeds, minReachPerMille } = c.tuning.construction;

type Item = ConstructionRun & { solution: string };

if (values.part !== undefined) {
  answerPart<Item>(values.part, (item) => {
    const [solution = '', seed = '0'] = item.split(':');
    return { solution, ...constructionRun(c, sets[solution] ?? [], Number(seed)) };
  });
} else {
  const n = values.quick ? quickSeeds : seeds;
  const jobs = Math.max(1, Number(values.jobs ?? availableParallelism()));
  const t0 = performance.now();
  const items = guaranteed.flatMap((s) => Array.from({ length: n }, (_, i) => `${s}:${i + 1}`));
  const runs = await inChildren<Item>(import.meta.filename, items, jobs);
  const label = (i: number | null) => (i === null ? '' : JSON.stringify(requirementItems(c)[i]));
  console.log(
    `construction (04 §2): guaranteed ${guaranteed.join(', ')}; whole-day runs, seeds 1-${n}, ` +
      `knobs ${c.tuning.fog.minStatePpm}/${c.tuning.fog.bands}; passes at ${minReachPerMille}‰ reached`,
  );
  for (const name of guaranteed) {
    const mine = runs.filter((r) => r.solution === name).sort((a, b) => a.seed - b.seed);
    const reached = mine.filter((r) => r.reached).length;
    const broken = [...new Set(mine.flatMap((r) => r.broken))].sort();
    const runsPass = reached * 1000 >= minReachPerMille * mine.length;
    const pass = runsPass && broken.length === 0;
    console.log(
      `${name}  ${pass ? 'pass' : 'FAIL'}  reached ${reached}/${mine.length}; static rules: ` +
        `${broken.length === 0 ? 'kept' : 'broken'}`,
    );
    for (const b of broken) {
      const on = mine.filter((r) => r.broken.includes(b)).map((r) => r.seed);
      console.log(`      ${b} (seeds ${on.length === mine.length ? 'all' : on.join(', ')})`);
    }
    const stops: Record<string, number[]> = {};
    for (const r of mine) if (!r.reached) (stops[label(r.stoppedAt)] ??= []).push(r.seed);
    for (const [item, on] of Object.entries(stops))
      console.log(`      stopped at ${item}: seeds ${on.join(', ')}`);
  }
  console.error(
    `${items.length} runs on ${Math.min(jobs, items.length)} processes: ${Math.round((performance.now() - t0) / 1000)} s`,
  );
}

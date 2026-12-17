// The debug tabs (06 §10): from M8.7 tabs of the drawer, after Journal, shown only when debug is on
// (`?debug=1`, the backquote, the debug mode `?dev=1`: no teaser, no saving; docs/questions.md M8-1).
// Tuning, Wave, State, Events, Player, Pin sets, Telemetry, Perf (M8.4). A tab is mounted only while it
// is the visible tab of an open drawer, so nothing polls or computes behind it. Developer-only text, not
// translated (decisions.md M0).
import { createSignal, For, onSettled, Show, untrack } from 'solid-js';
import type { SimClient } from '../../bridge/client';
import type { Pin } from '../../bridge/protocol';
import type { Tuning, TuningRow } from '../../content/schemas/tuning';
import { DEBUG_ACTIONS, type DebugAction } from '../../player/debug';
import { summarizeSession, type SummaryIds, type Telemetry } from '../../telemetry';
import type { Game, PerfAction } from '../game';
import { EventsTab } from './Events';
import { useInspect, StateTab, WaveTab } from './Inspect';
import { TuningTab } from './Tuning';

export interface DebugProps {
  game: Game;
  sim: SimClient;
  pinsets: Record<string, Pin[]>;
  /** The seed the Pin sets tab starts with (the debug mode's `?seed=`, played as typed). */
  seed: number;
  telemetry: Telemetry;
  summaryIds: () => SummaryIds;
  rowsOf: (t: Tuning) => TuningRow[];
  /** The tuning file as shipped, for Reset. */
  defaults: Tuning;
  /** Validates a whole tuning and starts the day again with it; an error message, or null. */
  retune: (raw: unknown) => string | null;
}

export const DEBUG_TABS = [
  'Tuning',
  'Wave',
  'State',
  'Events',
  'Player',
  'Pin sets',
  'Telemetry',
  'Perf',
] as const;
export type DebugTabName = (typeof DEBUG_TABS)[number];

/** A debug tab's button test id, as since M8: `debug-tab-pin-sets`. */
export const debugTabId = (name: DebugTabName): string =>
  `debug-tab-${name.replace(' ', '-').toLowerCase()}`;

/** One debug tab's content. */
export function DebugTab(props: DebugProps & { tab: DebugTabName }) {
  const inspect = useInspect(
    () => props.game,
    () => props.sim,
    () => props.tab === 'State' || props.tab === 'Wave',
  );
  return (
    <div class="debug" data-testid="debug" aria-label="debug panel">
      <Show when={props.tab === 'Tuning'}>
        <TuningTab
          game={props.game}
          rowsOf={props.rowsOf}
          defaults={props.defaults}
          retune={props.retune}
        />
      </Show>
      <Show when={props.tab === 'Wave'}>
        <WaveTab game={props.game} inspect={inspect} />
      </Show>
      <Show when={props.tab === 'State'}>
        <StateTab game={props.game} inspect={inspect} />
      </Show>
      <Show when={props.tab === 'Events'}>
        <EventsTab game={props.game} sim={props.sim} />
      </Show>
      <Show when={props.tab === 'Player'}>
        <PlayerTab game={props.game} retune={props.retune} />
      </Show>
      <Show when={props.tab === 'Pin sets'}>
        <PinSetsTab {...props} />
      </Show>
      <Show when={props.tab === 'Telemetry'}>
        <TelemetryTab telemetry={props.telemetry} summaryIds={props.summaryIds} />
      </Show>
      <Show when={props.tab === 'Perf'}>
        <PerfTab game={props.game} />
      </Show>
    </div>
  );
}

const LABELS: Record<DebugAction, string> = {
  revealAll: 'reveal all',
  unlockCards: 'unlock all cards',
  charge: '+100 charge',
  clearPaid: 'clear paid',
  clearWatched: 'clear watched',
};

/** The raw PlayerState and its buttons; the played-card rule is a tuning knob. */
function PlayerTab(props: { game: Game; retune: DebugProps['retune'] }) {
  const [error, setError] = createSignal<string | null>(null);
  const rule = () => props.game.content.tuning.player.playedCardRule;
  return (
    <div>
      <div class="controls">
        <For each={DEBUG_ACTIONS}>
          {(a) => (
            <button type="button" data-testid={`debug-${a}`} onClick={() => props.game.debug(a)}>
              {LABELS[a]}
            </button>
          )}
        </For>
        <label>
          playedCardRule{' '}
          <select
            data-testid="debug-rule"
            value={rule()}
            onChange={(e) => {
              const t = props.game.content.tuning;
              setError(
                props.retune({
                  ...t,
                  player: { ...t.player, playedCardRule: e.currentTarget.value },
                }),
              );
            }}
          >
            <For each={['pinned', 'spent', 'discard']}>{(r) => <option value={r}>{r}</option>}</For>
          </select>
        </label>
      </div>
      <Show when={error()}>{(e) => <p class="error">{e()}</p>}</Show>
      <pre class="raw" data-testid="debug-player">
        {JSON.stringify(props.game.ui.player, null, 1)}
      </pre>
    </div>
  );
}

/** Load a pin set of 05 §5.1 into the log, on a seed played as typed (the M5 dev page's controls). */
function PinSetsTab(props: DebugProps) {
  const [seed, setSeed] = createSignal(untrack(() => props.seed));
  const [pinset, setPinset] = createSignal('untouched');
  const [reveal, setReveal] = createSignal(true);
  // a written signal reads its old value until Solid flushes, so the new values are passed in
  const load = (s: number, name: string, all: boolean) =>
    props.game.start(s, props.pinsets[name] ?? [], all);
  return (
    <div class="controls">
      <label>
        seed{' '}
        <input
          type="number"
          data-testid="dev-seed"
          value={seed()}
          onChange={(e) => {
            const s = Number(e.currentTarget.value);
            setSeed(s);
            load(s, pinset(), reveal());
          }}
        />
      </label>
      <label>
        pins{' '}
        <select
          data-testid="pinset"
          value={pinset()}
          onChange={(e) => {
            const name = e.currentTarget.value;
            setPinset(name);
            load(seed(), name, reveal());
          }}
        >
          <For each={Object.keys(props.pinsets)}>
            {(name) => <option value={name}>{name}</option>}
          </For>
        </select>
      </label>
      <label title="every place revealed; off: the map is revealed as Marti sees it">
        <input
          type="checkbox"
          data-testid="dev-reveal"
          checked={reveal()}
          onChange={(e) => {
            const all = e.currentTarget.checked;
            setReveal(all);
            load(seed(), pinset(), all);
          }}
        />{' '}
        reveal all
      </label>
      <p class="small">
        Loading starts the day again on this seed (not vetted) with these pins. On the normal page
        it replaces the saved game; the debug mode (?dev=1) saves nothing.
      </p>
    </div>
  );
}

/** The kept event buffer, the playtest numbers, export and clear (07 §6, playtest kit §4). */
function TelemetryTab(props: { telemetry: Telemetry; summaryIds: () => SummaryIds }) {
  const [events, setEvents] = createSignal(untrack(() => props.telemetry.events()));
  const refresh = () => setEvents(props.telemetry.events());
  const summary = () => summarizeSession(events(), props.summaryIds());
  const exportFile = () => {
    refresh();
    const body = JSON.stringify(
      { exported: new Date().toISOString(), summary: summary(), events: events() },
      null,
      1,
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    a.download = `acfw-telemetry-${props.telemetry.session}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div>
      <div class="controls">
        <button type="button" data-testid="telemetry-refresh" onClick={refresh}>
          refresh
        </button>
        <button type="button" data-testid="telemetry-export" onClick={exportFile}>
          export
        </button>
        <button
          type="button"
          data-testid="telemetry-clear"
          onClick={() => {
            props.telemetry.clear();
            refresh();
          }}
        >
          clear
        </button>
      </div>
      <table data-testid="telemetry-summary">
        <tbody>
          <For each={Object.entries(summary())}>
            {([k, v]) => (
              <tr>
                <th scope="row">{k}</th>
                <td class="value">{JSON.stringify(v)}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
      <h3>{events().length} events, newest first</h3>
      <pre class="raw" data-testid="telemetry-events">
        {events()
          .slice(-300)
          .reverse()
          .map(
            (e) =>
              `${e.session.slice(0, 6)} #${e.n} ${e.ms}ms ${e.name} ${JSON.stringify(e.props)}`,
          )
          .join('\n')}
      </pre>
    </div>
  );
}

const EDITS = ['card', 'power', 'withdraw', 'move'];
const PERF_REFRESH_MS = 500;
const ms = (x: number | null) => (x === null ? '–' : x.toFixed(1));
const pct = (xs: readonly number[], q: number) =>
  xs.length === 0 ? null : ([...xs].sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))] ?? null);

/**
 * The Perf tab (06 §10, M8.4): the last 20 actions with the re-runs they sent and what those cost, the
 * last 100 observes, and a warning when an action sent more than one `recompute` or the time per tick
 * grew by more than 1.5× since the first edit. Read from the controller twice a second.
 */
function PerfTab(props: { game: Game }) {
  const [perf, setPerf] = createSignal(
    untrack(() => props.game.perf()),
    { equals: false },
  );
  // M8.6: the backend in use and the GPU's name, as the renderer marks them on the canvas
  const gpu = () => {
    const d = document.querySelector<HTMLCanvasElement>('canvas[data-backend]')?.dataset;
    return d
      ? `${d['backend'] ?? '–'}, ${d['gpu'] ?? 'GPU unknown'}; ${d['drawCalls'] ?? '–'} draw calls, ${d['triangles'] ?? '–'} triangles`
      : '–';
  };
  const [backend, setBackend] = createSignal(untrack(gpu));
  onSettled(() => {
    const id = setInterval(() => {
      setPerf(props.game.perf());
      setBackend(gpu());
    }, PERF_REFRESH_MS);
    return () => clearInterval(id);
  });
  const edits = () => perf().actions.filter((a) => EDITS.includes(a.kind) && a.msPerTick !== null);
  const warnings = () => {
    const out: string[] = [];
    for (const a of perf().actions)
      if (a.requests > 1)
        out.push(`${a.kind} at tick ${a.tick} sent ${a.requests} recompute requests`);
    const e = edits();
    const first = e[0]?.msPerTick ?? null;
    const last = e[e.length - 1]?.msPerTick ?? null;
    if (first !== null && last !== null && first > 0 && last > 1.5 * first)
      out.push(`time per tick grew from ${ms(first)} to ${ms(last)} ms since the first edit`);
    return out;
  };
  const row = (a: PerfAction) => [
    a.kind,
    a.tick,
    a.requests,
    a.ticks ?? '–',
    ms(a.workerMs),
    ms(a.msPerTick),
    ms(a.firstMs),
    a.patches,
    `${ms(a.patchMs)} / ${ms(a.patchMaxMs)}`,
    `${ms(a.copyMs)} / ${ms(a.syncMs)}`,
    `${ms(a.frameMs)} / ${ms(a.renderMs)} / ${ms(a.frameMaxMs)} (${a.frames})`,
  ];
  return (
    <div>
      <For each={warnings()}>
        {(w) => (
          <p class="error" data-testid="perf-warning">
            {w}
          </p>
        )}
      </For>
      <p data-testid="perf-backend">renderer: {backend()}</p>
      <p data-testid="perf-observes">
        observes (last {perf().observes.length}): median {ms(pct(perf().observes, 0.5))} ms, 90th
        percentile {ms(pct(perf().observes, 0.9))} ms
      </p>
      <table data-testid="perf-actions">
        <thead>
          <tr>
            <For
              each={[
                'action',
                'tick',
                'recompute',
                'ticks',
                'worker ms',
                'ms/tick',
                'first ms',
                'patches',
                'patch ms (sum / max)',
                'copy / sync ms',
                'frames ms (sum / render / max)',
              ]}
            >
              {(h) => <th scope="col">{h}</th>}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={[...perf().actions].reverse()}>
            {(a) => (
              <tr data-testid="perf-action" data-perf={JSON.stringify(a)}>
                <For each={row(a)}>{(v) => <td class="value">{v}</td>}</For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

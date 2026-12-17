import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js';
import type { SimClient } from '../bridge/client';
import type { Pin } from '../bridge/protocol';
import type { Scenery } from '../content/schemas/scenery';
import type { Tuning, TuningRow } from '../content/schemas/tuning';
import { setLocale, t, type Locale } from '../i18n/t';
import { handOf } from '../player/targets';
import { BreakAlert } from './BreakAlert';
import { ChargeCard } from './ChargeCard';
import type { SummaryIds, Telemetry } from '../telemetry';
import type { DebugTabName } from './debug/Debug';
import { Drawer, DRAWER_MAX_SHARE, DRAWER_MIN, type DrawerTab } from './Drawer';
import { EndScreen, HintLine, TeaserCard, TelemetryNotice } from './Flow';
import type { Game } from './game';
import { Hand } from './Hand';
import { watchedLines } from './Journal';
import { reducedMotion } from './motion';
import { createSceneHandle } from './scene';
import { Targets } from './Targets';
import { Timeline } from './Timeline';
import { TopBar } from './TopBar';
import { World } from './World';

const [locale, setLocaleSignal] = createSignal<Locale>('en');

/** Reactive t(): re-runs when the locale changes. */
const tr = (key: string, params?: Record<string, string | number>): string => (
  locale(),
  t(key, params)
);

function switchLocale(next: Locale): void {
  setLocale(next);
  setLocaleSignal(next);
  document.documentElement.lang = next;
}
export interface AppProps {
  game: Game;
  sim: SimClient;
  pinsets: Record<string, Pin[]>;
  seed: number;
  /** The scene's dressing (M8.6): presentation only. */
  scenery: Scenery;
  /** The debug mode `?dev=1` (02 §6): the debug panel open, no teaser, no saving, no settings. */
  dev: boolean;
  /** Starts a new day after the settings' confirm step. */
  newGame: () => void;
  // M8: the debug panel and telemetry
  telemetry: Telemetry;
  summaryIds: () => SummaryIds;
  rowsOf: (t: Tuning) => TuningRow[];
  defaults: Tuning;
  retune: (raw: unknown) => string | null;
  /** The build has a remote telemetry sink (07 §6). */
  remote: boolean;
  /** No saved settings were found: a first visit (the telemetry notice shows). */
  firstVisit: boolean;
}

/** The drawer's widths, kept in the browser beside the save, never in it (M8.7 item 3). */
const UI_KEY = 'acfw.ui';
const DEFAULT_WIDTHS = { journal: 320, debug: 480 };
type Widths = typeof DEFAULT_WIDTHS;
const DRAWER_EDGE = 8; // the drawer's margin from the window's edge, and its gap to what is left of it

function loadWidths(): Widths {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(UI_KEY) ?? '{}');
    const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    return {
      journal: num(o['journal'], DEFAULT_WIDTHS.journal),
      debug: num(o['debug'], DEFAULT_WIDTHS.debug),
    };
  } catch {
    return { ...DEFAULT_WIDTHS };
  }
}

/**
 * The layout of 06 §1 (M8.7): the world fills the window; over it the top pills, the drawer on the right,
 * and at the bottom the charge card, the hand, the break alert and the full-width timeline.
 */
export function App(props: AppProps) {
  const c = () => props.game.content;
  const ui = () => props.game.ui;
  const scene = createSceneHandle();
  const debugParam = new URLSearchParams(location.search).get('debug') === '1';
  const [debug, setDebug] = createSignal(untrack(() => props.dev) || debugParam);
  const [follow, setFollow] = createSignal(true);

  // the drawer (M8.7 item 3): closed by default. `?dev=1` opens it on the debug tabs (on Pin sets, as
  // the debug panel did), `?debug=1` on Tuning, a pinned journal on Journal.
  const firstTab = untrack((): DrawerTab =>
    props.dev ? 'Pin sets' : debugParam ? 'Tuning' : 'journal',
  );
  const [drawerOpen, setDrawerOpen] = createSignal(
    untrack(() => props.dev || debugParam || props.game.ui.settings.journalPinned),
  );
  const [tab, setTab] = createSignal<DrawerTab>(firstTab);
  const [lastDebug, setLastDebug] = createSignal<DebugTabName>(
    firstTab === 'journal' ? 'Tuning' : firstTab,
  );
  const [widths, setWidths] = createSignal<Widths>(loadWidths());
  const [viewport, setViewport] = createSignal(innerWidth);
  const maxWidth = () => Math.max(DRAWER_MIN, DRAWER_MAX_SHARE * viewport());
  const group = (): keyof Widths => (tab() === 'journal' ? 'journal' : 'debug');
  const drawerWidth = () => Math.max(DRAWER_MIN, Math.min(maxWidth(), widths()[group()]));
  /** CSS pixels on the right the open drawer takes from the world: the free width ends there. */
  const covered = () => (drawerOpen() ? drawerWidth() + 2 * DRAWER_EDGE : 0);
  const resize = (w: number) => {
    const next = {
      ...widths(),
      [group()]: Math.round(Math.max(DRAWER_MIN, Math.min(maxWidth(), w))),
    };
    setWidths(next);
    if (!props.dev) localStorage.setItem(UI_KEY, JSON.stringify(next));
  };
  const openJournal = () => {
    if (drawerOpen() && tab() === 'journal') return setDrawerOpen(false);
    setTab('journal');
    setDrawerOpen(true);
  };
  const openDebug = () => {
    setDebug(true);
    if (drawerOpen() && tab() !== 'journal') return setDrawerOpen(false);
    setTab(lastDebug());
    setDrawerOpen(true);
  };
  const pickTab = (next: DrawerTab) => {
    setTab(next);
    if (next !== 'journal') setLastDebug(next);
  };

  // the journal button's dot: a new line or hook while the journal is not showing, outside a re-run.
  // During a re-run the lines are not counted (a streamed patch must stay cheap, 07 §4); what the
  // re-run brought is taken as known when it ends, never as new.
  const [unread, setUnread] = createSignal(false);
  let known = { lines: 0, hooks: 0 };
  createEffect(
    () => {
      const quiet = ui().phase === 'play' && ui().pending === null && ui().streamedUpTo === null;
      return {
        lines: quiet ? watchedLines(props.game).length : null,
        hooks: ui().player.journal.hooks.length,
        showing: drawerOpen() && tab() === 'journal',
      };
    },
    (now, before) => {
      if (now.showing) setUnread(false);
      if (now.lines === null) return;
      const grew = now.lines > known.lines || now.hooks > known.hooks;
      known = { lines: now.lines, hooks: now.hooks };
      if (grew && !now.showing && before?.lines !== null) setUnread(true);
    },
  );
  const labels = createMemo(() => {
    const out: Record<string, string> = {};
    for (const n of c().nodes) out[`node:${n.id}`] = tr(n.nameKey);
    for (const def of c().cats) out[`cat:${def.id}`] = tr(def.nameKey);
    return out;
  });
  const followName = () =>
    tr('ui.follow', { name: tr(c().cat[ui().player.followed[0] ?? '']?.nameKey ?? '') });

  // the settings act on the whole page (06 §8): language, text size, reduced motion
  createEffect(
    () => ui().settings,
    (s) => {
      if (s.lang !== locale()) switchLocale(s.lang);
      document.documentElement.style.fontSize = `${s.textSize}%`;
      document.documentElement.dataset['textSize'] = String(s.textSize);
      document.documentElement.dataset['motion'] = reducedMotion(s.reducedMotion)
        ? 'reduce'
        : 'full';
    },
  );

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      )
        return;
      const g = props.game;
      // the drawer (06 §8): ` the debug tabs (turning debug on for the page), N the journal
      if (e.key === '`') {
        openDebug();
        e.preventDefault();
        return;
      }
      if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        openJournal();
        e.preventDefault();
        return;
      }
      // any key skips the teaser (06 §9); nothing else acts before the day starts
      if (ui().phase !== 'play') {
        if (ui().phase === 'teaser') {
          g.skipTeaser();
          e.preventDefault();
        }
        return;
      }
      // 1 to 9 hold the nth card in hand; G holds Gaze (06 §8, docs/questions.md M5-4)
      if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const card = handOf(ui().player, c())[Number(e.key) - 1];
        if (card) g.hold({ card });
        e.preventDefault();
        return;
      }
      // while something is held, Tab moves through its valid targets only (docs/questions.md M6-5)
      if (e.key === 'Tab' && ui().held) {
        const list = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="targets"] [data-valid="true"]'),
        ];
        if (list.length > 0) {
          const i = list.indexOf(document.activeElement as HTMLElement);
          const next = e.shiftKey
            ? (list[(i < 0 ? 0 : i) - 1] ?? list[list.length - 1])
            : (list[i + 1] ?? list[0]);
          next?.focus();
        }
        e.preventDefault();
        return;
      }
      switch (e.key) {
        case 'g':
        case 'G': {
          const gaze = c().powers.find((p) => p.effects.some((x) => x.prim === 'collapse'));
          if (gaze) g.hold({ power: gaze.id });
          break;
        }
        case 'Escape': {
          // a hold, a confirm step, the alert or the inspect panel first; then the drawer
          const u = ui();
          if (u.held || u.confirmStep || u.inspecting || u.pending?.phase === 'alert') g.escape();
          else if (drawerOpen()) setDrawerOpen(false);
          else return;
          break;
        }
        case ' ':
          g.press('play');
          break;
        case 'j':
        case 'J':
          g.press('back');
          break;
        case 'k':
        case 'K':
          g.press('pause');
          break;
        case 'l':
        case 'L':
          g.press('fwd');
          break;
        case 'ArrowLeft':
          g.scrubTo(ui().playhead - 1);
          break;
        case 'ArrowRight':
          g.stepForward();
          break;
        case 'Home':
          g.scrubTo(0);
          break;
        case 'End':
          if (!c().tuning.flags.jumpToEdge) return;
          g.scrubTo(ui().edge);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    // a click anywhere skips the teaser too
    const onPointer = () => {
      if (ui().phase === 'teaser') props.game.skipTeaser();
    };
    // the timeline's and the pills' heights place the drawer between them
    const onResize = () => setViewport(innerWidth);
    const shell = document.querySelector<HTMLElement>('.shell');
    const ro = new ResizeObserver(() => {
      const line = document.querySelector('[data-testid="timeline"]')?.getBoundingClientRect();
      const top = document.querySelector('.pill-right')?.getBoundingClientRect();
      shell?.style.setProperty('--timeline-h', `${Math.round(line?.height ?? 120)}px`);
      shell?.style.setProperty('--top-h', `${Math.round(top?.bottom ?? 48)}px`);
    });
    for (const sel of ['[data-testid="timeline"]', '.pill-right']) {
      const el = document.querySelector(sel);
      if (el) ro.observe(el);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      removeEventListener('resize', onResize);
    };
  });

  return (
    <div
      class="shell"
      data-phase={ui().phase}
      style={{ '--drawer-space': `${covered()}px`, '--drawer-edge': `${DRAWER_EDGE}px` }}
    >
      <main class="world" data-testid="world" aria-label={tr('ui.world')}>
        <World
          game={props.game}
          scene={scene}
          seed={props.seed}
          scenery={props.scenery}
          labels={labels}
          text={tr}
          follow={follow}
          setFollow={setFollow}
          inset={covered}
        />
        <TeaserCard game={props.game} text={tr} />
        <Targets game={props.game} scene={scene} text={tr} />
      </main>
      <TopBar
        game={props.game}
        text={tr}
        dev={props.dev}
        remote={props.remote}
        newGame={props.newGame}
        locale={locale}
        onLocale={(l) => {
          switchLocale(l);
          props.game.setSettings({ lang: l });
        }}
        follow={follow()}
        onFollow={() => setFollow(!follow())}
        followName={followName()}
        journalOpen={drawerOpen() && tab() === 'journal'}
        unread={unread()}
        onJournal={openJournal}
      />
      <Show when={drawerOpen()}>
        <Drawer
          game={props.game}
          text={tr}
          tab={tab()}
          debug={debug()}
          width={drawerWidth()}
          maxWidth={maxWidth()}
          debugProps={{
            game: props.game,
            sim: props.sim,
            pinsets: props.pinsets,
            seed: props.seed,
            telemetry: props.telemetry,
            summaryIds: props.summaryIds,
            rowsOf: props.rowsOf,
            defaults: props.defaults,
            retune: props.retune,
          }}
          onTab={pickTab}
          onClose={() => setDrawerOpen(false)}
          onResize={resize}
        />
      </Show>
      <div class="bottom">
        <div class="hand-row">
          <ChargeCard game={props.game} text={tr} />
          <Hand game={props.game} scene={scene} text={tr} />
          <BreakAlert game={props.game} text={tr} />
        </div>
        <Timeline game={props.game} text={tr} />
      </div>
      <EndScreen game={props.game} text={tr} />
      <HintLine game={props.game} text={tr} inset={covered} />
      <TelemetryNotice game={props.game} text={tr} show={props.remote && props.firstVisit} />
    </div>
  );
}

export function ContentErrorScreen(props: { problems: string[] }) {
  return (
    <div class="content-error" role="alert">
      <h1>{tr('ui.error.title')}</h1>
      <ul>
        <For each={props.problems}>{(p) => <li>{p}</li>}</For>
      </ul>
    </div>
  );
}

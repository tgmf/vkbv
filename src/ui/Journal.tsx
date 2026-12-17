// The journal (06 §1, §6; M8.7): the drawer's first tab. Discovered hooks with the line that revealed
// them, inspected objects, and the line log (newest first, scrolling inside the tab), with drive keys
// highlighted (06 §2).
import { createMemo, For, Show } from 'solid-js';
import { Clip } from './Clip';
import { clockText } from './clock';
import type { Game } from './game';

type Text = (key: string, p?: Record<string, string | number>) => string;

interface LogLine {
  tick: number;
  cat: string | null;
  text: string; // a text key
  shows: string;
}

const LOG_MAX = 40;

/** Every line the followed cat watched, from the watched facts and their frames (06 §2). */
export function watchedLines(game: Game): LogLine[] {
  const ui = game.ui;
  const out: LogLine[] = [];
  const frames = ui.pending?.old.frames ?? ui.view.frames; // while an edit streams, the old ones
  for (const f of ui.player.watched) {
    const frame = frames[f.tick];
    if (!frame) continue;
    const shows = new Set([...f.summary.storylets, ...f.summary.events]);
    for (const l of frame.lines)
      if (shows.has(l.shows)) out.push({ tick: f.tick, cat: l.cat, text: l.text, shows: l.shows });
  }
  return out;
}

/** A line with every drive key word marked (06 §2: drive keys highlighted in voiced lines). */
function Highlighted(props: { line: string; keys: readonly string[] }) {
  const parts = () => {
    const words = props.keys.filter((k) => k.length > 0);
    if (words.length === 0) return [{ text: props.line, key: false }];
    const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${escaped.join('|')})`, 'giu');
    return props.line
      .split(re)
      .filter((s) => s.length > 0)
      .map((s) => ({ text: s, key: words.some((w) => w.toLowerCase() === s.toLowerCase()) }));
  };
  return (
    <For each={parts()}>{(p) => (p.key ? <mark class="drive">{p.text}</mark> : <>{p.text}</>)}</For>
  );
}

export function Journal(props: { game: Game; text: Text }) {
  const lines = createMemo(() => watchedLines(props.game));
  const c = () => props.game.content;
  const ui = () => props.game.ui;
  const driveKeys = () => c().hooks.map((h) => props.text(h.driveKey));
  const log = () => lines().slice(-LOG_MAX).reverse();
  const revealedBy = (hook: string) => lines().find((l) => l.shows === `voice:${hook}`);
  const who = (cat: string | null) =>
    cat === null ? '' : `${props.text(c().cat[cat]?.nameKey ?? '')}: `;

  return (
    <div class="journal-tab">
      <h3>{props.text('ui.panel.hooks')}</h3>
      <ul
        class="journal"
        data-testid="journal-hooks"
        data-pulse={ui().hint === 'notready' ? 'true' : 'false'}
      >
        <For each={ui().player.journal.hooks}>
          {(h) => (
            <li data-hook={h}>
              <strong>
                <Clip text={props.text(c().hook[h]?.nameKey ?? h)} />
              </strong>
              <Show when={revealedBy(h)}>
                {(l) => (
                  <q>
                    <Clip text={props.text(l().text)} lines={2}>
                      <Highlighted line={props.text(l().text)} keys={driveKeys()} />
                    </Clip>
                  </q>
                )}
              </Show>
            </li>
          )}
        </For>
      </ul>
      <h3>{props.text('ui.panel.stories')}</h3>
      <ul class="journal" data-testid="journal-stories">
        <For each={ui().player.journal.stories}>
          {(o) => (
            <li>
              <button
                type="button"
                class="link"
                data-testid={`story-${o}`}
                onClick={() => props.game.inspectObject(o)}
              >
                <Clip text={props.text(c().object[o]?.nameKey ?? o)} />
              </button>
            </li>
          )}
        </For>
      </ul>
      <h3>{props.text('ui.panel.log')}</h3>
      <ol class="log" data-testid="line-log">
        <For each={log()}>
          {(l) => (
            <li>
              <span class="when">{clockText(c(), l.tick)}</span>
              <Clip text={`${who(l.cat)}${props.text(l.text)}`} lines={2}>
                <Show when={l.cat}>
                  <span class="who">{who(l.cat)}</span>
                </Show>
                <Highlighted
                  line={props.text(l.text)}
                  keys={l.shows.startsWith('voice:') ? driveKeys() : []}
                />
              </Clip>
            </li>
          )}
        </For>
      </ol>
    </div>
  );
}

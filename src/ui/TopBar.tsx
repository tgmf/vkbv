// The top pills (06 §1, M8.7 item 2). Left: the town's name and the clock. Right: Follow Marti, the
// journal button (a dot while closed when a new line or hook arrived; it pulses with the `notready`
// hint), the language buttons and Settings, whose panel opens under it. On a narrow window or at the
// largest text size the buttons keep only their icons; each keeps its accessible name.
import { For, Show } from 'solid-js';
import { LOCALES, type Locale } from '../i18n/t';
import { clockText } from './clock';
import type { Game } from './game';
import { Icon } from './Icon';
import { Settings } from './Settings';

type Text = (key: string, p?: Record<string, string | number>) => string;

export function TopBar(props: {
  game: Game;
  text: Text;
  dev: boolean;
  remote: boolean;
  newGame: () => void;
  locale: () => Locale;
  onLocale: (l: Locale) => void;
  follow: boolean;
  onFollow: () => void;
  followName: string;
  journalOpen: boolean;
  unread: boolean;
  onJournal: () => void;
}) {
  const ui = () => props.game.ui;
  return (
    <>
      <header class="pill pill-left">
        <h1 data-testid="town">{props.text('ui.town')}</h1>
        <span class="clock" data-testid="clock">
          {clockText(props.game.content, ui().playhead)}
        </span>
      </header>
      <nav class="pill pill-right" aria-label={props.text('ui.controls')}>
        <button
          type="button"
          class="pill-button"
          data-testid="follow"
          aria-pressed={props.follow ? 'true' : 'false'}
          onClick={() => props.onFollow()}
        >
          <Icon name="follow" />
          <span class="label">{props.followName}</span>
        </button>
        <button
          type="button"
          class="pill-button"
          data-testid="journal-open"
          aria-expanded={props.journalOpen ? 'true' : 'false'}
          aria-keyshortcuts="N"
          data-pulse={ui().hint === 'notready' ? 'true' : 'false'}
          onClick={() => props.onJournal()}
        >
          <Icon name="journal" />
          <span class="label">{props.text('ui.panel.journal')}</span>
          <Show when={props.unread}>
            <span class="unread" data-testid="journal-dot">
              <span class="sr-only">{props.text('ui.journal.new')}</span>
            </span>
          </Show>
        </button>
        <div class="lang" role="group" aria-label={props.text('ui.language')}>
          <For each={LOCALES}>
            {(l) => (
              <button
                type="button"
                class="pill-button"
                data-testid={`locale-${l}`}
                aria-pressed={props.locale() === l ? 'true' : 'false'}
                onClick={() => props.onLocale(l)}
              >
                {props.text(`ui.locale.${l}`)}
              </button>
            )}
          </For>
        </div>
        <Show when={!props.dev}>
          <Settings
            game={props.game}
            text={props.text}
            newGame={props.newGame}
            remote={props.remote}
          />
        </Show>
      </nav>
    </>
  );
}

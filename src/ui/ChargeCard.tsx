// The charge card (06 §1, §5; M8.7): bottom left, over the world. The charge meter (a bar with the
// powers' costs marked on it and the afterglow, no number) and one button per power, disabled with the
// reason, which shows as a line in the card.
import { For, Show } from 'solid-js';
import type { PowerDef } from '../content/schemas/chapter';
import { holdRefusal } from '../player/targets';
import { Clip } from './Clip';
import type { Game } from './game';
import { Icon } from './Icon';

type Text = (key: string, p?: Record<string, string | number>) => string;

export function ChargeCard(props: { game: Game; text: Text }) {
  const c = () => props.game.content;
  const ui = () => props.game.ui;
  const cap = () => Math.max(1, c().economy.charge.cap);
  /** A power's button pulses with its hint (06 §7): `power` the lure's, `gaze` Gaze's. */
  const pulses = (p: PowerDef) =>
    (ui().hint === 'power' && p.effects.some((e) => e.prim === 'attract')) ||
    (ui().hint === 'gaze' && p.effects.some((e) => e.prim === 'collapse'));
  const isGaze = (p: PowerDef) => p.effects.some((e) => e.prim === 'collapse');

  return (
    <section
      class="charge-card panel"
      data-testid="charge-card"
      aria-label={props.text('ui.panel.charge')}
    >
      <div
        class="meter"
        data-testid="charge"
        data-pulse={ui().hint === 'barely' ? 'true' : 'false'}
        data-charge={ui().player.charge}
        role="img"
        aria-label={props.text('ui.panel.charge')}
      >
        <div class="fill" style={{ width: `${(100 * ui().player.charge) / cap()}%` }} />
        <div
          class="glow"
          data-testid="afterglow"
          data-afterglow={ui().player.afterglow}
          style={{
            left: `${(100 * ui().player.charge) / cap()}%`,
            width: `${(100 * Math.max(0, Math.min(ui().player.afterglow, cap() - ui().player.charge))) / cap()}%`,
          }}
        />
        <For each={c().powers}>
          {(p) => (
            <span
              class="cost"
              title={props.text(p.nameKey)}
              style={{ left: `${Math.min(100, (100 * p.cost) / cap())}%` }}
            />
          )}
        </For>
      </div>
      <div class="powers" role="group" aria-label={props.text('ui.panel.powers')}>
        <For each={c().powers}>
          {(p) => {
            const why = () =>
              ui().pending ? null : holdRefusal(ui().player, ui().view, c(), { power: p.id });
            const held = () => {
              const h = ui().held;
              return h !== null && 'power' in h && h.power === p.id;
            };
            return (
              <button
                type="button"
                class="power"
                data-testid={`power-${p.id}`}
                data-pulse={pulses(p) ? 'true' : 'false'}
                aria-pressed={held() ? 'true' : 'false'}
                aria-describedby={`why-${p.id}`}
                // aria-disabled, not disabled: the button stays reachable by keyboard and reads its
                // reason (06 §8, M8's accessibility pass); a press is refused with that reason
                aria-disabled={why() !== null || ui().pending !== null ? 'true' : 'false'}
                onClick={() => props.game.hold({ power: p.id })}
              >
                <Icon name={isGaze(p) ? 'gaze' : 'lure'} />
                <span>{props.text(p.nameKey)}</span>
              </button>
            );
          }}
        </For>
      </div>
      <For each={c().powers}>
        {(p) => {
          const why = () =>
            ui().pending ? null : holdRefusal(ui().player, ui().view, c(), { power: p.id });
          return (
            <p class="why" id={`why-${p.id}`} data-testid={`power-${p.id}-why`}>
              <Show when={why()}>
                {(w) => (
                  <Clip text={`${props.text(p.nameKey)}: ${props.text(`ui.refusal.${w()}`)}`} />
                )}
              </Show>
            </p>
          );
        }}
      </For>
    </section>
  );
}

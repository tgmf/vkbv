// A card drawn as a card (M8.7 item 4, 06 §4): one face for the hand, the lifted card, the inspect
// panel's gift and the fly-in. Full size: the name with the bound cat's tag and a star for a unique card,
// an art area with the card's icon, the text, and a footer with what it can be played on and an
// hourglass for a continuous card. Hand size: the name, the art and the footer's icons.
import { For, Show } from 'solid-js';
import type { Content } from '../content/schemas/content';
import { targetKinds } from '../player/targets';
import { Clip } from './Clip';
import { Icon } from './Icon';
import { cardIcon, type IconName } from './icons';

type Text = (key: string, p?: Record<string, string | number>) => string;

const KIND_ICON: Record<'cat' | 'object' | 'place', IconName> = {
  cat: 'cat',
  object: 'object',
  place: 'place',
};

export function CardFace(props: {
  content: Content;
  id: string;
  text: Text;
  size: 'hand' | 'full';
  held?: boolean;
}) {
  const def = () => props.content.card[props.id];
  const full = () => props.size === 'full';
  const bound = () => {
    const b = def()?.bound;
    return b ? props.text(props.content.cat[b]?.nameKey ?? '') : null;
  };
  return (
    <div
      class={['card-face', props.size]}
      data-held={props.held ? 'true' : 'false'}
      data-card={props.id}
    >
      <div class="head">
        <Clip class="name" text={props.text(def()?.nameKey ?? '')} />
        <Show when={full() && bound()}>{(b) => <Clip class="bound" text={b()} />}</Show>
        <Show when={def()?.unique}>
          <span class="unique">
            <Icon name="star" size={full() ? 16 : 12} />
          </span>
        </Show>
      </div>
      <div class="art">
        <Icon name={cardIcon(props.id)} size={full() ? 40 : 30} />
      </div>
      <Show when={full()}>
        <Clip class="text" lines={3} text={props.text(def()?.textKey ?? '')} />
      </Show>
      <div class="foot">
        <For each={targetKinds(props.content, props.id)}>
          {(k) => (
            <span class="on">
              <Icon name={KIND_ICON[k]} size={14} />
              <Show when={full()}>
                <span>{props.text(`ui.card.on.${k}`)}</span>
              </Show>
            </span>
          )}
        </For>
        <Show when={def()?.kind === 'continuous'}>
          <span class="lasting">
            <Icon name="hourglass" size={14} />
          </span>
        </Show>
      </div>
    </div>
  );
}

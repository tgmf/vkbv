// The hand (06 §4; M8.7 item 4): the cards in zone `hand`, drawn as cards and fanned around a centre in
// the width left free between the charge card and the drawer, overlapping as needed. Hover, keyboard
// focus or a tap lifts a card and shows its full face above the fan; a held card stays lifted. Click or
// tap to hold one (again to put it down), or drag it onto a target. Under the played-card rule
// `discard`, the draw and discard counts sit by the fan. A card that arrives flies in from the inspect
// panel's gift.
import { createEffect, createMemo, createSignal, For, onSettled, Show } from 'solid-js';
import { handOf, piles, targetKinds } from '../player/targets';
import { CardFace } from './Card';
import type { Game } from './game';
import { overCanvas, pickAt, type SceneHandle } from './scene';

const DRAG_PX = 8;
const CARD_W = 96; // the hand-size card (theme.css)
const FACE_W = 140; // the full face
const GAP = 8;
const MAX_DEG = 10;
const DEG_STEP = 4;
const ARC_PX = 1.2; // how far a card drops per degree of turn
const FLY_MS = 600;

export function Hand(props: {
  game: Game;
  scene: SceneHandle;
  text: (key: string, p?: Record<string, string | number>) => string;
}) {
  let list: HTMLUListElement | undefined;
  const [width, setWidth] = createSignal(0);
  const [pointed, setPointed] = createSignal<string | null>(null);
  const [focused, setFocused] = createSignal<string | null>(null);
  const c = () => props.game.content;
  const ui = () => props.game.ui;
  // memos: each card's style reads the fan, and a streamed patch must not recompute it per card
  const hand = createMemo(
    () =>
      handOf(ui().player, c()).flatMap((id) => {
        const card = c().card[id];
        return card ? [card] : [];
      }),
    { equals: (a, b) => a.length === b.length && a.every((card, i) => card === b[i]) },
  );
  const isHeld = (id: string) => {
    const h = ui().held;
    return h !== null && 'card' in h && h.card === id;
  };
  const heldCard = () => {
    const h = ui().held;
    return h !== null && 'card' in h ? h.card : null;
  };
  /** The card whose full face shows: under the pointer, then focused, then held. */
  const lifted = () => pointed() ?? focused() ?? heldCard();

  /** Where each card sits in the fan: its left edge, its turn in degrees and its drop. */
  const fan = createMemo(() => {
    const n = hand().length;
    const w = width();
    const step = n > 1 ? Math.min(CARD_W + GAP, Math.max(0, (w - CARD_W) / (n - 1))) : 0;
    const total = CARD_W + step * (n - 1);
    const turn = n > 1 ? Math.min(DEG_STEP, (2 * MAX_DEG) / (n - 1)) : 0;
    return hand().map((_, i) => {
      const deg = (i - (n - 1) / 2) * turn;
      return { left: (w - total) / 2 + i * step, deg, drop: Math.abs(deg) * ARC_PX };
    });
  });
  const faceLeft = () => {
    const i = hand().findIndex((card) => card.id === lifted());
    const at = fan()[i];
    if (!at) return 0;
    return Math.max(0, Math.min(width() - FACE_W, at.left + CARD_W / 2 - FACE_W / 2));
  };

  onSettled(() => {
    if (!list) return;
    const el = list;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  });

  // a card that arrives flies in from the inspect panel's gift (none with reduced motion)
  createEffect(
    () => ui().arrived,
    (ids) => {
      if (ids.length === 0 || document.documentElement.dataset['motion'] === 'reduce') return;
      requestAnimationFrame(() => {
        const from = document
          .querySelector('[data-testid="inspect-card"] .card-face')
          ?.getBoundingClientRect();
        for (const id of ids) {
          const el = document.querySelector<HTMLElement>(`[data-testid="card-${id}"]`);
          if (!el) continue;
          const to = el.getBoundingClientRect();
          const dx = from ? from.left + from.width / 2 - (to.left + to.width / 2) : 0;
          const dy = from ? from.top + from.height / 2 - (to.top + to.height / 2) : -60;
          el.animate(
            [
              { transform: `translate(${dx}px, ${dy}px) scale(1.4)`, opacity: 0.4 },
              { transform: 'none', opacity: 1 },
            ],
            { duration: FLY_MS, easing: 'ease-out' },
          );
        }
      });
    },
  );

  /** A press on a card: a click holds it; a drag carries it to a target and pins it there. */
  const onDown = (id: string, e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      if (!dragging && Math.hypot(m.clientX - start.x, m.clientY - start.y) < DRAG_PX) return;
      if (!dragging) {
        dragging = true;
        if (!isHeld(id)) props.game.hold({ card: id }, [m.clientX, m.clientY]);
      }
      props.scene.drag = [m.clientX, m.clientY];
      props.game.setSpot(
        overCanvas(props.scene, m.clientX, m.clientY)
          ? pickAt(props.scene, m.clientX, m.clientY)
          : null,
      );
    };
    const up = (u: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      props.scene.drag = null;
      if (!dragging) {
        props.game.hold({ card: id }, [u.clientX, u.clientY]);
        return;
      }
      const target = overCanvas(props.scene, u.clientX, u.clientY)
        ? pickAt(props.scene, u.clientX, u.clientY)
        : null;
      const box = props.scene.canvas?.getBoundingClientRect();
      if (target && isHeld(id))
        props.game.pinOn(target, box ? [u.clientX - box.left, u.clientY - box.top] : undefined);
      else props.game.hold(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  return (
    <section class="hand" data-testid="hand" aria-label={props.text('ui.hand')}>
      <Show when={lifted()}>
        {(id) => (
          <div class="lifted" style={{ left: `${faceLeft()}px` }} aria-hidden="true" inert>
            <CardFace content={c()} id={id()} text={props.text} size="full" held={isHeld(id())} />
          </div>
        )}
      </Show>
      <ul class="cards" ref={(e) => (list = e)}>
        <For each={hand()}>
          {(card, i) => (
            <li
              data-lifted={lifted() === card.id ? 'true' : 'false'}
              style={{
                left: `${fan()[i()]?.left ?? 0}px`,
                '--deg': `${fan()[i()]?.deg ?? 0}deg`,
                '--drop': `${fan()[i()]?.drop ?? 0}px`,
                'z-index': lifted() === card.id ? 50 : i() + 1,
              }}
            >
              <button
                type="button"
                class="card"
                data-testid={`card-${card.id}`}
                data-held={isHeld(card.id) ? 'true' : 'false'}
                data-arrived={ui().arrived.includes(card.id) ? 'true' : 'false'}
                aria-pressed={isHeld(card.id) ? 'true' : 'false'}
                aria-keyshortcuts={i() < 9 ? String(i() + 1) : undefined}
                disabled={ui().pending !== null}
                onPointerDown={(e) => onDown(card.id, e)}
                onPointerEnter={(e) => {
                  if (e.pointerType !== 'touch') setPointed(card.id);
                }}
                onPointerLeave={() => setPointed(null)}
                onFocus={() => setFocused(card.id)}
                onBlur={() => setFocused(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    props.game.hold({ card: card.id });
                  }
                }}
              >
                <CardFace
                  content={c()}
                  id={card.id}
                  text={props.text}
                  size="hand"
                  held={isHeld(card.id)}
                />
                <span class="sr-only">
                  {props.text(card.textKey)}{' '}
                  {targetKinds(c(), card.id)
                    .map((k) => props.text(`ui.target.${k}`))
                    .join(' · ')}
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={piles(ui().player, c())}>
        {(n) => (
          <p class="piles" data-testid="piles">
            {props.text('ui.piles', { draw: n().draw, discard: n().discard })}
          </p>
        )}
      </Show>
    </section>
  );
}

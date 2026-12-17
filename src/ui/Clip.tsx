// Text that may be cut off (M8.7 item 5, 06 §8): one line with an ellipsis, or `lines` lines clamped.
// Only while the text is actually cut off, its full text shows in a tooltip: on pointer hover after
// 300 ms, on keyboard focus of the text or of its focusable parent, on a 500 ms long press. Escape,
// leaving or tapping elsewhere closes it. Text that fits gets no tooltip and no tab stop.
import { Portal, type JSX } from '@solidjs/web';
import { createEffect, createSignal, onSettled, Show } from 'solid-js';

const HOVER_MS = 300;
const PRESS_MS = 500;
const GAP = 6;

// layout changes the text cannot see itself: the text size and the language (html's attributes)
const [layout, setLayout] = createSignal(0, { equals: false });
let watching = false;
function watchPage(): void {
  if (watching) return;
  watching = true;
  new MutationObserver(() => setLayout(0)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style', 'lang', 'data-text-size'],
  });
}

// one tooltip at a time
const [openId, setOpenId] = createSignal<string | null>(null);
let next = 0;

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]';

export function Clip(props: {
  /** The full text, shown in the tooltip (and as the content when there are no children). */
  text: string;
  /** Lines before the clamp; 1 (the default) is a one-line ellipsis. */
  lines?: number;
  class?: string;
  /** Rich content in place of `text` (a line with its drive keys marked). */
  children?: JSX.Element;
}) {
  const id = `clip-${next++}`;
  let el: HTMLSpanElement | undefined;
  const [cut, setCut] = createSignal(false);
  const [box, setBox] = createSignal<{ left: number; top: number } | null>(null);
  const open = () => openId() === id && cut();
  const lines = () => props.lines ?? 1;

  const measure = () => {
    if (!el) return;
    setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  };
  /** The element focus and hover act on: the text's focusable parent, or the text itself. */
  const anchor = (): HTMLElement | null =>
    el?.parentElement?.closest<HTMLElement>(FOCUSABLE) ?? el ?? null;
  const show = () => {
    measure();
    if (cut()) setOpenId(id);
  };
  const hide = () => {
    if (openId() === id) setOpenId(null);
  };

  // re-measure when the text, the language or the text size changes
  createEffect(
    () => [props.text, layout()] as const,
    () => {
      requestAnimationFrame(measure);
    },
  );

  onSettled(() => {
    const a = anchor();
    if (!el || !a) return;
    watchPage();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    let hover = 0;
    let press = 0;
    const enter = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(hover);
      hover = window.setTimeout(show, HOVER_MS);
    };
    const leave = () => {
      clearTimeout(hover);
      clearTimeout(press);
      hide();
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      clearTimeout(press);
      press = window.setTimeout(show, PRESS_MS);
    };
    const up = () => clearTimeout(press);
    const focusIn = () => show();
    const focusOut = () => hide();
    a.addEventListener('pointerenter', enter);
    a.addEventListener('pointerleave', leave);
    a.addEventListener('pointerdown', down);
    a.addEventListener('pointerup', up);
    a.addEventListener('pointercancel', up);
    a.addEventListener('focusin', focusIn);
    a.addEventListener('focusout', focusOut);
    // anywhere else: a press or Escape closes it
    const outside = (e: PointerEvent) => {
      if (open() && !(e.target instanceof Node && a.contains(e.target))) hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open()) hide();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => {
      ro.disconnect();
      clearTimeout(hover);
      clearTimeout(press);
      hide();
      a.removeEventListener('pointerenter', enter);
      a.removeEventListener('pointerleave', leave);
      a.removeEventListener('pointerdown', down);
      a.removeEventListener('pointerup', up);
      a.removeEventListener('pointercancel', up);
      a.removeEventListener('focusin', focusIn);
      a.removeEventListener('focusout', focusOut);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
    };
  });

  // aria-describedby on the anchor only while the tooltip shows
  createEffect(open, (shown) => {
    const a = anchor();
    if (!a) return;
    const ids = (a.getAttribute('aria-describedby') ?? '').split(' ').filter((x) => x && x !== id);
    if (shown) ids.push(id);
    if (ids.length > 0) a.setAttribute('aria-describedby', ids.join(' '));
    else a.removeAttribute('aria-describedby');
  });

  /** Under the text, or over it when there is no room below; always inside the viewport. */
  const place = (tip: HTMLElement) => {
    const r = (el ?? tip).getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.max(GAP, Math.min(innerWidth - w - GAP, r.left));
    const top =
      r.bottom + GAP + h <= innerHeight - GAP ? r.bottom + GAP : Math.max(GAP, r.top - GAP - h);
    setBox({ left, top });
  };

  return (
    <>
      <span
        ref={(e) => (el = e)}
        class={['clip', props.class, { lines: lines() > 1 }]}
        style={lines() > 1 ? { '--lines': String(lines()) } : undefined}
        data-cut={cut() ? 'true' : 'false'}
        // a cut text with no focusable parent takes focus itself, so the keyboard reaches its tooltip
        tabindex={cut() && anchor() === el ? 0 : undefined}
      >
        {props.children ?? props.text}
      </span>
      <Show when={open()}>
        <Portal>
          <div
            id={id}
            class="tooltip"
            role="tooltip"
            ref={(t) => {
              setBox(null);
              requestAnimationFrame(() => place(t));
            }}
            style={
              box()
                ? { left: `${box()?.left ?? 0}px`, top: `${box()?.top ?? 0}px` }
                : { visibility: 'hidden' }
            }
          >
            {props.text}
          </div>
        </Portal>
      </Show>
    </>
  );
}

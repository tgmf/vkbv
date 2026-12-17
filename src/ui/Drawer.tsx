// The drawer (06 §1, §10; M8.7 item 3): one panel on the right, over the world, between the top pills and
// the timeline, closed by default. Tabs: Journal always, then, only while debug is on, the debug tabs.
// A pin keeps it open across reloads (setting `journalPinned`); its left edge resizes it. Only the
// visible tab is mounted.
import { createSignal, For, onSettled, Show } from 'solid-js';
import { Clip } from './Clip';
import {
  DEBUG_TABS,
  DebugTab,
  debugTabId,
  type DebugProps,
  type DebugTabName,
} from './debug/Debug';
import type { Game } from './game';
import { Icon } from './Icon';
import { Journal } from './Journal';

type Text = (key: string, p?: Record<string, string | number>) => string;

export type DrawerTab = 'journal' | DebugTabName;

export const DRAWER_MIN = 280;
export const DRAWER_MAX_SHARE = 0.6;
const KEY_STEP = 16;
const SCROLL_STEP = 120;

export function Drawer(props: {
  game: Game;
  text: Text;
  tab: DrawerTab;
  debug: boolean;
  /** The drawer's width in CSS pixels, already clamped. */
  width: number;
  maxWidth: number;
  debugProps: DebugProps;
  onTab: (tab: DrawerTab) => void;
  onClose: () => void;
  onResize: (width: number) => void;
}) {
  let strip: HTMLDivElement | undefined;
  const [more, setMore] = createSignal({ left: false, right: false });
  const pinned = () => props.game.ui.settings.journalPinned;
  const onStrip = () => {
    if (!strip) return;
    setMore({
      left: strip.scrollLeft > 0,
      right: strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1,
    });
  };
  onSettled(() => {
    if (!strip) return;
    const ro = new ResizeObserver(onStrip);
    ro.observe(strip);
    onStrip();
    return () => ro.disconnect();
  });

  /** Dragging the left edge: the drawer grows as the pointer moves left. */
  const onDown = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, w: props.width };
    const move = (m: PointerEvent) => props.onResize(start.w + start.x - m.clientX);
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    e.preventDefault();
  };

  const tabButton = (tab: DrawerTab, label: string, testid: string) => (
    <button
      type="button"
      role="tab"
      class="tab"
      data-testid={testid}
      aria-selected={props.tab === tab ? 'true' : 'false'}
      onClick={() => props.onTab(tab)}
    >
      <Clip text={label} />
    </button>
  );

  return (
    <aside
      class="drawer panel"
      data-testid="drawer"
      data-tab={props.tab}
      aria-label={props.text('ui.drawer')}
      style={{ width: `${props.width}px` }}
    >
      <div
        class="resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={props.text('ui.drawer.resize')}
        aria-valuemin={DRAWER_MIN}
        aria-valuemax={Math.round(props.maxWidth)}
        aria-valuenow={Math.round(props.width)}
        tabindex={0}
        data-testid="drawer-resize"
        onPointerDown={onDown}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowLeft' ? KEY_STEP : e.key === 'ArrowRight' ? -KEY_STEP : 0;
          if (d === 0) return;
          props.onResize(props.width + d);
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <header class="drawer-head">
        <Show when={more().left}>
          <button
            type="button"
            class="icon-button scroll"
            aria-label={props.text('ui.drawer.scrollLeft')}
            onClick={() => strip?.scrollBy({ left: -SCROLL_STEP })}
          >
            <Icon name="left" />
          </button>
        </Show>
        <div class="tabs" role="tablist" ref={(e) => (strip = e)} onScroll={onStrip}>
          {tabButton('journal', props.text('ui.panel.journal'), 'drawer-tab-journal')}
          <Show when={props.debug}>
            <span class="divider" aria-hidden="true" />
            <For each={DEBUG_TABS}>{(name) => tabButton(name, name, debugTabId(name))}</For>
          </Show>
        </div>
        <Show when={more().right}>
          <button
            type="button"
            class="icon-button scroll"
            aria-label={props.text('ui.drawer.scrollRight')}
            onClick={() => strip?.scrollBy({ left: SCROLL_STEP })}
          >
            <Icon name="right" />
          </button>
        </Show>
        <button
          type="button"
          class="icon-button"
          data-testid="drawer-pin"
          aria-pressed={pinned() ? 'true' : 'false'}
          aria-label={props.text('ui.drawer.pin')}
          title={props.text('ui.drawer.pin')}
          onClick={() => props.game.setSettings({ journalPinned: !pinned() })}
        >
          <Icon name="pin" />
        </button>
        <button
          type="button"
          class="icon-button"
          data-testid="drawer-close"
          aria-label={props.text('ui.close')}
          title={props.text('ui.close')}
          onClick={() => props.onClose()}
        >
          <Icon name="close" />
        </button>
      </header>
      <div class="drawer-body" role="tabpanel">
        <Show
          when={props.tab !== 'journal' ? props.tab : null}
          fallback={<Journal game={props.game} text={props.text} />}
        >
          {(name) => <DebugTab {...props.debugProps} tab={name()} />}
        </Show>
      </div>
    </aside>
  );
}

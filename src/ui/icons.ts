// Small inline icons (M8.7): SVG path data on a 24 × 24 grid, drawn as 1.75 px strokes in the text's
// colour by `Icon.tsx`. Card icons are keyed by card id; an unknown card gets the plain card.
export const ICONS = {
  card: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 8h6M9 12h6',
  teapot:
    'M6 10h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M6 12 3 9M9 10V8h4v2M11 8V6',
  cup: 'M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M11 3v3',
  glint: 'M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3',
  box: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9',
  tools: 'M14 4a4 4 0 0 0-4 5l-6 6 3 3 6-6a4 4 0 0 0 5-4l-2 2-2-2 2-2a4 4 0 0 0-2-2z',
  drop: 'M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z',
  speech: 'M4 5h16v10H10l-4 4v-4H4z',
  burst: 'M12 2l2 6 6-2-4 5 5 4-6 1 1 6-4-5-4 5 1-6-6-1 5-4-4-5 6 2z',
  dot: 'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM9 9 6 6M15 9l3-3M9 15l-3 3M15 15l3 3',
  sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  cat: 'M5 20v-9l-1-6 4 3h8l4-3-1 6v9zM9 13h.01M15 13h.01',
  object: 'M4 9h16v10H4zM8 9V6h8v3',
  place: 'M12 21s-6-6-6-11a6 6 0 0 1 12 0c0 5-6 11-6 11zM12 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  hourglass: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9',
  star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z',
  follow:
    'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM12 2v3M12 19v3M2 12h3M19 12h3',
  journal: 'M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h11M9 8h6',
  settings:
    'M12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1',
  pin: 'M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8',
  close: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  lure: 'M6 19c0-4 2-7 6-7s6 3 6 7M9 12l-1-5 3 2h2l3-2-1 5',
  gaze: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
} as const;

export type IconName = keyof typeof ICONS;

/** Each Chapter 1 card's icon. */
const CARD_ICONS: Readonly<Record<string, IconName>> = {
  empty_teapot: 'teapot',
  tea_break: 'cup',
  something_shiny: 'glint',
  box: 'box',
  irresistible_junk: 'tools',
  wet_paw: 'drop',
  rumour: 'speech',
  loud_bang: 'burst',
  sudden_flea: 'dot',
};

export const cardIcon = (id: string): IconName => CARD_ICONS[id] ?? 'card';

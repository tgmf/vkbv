// The alpha scene's palette (docs/art-brief.md §A), sRGB hex. A world colour has a sunny and a rain
// value: the renderer blends toward the rain set by P(rain) at the playhead. The shade values are where
// the light should land on a face in shadow at noon (the sun and sky light are tuned for it, light.ts).
// Prop colours outside the brief's table (`EXTRA`) get a rain value mixed toward `RAIN_GREY`.

export const WORLD = {
  grass: { sunny: '#a9c97e', shade: '#8db065', rain: '#8aa585', rainShade: '#728d70' },
  path: { sunny: '#e4dccb', shade: '#cbc1ab', rain: '#b9b8b1', rainShade: '#9e9d97' },
  plaster: { sunny: '#f2e9d7', shade: '#ddd0b8', rain: '#cfcfc8', rainShade: '#b3b3ad' },
  roof: { sunny: '#d98a6b', shade: '#bd6f53', rain: '#a9776a', rainShade: '#8d6155' },
  wood: { sunny: '#b98f66', shade: '#9a7350', rain: '#8f7a64', rainShade: '#77644f' },
  sand: { sunny: '#eedcab', shade: '#d8c28c', rain: '#c4bb9c', rainShade: '#aaa283' },
  sea: { sunny: '#8cc6ca', shade: '#66a7b2', rain: '#6f9aa6', rainShade: '#557f8d' },
  backdrop: { sunny: '#eef2e6', shade: '#eef2e6', rain: '#c9d0d3', rainShade: '#c9d0d3' },
} as const;

export const MAGIC = {
  shadowTint: '#3e4a66',
  ghost: '#b8c6f2',
  glow: '#ffe7a3',
  paper: '#f8f3e8',
  ink: '#3a3834',
} as const;

/** Prop and furniture colours, chosen to sit with the brief's world colours. */
export const EXTRA = {
  woodDark: '#8a6a4c',
  stone: '#c9c3b6',
  earth: '#9b7f5f',
  leaf: '#8fb66a',
  leafDark: '#76a05a',
  trunk: '#8b6a4a',
  metal: '#9aa1a8',
  metalDark: '#5f666e',
  glass: '#bcd9dd',
  bottle: '#7fb98e',
  rust: '#a86a45',
  cardboard: '#c9a36f',
  clothWhite: '#f4efe4',
  clothRed: '#c9594a',
  clothBlue: '#7b97c4',
  clothYellow: '#e8c35e',
  sack: '#d9c9a3',
  barrierRed: '#d65f4a',
  barrierWhite: '#f6f1e6',
  cone: '#e8894a',
  ink: '#3a3834',
  puddle: '#9fb3bd',
} as const;

export const RAIN_GREY = '#a7adb3';
/** How far a prop colour moves toward `RAIN_GREY` in full rain. */
export const RAIN_MIX = 0.35;

export type WorldKey = keyof typeof WORLD;
export type ExtraKey = keyof typeof EXTRA;
export type ColourKey = WorldKey | ExtraKey;

/** The roofs' small per-building variation (art brief §A): lightness offsets drawn per building. */
export const ROOF_VARIATION = 0.08;

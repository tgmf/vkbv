// The alpha interface's contrast (M8.7, 06 §8): every text and background pair the theme uses reaches
// 4.5:1. Panels are `--paper-glass` over the darkest world colour of the art brief's palette (§A), the
// worst a panel can stand on. Tokens come from theme.css and the palette from the art brief, so either
// changing is checked.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..', '..');
const css = readFileSync(join(root, 'src', 'ui', 'theme.css'), 'utf8');
const brief = readFileSync(join(root, 'docs', 'art-brief.md'), 'utf8');

type Rgba = [number, number, number, number];

/** A colour token of theme.css's `:root`: `#rrggbb` or `rgb(r g b / a)`. */
function token(name: string): Rgba {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css);
  if (!m?.[1]) throw new Error(`no token --${name}`);
  const v = m[1].trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex?.[1]) return [...rgbOf(hex[1]), 1];
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(v);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])];
  throw new Error(`--${name}: cannot read ${v}`);
}

const rgbOf = (hex: string): [number, number, number] => [
  parseInt(hex.slice(0, 2), 16),
  parseInt(hex.slice(2, 4), 16),
  parseInt(hex.slice(4, 6), 16),
];

const luminance = ([r, g, b]: readonly number[]): number => {
  const f = (v = 0) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const ratio = (a: readonly number[], b: readonly number[]): number => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** A colour with alpha laid over an opaque one. */
const over = (top: Rgba, bottom: readonly number[]): number[] =>
  [0, 1, 2].map((i) => (top[i] ?? 0) * top[3] + (bottom[i] ?? 0) * (1 - top[3]));

/** The art brief's world palette (§A, the first table after "World palette": sunny, shade, rain). */
function worldColours(): string[] {
  const start = brief.indexOf('\n|', brief.indexOf('**World palette**'));
  const end = brief.slice(start + 1).search(/\r?\n\r?\n/);
  if (start < 0 || end < 0) throw new Error('no world palette in the art brief');
  const table = brief.slice(start, start + 1 + end);
  return [...table.matchAll(/`#([0-9a-f]{6})`/gi)].map((m) => m[1] ?? '');
}

describe('the alpha interface contrast (M8.7)', () => {
  const world = worldColours();
  const darkest = rgbOf(
    world.reduce((a, b) => (luminance(rgbOf(b)) < luminance(rgbOf(a)) ? b : a)),
  );
  const paper = token('paper');
  const glass = over(token('paper-glass'), darkest);
  const bg: Record<string, readonly number[]> = {
    paper,
    'paper-glass over the darkest world colour': glass,
    'card-art': token('card-art'),
    highlight: token('highlight'),
    ink: token('ink'),
  };
  /** Each text colour and the backgrounds the theme sets it on. */
  const pairs: [string, string][] = [
    ['ink', 'paper'],
    ['ink', 'paper-glass over the darkest world colour'],
    ['ink', 'card-art'],
    ['ink', 'highlight'],
    ['ink-soft', 'paper'],
    ['ink-soft', 'paper-glass over the darkest world colour'],
    ['ink-soft', 'card-art'],
    ['paper', 'ink'], // the tooltip
    ['accent', 'paper'],
    ['accent', 'paper-glass over the darkest world colour'],
    ['error', 'paper'],
    ['error', 'paper-glass over the darkest world colour'],
  ];

  it('reads the palette: every key in four sets, and its darkest colour', () => {
    expect(world.length).toBeGreaterThanOrEqual(28);
    expect(darkest).toEqual(rgbOf('77644f')); // the wood's rain shade
  });

  it.each(pairs)('%s text on %s reaches 4.5:1', (fg, back) => {
    const b = bg[back];
    if (!b) throw new Error(`no background ${back}`);
    const k = ratio(token(fg), b);
    expect(k, `${fg} on ${back}: ${k.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
  });
});

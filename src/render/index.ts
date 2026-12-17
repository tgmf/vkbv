// The renderer behind its interface (02 §4); the UI imports it from here. M8.6: the build mode
// (`VITE_BUILD`) picks the alpha scene or the graybox; each is its own chunk, loaded on demand.
import type { Content } from '../content/schemas/content';
import type { Scenery } from '../content/schemas/scenery';
import type { Tuning } from '../content/schemas/tuning';
import type { SceneRenderer } from './SceneRenderer';

export type {
  AssistMarker,
  Bubble,
  Highlight,
  Pick,
  SceneRenderer,
  SceneView,
} from './SceneRenderer';

export interface RendererOptions {
  /** The player dragged the camera: the UI turns "follow" off. */
  onPan: () => void;
  /** Seeds the render-only generator. */
  seed: number;
  /** The game's tuning now (the debug panel's Tuning tab changes it). */
  tuning: () => Tuning;
}

export async function createRenderer(
  c: Content,
  scenery: Scenery,
  opts: RendererOptions,
): Promise<SceneRenderer> {
  if (import.meta.env.VITE_BUILD === 'alpha') {
    const { createAlphaRenderer } = await import('./scene/alpha');
    return createAlphaRenderer(c, scenery, opts);
  }
  const { createGrayboxRenderer } = await import('./three/graybox');
  return createGrayboxRenderer(c, opts);
}

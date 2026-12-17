// What both world views draw, decided the same way (06 §2): the lantern's observed area, the cat
// markers within the display budget and their clusters, the focus layer's trajectories. Pure functions over the view; no three.js, so the graybox (`three`) and the alpha
// scene (`three/webgpu`) share them (M8.6).
import type { Content } from '../content/schemas/content';
import type { CatId, Ghost, NodeId } from '../sim/types';
import type { SceneView } from './SceneRenderer';

const PPM = 1_000_000;
const MAX_PER_PLACE = 4; // cat markers at one place before the rest join its cluster

export const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** A lantern's observed area on the ground: centre and radius in metres. */
export interface Area {
  x: number;
  z: number;
  r: number;
}
const AREA_EASE_MS = 120; // how fast the area follows a change (a door, the rain)

export interface Marker {
  cat: CatId;
  x: number;
  z: number;
  node: NodeId;
  opacity: number;
  solid: boolean;
  focus: boolean;
  score: number;
  /** Inside the magnifying ring while something is held: spread wide; a valid target, enlarged. */
  magnified: boolean;
  /** The ghost drawn (activity, interrupt), for the alpha scene's poses. */
  ghost: Ghost;
}

/**
 * The area each lantern observes (06 §2): outdoors a disc of the sight range around the protagonist;
 * indoors, where walls stop sight (03 §4), the circle around the places it sees. `half` is half a
 * place's drawn size.
 */
export function observedArea(
  c: Content,
  view: SceneView,
  l: SceneView['lanterns'][number],
  half: (id: NodeId) => number,
): Area {
  const node = view.frame.cats[l.cat]?.[0]?.node;
  const seen = view.frame.lanterns.find((x) => x.cat === l.cat)?.seen ?? [];
  if (!node || !c.node[node]?.indoor || seen.length === 0)
    return { x: l.pos[0], z: l.pos[1], r: l.sightM };
  const pts = seen.flatMap((id) => {
    const p = c.node[id]?.pos;
    return p ? [{ p, half: half(id) }] : [];
  });
  if (pts.length === 0) return { x: l.pos[0], z: l.pos[1], r: l.sightM };
  const x = pts.reduce((a, q) => a + q.p[0], 0) / pts.length;
  const z = pts.reduce((a, q) => a + q.p[1], 0) / pts.length;
  const r =
    Math.max(...pts.map((q) => Math.hypot(q.p[0] - x, q.p[1] - z) + q.half * Math.SQRT2)) + 1;
  return { x, z, r: Math.min(r, l.sightM) };
}

/** Each lantern's observed area, eased toward where it should be (a door, the rain). `areas` is kept. */
export function areasOf(
  c: Content,
  view: SceneView,
  dtMs: number,
  areas: Area[],
  half: (id: NodeId) => number,
): Area[] {
  const k = 1 - Math.exp(-dtMs / AREA_EASE_MS);
  return view.lanterns.map((l, i) => {
    const goal = observedArea(c, view, l, half);
    const was = areas[i];
    const now = was
      ? { x: lerp(was.x, goal.x, k), z: lerp(was.z, goal.z, k), r: lerp(was.r, goal.r, k) }
      : goal;
    areas[i] = now;
    return now;
  });
}

/**
 * The cat markers drawn at rest within the display budget, ranked by salience (06 §2), and the cats
 * folded into each place's cluster. `centre` is the camera's target on the ground.
 */
export function markersOf(
  c: Content,
  view: SceneView,
  lit: readonly Area[],
  lens: Area | null,
  centre: { x: number; z: number },
): { shown: Marker[]; folded: Record<NodeId, Set<CatId>> } {
  const { frame, next, frac } = view;
  const inLantern = (x: number, z: number) =>
    lit.some((l) => (l.x - x) ** 2 + (l.z - z) ** 2 <= l.r * l.r);
  const held = new Set(view.held?.cats ?? []);
  const all: Marker[] = [];
  for (const def of c.cats) {
    const ghosts = frame.cats[def.id] ?? [];
    const solo = ghosts.length === 1 && ghosts[0]?.p === PPM;
    for (const g of ghosts) {
      let [x, z] = g.pos;
      const after = next?.cats[def.id];
      if (solo && after?.length === 1 && after[0]) {
        x = lerp(x, after[0].pos[0], frac);
        z = lerp(z, after[0].pos[1], frac);
      }
      const protagonist = view.lanterns.some((l) => l.cat === def.id);
      const d = Math.hypot(x - centre.x, z - centre.z);
      const score = protagonist
        ? 4 * PPM
        : inLantern(x, z) && solo
          ? 3 * PPM
          : held.has(def.id)
            ? 2 * PPM + g.p
            : g.p / (1 + d / 30);
      all.push({
        cat: def.id,
        x,
        z,
        node: g.node,
        opacity: solo ? 1 : Math.max(0.1, g.p / PPM),
        solid: solo,
        focus: false,
        score,
        magnified: lens !== null && (x - lens.x) ** 2 + (z - lens.z) ** 2 <= lens.r * lens.r,
        ghost: g,
      });
    }
  }
  // inside the magnifying ring a cat's ghosts at one spot are one marker, so the ring can spread them
  const merged: Record<string, Marker> = {};
  const kept: Marker[] = [];
  for (const m of all) {
    if (!m.magnified) {
      kept.push(m);
      continue;
    }
    const key = `${m.cat}|${Math.round(m.x)},${Math.round(m.z)}`;
    const seen = merged[key];
    if (seen) {
      seen.opacity = Math.min(1, seen.opacity + m.opacity);
      seen.score = Math.max(seen.score, m.score);
    } else kept.push((merged[key] = { ...m }));
  }
  kept.sort((a, b) => b.score - a.score);
  const shown: Marker[] = [];
  const folded: Record<NodeId, Set<CatId>> = {};
  const atPlace: Record<NodeId, Set<CatId>> = {};
  const budget = c.tuning.render.displayBudget;
  for (const m of kept) {
    const here = (atPlace[m.node] ??= new Set());
    const crowded = !here.has(m.cat) && here.size >= MAX_PER_PLACE && m.score < 3 * PPM;
    // the magnifying ring spreads a cluster: everything inside it is drawn (06 §4)
    if (m.magnified || (shown.length < budget && !crowded)) {
      shown.push(m);
      here.add(m.cat);
    } else (folded[m.node] ??= new Set()).add(m.cat);
  }
  for (const [node, cats] of Object.entries(folded))
    for (const cat of atPlace[node] ?? []) cats.delete(cat);
  return { shown, folded };
}

/** The focus layer: trajectory k's ghost of each fogged cat, moving toward its next one. */
export function focusMarkers(c: Content, view: SceneView, k: number, alpha: number): Marker[] {
  const s = view.samples;
  if (!s || alpha <= 0) return [];
  const out: Marker[] = [];
  for (const def of c.cats) {
    const i = s.cats[def.id]?.[k];
    const g: Ghost | undefined = i === undefined ? undefined : view.frame.cats[def.id]?.[i];
    if (!g) continue;
    const j = view.nextSamples?.cats[def.id]?.[k];
    const h = j === undefined ? undefined : view.next?.cats[def.id]?.[j];
    const x = h ? lerp(g.pos[0], h.pos[0], view.frac) : g.pos[0];
    const z = h ? lerp(g.pos[1], h.pos[1], view.frac) : g.pos[1];
    out.push({
      cat: def.id,
      x,
      z,
      node: g.node,
      opacity: 0.55 * alpha,
      solid: false,
      focus: true,
      score: 0,
      magnified: false,
      ghost: g,
    });
  }
  return out;
}

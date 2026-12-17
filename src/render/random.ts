// The render-only randomness both world views share (M8.6). No DOM and no three.js, so the scene's
// builder can run under the content check and the unit tests.

/** A render-only seeded generator (06 §2: never Math.random, never the simulation's rand). */
export function renderRandom(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** A render-only seed from an id (FNV-1a), for variation keyed by a node, object or cat. */
export function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

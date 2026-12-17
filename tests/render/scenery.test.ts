// The alpha scene's scenery (M8.6): every place and object of Chapter 1 gets geometry, the generator gives
// identical parts for identical content, and the scenery check refuses ids that do not exist.
import { describe, expect, it } from 'vitest';
import { CHAPTER1_FILES, TUNING_FILE } from '../../src/content/chapter1';
import { ContentError, loadChapter, loadScenery, loadTuning } from '../../src/content/load';
import { SCENERY_FILE } from '../../src/content/scenery';
import { buildWorld } from '../../src/render/scene/build/world';

const c = loadChapter(CHAPTER1_FILES, loadTuning(TUNING_FILE));
const scenery = loadScenery(SCENERY_FILE, c);

describe('the alpha scene world (M8.6)', () => {
  it('gives every place and every object geometry', () => {
    const { parts, objects } = buildWorld(c, scenery);
    const owners = new Set(parts.map((p) => p.owner));
    for (const n of c.nodes) expect(owners, n.id).toContain(`node:${n.id}`);
    for (const o of c.objects) {
      expect(owners, o.id).toContain(`object:${o.id}`);
      expect(objects[o.id], o.id).toBeDefined();
    }
    // the chain lies along its edges, the closed edge has its barrier, the sea and the backdrop exist
    expect(parts.some((p) => p.colour === 'rust' && p.owner.startsWith('edge:'))).toBe(true);
    expect(parts.some((p) => p.layer === 'closed:roadworks_pass')).toBe(true);
    expect(parts.some((p) => p.layer === 'sea')).toBe(true);
    expect(parts.some((p) => p.colour === 'backdrop')).toBe(true);
  });

  it('gives identical parts for identical content', () => {
    const a = buildWorld(c, scenery);
    const b = buildWorld(c, structuredClone(scenery));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.parts.length).toBeGreaterThan(200);
  });

  it('refuses a scenery that names a place or object that does not exist, or leaves an object out', () => {
    const bad = structuredClone(SCENERY_FILE) as {
      nodes: Record<string, unknown>;
      objects: Record<string, string>;
    };
    bad.nodes['town.nowhere'] = { kind: 'street' };
    bad.objects['no_such_thing'] = 'box';
    delete bad.objects['kettle'];
    let problems: string[] = [];
    try {
      loadScenery(bad, c);
    } catch (e) {
      if (e instanceof ContentError) problems = e.problems;
    }
    expect(problems).toEqual([
      'ch1/scenery.json: nodes.town.nowhere: no such place',
      'ch1/scenery.json: objects.no_such_thing: no such object',
      'ch1/scenery.json: objects.kettle: no prop for this object',
    ]);
  });
});

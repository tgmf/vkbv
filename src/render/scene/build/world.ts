// The alpha scene's world, generated from map.json and scenery.json (M8.6 item 3): Marti's flat as a
// dollhouse, the town's buildings, streets and steps, the beach, the sea, the chain and the boat, the
// objects' props, the decoration and the ground beyond the map. Deterministic: the same content gives the
// same parts; any variation comes from the render-only generator seeded by the owner's id.
import type { Content } from '../../../content/schemas/content';
import type { PlaceKind, Scenery, SceneryPlace } from '../../../content/schemas/scenery';
import { renderRandom, seedOf } from '../../random';
import { ROOF_VARIATION } from '../palette';
import { place, round, type Local, type Part } from './parts';
import { propParts, STAND_H, STAND_KINDS, stand, tagProps } from './props';

const DEG = Math.PI / 180;
const WALL_H = 2.4; // a room's back and side walls
const KNEE_H = 0.5; // walls cut low on the camera's side (south) and between rooms
const WALL_T = 0.15;
const DOORWAY = 1.1;
const ROOM_FOOTPRINT: [number, number] = [3.5, 3.5];
const BUILDING_FOOTPRINT: [number, number] = [7, 5];
const BUILDING_H = 3.5;
const STREET_D = 5; // a street place's paved disc
const RIBBON_W = 2.4; // a street along an edge
const DOOR_RIBBON_W = 1.6;

/** Where an object's prop stands, and the box a pick uses. */
export interface ObjectSpot {
  x: number;
  y: number; // the top of its prop, where its marks and rings sit
  z: number;
  r: number;
}

export interface World {
  parts: Part[];
  objects: Record<string, ObjectSpot>;
  /** The flat's rooms: no rain falls inside (x0, z0, x1, z1). */
  indoor: [number, number, number, number];
  /** Each place's kind after defaults. */
  kinds: Record<string, PlaceKind>;
}

/** A place's kind: the scenery's, or what its tags imply. */
function kindOf(c: Content, id: string, s: SceneryPlace | undefined): PlaceKind {
  if (s?.kind) return s.kind;
  const n = c.node[id];
  if (!n) return 'street';
  if (n.indoor) return n.region === 'flat' ? 'room' : 'building';
  if (n.tags.includes('shore')) return 'shore';
  return 'street';
}

export function buildWorld(c: Content, scenery: Scenery): World {
  const parts: Part[] = [];
  const kinds: Record<string, PlaceKind> = {};
  for (const n of c.nodes) kinds[n.id] = kindOf(c, n.id, scenery.nodes[n.id]);
  const rooms = c.nodes.filter((n) => kinds[n.id] === 'room');
  const footprint = (id: string): [number, number] =>
    scenery.nodes[id]?.footprint ??
    (kinds[id] === 'room'
      ? ROOM_FOOTPRINT
      : kinds[id] === 'building'
        ? BUILDING_FOOTPRINT
        : [6, 5]);
  const inRoom = (x: number, z: number, except: string) =>
    rooms.some((r) => {
      if (r.id === except) return false;
      const [w, d] = footprint(r.id);
      return Math.abs(x - r.pos[0]) < w / 2 && Math.abs(z - r.pos[1]) < d / 2;
    });

  // --- places -----------------------------------------------------------------------------------
  for (const n of c.nodes) {
    const s = scenery.nodes[n.id];
    const kind = kinds[n.id] ?? 'street';
    const base = { owner: `node:${n.id}`, region: n.region, layer: 'static' as const };
    const rnd = renderRandom(seedOf(n.id));
    const [x, z] = n.pos;
    const [w, d] = footprint(n.id);
    const flat = (local: Local[], px = x, pz = z, rot = 0) =>
      place(local, px, pz, rot, base).map((p) => ({ ...p, cast: false }));
    switch (kind) {
      case 'room':
        parts.push(...flat([{ shape: 'box', at: [0, 0, 0], size: [w, 0.08, d], colour: 'wood' }]));
        parts.push(...roomWalls(c, n.id, x, z, w, d, base, inRoom));
        break;
      case 'building':
        parts.push(...building(n.id, x, z, w, d, s, n.tags, base, rnd));
        break;
      case 'yard':
        parts.push(
          ...flat([
            { shape: 'box', at: [0, 0, 0], size: [w, 0.03, d], colour: 'path', tint: 0.97 },
          ]),
        );
        break;
      case 'street':
      case 'steps':
        parts.push(
          ...flat([
            { shape: 'cylinder', at: [0, 0, 0], size: [STREET_D, 0.03, STREET_D], colour: 'path' },
          ]),
        );
        break;
      case 'shore':
        for (let i = 0; i < 3; i++) {
          const a = rnd() * Math.PI * 2;
          const r = 1.5 + rnd() * 2;
          const sz = 0.25 + rnd() * 0.3;
          parts.push(
            ...place(
              [{ shape: 'sphere', at: [0, 0, 0], size: [sz * 1.3, sz * 0.6, sz], colour: 'stone' }],
              x + Math.cos(a) * r,
              z + Math.sin(a) * r,
              rnd() * 3,
              base,
            ),
          );
        }
        break;
      case 'water':
        break;
      default: {
        const never: never = kind;
        return never;
      }
    }
    if (kind !== 'shore' && kind !== 'room' && kind !== 'water' && kind !== 'building')
      for (let i = 0; i < 2; i++) {
        const a = rnd() * Math.PI * 2;
        const r = 0.8 + rnd() * 1.4;
        const sz = 1.1 + rnd() * 0.9;
        parts.push(
          ...place(
            [
              {
                shape: 'cylinder',
                at: [0, 0.035, 0],
                size: [sz, 0.012, sz * 0.7],
                colour: 'puddle',
              },
            ],
            x + Math.cos(a) * r,
            z + Math.sin(a) * r,
            rnd() * 3,
            { ...base, layer: 'puddle' },
          ).map((p) => ({ ...p, cast: false })),
        );
      }
    // props: the scenery's, or those its tags imply
    const props =
      s?.props ??
      (kind === 'building'
        ? []
        : tagProps(n.tags, !n.indoor).map((p) => ({ ...p, rot: undefined })));
    for (const p of props)
      parts.push(
        ...place(propParts(p.kind, rnd), x + p.at[0], z + p.at[1], (p.rot ?? 0) * DEG, base),
      );
  }

  // --- edges: streets, stairs, the chain, barriers -------------------------------------------------
  for (const e of c.edges) {
    const a = c.node[e.a];
    const b = c.node[e.b];
    if (!a || !b) continue;
    const ka = kinds[a.id];
    const kb = kinds[b.id];
    const dx = b.pos[0] - a.pos[0];
    const dz = b.pos[1] - a.pos[1];
    const len = Math.hypot(dx, dz);
    const rot = Math.atan2(-dz, dx);
    const mx = (a.pos[0] + b.pos[0]) / 2;
    const mz = (a.pos[1] + b.pos[1]) / 2;
    const base = { owner: `edge:${e.id}`, region: a.region, layer: 'static' as const };
    if (e.tags?.includes('chain')) {
      const n = Math.floor((len - 1.6) / 0.4);
      for (let i = 0; i <= n; i++) {
        const f = (0.8 + i * 0.4) / len;
        parts.push(
          ...place(
            [
              {
                shape: 'box',
                at: [0, 0, 0],
                size: [0.4, 0.09, i % 2 ? 0.08 : 0.2],
                colour: 'rust',
              },
            ],
            a.pos[0] + dx * f,
            a.pos[1] + dz * f,
            rot,
            base,
          ),
        );
      }
    } else if ((ka === 'steps' || kb === 'steps') && ka !== 'room' && kb !== 'room') {
      // the steps down: terraces falling from the top place to the bottom one
      const top = ka === 'steps' ? a : b;
      const n = Math.max(2, Math.floor(len / 0.8));
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        const t = top === a ? f : 1 - f;
        const h = 0.05 + 0.6 * (1 - f);
        parts.push(
          ...place(
            [{ shape: 'box', at: [0, 0, 0], size: [len / n + 0.02, h, 2.8], colour: 'stone' }],
            a.pos[0] + dx * t,
            a.pos[1] + dz * t,
            rot,
            base,
          ).map((p) => ({ ...p, cast: i % 4 === 0 })),
        );
      }
    } else if (!(ka === 'room' && kb === 'room') && !(ka === 'shore' && kb === 'shore')) {
      const width = e.door ? DOOR_RIBBON_W : RIBBON_W;
      parts.push(
        ...place(
          [{ shape: 'box', at: [0, 0, 0], size: [len, 0.025, width], colour: 'path' }],
          mx,
          mz,
          rot,
          base,
        ).map((p) => ({ ...p, cast: false })),
      );
    }
    if (e.when)
      parts.push(
        ...place(propParts('barrier', renderRandom(seedOf(e.id))), mx, mz, rot + Math.PI / 2, {
          ...base,
          layer: `closed:${e.id}`,
        }),
      );
  }

  // --- objects: their props, at a spot of their place ----------------------------------------------
  const objects: Record<string, ObjectSpot> = {};
  const perNode: Record<string, number> = {};
  for (const o of c.objects) {
    const n = c.node[o.node];
    const kind = scenery.objects[o.id];
    if (!n || !kind) continue;
    const i = (perNode[o.node] = (perNode[o.node] ?? 0) + 1) - 1;
    const big = kind === 'boat' || kind === 'chain';
    const r = big ? 0 : n.region === 'flat' ? 1.0 : 1.7;
    const a = (i * 2 * Math.PI) / 5 + 0.6;
    const x = n.pos[0] + r * Math.cos(a);
    const z = n.pos[1] + r * Math.sin(a);
    const rnd = renderRandom(seedOf(o.id));
    const base = { owner: `object:${o.id}`, region: n.region, layer: `object:${o.id}` as const };
    const raised = n.indoor && STAND_KINDS.has(kind);
    const rot = kind === 'boat' ? 0.35 : rnd() * 0.6 - 0.3;
    if (raised) parts.push(...place(stand(), x, z, rot, base));
    const own = place(propParts(kind, rnd), x, z, rot, base, raised ? STAND_H : 0);
    parts.push(...own);
    const top = Math.max(...own.map((p) => p.at[1] + p.size[1]));
    objects[o.id] = {
      x: round(x),
      y: round(top),
      z: round(z),
      r: kind === 'boat' ? 2.8 : kind === 'chain' ? 1.2 : 0.7,
    };
  }

  // --- decoration ------------------------------------------------------------------------------------
  scenery.decor.forEach((d, i) => {
    const near = nearest(c, d.at[0], d.at[1]);
    parts.push(
      ...place(
        propParts(d.kind, renderRandom(seedOf(`decor:${i}`))),
        d.at[0],
        d.at[1],
        (d.rot ?? 0) * DEG,
        {
          owner: `decor:${i}`,
          region: near,
          layer: 'static',
        },
      ),
    );
  });

  // --- the ground: grass, sand, the sea, the backdrop beyond the map ---------------------------------
  const box = (
    r: string,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    y: number,
    colour: Local['colour'],
  ) =>
    place(
      [{ shape: 'box', at: [0, y, 0], size: [x1 - x0, 0.04, z1 - z0], colour }],
      (x0 + x1) / 2,
      (z0 + z1) / 2,
      0,
      { owner: 'ground', region: r, layer: 'static' },
    ).map((p) => ({ ...p, cast: false }));
  const ext = (region: string) => {
    const ns = c.nodes.filter((n) => region === '*' || n.region === region);
    return {
      x0: Math.min(...ns.map((n) => n.pos[0])),
      x1: Math.max(...ns.map((n) => n.pos[0])),
      z0: Math.min(...ns.map((n) => n.pos[1])),
      z1: Math.max(...ns.map((n) => n.pos[1])),
    };
  };
  const all = ext('*');
  const beach = ext('beach');
  const shoreZ = beach.z0 - 8; // where the town's grass gives way to sand
  const seaZ = beach.z1 + 5; // the waterline
  parts.push(...box('ground', all.x0 - 14, all.z0 - 12, all.x1 + 16, shoreZ, -0.04, 'grass'));
  parts.push(...box('ground', all.x0 - 14, shoreZ, all.x1 + 16, seaZ + 2, -0.035, 'sand'));
  parts.push(
    ...place(
      [{ shape: 'box', at: [0, -0.3, 0], size: [all.x1 - all.x0 + 160, 0.04, 70], colour: 'sea' }],
      (all.x0 + all.x1) / 2,
      seaZ + 35,
      0,
      { owner: 'ground', region: 'ground', layer: 'sea' },
    ).map((p) => ({ ...p, cast: false })),
  );
  parts.push(
    ...box('ground', all.x0 - 400, all.z0 - 400, all.x1 + 400, seaZ + 400, -0.5, 'backdrop'),
  );

  const flatRooms = rooms.map((r) => {
    const [w, d] = footprint(r.id);
    return [r.pos[0] - w / 2, r.pos[1] - d / 2, r.pos[0] + w / 2, r.pos[1] + d / 2] as const;
  });
  const indoor: World['indoor'] = [
    Math.min(...flatRooms.map((r) => r[0])),
    Math.min(...flatRooms.map((r) => r[1])),
    Math.max(...flatRooms.map((r) => r[2])),
    Math.max(...flatRooms.map((r) => r[3])),
  ];
  return { parts, objects, indoor, kinds };
}

/** A room's walls: full height at the back and outer sides, knee height toward the camera and between
 * rooms, with a doorway on each side an edge leaves by. */
function roomWalls(
  c: Content,
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  base: Pick<Part, 'owner' | 'region' | 'layer'>,
  inRoom: (x: number, z: number, except: string) => boolean,
): Part[] {
  type Side = 'n' | 's' | 'w' | 'e';
  const doors: Record<Side, number[]> = { n: [], s: [], w: [], e: [] };
  for (const { to } of c.adj[id] ?? []) {
    const o = c.node[to];
    if (!o) continue;
    const dx = o.pos[0] - x;
    const dz = o.pos[1] - z;
    if (Math.abs(dx) > Math.abs(dz)) doors[dx > 0 ? 'e' : 'w'].push(o.pos[1]);
    else doors[dz > 0 ? 's' : 'n'].push(o.pos[0]);
  }
  const out: Part[] = [];
  const sides: {
    side: Side;
    along: 'x' | 'z';
    at: number;
    from: number;
    to: number;
    out: number;
  }[] = [
    { side: 'n', along: 'x', at: z - d / 2, from: x - w / 2, to: x + w / 2, out: -1 },
    { side: 's', along: 'x', at: z + d / 2, from: x - w / 2, to: x + w / 2, out: 1 },
    { side: 'w', along: 'z', at: x - w / 2, from: z - d / 2, to: z + d / 2, out: -1 },
    { side: 'e', along: 'z', at: x + w / 2, from: z - d / 2, to: z + d / 2, out: 1 },
  ];
  for (const s of sides) {
    const pt = (u: number, off: number): [number, number] =>
      s.along === 'x' ? [u, s.at + off * s.out] : [s.at + off * s.out, u];
    const interior = [0.25, 0.5, 0.75].some((f) => {
      const [px, pz] = pt(s.from + (s.to - s.from) * f, 0.4);
      return inRoom(px, pz, id);
    });
    const h = s.side === 's' || interior ? KNEE_H : WALL_H;
    const gaps = doors[s.side]
      .map((u) => Math.min(s.to - DOORWAY / 2 - 0.2, Math.max(s.from + DOORWAY / 2 + 0.2, u)))
      .sort((p, q) => p - q);
    let u0 = s.from;
    for (const g of [...gaps, null]) {
      const u1 = g === null ? s.to : g - DOORWAY / 2;
      if (u1 - u0 > 0.05) {
        const mid = (u0 + u1) / 2;
        const [px, pz] = pt(mid, 0);
        const size: [number, number, number] =
          s.along === 'x' ? [u1 - u0, h, WALL_T] : [WALL_T, h, u1 - u0];
        out.push(
          ...place([{ shape: 'box', at: [0, 0, 0], size, colour: 'plaster' }], px, pz, 0, base),
        );
      }
      if (g !== null) u0 = g + DOORWAY / 2;
    }
  }
  return out;
}

/** A town building behind its place, its front (door, windows, a sign for a shop) facing `facing`. */
function building(
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  s: SceneryPlace | undefined,
  tags: readonly string[],
  base: Pick<Part, 'owner' | 'region' | 'layer'>,
  rnd: () => number,
): Part[] {
  const h = s?.height ?? BUILDING_H;
  const facing = (s?.facing ?? 0) * DEG;
  const roof = s?.roof ?? 'gable';
  const tint = 1 + (rnd() * 2 - 1) * ROOF_VARIATION;
  const local: Local[] = [
    { shape: 'box', at: [0, 0, 0], size: [w, h, d], colour: 'plaster' },
    { shape: 'box', at: [0, 0, d / 2], size: [1.0, 1.9, 0.12], colour: 'woodDark' },
    { shape: 'box', at: [-w / 4 - 0.3, 1.2, d / 2], size: [0.9, 0.9, 0.1], colour: 'glass' },
    { shape: 'box', at: [w / 4 + 0.3, 1.2, d / 2], size: [0.9, 0.9, 0.1], colour: 'glass' },
  ];
  if (roof === 'gable') {
    const ridgeAlongX = w > d;
    local.push({
      shape: 'gable',
      at: [0, h, 0],
      size: ridgeAlongX
        ? [d + 0.5, Math.min(w, d) * 0.45, w + 0.5]
        : [w + 0.5, Math.min(w, d) * 0.45, d + 0.5],
      rot: ridgeAlongX ? Math.PI / 2 : 0,
      colour: 'roof',
      tint,
    });
  } else if (roof === 'flat')
    local.push({
      shape: 'box',
      at: [0, h, 0],
      size: [w + 0.3, 0.25, d + 0.3],
      colour: 'roof',
      tint,
    });
  if (tags.includes('shop'))
    local.push(
      { shape: 'box', at: [0, 2.15, d / 2 + 0.05], size: [2.2, 0.55, 0.1], colour: 'wood' },
      { shape: 'box', at: [0, 2.25, d / 2 + 0.1], size: [1.8, 0.3, 0.04], colour: 'clothRed' },
    );
  // the building stands behind its place: the place is at its door
  const cx = x - Math.sin(facing) * (d / 2 + 1);
  const cz = z - Math.cos(facing) * (d / 2 + 1);
  return place(local, cx, cz, facing, base);
}

function nearest(c: Content, x: number, z: number): string {
  let best = c.nodes[0]?.region ?? 'ground';
  let dist = Infinity;
  for (const n of c.nodes) {
    const d = (n.pos[0] - x) ** 2 + (n.pos[1] - z) ** 2;
    if (d < dist) {
      dist = d;
      best = n.region;
    }
  }
  return best;
}

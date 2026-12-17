// The alpha scene (M8.6, docs/art-brief.md §A, 06 §2.1): a real 3D world view drawn by three.js's
// WebGPURenderer (its own WebGL2 fallback), generated from map.json and scenery.json. Every rule of 06 §2
// holds: the fog, the lantern, ghosts with the display budget, clusters and the focus layer (../view.ts,
// shared with the graybox), objects, rain, barriers, the lure, Gaze, held targets, assist markers, speech
// bubbles, pan, zoom and follow. It draws what the view says and decides nothing.
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  Group,
  InstancedMesh,
  Line,
  LineBasicNodeMaterial,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  NormalBlending,
  OrthographicCamera,
  PCFShadowMap,
  Plane,
  PlaneGeometry,
  Raycaster,
  RingGeometry,
  Scene,
  Vector2,
  Vector3,
  VSMShadowMap,
  WebGPURenderer,
  type Material,
  type Object3D,
} from 'three/webgpu';
import {
  attribute,
  color,
  float,
  fract,
  hash,
  instanceIndex,
  materialColor,
  materialOpacity,
  mix,
  mrt,
  positionLocal,
  sin,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Content } from '../../content/schemas/content';
import type { Scenery } from '../../content/schemas/scenery';
import type { Tuning } from '../../content/schemas/tuning';
import type { CatId, NodeId } from '../../sim/types';
import type { Highlight, Pick, SceneRenderer, SceneView } from '../SceneRenderer';
import { pulseLit, pulseOf } from '../pulse';
import { areasOf, focusMarkers, lerp, markersOf, type Area, type Marker } from '../view';
import { renderRandom } from '../random';
import { propParts } from './build/props';
import { place } from './build/parts';
import { buildWorld } from './build/world';
import { CAT_H, NECK, TAIL_ROOT, figureGeometry, type FigureGeometry } from './cats/figure';
import { poseOf } from './cats/poses';
import { createLight } from './light';
import { geometryOf, groups, solidOf } from './mesh';
import { MAGIC, WORLD } from './palette';
import { createPipeline, type Pipeline } from './pipeline';

const PPM = 1_000_000;
const PITCH = (55 * Math.PI) / 180; // camera elevation above the ground, as the graybox
const VIEW_M = 60; // metres shown top to bottom at zoom 1
const ZOOM = { min: 0.4, max: 5 };
const CAT_PX = 30; // a cat is drawn at least this tall on screen, so it reads when zoomed out
const FOCUS_FADE_MS = 250;
const MAX_BUBBLES = 3;
const LABELS_FROM_ZOOM = 0.75;
const MAGNIFY_PX = 70;
const MAGNIFY_SCALE = 1.4;
const DIM = 0.3; // what is not a valid target while something is held
const WORLD_DIM = 0.82; // the world while something is held
const TURN_HOLD_MS = 180; // a cat that stops holds still this long before it turns
const SQUASH_MS = 220;
const WALK_MPS = 0.05; // slower than this is standing
const RAIN_SPAN = 45; // metres around the view's centre the rain streaks cover

const placeSize = (c: Content, id: NodeId) => (c.node[id]?.region === 'flat' ? 3 : 5);

type FloatUniform = ReturnType<typeof uniform<'float'>>;

export interface AlphaOptions {
  onPan: () => void;
  seed: number;
  /** The game's tuning now (the debug panel's Tuning tab changes it). */
  tuning: () => Tuning;
}

/** One drawn cat: a figure from the pool. */
interface Figure {
  group: Group;
  body: Mesh;
  head: Mesh;
  tail: Mesh;
  box: Mesh;
  proxy: Mesh;
  solid: MeshLambertNodeMaterial;
  dim: FloatUniform;
  ghost: MeshBasicNodeMaterial;
  focus: MeshBasicNodeMaterial;
}

/** What a solid cat was doing last frame (walking, turning, stopping). */
interface Motion {
  x: number;
  z: number;
  heading: number;
  walked: number;
  walking: boolean;
  stoppedAt: number;
  settleAt: number;
  solid: boolean;
}

export function createAlphaRenderer(
  c: Content,
  scenery: Scenery,
  opts: AlphaOptions,
): SceneRenderer {
  const knobs = opts.tuning().render;
  const scene = new Scene();
  const backdrop = { dry: new Color(WORLD.backdrop.sunny), rain: new Color(WORLD.backdrop.rain) };
  scene.background = backdrop.dry.clone();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 20, 240);
  const target = new Vector3(3, 0, 6);
  let zoom = 0.9;
  let canvasEl: HTMLCanvasElement | null = null;
  let gpu: WebGPURenderer | null = null;
  let pipeline: Pipeline | null = null;
  const css = new CSS2DRenderer();
  let size = { w: 1, h: 1 };
  let time = 0;
  let frames = 0;
  const random = renderRandom(opts.seed);

  // --- uniforms the whole scene shares ---------------------------------------------------------------
  const uRain = uniform(0);
  const uWorldDim = uniform(1);
  const uTime = uniform(0);
  const uRainCentre = uniform(new Vector2());
  const world = buildWorld(c, scenery);
  const [ix0, iz0, ix1, iz1] = world.indoor;

  // --- the generated world -------------------------------------------------------------------------
  const rainColour = () => mix(attribute('color', 'vec3'), attribute('colorRain', 'vec3'), uRain);
  const worldMat = new MeshLambertNodeMaterial({ flatShading: true });
  worldMat.colorNode = rainColour().mul(uWorldDim);
  const puddleMat = new MeshLambertNodeMaterial({ transparent: true, depthWrite: false });
  puddleMat.colorNode = attribute('color', 'vec3');
  puddleMat.opacityNode = uRain.mul(0.75);
  const objectMeshes: Record<
    string,
    { mesh: Mesh; mat: MeshLambertNodeMaterial; pulse: FloatUniform }
  > = {};
  const barriers: Record<string, { mesh: Mesh; mat: MeshLambertNodeMaterial }> = {};
  for (const [key, parts] of groups(world.parts)) {
    if (key === 'sea') continue;
    const geometry = geometryOf(parts.map(solidOf));
    if (!geometry) continue;
    if (key.startsWith('object:') || key.startsWith('closed:')) {
      const mat = new MeshLambertNodeMaterial({ flatShading: true, transparent: true });
      const pulse = uniform(1);
      mat.colorNode = rainColour().mul(pulse).mul(uWorldDim);
      const mesh = new Mesh(geometry, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
      if (key.startsWith('object:')) objectMeshes[key.slice(7)] = { mesh, mat, pulse };
      else barriers[key.slice(7)] = { mesh, mat };
      continue;
    }
    const mesh = new Mesh(geometry, key === 'puddle' ? puddleMat : worldMat);
    mesh.receiveShadow = true;
    mesh.castShadow = key.endsWith('|1');
    if (key === 'puddle') mesh.renderOrder = 1;
    scene.add(mesh);
  }
  // the sea: a plane with slow waves (a vertex offset in TSL), still with reduced motion
  const seaPart = world.parts.find((p) => p.layer === 'sea');
  if (seaPart) {
    const sea = new Mesh(
      new PlaneGeometry(seaPart.size[0], seaPart.size[2], 120, 40),
      new MeshLambertNodeMaterial({ flatShading: true }),
    );
    const mat = sea.material;
    mat.colorNode = mix(color(WORLD.sea.sunny), color(WORLD.sea.rain), uRain);
    mat.positionNode = positionLocal.add(
      vec3(
        0,
        0,
        sin(positionLocal.x.mul(0.22).add(uTime.mul(0.9)))
          .mul(0.14)
          .add(sin(positionLocal.y.mul(0.35).add(uTime.mul(0.6))).mul(0.08)),
      ),
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(seaPart.at[0], seaPart.at[1], seaPart.at[2]);
    sea.receiveShadow = true;
    scene.add(sea);
  }

  // --- light ----------------------------------------------------------------------------------------
  const light = createLight(knobs.shadowMapSize, knobs.softShadows === 'pcf' ? 1 : 3);
  scene.add(light.sun, light.sun.target, light.sky);

  // --- rain: streaks over the view, outside the flat ------------------------------------------------
  const maxStreaks = Math.max(1, knobs.rainStreaks);
  const streakMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  streakMat.color = new Color('#7d93ab');
  streakMat.opacity = 0.5;
  {
    const i = float(instanceIndex);
    const x = uRainCentre.x.add(hash(i.add(1)).mul(2).sub(1).mul(RAIN_SPAN));
    const z = uRainCentre.y.add(hash(i.add(17)).mul(2).sub(1).mul(RAIN_SPAN));
    const y = fract(hash(i.add(31)).sub(uTime.mul(0.9))).mul(14);
    const inside = x
      .greaterThan(ix0)
      .and(x.lessThan(ix1))
      .and(z.greaterThan(iz0))
      .and(z.lessThan(iz1));
    streakMat.positionNode = positionLocal.add(vec3(x, inside.select(float(-60), y), z));
  }
  noGlow(streakMat);
  const streaks = new InstancedMesh(new BoxGeometry(0.03, 0.75, 0.03), streakMat, maxStreaks);
  streaks.frustumCulled = false;
  streaks.count = 0;
  scene.add(streaks);

  // --- picking proxies: a ground tile per place, a box per object, a capsule per drawn cat -----------
  const hidden = new MeshBasicNodeMaterial();
  hidden.visible = false;
  const placeTiles: Mesh[] = [];
  for (const n of c.nodes) {
    const s = placeSize(c, n.id);
    const tile = new Mesh(new BoxGeometry(s, 0.4, s), hidden);
    tile.position.set(n.pos[0], 0.2, n.pos[1]);
    tile.userData = { pick: { kind: 'place', id: n.id } satisfies Pick };
    scene.add(tile);
    placeTiles.push(tile);
  }
  const objectProxies: Record<string, Mesh> = {};
  for (const o of c.objects) {
    const spot = world.objects[o.id];
    if (!spot) continue;
    const box = new Mesh(new BoxGeometry(spot.r * 2, Math.max(0.6, spot.y), spot.r * 2), hidden);
    box.position.set(spot.x, Math.max(0.6, spot.y) / 2, spot.z);
    box.userData = { pick: { kind: 'object', id: o.id } satisfies Pick };
    scene.add(box);
    objectProxies[o.id] = box;
  }

  // --- labels (the graybox's classes, so the theme and the tests read them the same) ----------------
  const labels: Record<string, CSS2DObject> = {};
  for (const n of c.nodes) {
    const label = cssLabel('scene-label');
    label.position.set(n.pos[0], 0.5, n.pos[1] + placeSize(c, n.id) / 2 + 0.6);
    scene.add(label);
    labels[`node:${n.id}`] = label;
  }
  const cssPool: Record<string, CSS2DObject[]> = { cluster: [], bubble: [], name: [], story: [] };
  const cssAt = (kind: string, i: number): CSS2DObject => {
    const pool = cssPool[kind] ?? [];
    let o = pool[i];
    if (!o) {
      o = cssLabel(`scene-${kind}`);
      scene.add(o);
      pool.push(o);
      cssPool[kind] = pool;
    }
    o.visible = true;
    return o;
  };
  const hideFrom = (kind: string, i: number) => {
    for (const o of (cssPool[kind] ?? []).slice(i)) o.visible = false;
  };

  // --- cats: a figure per cat and kind, drawn from a pool -------------------------------------------
  const shapes: Record<CatId, { solid: FigureGeometry; ghost: FigureGeometry }> = {};
  for (const def of c.cats)
    shapes[def.id] = {
      solid: figureGeometry(def.look, false),
      ghost: figureGeometry(def.look, true),
    };
  const boxGeometry = geometryOf(
    place(
      propParts('box', () => 0.5),
      0,
      0,
      0,
      { owner: 'cat', region: 'cat', layer: 'static' },
    ).map((p) => solidOf({ ...p, size: [p.size[0] * 1.15, p.size[1] * 0.9, p.size[2] * 1.5] })),
  );
  const proxyGeometry = new CapsuleGeometry(0.45, 0.5, 4, 8).translate(0, 0.65, 0);
  const figures: Figure[] = [];
  const figureAt = (i: number): Figure => {
    let f = figures[i];
    if (!f) {
      const dim = uniform(1);
      const solid = new MeshLambertNodeMaterial({ flatShading: true });
      solid.colorNode = attribute('color', 'vec3').mul(dim);
      const ghost = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      ghost.color = new Color(MAGIC.ghost);
      ghost.mrtNode = mrt({ emissive: vec4(materialColor.mul(materialOpacity).mul(0.8), 1) });
      const focus = new MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        blending: NormalBlending,
      });
      focus.color = new Color(MAGIC.ghost);
      focus.mrtNode = mrt({ emissive: vec4(materialColor.mul(materialOpacity).mul(0.5), 1) });
      const group = new Group();
      const first = c.cats[0];
      const geo = first ? shapes[first.id]?.solid : undefined;
      const body = new Mesh(geo?.body, solid);
      const head = new Mesh(geo?.head, solid);
      const tail = new Mesh(geo?.tail, solid);
      const box = new Mesh(boxGeometry ?? undefined, worldMat);
      const proxy = new Mesh(proxyGeometry, hidden);
      box.castShadow = true; // body, head and tail cast only while solid (set each frame)
      group.add(body, head, tail, box, proxy);
      scene.add(group);
      f = { group, body, head, tail, box, proxy, solid, dim, ghost, focus };
      figures.push(f);
    }
    f.group.visible = true;
    return f;
  };
  const motions: Record<CatId, Motion> = {};
  // the lure: a glowing cat (06 §2, art brief: glow only for magic)
  const glow = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  glow.color = new Color(MAGIC.glow);
  glow.mrtNode = mrt({ emissive: vec4(materialColor.mul(materialOpacity).mul(1.6), 1) });
  const lureFigures: Group[] = [];
  const lureAt = (i: number): Group => {
    let g = lureFigures[i];
    if (!g) {
      g = new Group();
      const first = c.cats[0];
      const geo = first ? shapes[first.id]?.ghost : undefined;
      const body = new Mesh(geo?.body, glow);
      const head = new Mesh(geo?.head, glow);
      head.position.set(...NECK);
      const tail = new Mesh(geo?.tail, glow);
      tail.position.set(...TAIL_ROOT);
      tail.rotation.x = -0.3;
      g.add(body, head, tail);
      scene.add(g);
      lureFigures.push(g);
    }
    g.visible = true;
    return g;
  };

  // --- rings on the ground: held targets, focus, assist, Gaze and the lure (these glow) -------------
  const ringGeometry = new RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2);
  const rings: { mesh: Mesh; mat: MeshBasicNodeMaterial; glow: FloatUniform }[] = [];
  const ringAt = (i: number, radius: number, colour: string, opacity: number, glows = false) => {
    let r = rings[i];
    if (!r) {
      const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      const g = uniform(0);
      mat.mrtNode = mrt({ emissive: vec4(materialColor.mul(materialOpacity).mul(g), 1) });
      const mesh = new Mesh(ringGeometry, mat);
      mesh.renderOrder = 6;
      scene.add(mesh);
      r = { mesh, mat, glow: g };
      rings.push(r);
    }
    r.mesh.visible = true;
    r.mesh.scale.setScalar(radius);
    r.mat.color.set(colour);
    r.mat.opacity = opacity;
    r.glow.value = glows ? 1.2 : 0;
    return r.mesh;
  };

  // --- the previous path (06 §6) ----------------------------------------------------------------------
  const pathMat = new LineBasicNodeMaterial({ color: '#4f63a8', transparent: true, opacity: 0.55 });
  noGlow(pathMat);
  const path = new Line(
    new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]),
    pathMat,
  );
  path.renderOrder = 7;
  path.visible = false;
  scene.add(path);
  let drawnPath: SceneView['previousPath'] = null;

  const areas: Area[] = [];
  let held: Highlight | null = null;
  let last: SceneView | null = null;
  const drawn: Record<CatId, { x: number; y: number; z: number; opacity: number }> = {};
  const raycaster = new Raycaster();
  const ground = new Plane(new Vector3(0, 1, 0), 0);
  function groundAt(px: number, py: number): Vector3 | null {
    raycaster.setFromCamera(new Vector2((px / size.w) * 2 - 1, -(py / size.h) * 2 + 1), camera);
    return raycaster.ray.intersectPlane(ground, new Vector3());
  }
  function worldOf(t: Pick): Vector3 | null {
    if (t.kind === 'object') {
      const s = world.objects[t.id];
      return s ? new Vector3(s.x, s.y, s.z) : null;
    }
    if (t.kind === 'place') {
      const p = c.node[t.id]?.pos;
      return p ? new Vector3(p[0], 0.4, p[1]) : null;
    }
    const d = drawn[t.id];
    if (d) return new Vector3(d.x, d.y, d.z);
    const g = last?.frame.cats[t.id]?.[0];
    return g ? new Vector3(g.pos[0], 0.6, g.pos[1]) : null;
  }

  // --- the focus layer's trajectory choice ----------------------------------------------------------
  const focus = { k: 0, prev: -1, since: 0, last: -Infinity };
  const pulses: Record<string, { cycle: number; phase: number }> = {};

  // --- camera (as the graybox: orthographic, fixed 3/4, pan, zoom, follow) ---------------------------
  const xs = c.nodes.map((n) => n.pos[0]);
  const zs = c.nodes.map((n) => n.pos[1]);
  const bounds = {
    x0: Math.min(...xs) - 10,
    x1: Math.max(...xs) + 10,
    z0: Math.min(...zs) - 10,
    z1: Math.max(...zs) + 10,
  };
  const wpp = () => VIEW_M / zoom / size.h;
  function placeCamera() {
    target.x = Math.min(bounds.x1, Math.max(bounds.x0, target.x));
    target.z = Math.min(bounds.z1, Math.max(bounds.z0, target.z));
    const halfH = VIEW_M / 2 / zoom;
    const halfW = halfH * (size.w / size.h);
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
    camera.position.set(target.x, 100 * Math.sin(PITCH), target.z + 100 * Math.cos(PITCH));
    camera.lookAt(target);
    camera.updateMatrixWorld();
    if (canvasEl)
      canvasEl.dataset['camera'] =
        `${target.x.toFixed(1)},${target.z.toFixed(1)},${zoom.toFixed(2)}`;
  }
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const onDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [p, q] = [...pointers.values()];
      if (!p || !q) return;
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (pinch > 0) zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, (zoom * d) / pinch));
      pinch = d;
      placeCamera();
      return;
    }
    const dx = e.clientX - before.x;
    const dy = e.clientY - before.y;
    if (dx === 0 && dy === 0) return;
    target.x -= dx * wpp();
    target.z -= (dy * wpp()) / Math.sin(PITCH);
    placeCamera();
    opts.onPan();
  };
  const onUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = 0;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, zoom * Math.exp(-e.deltaY * 0.0015)));
    placeCamera();
  };

  // --- one cat --------------------------------------------------------------------------------------
  /** Poses a figure for a marker: activity pose, walking bounce, stop squash, turns, interrupts. */
  function poseFigure(
    f: Figure,
    m: Marker,
    scale: number,
    motion: boolean,
    now: number,
    near: Marker[],
  ) {
    const pose = poseOf(m.ghost.activity);
    let heading: number;
    let bounce = 0;
    let squash = 1;
    if (m.solid && !m.focus) {
      const st = (motions[m.cat] ??= {
        x: m.x,
        z: m.z,
        heading: 0,
        walked: 0,
        walking: false,
        stoppedAt: -Infinity,
        settleAt: -Infinity,
        solid: true,
      });
      if (!st.solid) st.settleAt = now; // a collapse: the ghost settles into the cat
      st.solid = true;
      const dx = m.x - st.x;
      const dz = m.z - st.z;
      const step = Math.hypot(dx, dz);
      const walking = step > WALK_MPS * 0.016 && step < 3;
      if (st.walking && !walking) st.stoppedAt = now;
      st.walking = walking;
      st.walked += step;
      let goal = st.heading;
      if (walking) goal = Math.atan2(dx, dz);
      else if (now - st.stoppedAt > TURN_HOLD_MS) {
        if (pose.face === 'out') goal = 0;
        else if (pose.face === 'cat') {
          const other = near.find((o) => o.cat !== m.cat && o.solid);
          if (other) goal = Math.atan2(other.x - m.x, other.z - m.z);
        }
      }
      let d = goal - st.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      st.heading += d * Math.min(1, (walking ? 0.25 : 0.12) * (motion ? 1 : 8));
      st.x = m.x;
      st.z = m.z;
      heading = st.heading;
      if (motion) {
        if (walking) bounce = Math.abs(Math.sin(st.walked * 4.2)) * 0.09;
        const since = Math.min(now - st.stoppedAt, now - st.settleAt);
        if (since < SQUASH_MS) squash = 1 - 0.14 * Math.sin((since / SQUASH_MS) * Math.PI);
      }
    } else {
      const st = motions[m.cat];
      if (st && !m.focus) st.solid = false;
      heading = pose.face === 'out' ? 0 : (m.ghost.node.length % 7) * 0.4; // ghosts rest still
    }
    const hop = m.ghost.interrupt !== null && motion ? Math.abs(Math.sin(time * 9)) * 0.12 : 0;
    const bob = motion && pose.bob > 0 ? (Math.sin(time * 5) * 0.5 + 0.5) * pose.bob : 0;
    f.group.rotation.y = heading;
    f.group.scale.setScalar(scale);
    f.body.position.set(0, pose.lift + bounce + hop + bob, 0);
    f.body.scale.set(pose.scale[0] / Math.sqrt(squash), pose.scale[1] * squash, pose.scale[2]);
    f.body.rotation.x = pose.pitch;
    const ny = NECK[1] * pose.scale[1] * squash;
    const nz = NECK[2] * pose.scale[2];
    const cp = Math.cos(pose.pitch);
    const sp = Math.sin(pose.pitch);
    f.head.position.set(
      pose.head[0],
      ny * cp - nz * sp + pose.head[1] + pose.lift + bounce + hop + bob,
      ny * sp + nz * cp + pose.head[2],
    );
    f.head.rotation.set(pose.nod - (m.ghost.interrupt !== null ? 0.25 : 0), pose.turn, 0);
    const ty = TAIL_ROOT[1] * pose.scale[1] * squash;
    const tz = TAIL_ROOT[2] * pose.scale[2];
    f.tail.position.set(0, ty * cp - tz * sp + pose.lift + bounce + hop, ty * sp + tz * cp);
    f.tail.rotation.x = -pose.tail;
    f.tail.scale.setScalar(m.ghost.interrupt !== null ? 1.5 : 1);
    f.box.visible = pose.box;
  }

  // --- one frame ------------------------------------------------------------------------------------
  function render(view: SceneView, dtMs: number) {
    if (!gpu || !pipeline) return;
    const tuning = opts.tuning().render;
    const motion = !view.settings.reducedMotion;
    time += dtMs / 1000;
    const now = time * 1000;
    if (motion) uTime.value = time;
    pipeline.setTime(motion ? time : 0);
    pipeline.setKnobs(tuning);
    const revealed = view.revealed;

    // follow, in the middle of the part of the canvas the drawer leaves free (M8.7)
    const followed = view.lanterns.find((l) => l.cat === view.follow);
    if (followed) {
      const k = Math.min(1, dtMs / 250);
      target.x = lerp(target.x, followed.pos[0] + (view.inset / 2) * wpp(), k);
      target.z = lerp(target.z, followed.pos[1], k);
    }
    placeCamera();

    // the clock and the weather: the sun, the sky, the palette's rain set, streaks, puddles
    const rain = view.frame.rain / PPM;
    uRain.value = rain;
    const [hh, mm] = c.world.startClock.split(':').map(Number);
    const minutes = (hh ?? 0) * 60 + (mm ?? 0) + (view.tick + view.frac) * c.world.tickMinutes;
    light.set(minutes, rain, tuning.sunByClock);
    light.fit(camera, target);
    (scene.background as Color).copy(backdrop.dry).lerp(backdrop.rain, rain);
    streaks.visible = motion && rain > 0;
    streaks.count = Math.min(maxStreaks, Math.round(tuning.rainStreaks * rain));
    uRainCentre.value.set(target.x, target.z);

    // places, labels; the fog is everything outside the lanterns (pipeline.ts)
    const lit = areasOf(c, view, dtMs, areas, (id) => placeSize(c, id) / 2);
    held = view.held;
    last = view;
    uWorldDim.value = held ? WORLD_DIM : 1;
    const hp = held && view.pointer ? groundAt(view.pointer[0], view.pointer[1]) : null;
    const lens: Area | null = hp ? { x: hp.x, z: hp.z, r: MAGNIFY_PX * wpp() } : null;
    const validObjects = held ? new Set(held.objects) : null;
    const validCats = held ? new Set(held.cats) : null;
    const inLantern = (x: number, z: number) =>
      lit.some((l) => (l.x - x) ** 2 + (l.z - z) ** 2 <= l.r * l.r);
    for (const n of c.nodes) {
      const label = labels[`node:${n.id}`];
      if (!label) continue;
      label.visible = revealed.has(n.id) && zoom >= LABELS_FROM_ZOOM;
      label.element.classList.toggle('fogged', !inLantern(n.pos[0], n.pos[1]));
      const text = view.labels[`node:${n.id}`] ?? n.id;
      if (label.element.textContent !== text) label.element.textContent = text;
    }
    for (const [id, b] of Object.entries(barriers)) {
      const p = (view.frame.closed[id] ?? 0) / PPM;
      b.mesh.visible = p > 0;
      b.mat.opacity = p;
    }
    for (const o of c.objects) {
      const m = objectMeshes[o.id];
      if (!m) continue;
      const p = (view.frame.visible[o.id] ?? PPM) / PPM;
      m.mesh.visible = revealed.has(o.node) && p > 0;
      m.mat.opacity = p * (validObjects && !validObjects.has(o.id) ? DIM : 1);
      m.pulse.value = motion ? 1 + 0.12 * Math.sin(time * 2.4) : 1;
      const proxy = objectProxies[o.id];
      if (proxy) proxy.visible = m.mesh.visible;
    }

    // the fog's lantern mask, on screen
    const width = camera.right - camera.left;
    const height = camera.top - camera.bottom;
    pipeline.setLanterns(
      lit.map((a) => {
        const v = new Vector3(a.x, 0, a.z).project(camera);
        return {
          u: (v.x + 1) / 2,
          v: (1 - v.y) / 2,
          ru: a.r / width,
          rv: (a.r * Math.sin(PITCH)) / height,
        };
      }),
      size.w,
    );

    // cats: markers within the display budget, clusters, the focus layer
    const { shown, folded } = markersOf(c, view, lit, lens, target);
    let focusOn = view.settings.focusLayer && motion && view.samples !== null;
    const K = c.tuning.render.focusSamples;
    if (focusOn) {
      const period = 1 / Math.min(3, c.tuning.render.focusLayerHz);
      if (time - focus.last >= period) {
        focus.prev = focus.k;
        focus.k = Math.floor(random() * K);
        focus.since = time;
        focus.last = time;
      }
    }
    const fade = Math.min(1, ((time - focus.since) * 1000) / FOCUS_FADE_MS);
    const focusMarks = focusOn
      ? [...focusMarkers(c, view, focus.prev, 1 - fade), ...focusMarkers(c, view, focus.k, fade)]
      : [];
    if (focusMarks.length === 0) focusOn = false;
    const marks = [...shown, ...focusMarks];
    const spots: Record<string, Marker[]> = {};
    for (const m of shown) (spots[`${Math.round(m.x)},${Math.round(m.z)}`] ??= []).push(m);
    const scale = Math.max(1, (CAT_PX * wpp()) / CAT_H);
    const catW = 0.95 * scale;
    let fi = 0;
    let ri = 0;
    for (const id of Object.keys(drawn)) delete drawn[id];
    for (const m of marks) {
      const f = figureAt(fi++);
      const shape = shapes[m.cat];
      if (!shape) continue;
      const geo = m.solid ? shape.solid : shape.ghost;
      f.body.geometry = geo.body;
      f.head.geometry = geo.head;
      f.tail.geometry = geo.tail;
      const valid = validCats?.has(m.cat) ?? false;
      const dimmed = validCats !== null && !valid;
      const mat: Material = m.focus ? f.focus : m.solid ? f.solid : f.ghost;
      f.body.material = f.head.material = f.tail.material = mat;
      for (const x of [f.body, f.head, f.tail]) x.castShadow = m.solid && !m.focus;
      f.dim.value = dimmed ? 0.45 : 1;
      const shimmer = !m.solid && !m.focus && motion ? 0.85 + 0.15 * Math.sin(time * 3 + fi) : 1;
      f.ghost.opacity = m.opacity * shimmer * (dimmed ? DIM : 1);
      f.focus.opacity = m.opacity;
      const group = m.focus ? undefined : spots[`${Math.round(m.x)},${Math.round(m.z)}`];
      let ox = 0;
      let oz = 0;
      if (group && group.length > 1) {
        const i = group.indexOf(m);
        if (m.magnified && lens) {
          const r = Math.min(lens.r * 0.7, catW * 0.6 * group.length);
          const a = (2 * Math.PI * i) / group.length;
          ox = r * Math.cos(a);
          oz = r * Math.sin(a);
        } else ox = (i - (group.length - 1) / 2) * catW;
      }
      const big = m.magnified && valid ? MAGNIFY_SCALE : 1;
      f.group.position.set(m.x + ox, 0.08, m.z + oz);
      poseFigure(f, m, scale * big, motion, now, shown);
      f.proxy.userData = m.focus ? {} : { pick: { kind: 'cat', id: m.cat } satisfies Pick };
      const y = (CAT_H * scale * big) / 2;
      if (!m.focus && (drawn[m.cat]?.opacity ?? -1) < m.opacity)
        drawn[m.cat] = { x: m.x + ox, y, z: m.z + oz, opacity: m.opacity };
      if (valid && !m.focus)
        ringAt(ri++, catW * 0.6 * big, '#c9594a', 0.5 + 0.5 * m.opacity).position.set(
          m.x + ox,
          0.1,
          m.z + oz,
        );
    }
    for (let i = fi; i < figures.length; i++) {
      const f = figures[i];
      if (f) f.group.visible = false;
    }
    // running effects: a power's glowing cat, a card's faint ring; Gaze rings
    let li = 0;
    for (const fx of view.frame.effects) {
      const p = c.node[fx.place]?.pos;
      if (!p) continue;
      if ('power' in fx.source) {
        const g = lureAt(li++);
        g.position.set(p[0], 0.1 + (motion ? 0.15 * Math.sin(time * 2) : 0), p[1] - 1);
        g.scale.setScalar(scale);
        glow.opacity = 0.75 + (motion ? 0.2 * Math.sin(time * 4) : 0);
        ringAt(ri++, fx.radiusM, MAGIC.glow, 0.35, true).position.set(p[0], 0.12, p[1]);
      } else ringAt(ri++, fx.radiusM, '#c9a13a', 0.35).position.set(p[0], 0.12, p[1]);
    }
    for (let i = li; i < lureFigures.length; i++) {
      const g = lureFigures[i];
      if (g) g.visible = false;
    }
    for (const g of view.frame.gazes) {
      const p = c.node[g.place]?.pos;
      if (p) ringAt(ri++, g.radiusM, MAGIC.glow, 0.8, true).position.set(p[0], 0.14, p[1]);
    }
    // while something is held: valid places and objects ringed, the magnifying ring and Gaze's ring
    for (const id of held?.places ?? []) {
      const p = c.node[id]?.pos;
      if (p) ringAt(ri++, placeSize(c, id) * 0.8, '#c9594a', 0.75).position.set(p[0], 0.1, p[1]);
    }
    for (const id of held?.objects ?? []) {
      const s = world.objects[id];
      if (s && objectMeshes[id]?.mesh.visible)
        ringAt(ri++, 0.9, '#c9594a', 0.9).position.set(s.x, 0.12, s.z);
    }
    if (lens) {
      ringAt(ri++, lens.r, MAGIC.ink, 0.3).position.set(lens.x, 0.13, lens.z);
      if (held?.ring)
        ringAt(ri++, held.ring, MAGIC.glow, 0.9, true).position.set(lens.x, 0.15, lens.z);
    }
    const focused = held?.focus ? worldOf(held.focus) : null;
    if (held?.focus && focused) {
      const r =
        held.focus.kind === 'place'
          ? placeSize(c, held.focus.id) * 0.95
          : held.focus.kind === 'cat'
            ? catW * 0.75
            : 1.1;
      ringAt(ri++, r, MAGIC.ink, 1).position.set(focused.x, 0.16, focused.z);
    }
    // assist mode (06 §2): a story marker on its cat and a mark on the objects at its place
    let ai = 0;
    const [lo, hi] = c.tuning.assist.cycleTicks;
    for (const a of view.assist) {
      const at = drawn[a.cat] ?? view.frame.cats[a.cat]?.[0];
      if (!at) continue;
      const [x, z] = 'x' in at ? [at.x, at.z] : at.pos;
      const pulse = (pulses[a.key] ??= pulseOf(a.key, lo, hi));
      const lit2 = motion ? (pulseLit(a.p, view.tick + view.frac, pulse) ? 1 : 0) : a.p / PPM;
      const o = cssAt('story', ai++);
      o.element.textContent = '✦';
      o.element.dataset['story'] = a.key;
      o.element.dataset['lit'] = lit2 > 0 ? 'on' : 'off';
      o.element.classList.toggle('ring', a.ring);
      o.element.style.opacity = String(lit2);
      o.position.set(x, CAT_H * scale * 1.2, z);
      if (lit2 === 0) continue;
      ringAt(ri++, catW * 0.7, '#9a6fd0', 0.9 * lit2).position.set(x, 0.11, z);
      if (a.ring) ringAt(ri++, catW * 0.9, MAGIC.ink, lit2).position.set(x, 0.12, z);
      for (const id of a.objects) {
        const s = world.objects[id];
        if (s && objectMeshes[id]?.mesh.visible)
          ringAt(ri++, 0.95, '#9a6fd0', 0.9 * lit2).position.set(s.x, 0.12, s.z);
      }
    }
    hideFrom('story', ai);
    for (let i = ri; i < rings.length; i++) {
      const r = rings[i];
      if (r) r.mesh.visible = false;
    }

    // clusters, protagonists' names, bubbles
    let ci = 0;
    for (const [node, cats] of Object.entries(folded)) {
      if (cats.size === 0) continue;
      const p = c.node[node]?.pos;
      if (!p) continue;
      const o = cssAt('cluster', ci++);
      o.element.textContent = `+${cats.size}`;
      o.element.classList.toggle('fogged', !inLantern(p[0], p[1]));
      o.position.set(p[0] + placeSize(c, node) / 2, 0.6, p[1] - placeSize(c, node) / 2);
    }
    hideFrom('cluster', ci);
    let ni = 0;
    for (const lt of view.lanterns) {
      const o = cssAt('name', ni++);
      o.element.textContent = view.labels[`cat:${lt.cat}`] ?? lt.cat;
      o.position.set(lt.pos[0], 0.2, lt.pos[1] + 0.7 * scale);
    }
    hideFrom('name', ni);
    const stacks: { key: string; x: number; z: number; texts: string[] }[] = [];
    for (const b of view.bubbles) {
      const m = b.cat ? shown.find((x) => x.cat === b.cat) : undefined;
      const likely = b.cat ? view.frame.cats[b.cat]?.[0]?.pos : undefined;
      const p = m ? [m.x, m.z] : (likely ?? c.node[b.node]?.pos);
      if (!p) continue;
      const key = b.cat ? `cat:${b.cat}` : `node:${b.node}`;
      let st = stacks.find((x) => x.key === key);
      if (!st) stacks.push((st = { key, x: p[0] ?? 0, z: p[1] ?? 0, texts: [] }));
      st.texts.push(b.text);
    }
    let bi = 0;
    for (const st of stacks) {
      const o = cssAt('bubble', bi++);
      const texts = st.texts.slice(-MAX_BUBBLES);
      const joined = texts.join('|');
      if (o.element.dataset['texts'] !== joined) {
        o.element.dataset['texts'] = joined;
        o.element.replaceChildren(
          ...texts.map((text) => {
            const el = document.createElement('div');
            el.className = 'bubble';
            el.textContent = text;
            return el;
          }),
        );
      }
      o.position.set(st.x, CAT_H * scale * 1.15, st.z);
    }
    hideFrom('bubble', bi);

    // the previous path (06 §6)
    path.visible = view.previousPath !== null;
    if (view.previousPath && view.previousPath !== drawnPath) {
      path.geometry.dispose();
      path.geometry = new BufferGeometry().setFromPoints(
        view.previousPath.map(([x, z]) => new Vector3(x, 0.2, z)),
      );
    }
    drawnPath = view.previousPath;

    if (canvasEl) {
      canvasEl.dataset['tick'] = String(view.tick);
      canvasEl.dataset['focus'] = focusOn ? String(focus.k) : 'off';
      canvasEl.dataset['pulse'] = motion ? 'on' : 'off';
      canvasEl.dataset['path'] = view.previousPath ? String(view.previousPath.length) : 'off';
      canvasEl.dataset['rain'] = streaks.visible ? String(streaks.count) : 'off';
    }
    gpu.info.reset();
    pipeline.render();
    if (canvasEl && ++frames % 30 === 0) {
      canvasEl.dataset['drawCalls'] = String(gpu.info.render.drawCalls);
      canvasEl.dataset['triangles'] = String(gpu.info.render.triangles);
    }
    css.render(scene, camera);
  }

  return {
    async mount(canvas) {
      canvasEl = canvas;
      const t = opts.tuning();
      gpu = new WebGPURenderer({ canvas, antialias: false, forceWebGL: t.flags.forceWebGL });
      gpu.info.autoReset = false;
      gpu.setPixelRatio(Math.min(knobs.pixelRatioMax, window.devicePixelRatio));
      gpu.shadowMap.enabled = true;
      gpu.shadowMap.type = knobs.softShadows === 'vsm' ? VSMShadowMap : PCFShadowMap; // 'pcfsoft': PCF with a wider radius (light.ts)
      await gpu.init();
      canvas.dataset['backend'] = isWebGPU(gpu) ? 'webgpu' : 'webgl2';
      canvas.dataset['gpu'] = gpuName();
      pipeline = createPipeline(gpu, scene, camera, knobs);
      const layer = css.domElement;
      layer.className = 'scene-css';
      canvas.parentElement?.appendChild(layer);
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp);
      canvas.addEventListener('pointercancel', onUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      size = { w: Math.max(1, canvas.clientWidth), h: Math.max(1, canvas.clientHeight) };
      gpu.setSize(size.w, size.h, false);
      placeCamera();
      // compile what appears later now, while the loading screen is up: the rain, the lure, Gaze,
      // a ghost and a focus ghost, so the first rain or lure causes no hitch
      const f = figureAt(0);
      const warm: Object3D[] = [lureAt(0), ringAt(0, 1, MAGIC.glow, 1, true)];
      streaks.visible = true;
      streaks.count = 1;
      f.body.material = f.ghost;
      f.head.material = f.focus;
      // one frame through the pipeline (compileAsync would compile against the canvas, which has no
      // glow target, and the ghosts' and the lure's materials write only that)
      pipeline.render();
      for (const o of warm) o.visible = false;
      f.group.visible = false;
      streaks.visible = false;
      streaks.count = 0;
    },
    render,
    pick(x, y) {
      if (!canvasEl) return null;
      const rect = canvasEl.getBoundingClientRect();
      const ndc = new Vector2(
        ((x - rect.left) / rect.width) * 2 - 1,
        -((y - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(
        [
          ...figures.filter((f) => f.group.visible).map((f) => f.proxy),
          ...Object.values(objectProxies).filter((p) => p.visible),
          ...placeTiles,
        ],
        false,
      );
      const picks = hits.flatMap((h) => {
        const p = h.object.userData['pick'] as Pick | undefined;
        return p ? [p] : [];
      });
      const valid = (p: Pick) =>
        held !== null &&
        (p.kind === 'cat'
          ? held.cats.includes(p.id)
          : p.kind === 'object'
            ? held.objects.includes(p.id)
            : held.places.includes(p.id));
      // with nothing held a click only inspects an object, so an object under the pointer wins over a
      // cat figure standing in front of it (the figures are larger than the graybox's markers)
      const object = held === null ? picks.find((p) => p.kind === 'object') : undefined;
      return picks.find(valid) ?? object ?? picks[0] ?? null;
    },
    screenOf(t) {
      const w = worldOf(t);
      if (!w) return null;
      const v = w.project(camera);
      return [((v.x + 1) / 2) * size.w, ((1 - v.y) / 2) * size.h];
    },
    resize(width, height) {
      size = { w: Math.max(1, width), h: Math.max(1, height) };
      gpu?.setSize(size.w, size.h, false);
      css.setSize(size.w, size.h);
      placeCamera();
    },
    dispose() {
      if (canvasEl) {
        canvasEl.removeEventListener('pointerdown', onDown);
        canvasEl.removeEventListener('pointermove', onMove);
        canvasEl.removeEventListener('pointerup', onUp);
        canvasEl.removeEventListener('pointercancel', onUp);
        canvasEl.removeEventListener('wheel', onWheel);
      }
      css.domElement.remove();
      pipeline?.dispose();
      void gpu?.dispose();
      gpu = null;
      pipeline = null;
    },
  };
}

/** Magic glows; everything else writes nothing to the emissive target bloom reads. */
function noGlow(m: MeshBasicNodeMaterial | LineBasicNodeMaterial) {
  m.mrtNode = mrt({ emissive: vec4(0, 0, 0, 1) });
}

function isWebGPU(r: WebGPURenderer): boolean {
  const b: unknown = r.backend;
  return (
    typeof b === 'object' && b !== null && 'isWebGPUBackend' in b && b.isWebGPUBackend === true
  );
}

/** The GPU's name, as the browser gives it (the debug panel's Perf tab, the handoff). */
function gpuName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'unknown';
  // Firefox gives it as RENDERER (its debug extension is deprecated and warns); Chromium and WebKit
  // say only "WebKit WebGL" there and give it through the extension (as frame-time.spec reads it)
  const plain: unknown = gl.getParameter(gl.RENDERER);
  if (typeof plain === 'string' && !/WebKit WebGL/.test(plain)) return plain;
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  const name: unknown = e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : null;
  return typeof name === 'string' ? name : 'unknown';
}

function cssLabel(className: string): CSS2DObject {
  const el = document.createElement('div');
  el.className = className;
  return new CSS2DObject(el);
}

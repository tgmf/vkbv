// The sun and the sky light (M8.6 item 5): the sun's direction, colour and strength follow the clock
// from a small keyframe table (long cool shadows at dawn, short ones at noon, warm low light in the
// evening, dim blue light at night); the sky light carries the shadow tint, so shadows go blue-grey,
// never black. Rain dims the sun. The shadow camera is fitted to what is on screen every frame.
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Matrix4,
  Vector3,
  type OrthographicCamera,
} from 'three/webgpu';
import { MAGIC } from './palette';

interface Key {
  /** Minutes after midnight. */
  at: number;
  /** Elevation and azimuth of the sun in degrees (azimuth: 0 south, 90 east). */
  el: number;
  az: number;
  sun: string;
  sunI: number;
  sky: string;
  skyI: number;
}

// Tuned so that at noon a sunlit top face shows about its palette base value and a face in shadow
// about its shade value (docs/art-brief.md §A).
const KEYS: Key[] = [
  { at: 0, el: 35, az: 200, sun: '#a9b8e6', sunI: 0.35, sky: '#7f8cb8', skyI: 0.75 },
  { at: 5 * 60 + 20, el: 4, az: 75, sun: '#e8c9c0', sunI: 0.6, sky: '#a9b3d4', skyI: 0.85 },
  { at: 7 * 60 + 30, el: 22, az: 105, sun: '#fff0dc', sunI: 1.2, sky: '#d5dcec', skyI: 1.0 },
  { at: 13 * 60, el: 58, az: 160, sun: '#fffaf0', sunI: 1.45, sky: '#dfe4f0', skyI: 1.05 },
  { at: 18 * 60, el: 18, az: 245, sun: '#ffd6a8', sunI: 1.25, sky: '#d8d2dc', skyI: 0.95 },
  { at: 20 * 60 + 30, el: 3, az: 285, sun: '#f0a27a', sunI: 0.55, sky: '#9a9cc0', skyI: 0.8 },
  { at: 22 * 60, el: 35, az: 200, sun: '#a9b8e6', sunI: 0.35, sky: '#7f8cb8', skyI: 0.75 },
];
const NOON = 13 * 60;
const SUN_DISTANCE = 80;
/** How much of the sun the rain takes away, and how much of the sky's tint it greys. */
const RAIN_DIM = 0.6;
const RAIN_SKY = '#c6cbd1';

export interface Light {
  sun: DirectionalLight;
  sky: HemisphereLight;
  /** Sets the light for a clock time (minutes after midnight) and P(rain) in [0, 1]. */
  set(minutes: number, rain: number, byClock: boolean): void;
  /** Fits the shadow camera to the view: the ground under `camera` and a little height above it. */
  fit(camera: OrthographicCamera, target: Vector3): void;
}

const a = new Color();
const b = new Color();
const dir = new Vector3();

/** `blur`: the shadow filter's radius in texels ('pcf' 1, 'pcfsoft' and 'vsm' 3; wider in the rain). */
export function createLight(shadowMapSize: number, blur: number): Light {
  const sun = new DirectionalLight('#ffffff', 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = blur;
  const sky = new HemisphereLight('#ffffff', new Color(MAGIC.shadowTint), 1);

  const corners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const view = new Matrix4();
  const p = new Vector3();

  return {
    sun,
    sky,
    set(minutes, rain, byClock) {
      const m = byClock ? ((minutes % 1440) + 1440) % 1440 : NOON;
      let i = KEYS.findIndex((k) => k.at > m);
      if (i <= 0) i = KEYS.length - 1;
      const k0 = KEYS[i - 1] ?? KEYS[0];
      const k1 = KEYS[i] ?? KEYS[0];
      if (!k0 || !k1) return;
      const f = k1.at === k0.at ? 0 : Math.min(1, Math.max(0, (m - k0.at) / (k1.at - k0.at)));
      const el = ((k0.el + (k1.el - k0.el) * f) * Math.PI) / 180;
      const az = ((k0.az + (k1.az - k0.az) * f) * Math.PI) / 180;
      dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      sun.color.copy(a.set(k0.sun).lerp(b.set(k1.sun), f));
      sun.intensity = (k0.sunI + (k1.sunI - k0.sunI) * f) * (1 - RAIN_DIM * rain);
      sky.color.copy(a.set(k0.sky).lerp(b.set(k1.sky), f)).lerp(b.set(RAIN_SKY), rain * 0.5);
      sky.intensity = (k0.skyI + (k1.skyI - k0.skyI) * f) * (1 + 0.15 * rain);
      sun.shadow.radius = blur + 5 * rain; // softer shadows in the rain
    },
    fit(camera, target) {
      sun.position.copy(target).addScaledVector(dir, SUN_DISTANCE);
      sun.target.position.copy(target);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
      // the view's corners on the ground, in the light's view space
      view.lookAt(sun.position, target, sun.up);
      view.setPosition(sun.position);
      view.invert();
      const xs: number[] = [];
      const ys: number[] = [];
      const zs: number[] = [];
      const ndc: [number, number][] = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      ndc.forEach(([x, y], i) => {
        const c = corners[i];
        if (!c) return;
        // the ray from the camera through this corner, met with the ground
        c.set(x, y, -1).unproject(camera);
        p.set(x, y, 1).unproject(camera);
        const t = c.y / (c.y - p.y);
        c.lerp(p, t);
        for (const h of [0, 6]) {
          const q = p.copy(c).setY(h).applyMatrix4(view);
          xs.push(q.x);
          ys.push(q.y);
          zs.push(q.z);
        }
      });
      const cam = sun.shadow.camera;
      const pad = 4;
      cam.left = Math.min(...xs) - pad;
      cam.right = Math.max(...xs) + pad;
      cam.bottom = Math.min(...ys) - pad;
      cam.top = Math.max(...ys) + pad;
      cam.near = Math.max(0.5, -Math.max(...zs) - 30);
      cam.far = -Math.min(...zs) + 30;
      cam.updateProjectionMatrix();
    },
  };
}

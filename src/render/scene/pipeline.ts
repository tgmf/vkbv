// The alpha scene's post-processing (M8.6 item 6), one RenderPipeline in this order: the scene pass with
// MSAA and multiple render targets (colour, emissive, normals; depth), ambient occlusion (GTAO), bloom fed
// by the emissive target only (ghosts, the lure, Gaze), the fog (everything outside the lanterns blurred
// and washed toward paper, the lantern's edge a thin wobbly line), an optional tilt-shift, then sRGB
// output with no tone mapping so the palette reaches the screen unchanged.
import {
  NoToneMapping,
  RenderPipeline,
  Vector4,
  type Camera,
  type Node,
  type Scene,
} from 'three/webgpu';
import {
  abs,
  atan,
  color,
  dot,
  emissive,
  float,
  length,
  max,
  mix,
  mrt,
  normalView,
  output,
  packNormalToRGB,
  pass,
  sample,
  screenUV,
  sin,
  smoothstep,
  uniform,
  unpackRGBToNormal,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { WebGPURenderer } from 'three/webgpu';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';
import type { Tuning } from '../../content/schemas/tuning';
import { MAGIC } from './palette';

/** The fog's lantern ellipses on screen: centre (u, v from the top left) and radii, in screen units. */
export interface LanternMask {
  u: number;
  v: number;
  ru: number;
  rv: number;
}

export interface Pipeline {
  render(): void;
  /** Up to two lanterns; the rest of the screen is fog. */
  setLanterns(l: readonly LanternMask[], pxPerU: number): void;
  setTime(t: number): void;
  setKnobs(k: Tuning['render']): void;
  dispose(): void;
}

const LINE_PX = 1.6; // the lantern's edge line, in pixels
const FADE = 0.05; // the short fade outside the edge, as a share of the radius
const DESATURATE = 0.5; // the fog halves saturation (docs/art-brief.md §A)

export function createPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: Camera,
  k: Tuning['render'],
): Pipeline {
  renderer.toneMapping = NoToneMapping;
  const scenePass = pass(scene, camera, { samples: k.msaaSamples });
  // only the targets an effect reads: the emissive glow for bloom, normals for AO
  scenePass.setMRT(
    mrt({
      output,
      ...(k.bloom ? { emissive } : {}),
      ...(k.ao ? { normal: packNormalToRGB(normalView) } : {}),
    }),
  );
  const colour = scenePass.getTextureNode('output');
  let lit: Node<'vec3'> = vec3(colour.rgb);
  if (k.ao) {
    const normals = scenePass.getTextureNode('normal');
    const normal = sample((uv) => unpackRGBToNormal(normals.sample(uv)));
    const aoPass = ao(scenePass.getTextureNode('depth'), normal, camera);
    aoPass.resolutionScale = k.aoHalfRes ? 0.5 : 1;
    aoPass.radius.value = 1.2;
    lit = lit.mul(aoPass.getTextureNode().r);
  }
  const bloomPass = k.bloom
    ? bloom(
        scenePass.getTextureNode('emissive'),
        k.bloomStrength / 1000,
        0.35,
        k.bloomThreshold / 1000,
      )
    : null;
  const composed = bloomPass ? lit.add(bloomPass.rgb) : lit;

  const blurred = gaussianBlur(vec4(composed, 1), null, k.fogBlurPx / 2, { resolutionScale: 0.5 });
  const lantern = [uniform(new Vector4()), uniform(new Vector4())];
  const linePx = uniform(0);
  const time = uniform(0);
  const wash = uniform(k.fogWashPm / 1000);
  const paper = color(MAGIC.paper);
  const ink = color(MAGIC.ink);

  // the lanterns' mask and edge line, wobbling slightly along the edge
  let inside: Node<'float'> = float(0);
  let line: Node<'float'> = float(0);
  for (const l of lantern) {
    const d = screenUV.sub(l.xy).div(max(l.zw, vec2(1e-5)));
    const len = length(d);
    const wob = float(1).add(sin(atan(d.y, d.x).mul(7).add(time.mul(0.6))).mul(0.012));
    const on = l.z.greaterThan(0).select(float(1), float(0));
    inside = max(
      inside,
      float(1)
        .sub(smoothstep(wob, wob.add(FADE), len))
        .mul(on),
    );
    const w = linePx.div(max(l.z, float(1e-5)));
    line = max(
      line,
      float(1)
        .sub(smoothstep(float(0), w, abs(len.sub(wob))))
        .mul(0.35)
        .mul(on),
    );
  }
  const blur = blurred.rgb;
  const grey = vec3(dot(blur, vec3(0.2126, 0.7152, 0.0722)));
  const fogged = mix(mix(blur, grey, DESATURATE), paper, wash);
  let image = composed;
  if (k.tiltShift) image = mix(image, blur, smoothstep(0.3, 0.5, abs(screenUV.y.sub(0.5))));
  const out = mix(mix(fogged, image, inside), ink, line);

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputNode = vec4(out, 1);

  return {
    render: () => pipeline.render(),
    setLanterns(ls, pxPerU) {
      lantern.forEach((u, i) => {
        const l = ls[i];
        u.value.set(l?.u ?? 0, l?.v ?? 0, l?.ru ?? 0, l?.rv ?? 0);
      });
      linePx.value = LINE_PX / Math.max(1, pxPerU);
    },
    setTime(t) {
      time.value = t;
    },
    setKnobs(next) {
      wash.value = next.fogWashPm / 1000;
      if (bloomPass) {
        bloomPass.strength.value = next.bloomStrength / 1000;
        bloomPass.threshold.value = next.bloomThreshold / 1000;
      }
    },
    dispose: () => pipeline.dispose(),
  };
}

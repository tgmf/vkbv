/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import solid from '@solidjs/vite-plugin';

export default defineConfig(({ mode }) => ({
  base: './', // the build runs from any folder or sub-path, including an itch.io zip
  plugins: [solid()],
  worker: { format: 'es' },
  // The alpha scene (M8.6) uses three/webgpu. The addons it uses (CSS2DRenderer) import `three`, which
  // would put the WebGL entry point into the same build: there `three` means `three/webgpu`.
  resolve:
    loadEnv(mode, import.meta.dirname, 'VITE_')['VITE_BUILD'] === 'alpha'
      ? { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] }
      : {},
  test: {
    environment: 'node',
    projects: [
      // everything but the timing tests, in parallel (npm run test)
      {
        extends: true,
        test: { name: 'unit', include: ['tests/**/*.test.ts'], exclude: ['tests/budget/**'] },
      },
      // the timing tests (07 §4), alone so other suites, and each other, do not share the CPU (npm run bench)
      {
        extends: true,
        test: { name: 'budget', include: ['tests/budget/**/*.test.ts'], fileParallelism: false },
      },
    ],
  },
}));

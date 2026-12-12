import { fileURLToPath } from 'node:url';
import vercel from '@astrojs/vercel/serverless';
import tutorialkit from '@tutorialkit/astro';
import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'hybrid',
  // Vercel serverless adapter (Build Output API). maxDuration 60s covers
  // Playwright grading + PDF generation; memory scales with duration under
  // Fluid Compute (this adapter version has no separate memory option).
  adapter: vercel({
    maxDuration: 60,
  }),
  devToolbar: {
    enabled: false,
  },
  integrations: [
    tutorialkit({
      isolation: 'credentialless',
      components: {
        TopBar: './src/components/CustomTopBar.astro',
        HeadTags: './src/components/CustomHeadTags.astro',
      },
    }),
  ],
  vite: {
    // FaceGuard lazy-loads face-api.js + COCO-SSD (dynamic import in
    // src/lib/face-guard.ts). tfjs-core/tfjs-converter are PINNED to
    // 3.21.0 in package.json — the single version compatible with both
    // face-api.js 0.22.2 (its nested 1.7.0 pin is superseded by the
    // hoisted 3.21.0 in Vite prebundling, whose APIs/weight format are
    // compatible) and coco-ssd 2.2.2 (peer ^3.15). Do NOT upgrade tfjs to
    // 4.x: face-api weight loading breaks ("tensor should have N values
    // but has M"). Force-prebundling the chain also fixes dev CJS interop
    // ("does not provide an export named 'default'" from whatwg-url).
    optimizeDeps: {
      include: [
        'face-api.js',
        '@tensorflow-models/coco-ssd',
        '@tensorflow/tfjs-core',
        '@tensorflow/tfjs-converter',
        '@tensorflow/tfjs-backend-cpu',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          // Keep the TWO tfjs-core copies in separate chunks/instances:
          // face-api.js uses its nested tfjs-core 1.7.0 (3.21 breaks it:
          // "c.toFloat is not a function"), while COCO-SSD + backend-cpu use
          // the hoisted 3.21.0. Without this, Rollup merges both cores into
          // one shared chunk and the engines cross-wire (COCO-SSD load dies
          // in tidy/scopedRun: "t is not a function").
          manualChunks(id: string) {
            if (id.includes('@tensorflow/tfjs-core') || id.includes('@tensorflow/tfjs-converter') || id.includes('@tensorflow/tfjs-backend-cpu')) {
              return id.includes('face-api.js') ? 'tfjs-core-1' : 'tfjs-3';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      // tfjs-core's browser field stubs `node-fetch` to false (browsers use
      // global fetch); Vite wasn't honoring it, so real node-fetch loaded in
      // the browser and died on Node builtins (`stream` externalized).
      // Alias it to an empty shim for both dev and production builds.
      alias: [
        {
          find: 'node-fetch',
          replacement: fileURLToPath(new URL('./src/lib/empty-node-fetch.ts', import.meta.url)),
        },
      ],
    },
  },
});

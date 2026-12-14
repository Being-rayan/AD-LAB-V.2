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
    plugins: [{
      name: 'exercise-worker-network-policy',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const pathname = (request.url || '').split('?')[0];
          if (pathname.endsWith('/src/workers/exercise-runner.ts')) {
            response.setHeader(
              'Content-Security-Policy',
              "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'; img-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'",
            );
          }
          next();
        });
      },
    }],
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
    // NO manualChunks for tfjs (verified empirically): any manualChunks
    // grouping of the tfjs 3.21 stack makes Rollup side-effect-import that
    // chunk from the FaceGuard entry header (`import "./phone-ml.js"`),
    // loading tfjs 3.21 EAGERLY at island init. tfjs shares a global
    // backend registry across copies, so 3.21 poisons face-api's nested
    // tfjs-core 1.7 engine before its first detection ("c.toFloat is not
    // a function" / "Kernel 'FromPixels' not registered") — face detection
    // worked in dev (esbuild prebundling keeps instances apart) but never
    // in prod. With natural chunking each core stays in its own lazy
    // dynamic-import chunk; face-api's backend is pinned to CPU and
    // initialized first, and FaceGuard defers the COCO-SSD import until
    // after enrollment. Trade-off: Rollup may merge the two cores into
    // shared chunks, in which case COCO-SSD load fails gracefully
    // ("[FaceGuard] phone detection unavailable" console warning) while
    // face enrollment/monitoring keep working — acceptable by design.
    resolve: {
      // NOTE: do NOT dedupe @tensorflow/tfjs-core to a single copy.
      // face-api.js needs its nested tfjs-core 1.7.0 (it calls
      // Tensor.toFloat(), removed in 3.x — a single 3.21 core breaks face
      // detection in prod: "c.toFloat is not a function"); COCO-SSD needs
      // 3.21.0. The two coexist via separate manualChunks (below) plus
      // deferred COCO-SSD loading in FaceGuard (phone model loads only
      // after enrollment, once face-api's backend is initialized — tfjs
      // shares a global backend registry across copies, and importing
      // tfjs 3.21 first cross-wires face-api's 1.7 engine).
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

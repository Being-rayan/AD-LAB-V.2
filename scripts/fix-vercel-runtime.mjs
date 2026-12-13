/**
 * Fix the Vercel function runtime stamped by @astrojs/vercel@7 (Astro 4 adapter).
 *
 * That adapter's getRuntime() only knows Node 18/20/22; when the build runs
 * on Node 24 (pinned via `engines` in package.json / `.nvmrc`) it falls back
 * to `nodejs18.x` — a runtime Vercel no longer accepts ("invalid runtime:
 * _render (nodejs18.x)"). This postbuild step rewrites the generated
 * Build Output config to the actual build Node major (24.x), which is also
 * the version Vercel will run the function on. No-op when the stamped
 * runtime already matches (e.g. builds on Node 18/20/22).
 *
 * Runs automatically as part of `npm run build`. Remove only if the
 * adapter is upgraded to a version that supports Node 24 natively.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const configPath = '.vercel/output/functions/_render.func/.vc-config.json';

if (!existsSync(configPath)) {
  console.log('[fix-vercel-runtime] no _render function output found — skipping');
  process.exit(0);
}

const config = JSON.parse(readFileSync(configPath, 'utf8'));
const major = process.version.slice(1).split('.')[0];
const runtime = `nodejs${major}.x`;

if (config.runtime !== runtime) {
  console.log(`[fix-vercel-runtime] ${config.runtime} -> ${runtime}`);
  config.runtime = runtime;
  writeFileSync(configPath, JSON.stringify(config, null, '\t') + '\n');
} else {
  console.log(`[fix-vercel-runtime] runtime already ${runtime}`);
}
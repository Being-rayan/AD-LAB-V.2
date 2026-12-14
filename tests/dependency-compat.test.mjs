import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const manifest = readJson('package.json');
const lock = readJson('package-lock.json');
const installed = (name) => readJson(`node_modules/${name}/package.json`);

test('serverless Playwright and Chromium versions stay protocol-aligned', () => {
  const playwright = installed('playwright');
  const playwrightCore = installed('playwright-core');
  const sparticuz = installed('@sparticuz/chromium');
  const browserCatalog = readJson('node_modules/playwright-core/browsers.json');
  const chromiumTarget = browserCatalog.browsers.find((browser) => browser.name === 'chromium');

  assert.equal(playwright.version, '1.65.0');
  assert.equal(playwrightCore.version, playwright.version);
  assert.equal(manifest.dependencies.playwright, playwright.version);
  assert.equal(manifest.dependencies['playwright-core'], playwrightCore.version);
  assert.equal(manifest.dependencies['@sparticuz/chromium'], sparticuz.version);
  assert.equal(chromiumTarget.browserVersion.split('.')[0], sparticuz.version.split('.')[0],
    `Playwright targets Chromium ${chromiumTarget.browserVersion}, Sparticuz package is ${sparticuz.version}`);
  assert.match(sparticuz.engines.node, /\^24\.0\.0/);
});

test('Astro/TutorialKit and FaceGuard compatibility pins stay intentional', () => {
  const astro = installed('astro');
  const tutorialkit = installed('@tutorialkit/astro');
  const astroAdapter = installed('@astrojs/vercel');
  const config = readFileSync(path.join(root, 'astro.config.ts'), 'utf8');

  assert.match(astro.version, /^4\./);
  assert.match(tutorialkit.peerDependencies.astro, /\^4\.15\.0/);
  assert.match(astroAdapter.peerDependencies.astro, /\^4\./);
  assert.equal(lock.packages['node_modules/@tensorflow/tfjs-core'].version, '3.21.0');
  assert.equal(lock.packages['node_modules/face-api.js/node_modules/@tensorflow/tfjs-core'].version, '1.7.0');
  assert.equal(manifest.dependencies['@tensorflow-models/coco-ssd'], '2.2.2');
  assert.equal(manifest.dependencies['@tensorflow/tfjs-backend-cpu'], '3.21.0');
  assert.equal(manifest.overrides.sharp, '0.35.6');
  assert.equal(manifest.overrides['node-fetch@^2.0.0'], '2.7.0');
  assert.equal(/\bmanualChunks\s*:/.test(config), false,
    'manual tfjs chunking can eagerly mix the two TensorFlow runtimes');
  assert.equal(manifest.dependencies.pdfkit, '^0.21.0');
});

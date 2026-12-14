import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CURRICULUM_LESSONS } from '../src/lib/curriculum.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, '.vercel', 'output');
const staticOutput = path.join(output, 'static');
assert.ok(existsSync(staticOutput), 'Vercel static output is missing; run npm run build first.');
assert.equal(CURRICULUM_LESSONS.length, 19, 'the expected 19 lesson routes must remain registered');

for (const lesson of CURRICULUM_LESSONS) {
  const routeDirectory = path.join(staticOutput, lesson.path.replace(/^\/+|\/+$/g, ''));
  assert.ok(existsSync(path.join(routeDirectory, 'index.html')),
    `Built lesson page is missing: ${lesson.path}`);
}

const solutionArtifacts = [];
const visit = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (/solution/i.test(entry.name)) solutionArtifacts.push(path.relative(output, fullPath));
    if (entry.isDirectory()) visit(fullPath);
  }
};
visit(output);
assert.deepEqual(solutionArtifacts, [], `Solution artifacts found: ${solutionArtifacts.join(', ')}`);

const runtimePath = path.join(output, 'functions', '_render.func', '.vc-config.json');
assert.ok(existsSync(runtimePath), 'Vercel server function runtime config is missing.');
const runtimeConfig = JSON.parse(readFileSync(runtimePath, 'utf8'));
assert.equal(runtimeConfig.runtime, 'nodejs24.x',
  `Expected nodejs24.x output, got ${runtimeConfig.runtime}`);

console.log('build output: all 19 lesson routes, zero solution artifacts, Vercel Node 24 runtime');

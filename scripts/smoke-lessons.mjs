import assert from 'node:assert/strict';
import { CURRICULUM_LESSONS } from '../src/lib/curriculum.ts';

const base = process.env.LAB_TEST_URL || 'http://127.0.0.1:4322';
assert.equal(CURRICULUM_LESSONS.length, 19, 'expected all 19 lesson routes');

for (const lesson of CURRICULUM_LESSONS) {
  const response = await fetch(new URL(lesson.path, base), { redirect: 'manual' });
  assert.equal(response.status, 200, `${lesson.path} returned HTTP ${response.status}`);
  assert.match(response.headers.get('content-type') || '', /text\/html/i,
    `${lesson.path} did not return an HTML page`);
}

console.log(`lesson routes: ${CURRICULUM_LESSONS.length} returned HTTP 200 from ${base}`);

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { approvedStudent, approvedGoogleIdentity } from '../src/lib/assessment-config.ts';
import { signPayload, verifySignedPayload } from '../src/lib/server-crypto.ts';
import { acquireWork, ApiLimitError, readJsonLimited } from '../src/lib/api-guard.ts';
import { isProjectRequestAllowed } from '../src/lib/grader-network.ts';

process.env.AUTH_SECRET = 'a'.repeat(64);
process.env.PUBLIC_LAB_MODE = 'practice';

test('approved roster requires exact hosted domain, email, and Google sub', () => {
  process.env.ORG_ALLOWED_HOSTED_DOMAINS = 'example.org,academy.example';
  process.env.ORG_STUDENT_ROSTER_JSON = JSON.stringify({
    'google-1': { email: 'student@example.org', name: 'Student', rollNo: '123' },
    'google-2': { email: 'student@academy.example', name: 'Second Student', rollNo: '456' },
  });
  assert.deepEqual(approvedStudent('google-1', 'student@example.org', 'example.org'),
    { name: 'Student', rollNo: '123' });
  assert.equal(approvedStudent('google-1', 'student@example.org.attacker.com', 'example.org'), null);
  assert.equal(approvedStudent('google-1', 'student@example.org', 'example.org.attacker.com'), null);
  assert.deepEqual(approvedStudent('google-2', 'student@academy.example', 'academy.example'),
    { name: 'Second Student', rollNo: '456' });
  assert.equal(approvedStudent('google-3', 'student@example.org', 'example.org'), null);
  assert.equal(approvedStudent('google-1', 'student@example.org', 'academy.example'), null);
  delete process.env.ORG_ALLOWED_HOSTED_DOMAINS;
  assert.equal(approvedStudent('google-1', 'student@example.org', 'example.org'), null);
  process.env.ORG_ALLOWED_HOSTED_DOMAINS = 'example.org,academy.example';
  process.env.PUBLIC_LAB_MODE = 'assessed';
  assert.equal(approvedGoogleIdentity({ sub: 'google-1', email: 'student@example.org',
    email_verified: false, hd: 'example.org' }), null);
  assert.equal(approvedGoogleIdentity({ sub: 'google-1', email: 'student@gmail.com',
    email_verified: true, hd: undefined }), null);
  process.env.PUBLIC_LAB_MODE = 'practice';
});

test('signed token purposes and required fields cannot be exchanged', () => {
  const now = Date.now();
  const session = signPayload({ purpose: 'session', mode: 'practice', sub: 's', email: 's@example.com',
    name: 'S', provider: 'google-demo', iat: now, exp: now + 60_000 });
  const hashes = { sourceHash: 'a'.repeat(64), scoringHash: 'b'.repeat(64) };
  const grade = signPayload({ purpose: 'grade', mode: 'practice', sub: 's', email: 's@example.com', score: 5,
    ...hashes, maxScore: 5, criteria: [], gradedAt: new Date(now).toISOString(), iat: now, exp: now + 60_000 });
  assert.ok(verifySignedPayload(session, 'session'));
  assert.ok(verifySignedPayload(grade, 'grade'));
  assert.equal(verifySignedPayload(grade, 'session'), null);
  assert.equal(verifySignedPayload(session, 'grade'), null);
  assert.equal(verifySignedPayload(grade, 'face-override'), null);
  assert.equal(verifySignedPayload(signPayload({ purpose: 'grade', sub: 's', email: 's@example.com',
    score: 5, maxScore: 5, criteria: [], gradedAt: new Date(now).toISOString(),
    iat: now, exp: now + 60_000 }), 'grade'), null);
  assert.equal(verifySignedPayload(signPayload({ purpose: 'grade', mode: 'practice', sub: 's', email: 's@example.com',
    ...hashes, score: 5, maxScore: 5, criteria: [{}], gradedAt: new Date(now).toISOString(),
    iat: now, exp: now + 60_000 }), 'grade'), null);
  assert.equal(verifySignedPayload(signPayload({ purpose: 'session', sub: 's' }), 'session'), null);
  assert.equal(verifySignedPayload(signPayload({ purpose: 'session', exp: now - 1, iat: now - 100,
    sub: 's', email: 's@example.com', name: 'S', provider: 'google-demo', mode: 'practice' }), 'session'), null);
  process.env.PUBLIC_LAB_MODE = 'assessed';
  assert.equal(verifySignedPayload(session, 'session'), null);
  process.env.PUBLIC_LAB_MODE = 'practice';
});

test('production rejects missing and example signing secrets', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousSecret = process.env.AUTH_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'change-this-to-a-strong-random-secret-in-production';
    assert.throws(() => signPayload({ purpose: 'session' }), /AUTH_SECRET/);
    delete process.env.AUTH_SECRET;
    assert.throws(() => signPayload({ purpose: 'session' }), /AUTH_SECRET/);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = previousSecret;
  }
});

test('JSON body limits count actual bytes and work is bounded', async () => {
  const small = new Request('http://localhost', { method: 'POST', body: JSON.stringify({ ok: true }) });
  assert.deepEqual(await readJsonLimited(small, 100), { ok: true });
  const large = new Request('http://localhost', { method: 'POST', body: JSON.stringify({ data: 'x'.repeat(200) }) });
  await assert.rejects(readJsonLimited(large, 100), (error) => error instanceof ApiLimitError && error.status === 413);
  const release = acquireWork('grade', 'limit-test');
  assert.throws(() => acquireWork('grade', 'limit-test'), (error) => error.status === 429);
  release();
});

test('grader permits only its own GET assets', () => {
  const origin = 'http://127.0.0.1:43210';
  assert.equal(isProjectRequestAllowed(origin + '/main.js', origin, 'GET'), true);
  assert.equal(isProjectRequestAllowed(origin + '/style.css', origin, 'GET'), true);
  assert.equal(isProjectRequestAllowed('http://127.0.0.1:43211/private', origin, 'GET'), false);
  assert.equal(isProjectRequestAllowed('https://example.com/track', origin, 'GET'), false);
  assert.equal(isProjectRequestAllowed(origin + '/main.js', origin, 'POST'), false);
  assert.equal(isProjectRequestAllowed(origin + '/secret', origin, 'GET'), false);
});

test('grader closes temporary server when Chromium launch fails', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-grader-check-'));
  try {
    const output = path.join(directory, 'grader.mjs');
    await build({ entryPoints: ['src/lib/playwright-grader.ts'], outfile: output,
      bundle: true, platform: 'node', format: 'esm', packages: 'external' });
    const { gradeCalculatorWithPlaywright } = await import(pathToFileURL(output).href);
    const servers = () => process._getActiveHandles().filter((handle) => handle instanceof http.Server).length;
    const before = servers();
    await assert.rejects(gradeCalculatorWithPlaywright({ html: '<h1>x</h1>', css: '', js: '' },
      undefined, async () => { throw new Error('forced launch failure'); }), /forced launch failure/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(servers(), before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('real grader blocks network requests embedded in submitted HTML', async (t) => {
  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  try { await access(chromePath); } catch { t.skip('System Chrome is not installed'); return; }
  const external = http.createServer((_request, response) => {
    hits++;
    response.end('tracked');
  });
  let hits = 0;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-network-check-'));
  try {
    await new Promise((resolve) => external.listen(0, '127.0.0.1', resolve));
    const address = external.address();
    const output = path.join(directory, 'grader.mjs');
    await build({ entryPoints: ['src/lib/playwright-grader.ts'], outfile: output,
      bundle: true, platform: 'node', format: 'esm', packages: 'external' });
    const { gradeCalculatorWithPlaywright } = await import(pathToFileURL(output).href);
    const { chromium } = await import('playwright');
    await gradeCalculatorWithPlaywright({
      html: `<html><body><img src="http://127.0.0.1:${address.port}/track"><div id="display">0</div></body></html>`,
      css: '', js: '',
    }, undefined, () => chromium.launch({ executablePath: chromePath, headless: true }));
    assert.equal(hits, 0);
  } finally {
    await new Promise((resolve) => external.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

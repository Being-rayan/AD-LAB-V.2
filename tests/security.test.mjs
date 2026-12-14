import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { isOrganizationGoogleIdentity, approvedGoogleIdentity } from '../src/lib/assessment-config.ts';
import { signPayload, verifySignedPayload } from '../src/lib/server-crypto.ts';
import { acquireWork, ApiLimitError, readJsonLimited } from '../src/lib/api-guard.ts';
import { isProjectRequestAllowed } from '../src/lib/grader-network.ts';

process.env.AUTH_SECRET = 'a'.repeat(64);
process.env.PUBLIC_LAB_MODE = 'practice';

test('assessed sign-in requires an exact verified organization domain without a roster', () => {
  const previousMode = process.env.PUBLIC_LAB_MODE;
  const previousDomains = process.env.ORG_ALLOWED_HOSTED_DOMAINS;
  try {
    process.env.PUBLIC_LAB_MODE = 'assessed';
    process.env.ORG_ALLOWED_HOSTED_DOMAINS = 'example.org,academy.example';
    assert.equal(isOrganizationGoogleIdentity('student@example.org', 'example.org'), true);
    assert.equal(isOrganizationGoogleIdentity('student@academy.example', 'academy.example'), true);
    assert.equal(isOrganizationGoogleIdentity('student@example.org.attacker.com', 'example.org'), false);
    assert.equal(isOrganizationGoogleIdentity('student@example.org', 'example.org.attacker.com'), false);
    assert.equal(isOrganizationGoogleIdentity('student@example.org', 'academy.example'), false);
    assert.deepEqual(approvedGoogleIdentity({ sub: 'google-1', email: 'student@example.org',
      email_verified: true, hd: 'example.org', name: 'Student' }),
    { name: 'Student', rollNo: undefined });
    assert.equal(approvedGoogleIdentity({ sub: 'google-1', email: 'student@example.org',
      email_verified: false, hd: 'example.org' }), null);
    assert.equal(approvedGoogleIdentity({ sub: 'google-1', email: 'student@gmail.com',
      email_verified: true, hd: undefined }), null);
    delete process.env.ORG_ALLOWED_HOSTED_DOMAINS;
    assert.equal(approvedGoogleIdentity({ sub: 'google-1', email: 'student@example.org',
      email_verified: true, hd: 'example.org' }), null);
  } finally {
    if (previousMode === undefined) delete process.env.PUBLIC_LAB_MODE;
    else process.env.PUBLIC_LAB_MODE = previousMode;
    if (previousDomains === undefined) delete process.env.ORG_ALLOWED_HOSTED_DOMAINS;
    else process.env.ORG_ALLOWED_HOSTED_DOMAINS = previousDomains;
  }
});

test('assessed profile keeps Google name and signs a self-reported roll number', async () => {
  const previousMode = process.env.PUBLIC_LAB_MODE;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-profile-check-'));
  process.env.PUBLIC_LAB_MODE = 'assessed';
  try {
    const output = path.join(directory, 'profile.mjs');
    await build({ entryPoints: ['src/pages/api/auth/profile.ts'], outfile: output,
      bundle: true, platform: 'node', format: 'esm', packages: 'external' });
    const { POST: updateProfile } = await import(pathToFileURL(output).href);
    const now = Date.now();
    const session = signPayload({ purpose: 'session', mode: 'assessed', sub: 'google-1',
      email: 'student@example.org', name: 'Google Name', provider: 'google',
      iat: now, exp: now + 60_000 });
    const response = await updateProfile({ request: new Request('http://localhost/api/auth/profile', {
      method: 'POST', headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Forged Name', rollNo: 'ORG123' }),
    }) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.user.name, 'Google Name');
    assert.equal(result.user.rollNo, 'ORG123');
    assert.equal(verifySignedPayload(result.sessionToken, 'session').sub, 'google-1');
    const wrong = await updateProfile({ request: new Request('http://localhost/api/auth/profile', {
      method: 'POST', headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' },
      body: JSON.stringify({ rollNo: 'bad roll' }),
    }) });
    assert.equal(wrong.status, 400);
  } finally {
    if (previousMode === undefined) delete process.env.PUBLIC_LAB_MODE;
    else process.env.PUBLIC_LAB_MODE = previousMode;
    await rm(directory, { recursive: true, force: true });
  }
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { signPayload } from '../src/lib/server-crypto.ts';
import { sourceFingerprint, scoringFingerprint } from '../src/lib/submission-fingerprint.ts';
import { submissionFileName, uploadSubmission, findArchivedSubmission,
  downloadArchivedSubmission, listExpiredArchiveSubmissions,
  pruneExpiredArchiveSubmissions } from '../src/lib/drive-upload.ts';

process.env.AUTH_SECRET = 'a'.repeat(64);
process.env.PUBLIC_LAB_MODE = 'practice';

const files = { html: '<h1>Calculator</h1>', css: 'body{}', js: 'const result = 5;' };
const user = { purpose: 'session', mode: 'practice', sub: 'google-student-1',
  email: 'one@example.org', name: 'One', rollNo: '17', provider: 'google',
  iat: Date.now(), exp: Date.now() + 60_000 };
const auth = signPayload(user);
const ledger = { attempts: {}, skipped: [] };
const mock = { archive: null, claims: 0, uploads: 0, releases: 0,
  delay: 0, ledger, configured: true, active: false };
globalThis.__submissionTest = mock;

function grade(score = 5, overrides = {}) {
  const now = Date.now();
  return signPayload({ purpose: 'grade', mode: 'practice', sub: user.sub, email: user.email,
    sourceHash: sourceFingerprint(files),
    scoringHash: scoringFingerprint({ ...ledger, penalty: 0, skipPenalty: 0 }),
    score, maxScore: 5, criteria: [], gradedAt: new Date(now).toISOString(),
    iat: now, exp: now + 60_000, ...overrides });
}

function request(token = grade(), source = files) {
  return new Request('http://localhost/api/generate-report', { method: 'POST',
    headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ gradeToken: token, requestId: crypto.randomUUID(),
      files: [{ path: 'index.html', content: source.html },
        { path: 'style.css', content: source.css }, { path: 'main.js', content: source.js }] }) });
}

const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-submit-test-'));
let route;
try {
  const output = path.join(directory, 'route.mjs');
  await build({ entryPoints: ['src/pages/api/generate-report.ts'], outfile: output,
    bundle: true, platform: 'node', format: 'esm', packages: 'external',
    plugins: [{ name: 'submission-fakes', setup(builder) {
      builder.onResolve({ filter: /\/(drive-upload|official-records|pdf-report|api-guard)$/ },
        (args) => ({ path: args.path, namespace: 'submission-fake' }));
      builder.onLoad({ filter: /.*/, namespace: 'submission-fake' }, (args) => {
        if (args.path.endsWith('drive-upload')) return { contents: `
          const m = globalThis.__submissionTest;
          export const isDriveConfigured = () => m.configured;
          export const findArchivedSubmission = async () => m.archive;
          export const downloadArchivedSubmission = async () => Buffer.from('archived-pdf');
          export const uploadSubmission = async () => { m.uploads++; m.archive = {id:'drive-1',sha256:'a'.repeat(64)}; return m.archive; };
        `, loader: 'js' };
        if (args.path.endsWith('official-records')) return { contents: `
          const m = globalThis.__submissionTest;
          export class OfficialRecordsUnavailable extends Error {}
          export const officialRecordsConfigured = () => true;
          export const getAssessmentLedger = async () => m.ledger;
          export const claimSubmission = async () => { m.claims++; return 'claimed'; };
          export const finalizeSubmission = async () => {};
          export const releaseSubmission = async () => { m.releases++; };
        `, loader: 'js' };
        if (args.path.endsWith('api-guard')) return { contents: `
          const m = globalThis.__submissionTest;
          export class ApiLimitError extends Error { constructor(message, status) { super(message); this.status = status; } }
          export const acquireWork = () => { if (m.active) throw new ApiLimitError('busy', 429);
            m.active = true; return () => { m.active = false; }; };
          export const readJsonLimited = async (request) => request.json();
        `, loader: 'js' };
        return { contents: `
          export const generateNonEditableReportPdf = async () => {
            if (globalThis.__submissionTest.delay) await new Promise(r => setTimeout(r, globalThis.__submissionTest.delay));
            return Buffer.from('new-pdf');
          };
        `, loader: 'js' };
      });
    } }] });
  route = await import(pathToFileURL(output).href);
} catch (error) {
  await rm(directory, { recursive: true, force: true });
  throw error;
}
process.once('exit', () => { void rm(directory, { recursive: true, force: true }); });

function reset() {
  mock.archive = null; mock.claims = 0; mock.uploads = 0;
  mock.releases = 0; mock.delay = 0; mock.configured = true; mock.active = false;
  mock.ledger = ledger;
}

test('stable archive identity distinguishes accounts sharing a roll number', () => {
  assert.notEqual(submissionFileName({ sub: 'first', rollNo: '17' }),
    submissionFileName({ sub: 'second', rollNo: '17' }));
});

test('Drive uses the upload endpoint, stable metadata, and verifies the archived original', async () => {
  const previousFetch = globalThis.fetch;
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem',
  });
  process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = 'archive@example.org';
  process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = key;
  process.env.DRIVE_ROOT_FOLDER_ID = 'folder-one';
  const pdf = Buffer.from('%PDF-1.4 original');
  const sha256 = crypto.createHash('sha256').update(pdf).digest('hex');
  const calls = [];
  let duplicate = false;
  globalThis.fetch = async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    if (String(url).includes('upload/drive/v3/files')) {
      assert.match(options.body.toString(), /"labId":"lab-2"/);
      assert.match(options.body.toString(), /"studentSub":"google-student-1"/);
      return Response.json({ id: 'drive-1' });
    }
    if (String(url).includes('alt=media')) return new Response(pdf);
    if (String(url).includes('/files?')) return Response.json({ files: duplicate
      ? [{ id: 'drive-1', appProperties: { labId: 'lab-2', studentSub: user.sub, sha256 } },
          { id: 'drive-2', appProperties: { labId: 'lab-2', studentSub: user.sub, sha256 } }]
      : [{ id: 'drive-1', appProperties: { labId: 'lab-2', studentSub: user.sub, sha256 } }] });
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const uploaded = await uploadSubmission(user, pdf);
    assert.deepEqual(uploaded, { id: 'drive-1', sha256 });
    assert.ok(calls.some((url) => url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart')));
    const archived = await findArchivedSubmission(user);
    assert.deepEqual(await downloadArchivedSubmission(archived), pdf);
    await assert.rejects(downloadArchivedSubmission({ ...archived, sha256: '0'.repeat(64) }), /checksum/);
    duplicate = true;
    await assert.rejects(findArchivedSubmission(user), /Multiple archived reports/);
  } finally {
    globalThis.fetch = previousFetch;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
    delete process.env.DRIVE_ROOT_FOLDER_ID;
  }
});

test('archive cleanup selects only old Lab 2 PDFs and defaults to dry run', async () => {
  const previousFetch = globalThis.fetch;
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem',
  });
  process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = 'archive@example.org';
  process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = key;
  process.env.DRIVE_ROOT_FOLDER_ID = 'folder-one';
  const valid = {
    id: 'expired-pdf', name: submissionFileName({ sub: 'expired-student' }),
    mimeType: 'application/pdf', createdTime: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString(),
    parents: ['folder-one'], appProperties: { labId: 'lab-2', studentSub: 'expired-student' },
  };
  let patchCalls = 0;
  globalThis.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url.includes('/token')) return Response.json({ access_token: 'retention-test-token', expires_in: 3600 });
    if (url.includes('/files?')) return Response.json({ files: [valid, { ...valid, id: 'not-a-pdf', mimeType: 'text/plain' }] });
    if (options.method === 'PATCH') { patchCalls++; return Response.json({ id: 'expired-pdf', trashed: true }); }
    if (url.includes('/files/expired-pdf?fields=')) return Response.json({ ...valid, trashed: false });
    throw new Error(`Unexpected retention request ${url}`);
  };
  try {
    const candidates = await listExpiredArchiveSubmissions(180);
    assert.deepEqual(candidates.map((file) => file.id), ['expired-pdf']);
    const dryRun = await pruneExpiredArchiveSubmissions({ days: 180 });
    assert.equal(dryRun.trashed, 0);
    assert.equal(patchCalls, 0);
    const applied = await pruneExpiredArchiveSubmissions({ days: 180, apply: true });
    assert.equal(applied.trashed, 1);
    assert.equal(patchCalls, 1);
  } finally {
    globalThis.fetch = previousFetch;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
    delete process.env.DRIVE_ROOT_FOLDER_ID;
  }
});

test('submission rejects a lower grade, changed source, stale scoring, and expired grade', async () => {
  reset();
  assert.equal((await route.POST({ request: request(grade(4)) })).status, 403);
  assert.equal((await route.POST({ request: request(grade(), { ...files, js: 'changed' }) })).status, 409);
  mock.ledger = { attempts: { 'calculator-js': 1 }, skipped: [] };
  assert.equal((await route.POST({ request: request() })).status, 409);
  mock.ledger = ledger;
  const expired = grade(5, { iat: Date.now() - 120_000, exp: Date.now() - 60_000 });
  assert.equal((await route.POST({ request: request(expired) })).status, 403);
  assert.equal(mock.uploads, 0);
});

test('successful archive remains retrievable after a dropped response or expired grade', async () => {
  reset();
  const first = await route.POST({ request: request() });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('X-Report-Archived'), 'true');
  const retry = await route.POST({ request: request(grade(4)) });
  assert.equal(retry.status, 200);
  assert.equal(await retry.text(), 'archived-pdf');
  const expired = grade(5, { iat: Date.now() - 120_000, exp: Date.now() - 60_000 });
  assert.equal((await route.POST({ request: request(expired) })).status, 200);
  assert.equal(mock.uploads, 1);
  const get = await route.GET({ request: new Request('http://localhost/api/generate-report',
    { headers: { Authorization: `Bearer ${auth}` } }) });
  assert.equal(get.status, 200);
  assert.equal(await get.text(), 'archived-pdf');
  const expiredSession = signPayload({ ...user, iat: Date.now() - 120_000, exp: Date.now() - 60_000 });
  assert.equal((await route.GET({ request: new Request('http://localhost/api/generate-report',
    { headers: { Authorization: `Bearer ${expiredSession}` } }) })).status, 401);
});

test('simultaneous submissions do not upload two reports', async () => {
  reset(); mock.delay = 50;
  const [a, b] = await Promise.all([route.POST({ request: request() }), route.POST({ request: request() })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 429]);
  assert.equal(mock.uploads, 1);
});

test('assessed archive misconfiguration fails clearly', async () => {
  reset(); mock.configured = false;
  const assessed = signPayload({ ...user, mode: 'assessed' });
  process.env.PUBLIC_LAB_MODE = 'assessed';
  try {
    const result = await route.POST({ request: new Request('http://localhost/api/generate-report',
      { method: 'POST', headers: { Authorization: `Bearer ${assessed}` }, body: '{}' }) });
    assert.equal(result.status, 503);
    assert.match(await result.text(), /Instructor Drive archive is required/);
  } finally { process.env.PUBLIC_LAB_MODE = 'practice'; }
});

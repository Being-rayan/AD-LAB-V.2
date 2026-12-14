import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-workflow-'));
const bundled = async (entry, name) => {
  const outfile = path.join(directory, `${name}.mjs`);
  await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    plugins: name === 'grade' ? [{ name: 'mock-archive', setup(builder) {
      builder.onResolve({ filter: /\/drive-upload$/ }, (args) => ({ path: args.path, namespace: 'mock-archive' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock-archive' }, () => ({ loader: 'js', contents: `
        export const isDriveConfigured = () => true;
        export const checkSubmitted = async () => 'absent';
      ` }));
    } }] : [] });
  return import(pathToFileURL(outfile).href);
};
const entry = path.join(directory, 'exercise-entry.ts');
await writeFile(entry, `
  export { evaluateExercise } from ${JSON.stringify(path.resolve('src/lib/exercise-tests.ts'))};
  export { installExerciseSandbox } from ${JSON.stringify(path.resolve('src/lib/exercise-sandbox.ts'))};
  export * from ${JSON.stringify(path.resolve('src/lib/variants.ts'))};
`);
const exercise = await bundled(entry, 'exercise');
const records = await bundled('src/lib/official-records.ts', 'records');
const gradeEntry = path.join(directory, 'grade-entry.ts');
await writeFile(gradeEntry, `
  export { POST } from ${JSON.stringify(path.resolve('src/pages/api/grade-calculator.ts'))};
  export { signPayload } from ${JSON.stringify(path.resolve('src/lib/server-crypto.ts'))};
`);
const gradeRoute = await bundled(gradeEntry, 'grade');

after(async () => { await rm(directory, { recursive: true, force: true }); });

const sub = 'workflow-test-student';
const evaluate = (lessonId, js, html = '') => exercise.evaluateExercise(lessonId, { 'main.js': js, 'index.html': html }, sub);

test('official ledger ignores browser counts and validates database response', async () => {
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(url.endsWith('record_lab_assessment_event')
      ? { attempt_count: 4, is_skipped: false }
      : { attempts: { promises: 4, invented: 999 }, skipped: ['fetch-api', 'invented'] }), { status: 200 });
  };
  try {
    const user = { sub, email: 'student@example.org', name: 'Student', rollNo: '123', mode: 'assessed' };
    const eventId = crypto.randomUUID();
    assert.deepEqual(await records.recordAssessmentEvent(user, 'promises', 'attempt', eventId),
      { attemptCount: 4, skipped: false });
    assert.deepEqual(await records.getAssessmentLedger(user),
      { attempts: { promises: 4 }, skipped: ['fetch-api'] });
    assert.equal(calls[0].body.p_student_sub, sub);
    assert.equal(calls[0].body.p_event_id, eventId);
    assert.equal(Object.hasOwn(calls[0].body, 'attempts'), false);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey;
  }
});

test('assessed skip score comes from durable ledger, not browser counts', async () => {
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const oldMode = process.env.PUBLIC_LAB_MODE;
  const oldSecret = process.env.AUTH_SECRET;
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  process.env.PUBLIC_LAB_MODE = 'assessed';
  process.env.AUTH_SECRET = 'x'.repeat(64);
  let ledgerReads = 0;
  let skipWrites = 0;
  globalThis.fetch = async (url) => {
    if (url.endsWith('record_lab_assessment_event')) {
      skipWrites++;
      return new Response(JSON.stringify({ attempt_count: 0, is_skipped: true }), { status: 200 });
    }
    if (url.endsWith('get_lab_assessment_ledger')) {
      ledgerReads++;
      return new Response(JSON.stringify({ attempts: { promises: 5 },
        skipped: ledgerReads === 1 ? ['fetch-api'] : ['fetch-api', 'calculator-js'] }), { status: 200 });
    }
    throw new Error('Unexpected provider request');
  };
  try {
    const now = Date.now();
    const token = gradeRoute.signPayload({ purpose: 'session', mode: 'assessed', sub,
      email: 'student@example.org', name: 'Student', rollNo: '123', provider: 'google', iat: now, exp: now + 60_000 });
    const request = new Request('http://localhost/api/grade-calculator', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ eventId: crypto.randomUUID(), skipProject: true,
        attempts: { promises: 0 }, skipped: [] }),
    });
    const response = await gradeRoute.POST({ request });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ledgerAuthoritative, true);
    assert.equal(data.report.attempts.promises, 5);
    assert.equal(data.report.penalty, 0.2);
    assert.equal(data.report.skipPenalty, 2.2);
    assert.equal(data.report.finalScore, 0);
    const retry = await gradeRoute.POST({ request: new Request('http://localhost/api/grade-calculator', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ eventId: crypto.randomUUID(), skipProject: true }),
    }) });
    assert.equal(retry.status, 200);
    assert.equal(skipWrites, 1);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of [['SUPABASE_URL', oldUrl], ['SUPABASE_SERVICE_ROLE_KEY', oldKey],
      ['PUBLIC_LAB_MODE', oldMode], ['AUTH_SECRET', oldSecret]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('wrong Promise, async, Fetch, and external script answers fail', async () => {
  exercise.installExerciseSandbox();
  const promiseVariant = exercise.getPromisesVariant(sub);
  assert.equal((await evaluate('promises', `
    const unused = '${promiseVariant.codeWord} Waited 100ms Something went wrong';
    function delay(ms) { return Promise.resolve('wrong'); }
    function fetchStatus() { return Promise.resolve('wrong'); }
    function failWithError() { return Promise.resolve('wrong'); }
    function chainExample() { return Promise.resolve(10); }
  `)).passed, false);
  const asyncVariant = exercise.getAsyncVariant(sub);
  assert.equal((await evaluate('async-await', `
    const unused = '${asyncVariant.fallbackWord} ${asyncVariant.magic}';
    async function waitAndGreet(name) { return 'wrong'; }
    async function getValue() { return 0; }
    async function safeFetch() { return '${asyncVariant.fallbackWord}'; }
  `)).passed, false);
  const fetchVariant = exercise.getFetchVariant(sub);
  assert.equal((await evaluate('fetch-api', `
    const unused = 'fetch jsonplaceholder.typicode.com ${fetchVariant.fallbackWord}';
    async function loadUser(id) { return {id, name: 'fake'}; }
    async function loadUserName(id) { return '${fetchVariant.fallbackWord}'; }
  `)).passed, false);
  const phrase = exercise.getExternalScriptVariant(sub).phrase;
  assert.equal((await evaluate('external-script-file', `const unused = '${phrase}';`,
    '<body><div id="message"></div><script src="main.js" defer></script></body>')).passed, false);
});

test('real Promise, async, Fetch, and external script behavior passes', async () => {
  const pv = exercise.getPromisesVariant(sub);
  assert.equal((await evaluate('promises', `
    function delay(ms) { return new Promise(resolve => setTimeout(() => resolve('Waited ' + ms + 'ms'), ms)); }
    function fetchStatus() { return Promise.resolve('${pv.codeWord}'); }
    function failWithError() { return Promise.reject(new Error('Something went wrong')); }
    function chainExample() { return Promise.resolve(2).then(n => n + 3).then(n => n * 4); }
  `)).passed, true);
  const av = exercise.getAsyncVariant(sub);
  assert.equal((await evaluate('async-await', `
    function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
    async function waitAndGreet(name) { await delay(10); return 'Hello, ' + name + '!'; }
    async function getValue() { return await Promise.resolve(${av.magic}); }
    async function safeFetch() { try { return await Promise.reject(new Error('Network error')); } catch { return '${av.fallbackWord}'; } }
  `)).passed, true);
  const fv = exercise.getFetchVariant(sub);
  assert.equal((await evaluate('fetch-api', `
    async function loadUser(id) {
      const res = await fetch('https://jsonplaceholder.typicode.com/users/' + id);
      if (!res.ok) throw new Error('Not found');
      return await res.json();
    }
    async function loadUserName(id) { try { return (await loadUser(id)).name; } catch { return '${fv.fallbackWord}'; } }
  `)).passed, true);
  const phrase = exercise.getExternalScriptVariant(sub).phrase;
  assert.equal((await evaluate('external-script-file', `
    document.getElementById('message').textContent = '${phrase}'; console.log('updated');
  `, '<body><div id="message"></div><script src="main.js" defer></script></body>')).passed, true);
});

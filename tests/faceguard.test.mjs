import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import { retainFaceEvidence, MAX_FACE_EVIDENCE } from '../src/lib/evidence-retention.ts';
import { FACE_DATA_RETENTION_MS, isFaceDataExpired } from '../src/lib/face-data-retention.ts';
import { canStartOfflineCheck, hasUncertainTypingChange, OFFLINE_CHECK_LIMITS } from '../src/lib/offline-check-policy.ts';
import { signPayload } from '../src/lib/server-crypto.ts';

process.env.AUTH_SECRET = 'f'.repeat(64);
process.env.PUBLIC_LAB_MODE = 'practice';

function evidence(kind, second, reason = kind) {
  return { kind, at: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString(), reason, image: null };
}

test('snapshot retention stays at eight and preserves evidence in the documented order', () => {
  const events = [evidence('enroll', 0), evidence('override', 1, 'old override'), evidence('final', 2, 'old final')];
  for (let i = 3; i < 12; i++) events.push(evidence('violation', i));
  events.push(evidence('override', 12, 'latest override'), evidence('final', 13, 'latest final'));
  events.push({ kind: 'unknown', at: new Date().toISOString(), image: null });
  events.push({ kind: 'violation', at: 'not a date', image: null });

  const kept = retainFaceEvidence(events);
  assert.equal(MAX_FACE_EVIDENCE, 8);
  assert.equal(kept.length, 8);
  assert.equal(kept[0].kind, 'enroll');
  assert.ok(kept.some((item) => item.reason === 'latest override'));
  assert.ok(kept.some((item) => item.reason === 'latest final'));
  assert.ok(!kept.some((item) => item.reason === 'old override' || item.reason === 'old final'));
  assert.ok(kept.every((item) => Number.isFinite(Date.parse(item.at))));
  assert.deepEqual(kept.map((item) => item.at), [...kept].map((item) => item.at).sort());
});

test('server rejects fabricated, wrong-user, expired, and wrong-purpose override tokens', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-override-route-test-'));
  try {
  const outfile = path.join(directory, 'override-route.mjs');
  await build({ entryPoints: ['src/pages/api/auth/override/verify.ts'], outfile,
    bundle: true, platform: 'node', format: 'esm', packages: 'external' });
  const { POST: verifyOverride } = await import(pathToFileURL(outfile).href);
  const now = Date.now();
  const session = signPayload({ purpose: 'session', mode: 'practice', sub: 'student-a', email: 'a@example.test',
    name: 'Student A', provider: 'google-demo', iat: now, exp: now + 60_000 });
  const valid = signPayload({ purpose: 'face-override', sub: 'student-a', iat: now, exp: now + 60 * 60_000 });
  const otherStudent = signPayload({ purpose: 'face-override', sub: 'student-b', iat: now, exp: now + 60 * 60_000 });
  const expired = signPayload({ purpose: 'face-override', sub: 'student-a', iat: now - 90_000, exp: now - 1 });

  const post = async (overrideToken) => verifyOverride({ request: new Request('http://localhost/api/auth/override/verify', {
    method: 'POST', headers: { Authorization: `Bearer ${session}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ overrideToken }),
  }) });
  assert.equal((await post('fabricated')).status, 403);
  assert.equal((await post(otherStudent)).status, 403);
  assert.equal((await post(expired)).status, 403);
  assert.equal((await post(session)).status, 403);
  const validResponse = await post(valid);
  assert.equal(validResponse.status, 200);
  assert.equal((await validResponse.json()).valid, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('local face-data retention expires after thirty days without activity', () => {
  assert.equal(isFaceDataExpired(1000, 1000 + FACE_DATA_RETENTION_MS), false);
  assert.equal(isFaceDataExpired(1000, 1000 + FACE_DATA_RETENTION_MS + 1), true);
  assert.equal(isFaceDataExpired(Number.NaN, Date.now()), false);
});

test('offline checks wait for editor and model readiness and recovery stays bounded', () => {
  const ready = { visible: true, allowedLesson: true, documentReady: true, editorReady: true,
    recentEditorInputs: 8, faceGuardPhase: 'monitoring', phoneModelState: 'ready' };
  assert.equal(canStartOfflineCheck(ready), true);
  assert.equal(canStartOfflineCheck({ ...ready, phoneModelState: 'loading' }), false);
  assert.equal(canStartOfflineCheck({ ...ready, phoneModelState: 'unavailable' }), true);
  assert.equal(canStartOfflineCheck({ ...ready, editorReady: false }), false);
  assert.equal(canStartOfflineCheck({ ...ready, recentEditorInputs: 7 }), false);
  assert.equal(canStartOfflineCheck({ ...ready, visible: false }), false);
  assert.equal(canStartOfflineCheck({ visible: true, allowedLesson: true, documentReady: true,
    editorReady: true, recentEditorInputs: 8 }, true), false);
  assert.equal(canStartOfflineCheck({ visible: true, allowedLesson: true, documentReady: true,
    editorReady: true, recentEditorInputs: 8 }, false), true);
  assert.equal(OFFLINE_CHECK_LIMITS.firstPromptTimeoutMs, 120_000);
  assert.equal(OFFLINE_CHECK_LIMITS.maxRestoreRetries, 2);
  assert.equal(OFFLINE_CHECK_LIMITS.restoreRetryTimeoutMs, 120_000);
  assert.equal(hasUncertainTypingChange(10, 20, 0, 2), true);
  assert.equal(hasUncertainTypingChange(2, 20, 0, 2), false);
});

test('face and phone model failures can be retried; inference errors differ from no-face results', async () => {
  const state = globalThis.__faceGuardMockState = { failFaceLoads: 1, failPhoneLoads: 1, failDetection: true, faceLoads: 0, phoneLoads: 0 };
  globalThis.document = { createElement: () => ({ width: 0, height: 0 }) };
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lab-faceguard-test-'));
  try {
    const outfile = path.join(directory, 'face-guard.mjs');
    await build({
      entryPoints: ['src/lib/face-guard.ts'], outfile, bundle: true, platform: 'node', format: 'esm',
      plugins: [{
        name: 'synthetic-face-models',
        setup(buildContext) {
          buildContext.onResolve({ filter: /^face-api\.js$/ }, () => ({ path: 'face-api', namespace: 'synthetic' }));
          buildContext.onResolve({ filter: /^@tensorflow\/tfjs-backend-cpu$/ }, () => ({ path: 'backend', namespace: 'synthetic' }));
          buildContext.onResolve({ filter: /^@tensorflow-models\/coco-ssd$/ }, () => ({ path: 'phone-model', namespace: 'synthetic' }));
          buildContext.onLoad({ filter: /.*/, namespace: 'synthetic' }, (args) => {
            if (args.path === 'backend') return { contents: 'export const ready = true;', loader: 'js' };
            if (args.path === 'phone-model') return { contents: `
              export async function load() {
                const state = globalThis.__faceGuardMockState;
                state.phoneLoads++;
                if (state.failPhoneLoads-- > 0) throw new Error('synthetic CDN failure');
                return { detect: async () => [] };
              }
            `, loader: 'js' };
            return { contents: `
              const state = globalThis.__faceGuardMockState;
              const load = async () => { state.faceLoads++; if (state.failFaceLoads-- > 0) throw new Error('synthetic model fetch failure'); };
              export const nets = { tinyFaceDetector: { loadFromUri: load }, faceLandmark68Net: { loadFromUri: load }, faceRecognitionNet: { loadFromUri: load } };
              export const tf = { setBackend: async () => true, ready: async () => {}, tidy: (fn) => fn(), browser: { fromPixels: () => ({ mean: () => ({ dataSync: () => [0] }) }) } };
              export class TinyFaceDetectorOptions {}
              export function detectAllFaces() {
                if (state.failDetection) throw new Error('synthetic inference failure');
                return { withFaceLandmarks: () => ({ withFaceDescriptors: async () => [] }) };
              }
            `, loader: 'js' };
          });
        },
      }],
    });
    const face = await import(pathToFileURL(outfile).href);
    await assert.rejects(face.loadFaceModels(), /synthetic model fetch failure/);
    const api = await face.loadFaceModels();
    assert.ok(state.faceLoads >= 4);
    const error = await face.detectProminentFaceWithStatus({}, api);
    assert.equal(error.face, null);
    assert.match(error.error, /synthetic inference failure/);
    state.failDetection = false;
    assert.deepEqual(await face.detectProminentFaceWithStatus({}, api), { face: null });
    await assert.rejects(face.loadPhoneModel(), /synthetic CDN failure/);
    const phoneModel = await face.loadPhoneModel();
    assert.equal(typeof phoneModel.detect, 'function');
    assert.equal(state.phoneLoads, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

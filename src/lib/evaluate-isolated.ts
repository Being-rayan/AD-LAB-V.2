import type { TestResult } from './exercise-tests';

const MAX_SOURCE_CHARS = 250_000;
const EVALUATION_TIMEOUT_MS = 3_000;

function failed(message: string): TestResult {
  return { passed: false, checks: [{ name: 'Exercise sandbox', ok: false, message }] };
}

/** Student source runs in a disposable worker with no DOM/storage and a hard termination deadline. */
export function evaluateExerciseIsolated(
  lessonId: string,
  files: Record<string, string>,
  studentSub: string,
): Promise<TestResult> {
  if (Object.values(files).reduce((size, content) => size + content.length, 0) > MAX_SOURCE_CHARS) {
    return Promise.resolve(failed('Exercise source exceeds the 250,000 character sandbox limit.'));
  }

  return new Promise((resolve) => {
    const requestId = crypto.randomUUID();
    let settled = false;
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/exercise-runner.ts', import.meta.url), { type: 'module', name: 'lab-exercise-sandbox' });
    } catch {
      resolve(failed('The isolated exercise sandbox could not start. Refresh and try again.'));
      return;
    }
    const finish = (result: TestResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => finish(failed('Exercise code exceeded the 3-second time limit and was stopped.')), EVALUATION_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<{ requestId: string; result: TestResult }>) => {
      if (event.data?.requestId === requestId) finish(event.data.result);
    };
    worker.onerror = () => finish(failed('Exercise code could not run safely in the isolated sandbox.'));
    try {
      worker.postMessage({ requestId, lessonId, files, studentSub });
    } catch {
      finish(failed('Exercise source could not be sent to the isolated sandbox.'));
    }
  });
}

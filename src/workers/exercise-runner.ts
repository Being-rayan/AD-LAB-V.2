import { evaluateExercise } from '../lib/exercise-tests';
import { installExerciseSandbox } from '../lib/exercise-sandbox';

const workerScope = globalThis as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  postMessage(message: unknown): void;
};
installExerciseSandbox();

workerScope.addEventListener('message', async (event: MessageEvent) => {
  const { requestId, lessonId, files, studentSub } = event.data || {};
  if (typeof requestId !== 'string' || typeof lessonId !== 'string' || !files || typeof files !== 'object') return;
  try {
    const result = await evaluateExercise(lessonId, files as Record<string, string>, typeof studentSub === 'string' ? studentSub : undefined);
    workerScope.postMessage({ requestId, result });
  } catch (error) {
    workerScope.postMessage({
      requestId,
      result: { passed: false, checks: [{ name: 'Exercise sandbox', ok: false, message: error instanceof Error ? error.message.slice(0, 300) : 'Evaluation failed.' }] },
    });
  }
});

import { useEffect, useRef, useState } from 'react';
import tutorialStore from 'tutorialkit:store';
import {
  clearDraft,
  FREE_ATTEMPTS,
  getAttemptCount,
  getAuthState,
  getCompletedLessonIds,
  getDraft,
  isSkipped,
  markLessonCompleted,
  penaltyForAttempts,
  recordAttempt,
  recordSkip,
  saveDraft,
  SKIP_PENALTY,
  type ClientUser,
} from '../lib/client-auth';
import { CURRICULUM_LESSONS, getLessonIndexById } from '../lib/curriculum';
import type { TestResult } from '../lib/exercise-tests';
import { describeVariant } from '../lib/variants';
import { getCurrentEditorFiles } from '../lib/editor-snapshot';
import { evaluateExerciseIsolated } from '../lib/evaluate-isolated';

interface Props {
  lessonId: string;
}

/**
 * Current editor files, with live editor documents overlaid on the runner
 * snapshot. The runner snapshot can lag the visible editor (editor→runner
 * sync timing), which made correct code fail evaluation when Evaluate was
 * clicked right after typing. Overlaying the live documents guarantees the
 * evaluation checks exactly what the student sees.
 */
function getLiveFiles(): Record<string, string> {
  return getCurrentEditorFiles(tutorialStore as never, document);
}

/** Content-only signature of the editor documents (ignores scroll state). */
function docsSignature(): string {
  try {
    const docs = tutorialStore.documents.get() as Record<
      string,
      { value?: unknown } | undefined
    >;
    const entries = Object.entries(docs)
      .map(([path, doc]) => [path, typeof doc?.value === 'string' ? doc.value : ''])
      .sort((a, b) => a[0].localeCompare(b[0]));
    return JSON.stringify(entries);
  } catch {
    return '';
  }
}

export function ExerciseGate({ lessonId }: Props) {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [completed, setCompleted] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [confirmingSkip, setConfirmingSkip] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [evaluating, setEvaluating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [draftStatus, setDraftStatus] = useState('');
  const [result, setResult] = useState<TestResult | null>(null);
  const restoredRef = useRef<string | null>(null);
  // Draft-restore guard: once the student edits anything after the lesson
  // documents land, a late draft restore must never overwrite their code.
  const editedRef = useRef(false);
  const applyingRestoreRef = useRef(false);
  const baselineSigRef = useRef<string | null>(null);
  const draftReadyRef = useRef(false);
  const evaluatingRef = useRef(false);

  const lessonIdx = getLessonIndexById(lessonId);
  const nextLesson = lessonIdx >= 0 && lessonIdx < CURRICULUM_LESSONS.length - 1
    ? CURRICULUM_LESSONS[lessonIdx + 1]
    : null;

  const sync = () => {
    const auth = getAuthState();
    setUser(auth.user);
    if (auth.user) {
      const done = getCompletedLessonIds(auth.user.sub).includes(lessonId);
      setCompleted(done);
      setSkipped(isSkipped(auth.user.sub, lessonId));
      setAttempts(getAttemptCount(auth.user.sub, lessonId));
    } else {
      setCompleted(false);
      setSkipped(false);
      setAttempts(0);
    }
  };

  useEffect(() => {
    sync();
    window.addEventListener('tk-auth-changed', sync);
    window.addEventListener('tk-progress-changed', sync);
    return () => {
      window.removeEventListener('tk-auth-changed', sync);
      window.removeEventListener('tk-progress-changed', sync);
    };
  }, [lessonId]);

  // Track student edits (document content changes after the post-load
  // baseline) so a late draft restore can never clobber fresh typing.
  useEffect(() => {
    if (!user) return;
    const unsubscribe = tutorialStore.documents.subscribe(() => {
      if (baselineSigRef.current === null || applyingRestoreRef.current) return;
      if (docsSignature() !== baselineSigRef.current) editedRef.current = true;
    });
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [user, lessonId]);

  const syncOfficialLedger = async () => {
    const auth = getAuthState();
    if (!auth.user || !auth.sessionToken) return;
    try {
      const response = await fetch('/api/assessment-ledger', {
        headers: { Authorization: `Bearer ${auth.sessionToken}` },
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok || !data.authoritative) return;
      const officialAttempts = Number(data.attempts?.[lessonId] || 0);
      const officialSkip = Array.isArray(data.skipped) && data.skipped.includes(lessonId);
      setAttempts(officialAttempts);
      setSkipped(officialSkip);
      if (officialSkip) {
        markLessonCompleted(lessonId);
        setCompleted(true);
      }
    } catch {
      // Practice mode can continue with local progress while the ledger is absent.
    }
  };

  useEffect(() => {
    void syncOfficialLedger();
  }, [user?.sub, lessonId]);

  // Restore this student's saved draft for this lesson once the lesson files
  // have loaded into the editor (so exiting/rejoining resumes half-written code).
  useEffect(() => {
    if (!user) return;
    const key = `${user.sub}:${lessonId}`;
    if (restoredRef.current === key) return;
    editedRef.current = false;
    baselineSigRef.current = null;
    applyingRestoreRef.current = false;
    draftReadyRef.current = false;
    const restore = (loaded: boolean) => {
      if (!loaded || restoredRef.current === key) return;
      restoredRef.current = key;
      baselineSigRef.current = docsSignature();
      if (editedRef.current) {
        draftReadyRef.current = true;
        return;
      }
      const draft = getDraft(user.sub, lessonId);
      if (draft) {
        applyingRestoreRef.current = true;
        try {
          for (const [path, content] of Object.entries(draft)) {
            try {
              tutorialStore.updateFile(path.startsWith('/') ? path : `/${path}`, content);
            } catch {
              // File may not exist in this lesson anymore; skip it.
            }
          }
          setDraftStatus('Saved draft restored into the editor.');
        } finally {
          applyingRestoreRef.current = false;
          baselineSigRef.current = docsSignature();
          draftReadyRef.current = true;
        }
      } else {
        draftReadyRef.current = true;
      }
    };
    const unsubscribe = tutorialStore.lessonFullyLoaded.subscribe(restore);
    if (tutorialStore.lessonFullyLoaded.get()) restore(true);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [user, lessonId]);

  // Save on editor changes, visibility changes, and unmount. Wait for the
  // restore phase before writing so starter files cannot replace an older draft.
  useEffect(() => {
    if (!user) return;
    const save = () => {
      if (!draftReadyRef.current || completed || skipped) return;
      try {
        saveDraft(user.sub, lessonId, getLiveFiles());
        setDraftStatus('Draft saved on this device.');
      } catch {
        // Editor not ready yet; next tick will save.
      }
    };
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = tutorialStore.documents.subscribe(() => {
      if (!draftReadyRef.current) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(save, 250);
    });
    const interval = setInterval(save, 1500);
    const saveCurrentInput = (event: Event) => {
      if ((event.target as Element)?.closest?.('.cm-content')) queueMicrotask(save);
    };
    const flushBeforeSelection = () => save();
    document.addEventListener('input', saveCurrentInput, true);
    document.addEventListener('pointerdown', flushBeforeSelection, true);
    window.addEventListener('tk-save-drafts', save);
    window.addEventListener('pagehide', save);
    return () => {
      clearInterval(interval);
      if (debounce) clearTimeout(debounce);
      if (typeof unsubscribe === 'function') unsubscribe();
      document.removeEventListener('input', saveCurrentInput, true);
      document.removeEventListener('pointerdown', flushBeforeSelection, true);
      window.removeEventListener('tk-save-drafts', save);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, [user, lessonId, completed, skipped]);

  const handleSkip = async () => {
    if (!user || completed || skipped) return;
    setActionError('');
    try {
      const auth = getAuthState();
      if (!auth.sessionToken) throw new Error('Sign in again to record this skip.');
      const eventId = crypto.randomUUID();
      let response: Response | null = null;
      for (let retry = 0; retry < 2; retry++) {
        try {
          response = await fetch('/api/assessment-ledger', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.sessionToken}` },
            body: JSON.stringify({ type: 'skip', lessonId, eventId }),
          });
          break;
        } catch { /* retry with the same idempotency key */ }
      }
      const data = await response?.json();
      if (!response?.ok) throw new Error(data?.error || 'Could not save this skip. Try again.');
      if (!data.authoritative) recordSkip(user.sub, lessonId); // local-only practice mode
      else setAttempts(Number(data.event?.attemptCount || attempts));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save this skip.');
      return;
    }
    markLessonCompleted(lessonId);
    clearDraft(user.sub, lessonId);
    draftReadyRef.current = false;
    setSkipped(true);
    setCompleted(true);
    setConfirmingSkip(false);
    setResult(null);
  };

  const handleEvaluate = async () => {
    if (!user || skipped || evaluatingRef.current) return;
    evaluatingRef.current = true;
    setEvaluating(true);
    setActionError('');
    setResult(null);
    const files = getLiveFiles(); // Snapshot exactly the text visible at click time.
    try {
      if (!completed) {
        const auth = getAuthState();
        if (!auth.sessionToken) throw new Error('Sign in again to record this attempt.');
        const eventId = crypto.randomUUID();
        let response: Response | null = null;
        for (let retry = 0; retry < 2; retry++) {
          try {
            response = await fetch('/api/assessment-ledger', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.sessionToken}` },
              body: JSON.stringify({ type: 'attempt', lessonId, eventId }),
            });
            break;
          } catch { /* retry with the same idempotency key */ }
        }
        const data = await response?.json();
        if (!response?.ok) throw new Error(data?.error || 'Could not save this attempt. Try again.');
        if (data.authoritative) setAttempts(Number(data.event?.attemptCount || attempts + 1));
        else setAttempts(recordAttempt(user.sub, lessonId)); // local-only practice mode
      }
      const res = await evaluateExerciseIsolated(lessonId, files, user.sub);
      setResult(res);
      if (res.passed) {
        markLessonCompleted(lessonId); // navigation only; marks use the server ledger
        clearDraft(user.sub, lessonId);
        draftReadyRef.current = false;
        setCompleted(true);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Exercise evaluation failed.');
    } finally {
      evaluatingRef.current = false;
      setEvaluating(false);
    }
  };

  const excessAttempts = Math.max(0, attempts - FREE_ATTEMPTS);
  const attemptPenalty = penaltyForAttempts(attempts);
  // Personalized exercise values (seeded from this student's account;
  // different for every student — see src/lib/variants.ts).
  const variantLines = user ? describeVariant(lessonId, user.sub) : [];

  return (
    <div className="my-6 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 m-0">
            Exercise Evaluation Gate
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 m-0 mt-0.5">
            Pass all checks below to unlock the next lesson. You get {FREE_ATTEMPTS} free
            attempts per exercise — every extra attempt deducts 0.1 marks from your final score.
          </p>
        </div>
        {completed && skipped && (
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40">
            ⏭ Skipped (−{SKIP_PENALTY.toFixed(1)})
          </span>
        )}
        {completed && !skipped && (
          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
            ✓ Completed
          </span>
        )}
      </div>

      {!user ? (
        <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-800 dark:text-amber-200 font-medium">
            Google Sign-In is required to run and submit coding exercises.
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('tk-open-google-login'))}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {skipped && (
            <div className="rounded-lg border border-amber-400/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 p-3 text-xs font-semibold">
              ⏭ You skipped this exercise. −{SKIP_PENALTY.toFixed(1)} marks will be deducted from
              your final score. This exercise is closed — move on to the next lesson.
            </div>
          )}

          {variantLines.length > 0 && (
            <div className="rounded-lg border border-blue-400/60 bg-blue-500/10 text-blue-900 dark:text-blue-100 p-3 text-xs">
              <p className="font-bold m-0 mb-1">🎲 Your personal exercise values</p>
              <p className="m-0 mb-1 text-blue-800 dark:text-blue-200">
                These values are generated from your account and are <strong>different for every student</strong>.
                Use exactly these in your code (your exercise is checked against them, not a class-wide answer).
              </p>
              <ul className="m-0 pl-4 space-y-0.5 font-semibold">
                {variantLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!skipped && (
              <button
                type="button"
                onClick={() => void handleEvaluate()}
                disabled={evaluating}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {evaluating ? 'Evaluating current editor text…' : 'Run & Evaluate Exercise'}
              </button>
            )}
            {!completed && !skipped && (
              <button
                type="button"
                onClick={() => setConfirmingSkip((v) => !v)}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 border border-amber-500/60 hover:bg-amber-500/10 transition-colors cursor-pointer"
              >
                Skip this exercise (−{SKIP_PENALTY.toFixed(1)})
              </button>
            )}
            {completed && nextLesson && (
              <a
                href={nextLesson.path}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-800 !text-white visited:!text-white hover:!text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 transition-colors no-underline"
                style={{ color: '#fff' }}
              >
                Next Lesson: {nextLesson.title} →
              </a>
            )}
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Attempts used: <strong>{attempts}</strong>
              {attempts > 0 && attempts <= FREE_ATTEMPTS && ` (${FREE_ATTEMPTS - attempts} free left)`}
            </span>
          </div>

          {confirmingSkip && !completed && !skipped && (
            <div className="rounded-lg border-2 border-red-400/70 bg-red-500/10 text-red-800 dark:text-red-200 p-3 text-xs" role="alertdialog" aria-label="Confirm skip">
              <p className="font-bold m-0 mb-1">⚠ Skip this exercise?</p>
              <p className="m-0 mb-2">
                Skipping without attempting this question deducts{' '}
                <strong>{SKIP_PENALTY.toFixed(1)} marks</strong> from your final score. This
                cannot be undone, and any attempts penalty already accrued on this exercise
                still applies. The next lesson will be unlocked.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleSkip()}
                  disabled={evaluating}
                  className="px-3 py-1.5 rounded-md text-xs font-bold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                >
                  Yes, skip it (−{SKIP_PENALTY.toFixed(1)})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingSkip(false)}
                  className="px-3 py-1.5 rounded-md text-xs font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 cursor-pointer"
                >
                  Cancel — keep trying
                </button>
              </div>
            </div>
          )}

          {actionError && <div role="alert" className="text-xs text-red-700 dark:text-red-300">{actionError}</div>}
          {draftStatus && <div role="status" className="text-[11px] text-slate-500 dark:text-slate-400">{draftStatus}</div>}

          {excessAttempts > 0 && (
            <div className="rounded-lg border border-amber-400/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 p-3 text-xs font-semibold">
              ⚠ Excess attempts: you have used {attempts} attempts on this exercise (
              {excessAttempts} over the {FREE_ATTEMPTS} free attempts).{' '}
              {attemptPenalty.toFixed(1)} marks will be deducted from your final score for this
              exercise. Every further attempt deducts another 0.1 marks.
            </div>
          )}

          {result && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              {result.checks.map((c, idx) => (
                <div
                  key={idx}
                  className={`flex items-start justify-between gap-2 text-xs px-2.5 py-1.5 rounded-md ${
                    c.ok
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/10 text-red-700 dark:text-red-300'
                  }`}
                >
                  <span className="font-semibold">
                    {c.ok ? '✓' : '✗'} {c.name}
                  </span>
                  <span className="opacity-85 font-mono text-[11px]">{c.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

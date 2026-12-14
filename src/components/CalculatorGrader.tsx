import { useEffect, useRef, useState } from 'react';
import tutorialStore from 'tutorialkit:store';
import {
  addFaceSnapshot,
  clearAllLocalState,
  FREE_ATTEMPTS,
  PENALTY_PER_EXTRA_ATTEMPT,
  PROJECT_FREE_ATTEMPTS,
  getAttemptCount,
  getAuthState,
  getCompletedLessonIds,
  getDraft,
  getFaceImage,
  getCheatEvents,
  getFaceSnapshots,
  isSkipped,
  markLessonCompleted,
  PROJECT_SKIP_PENALTY,
  recordAttempt,
  recordSkip,
  SKIP_PENALTY,
  type ClientUser,
} from '../lib/client-auth';
import { captureFaceSnapshot } from '../lib/face-capture';
import { CURRICULUM_LESSONS } from '../lib/curriculum';
import { getCalculatorCode } from '../lib/variants';
import { getCurrentEditorFiles } from '../lib/editor-snapshot';
import { saveDraft } from '../lib/client-auth';

interface GradeCriterion {
  id: string;
  name: string;
  passed: boolean;
  points: number;
  maxPoints: number;
  details: string;
}

interface GradeReport {
  score: number;
  maxScore: number;
  criteria: GradeCriterion[];
  pageErrors: string[];
  gradedAt: string;
  /** Attempts penalty (0.1 per attempt beyond 3 per exercise, all lessons). */
  penalty?: number;
  /** Skip penalty (0.2 per skipped exercise). */
  skipPenalty?: number;
  skipped?: string[];
  /** penalty + skipPenalty. */
  totalPenalty?: number;
  /** score - totalPenalty, floored at 0. */
  finalScore?: number;
  attempts?: Record<string, number>;
}

export function CalculatorGrader() {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [grading, setGrading] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<GradeReport | null>(null);
  const [gradeToken, setGradeToken] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [archiveAvailable, setArchiveAvailable] = useState(false);
  const [calcAttempts, setCalcAttempts] = useState(0);
  const [projectSkipped, setProjectSkipped] = useState(false);
  const [showSkipConfirm, setShowSkipConfirm] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [draftStatus, setDraftStatus] = useState('');
  const restoredDraftRef = useRef<string | null>(null);
  const draftReadyRef = useRef(false);
  const gradingRef = useRef(false);
  const submittedRef = useRef(false);
  const gradedFilesRef = useRef<{ [path: string]: string } | null>(null);
  const stateKey = (sub: string) => `tk_project_grade_v1_${sub}`;
  const pendingKey = (sub: string, action: string) => `tk_project_pending_v1_${sub}_${action}`;
  const actionId = (sub: string, action: string) => {
    const key = pendingKey(sub, action);
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(key, id);
    return id;
  };

  const persistGrade = (studentSub: string, nextReport: GradeReport, nextToken: string,
    files: Record<string, string>) => {
    localStorage.setItem(stateKey(studentSub), JSON.stringify({ report: nextReport, gradeToken: nextToken, files }));
  };

  const invalidateGrade = (studentSub: string) => {
    localStorage.removeItem(stateKey(studentSub));
    setGradeToken(null);
    setReport(null);
    gradedFilesRef.current = null;
  };

  const syncAuth = () => {
    const auth = getAuthState();
    setUser(auth.user);
    setSessionToken(auth.sessionToken);
    setCalcAttempts(auth.user ? getAttemptCount(auth.user.sub, 'calculator-js') : 0);
    setProjectSkipped(auth.user ? isSkipped(auth.user.sub, 'calculator-js') : false);
  };

  useEffect(() => {
    syncAuth();
    window.addEventListener('tk-auth-changed', syncAuth);
    return () => window.removeEventListener('tk-auth-changed', syncAuth);
  }, []);

  useEffect(() => {
    if (!user) return;
    try {
      const saved = JSON.parse(localStorage.getItem(stateKey(user.sub)) || 'null');
      if (saved?.report && typeof saved.gradeToken === 'string' && saved.files) {
        setReport(saved.report);
        setGradeToken(saved.gradeToken);
        gradedFilesRef.current = saved.files;
      }
    } catch { localStorage.removeItem(stateKey(user.sub)); }
    const onEdit = (event: Event) => {
      if ((event.target as Element)?.closest?.('.cm-content')) {
        invalidateGrade(user.sub);
        localStorage.removeItem(pendingKey(user.sub, 'grade'));
      }
    };
    document.addEventListener('input', onEdit, true);
    return () => document.removeEventListener('input', onEdit, true);
  }, [user?.sub]);

  useEffect(() => {
    if (!user || !sessionToken) return;
    void fetch('/api/generate-report', {
      method: 'HEAD', headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store',
    }).then((response) => setArchiveAvailable(response.ok)).catch(() => {});
  }, [user?.sub, sessionToken]);

  useEffect(() => {
    if (!user) return;
    const key = `${user.sub}:calculator-js`;
    if (restoredDraftRef.current === key) return;
    draftReadyRef.current = false;
    const restore = (loaded: boolean) => {
      if (!loaded || restoredDraftRef.current === key) return;
      restoredDraftRef.current = key;
      const draft = getDraft(user.sub, 'calculator-js');
      if (draft) {
        for (const [path, content] of Object.entries(draft)) {
          tutorialStore.updateFile(path.startsWith('/') ? path : `/${path}`, content);
        }
        setDraftStatus('Final project draft restored into the editor.');
      }
      draftReadyRef.current = true;
    };
    const unsubscribe = tutorialStore.lessonFullyLoaded.subscribe(restore);
    if (tutorialStore.lessonFullyLoaded.get()) restore(true);
    return () => { if (typeof unsubscribe === 'function') unsubscribe(); };
  }, [user?.sub]);

  useEffect(() => {
    if (!user) return;
    const save = () => {
      if (!draftReadyRef.current || submittedRef.current) return;
      saveDraft(user.sub, 'calculator-js', getCurrentEditorFiles(tutorialStore as never, document));
      setDraftStatus('Final project draft saved on this device.');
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
  }, [user?.sub]);

  useEffect(() => {
    if (!user || !sessionToken) return;
    let cancelled = false;
    void fetch('/api/assessment-ledger', {
      headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store',
    }).then(async (response) => {
      const data = await response.json();
      if (cancelled || !response.ok || !data.authoritative) return;
      setCalcAttempts(Number(data.attempts?.['calculator-js'] || 0));
      setProjectSkipped(Array.isArray(data.skipped) && data.skipped.includes('calculator-js'));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [user?.sub, sessionToken]);

  const handleGrade = async () => {
    if (!user || !sessionToken || gradingRef.current || projectSkipped) return;
    gradingRef.current = true;
    setGrading(true);
    setError('');
    invalidateGrade(user.sub);
    try {
      // Each Grade submission counts as one turn for this exercise; more
      // than the project allowance in lab-config SCORING deducts per extra turn (all lessons
      // summed) from the final score. The server applies the penalty.
      const files = getCurrentEditorFiles(tutorialStore as never, document);
      const html = files['/index.html'] ?? files['index.html'] ?? '';
      const css = files['/style.css'] ?? files['style.css'] ?? '';
      const js = files['/main.js'] ?? files['main.js'] ?? files['/script.js'] ?? files['script.js'] ?? '';
      gradedFilesRef.current = { 'index.html': html, 'style.css': css, 'main.js': js };

      const eventId = actionId(user.sub, 'grade');
      const res = await fetch('/api/grade-calculator', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ html, css, js, eventId }),
      });

      const data = await res.json();
      if (res.status === 409 && /already submitted/i.test(data.error || '')) {
        setAlreadySubmitted(true); setArchiveAvailable(true);
      }
      if (!res.ok) throw new Error(data.error || 'Playwright grading failed');
      localStorage.removeItem(pendingKey(user.sub, 'grade'));

      if (data.ledgerAuthoritative) setCalcAttempts(Number(data.report.attempts?.['calculator-js'] || 0));
      else setCalcAttempts(recordAttempt(user.sub, 'calculator-js'));
      setReport(data.report);
      setGradeToken(data.gradeToken);
      persistGrade(user.sub, data.report, data.gradeToken, gradedFilesRef.current || {});

      if (data.report.score === data.report.maxScore) {
        markLessonCompleted('calculator-js');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Grading error');
    } finally {
      gradingRef.current = false;
      setGrading(false);
    }
  };

  // Skip the final project: −PROJECT_SKIP_PENALTY (2) marks, cannot be
  // undone. Records the skip, closes grading, and fetches a signed grade
  // token (raw score 0) so the PDF report unlocks with the full penalty
  // breakdown. Attempts/lesson-skip penalties already accrued still apply.
  const handleSkipProject = async () => {
    if (!user || !sessionToken || skipping || gradingRef.current) return;
    gradingRef.current = true;
    setSkipping(true);
    setError('');
    invalidateGrade(user.sub);
    try {
      setShowSkipConfirm(false);
      const files = getCurrentEditorFiles(tutorialStore as never, document);
      const html = files['/index.html'] ?? files['index.html'] ?? '';
      const css = files['/style.css'] ?? files['style.css'] ?? '';
      const js = files['/main.js'] ?? files['main.js'] ?? files['/script.js'] ?? files['script.js'] ?? '';
      gradedFilesRef.current = { 'index.html': html, 'style.css': css, 'main.js': js };

      const eventId = actionId(user.sub, 'skip');
      const res = await fetch('/api/grade-calculator', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ html, css, js, skipProject: true, eventId }),
      });
      const data = await res.json();
      if (res.status === 409 && /already submitted/i.test(data.error || '')) {
        setAlreadySubmitted(true); setArchiveAvailable(true);
      }
      if (!res.ok) throw new Error(data.error || 'Could not record project skip');
      localStorage.removeItem(pendingKey(user.sub, 'skip'));
      setProjectSkipped(true);
      markLessonCompleted('calculator-js'); // navigation only; marks use the server ledger
      if (!data.ledgerAuthoritative) recordSkip(user.sub, 'calculator-js');
      if (data.ledgerAuthoritative) setCalcAttempts(Number(data.report.attempts?.['calculator-js'] || 0));
      setReport(data.report);
      setGradeToken(data.gradeToken);
      persistGrade(user.sub, data.report, data.gradeToken, gradedFilesRef.current || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not skip project');
    } finally {
      gradingRef.current = false;
      setSkipping(false);
    }
  };

  const handleDownloadPdf = async (archivedOnly = false) => {
    if (!user || !sessionToken || (!gradeToken && !archivedOnly)) return;
    setGeneratingPdf(true);
    setError('');
    try {
      const completedIds = getCompletedLessonIds(user.sub);
      const completedTitles = CURRICULUM_LESSONS.filter((l) => completedIds.includes(l.id)).map((l) => l.title);

      // Source snapshot printed in the PDF (file structure + code pages).
      const files = gradedFilesRef.current || getCurrentEditorFiles(tutorialStore as never, document);
      const sourceFiles = Object.entries(files)
        .filter(([path]) => /\.(html|css|js)$/i.test(path))
        .map(([path, content]) => ({ path, content: String(content) }));

      // FaceGuard evidence for the PDF: enrollment image (page 1) + snapshots
      // appendix. Capture a final frame now (client-side camera, if active).
      const finalSnap = captureFaceSnapshot();
      if (finalSnap) {
        addFaceSnapshot(user.sub, {
          at: new Date().toISOString(),
          kind: 'final',
          image: finalSnap,
        });
      }
      const faceImage = getFaceImage(user.sub);
      const evidenceSnapshots = getFaceSnapshots(user.sub);
      const cheatEvents = getCheatEvents(user.sub);

      const res = await fetch('/api/generate-report', {
        method: archivedOnly ? 'GET' : 'POST',
        headers: {
          ...(!archivedOnly ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${sessionToken}`,
        },
        ...(!archivedOnly ? { body: JSON.stringify({
          gradeToken,
          requestId: actionId(user.sub, 'submission'),
          completedLessons: completedTitles,
          files: sourceFiles,
          faceImage,
          evidenceSnapshots,
          cheatEvents,
        }) } : {}),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 409 && /archived submission/i.test(data.error || '')) setAlreadySubmitted(true);
        if (res.status === 403 && !archivedOnly) invalidateGrade(user.sub);
        throw new Error(data.error || 'Failed to generate PDF report');
      }

      const blob = await res.blob();
      if (res.headers.get('X-Report-Archived') === 'true') setArchiveAvailable(true);
      localStorage.removeItem(pendingKey(user.sub, 'submission'));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `calculator-report-${user.email.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

      // Keep local work until the student explicitly confirms cleanup.
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF download failed');
      if (!archivedOnly) {
        void fetch('/api/generate-report', {
          method: 'HEAD', headers: { Authorization: `Bearer ${sessionToken}` }, cache: 'no-store',
        }).then((response) => setArchiveAvailable(response.ok)).catch(() => {});
      }
    } finally {
      setGeneratingPdf(false);
    }
  };

  const finishAndClear = () => {
    if (!user || !submitted) return;
    submittedRef.current = true;
    localStorage.removeItem(stateKey(user.sub));
    for (const action of ['grade', 'skip', 'submission']) localStorage.removeItem(pendingKey(user.sub, action));
    clearAllLocalState(user.sub);
  };

  return (
    <div className="my-6 rounded-xl border border-blue-500/40 bg-slate-50 dark:bg-slate-900/80 p-5 shadow-md">
      {alreadySubmitted && (
        <div className="rounded-lg border-2 border-red-500 bg-red-500/10 text-red-700 dark:text-red-300 p-3 text-xs font-bold mb-3">
          ⛔ You have already submitted this lab — your report already exists with the instructor.
          Further grading is closed. Download the archived original below.
        </div>
      )}
      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 m-0">
        Playwright Automated Grader &amp; PDF Report
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
        Evaluates your live Calculator app in headless Chromium (out of 5) and generates a watermarked PDF with viewer editing restrictions. The instructor archive is the trusted original.
        Lesson exercises allow {FREE_ATTEMPTS} free attempts and this project allows{' '}
        {PROJECT_FREE_ATTEMPTS} free attempts — every extra attempt deducts{' '}
        {PENALTY_PER_EXTRA_ATTEMPT.toFixed(1)} marks from your final score. Skipping a lesson exercise deducts{' '}
        {SKIP_PENALTY.toFixed(1)} marks each; skipping this final project deducts{' '}
        {PROJECT_SKIP_PENALTY.toFixed(1)} marks. Penalties are always deducted from your final
        score (floored at 0), even if you complete the project with full marks. The PDF report
        unlocks only when you score {5}⁄5 or skip the project.
      </p>

      {submitted && (
        <div className="text-sm font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 p-3 rounded-lg mb-4">
          ✓ Report received. Save the PDF, then clear this device when ready.
          <button type="button" onClick={finishAndClear} className="ml-3 underline font-bold">Finish and clear this device</button>
        </div>
      )}

      {!user ? (
        <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-amber-800 dark:text-amber-200 font-medium">
            Sign in with your Google account to grade your calculator and generate your watermarked PDF report.
          </span>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('tk-open-google-login'))}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {draftStatus && <div role="status" className="text-[11px] text-slate-500 dark:text-slate-400">{draftStatus}</div>}
          {projectSkipped && (
            <div className="rounded-lg border border-amber-400/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 p-3 text-xs font-semibold">
              ⏭ Project skipped (−{PROJECT_SKIP_PENALTY.toFixed(1)} marks). Grading is closed;
              download your PDF report below to submit. This cannot be undone.
            </div>
          )}

          <div className="rounded-lg border border-blue-400/60 bg-blue-500/10 text-blue-900 dark:text-blue-100 p-3 text-xs">
            <p className="font-bold m-0 mb-1">🎲 Your personal calculator setup</p>
            <p className="m-0 mb-1 text-blue-800 dark:text-blue-200">
              The calculator is the same for everyone, but your grading is not: Playwright will type{' '}
              <strong>private numbers generated from your account</strong> (different for every student), so build a
              general calculator — hard-coded button sequences will fail.
            </p>
            <ul className="m-0 pl-4 space-y-0.5 font-semibold">
              <li>Your page must show your personal calculator code in a heading: <strong>{getCalculatorCode(user.sub)}</strong></li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleGrade}
              disabled={grading || projectSkipped}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              {grading ? 'Running Playwright Tests...' : 'Grade Calculator with Playwright (Out of 5)'}
            </button>

            {!projectSkipped && !(report && report.score === report.maxScore) && (
              <button
                type="button"
                onClick={() => setShowSkipConfirm((v) => !v)}
                disabled={grading || skipping}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 border border-amber-400/60 hover:bg-amber-500/10 disabled:opacity-50 cursor-pointer"
              >
                Skip this project (−{PROJECT_SKIP_PENALTY.toFixed(1)})
              </button>
            )}

            {projectSkipped && !gradeToken && !archiveAvailable && (
              <button type="button" onClick={() => void handleSkipProject()} disabled={skipping}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white disabled:opacity-50">
                {skipping ? 'Recovering…' : 'Recover skipped project report'}
              </button>
            )}
            {archiveAvailable && (
              <button type="button" onClick={() => void handleDownloadPdf(true)} disabled={generatingPdf}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 text-white disabled:opacity-50">
                {generatingPdf ? 'Retrieving…' : 'Download archived original'}
              </button>
            )}
            {report && gradeToken && (report.score === report.maxScore || projectSkipped) && !archiveAvailable && (
              <button
                type="button"
                onClick={() => void handleDownloadPdf(false)}
                disabled={generatingPdf}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {generatingPdf ? 'Preparing report...' : 'Submit and download PDF report'}
              </button>
            )}
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Grading attempts used: <strong>{calcAttempts}</strong>
              {calcAttempts > PROJECT_FREE_ATTEMPTS && (
                <span className="text-amber-600 dark:text-amber-400 font-semibold">
                  {' '}({calcAttempts - PROJECT_FREE_ATTEMPTS} excess × {PENALTY_PER_EXTRA_ATTEMPT.toFixed(1)} deducted)
                </span>
              )}
            </span>
          </div>

          {report && (report.penalty ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-400/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 p-3 text-xs font-semibold">
              ⚠ Excess attempts penalty: {(report.penalty ?? 0).toFixed(1)} marks deducted for
              attempts beyond the {FREE_ATTEMPTS} free attempts per exercise (across all lessons).
              Final score: {(report.finalScore ?? report.score).toFixed(1)} / {report.maxScore}.
            </div>
          )}

          {showSkipConfirm && !projectSkipped && (
            <div className="rounded-lg border-2 border-amber-500/70 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-100">
              <div className="font-bold text-sm mb-1">Skip the final project?</div>
              <p className="mb-3">
                This deducts <strong>{PROJECT_SKIP_PENALTY.toFixed(1)} marks</strong> from your final
                score and <strong>cannot be undone</strong>. Grading closes, your raw project score
                becomes 0, and any attempts/lesson-skip penalties already accrued still apply
                (final score floors at 0). You will then be able to download your PDF report to submit.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleSkipProject()}
                  disabled={skipping}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {skipping ? 'Skipping…' : `Yes, skip project (−${PROJECT_SKIP_PENALTY.toFixed(1)})`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSkipConfirm(false)}
                  disabled={skipping}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 disabled:opacity-50 cursor-pointer"
                >
                  Cancel — keep working
                </button>
              </div>
            </div>
          )}

          {report && gradeToken && report.score !== report.maxScore && !projectSkipped && (
            <div className="rounded-lg border border-blue-400/50 bg-blue-500/10 text-blue-800 dark:text-blue-200 p-3 text-xs font-semibold">
              🔒 PDF report locked: it unlocks when you score {report.maxScore}/{report.maxScore}.
              Fix the criteria below and re-grade (each re-grade counts as an attempt), or skip the
              project (−{PROJECT_SKIP_PENALTY.toFixed(1)} marks) to submit as-is.
            </div>
          )}

          {report && (report.skipPenalty ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-400/60 bg-amber-500/15 text-amber-800 dark:text-amber-200 p-3 text-xs font-semibold">
              ⏭ Skipped penalty: {(report.skipPenalty ?? 0).toFixed(1)} marks deducted
              ({(report.skipped ?? []).filter((id) => id !== 'calculator-js').length} lesson skip(s) × {SKIP_PENALTY.toFixed(1)}
              {(report.skipped ?? []).includes('calculator-js') && ` + project skip −${PROJECT_SKIP_PENALTY.toFixed(1)}`}
              : {(report.skipped ?? []).join(', ')}).
              Final score: {(report.finalScore ?? report.score).toFixed(1)} / {report.maxScore}.
            </div>
          )}

          {error && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-500/10 p-2.5 rounded-lg">
              {error}
            </div>
          )}

          {report && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
                <div>
                  <div className="text-xs font-semibold text-slate-500">Playwright Grade</div>
                  <div className="text-2xl font-extrabold text-slate-900 dark:text-white">
                    {report.score} / {report.maxScore}
                  </div>
                  {(report.totalPenalty ?? report.penalty ?? 0) > 0 && (
                    <div className="text-xs text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                      Penalty: −{(report.totalPenalty ?? report.penalty ?? 0).toFixed(1)}
                      {(report.penalty ?? 0) > 0 && ` (attempts −${(report.penalty ?? 0).toFixed(1)}`}
                      {(report.penalty ?? 0) > 0 && (report.skipPenalty ?? 0) > 0 && ', '}
                      {(report.skipPenalty ?? 0) > 0 && `skipped −${(report.skipPenalty ?? 0).toFixed(1)}`}
                      {(report.penalty ?? 0) > 0 && (report.skipPenalty ?? 0) > 0 && ')'}
                      {(report.penalty ?? 0) > 0 && !(report.skipPenalty ?? 0) && ')'}
                      {(report.skipPenalty ?? 0) > 0 && !(report.penalty ?? 0) && ` (skipped −${(report.skipPenalty ?? 0).toFixed(1)})`}
                      {' '}→ Final: {(report.finalScore ?? report.score).toFixed(1)} / {report.maxScore}
                    </div>
                  )}
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold ${
                    report.score === 5
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {report.score === 5 ? 'Perfect Score!' : 'Needs Fixes for 5/5'}
                </span>
              </div>

              <div className="space-y-2">
                {report.criteria.map((c) => (
                  <div
                    key={c.id}
                    className={`p-2.5 rounded-md text-xs ${
                      c.passed
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-500/10 text-red-700 dark:text-red-300'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span>
                        {c.passed ? '✓' : '✗'} {c.name}
                      </span>
                      <span>
                        {c.points}/{c.maxPoints}
                      </span>
                    </div>
                    <div className="mt-1 opacity-85">{c.details}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

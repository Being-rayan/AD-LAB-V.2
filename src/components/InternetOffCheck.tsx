import { useEffect, useRef, useState } from 'react';
import { getAuthState, recordCheatEvent, type ClientUser } from '../lib/client-auth';
import { canStartOfflineCheck, hasUncertainTypingChange, OFFLINE_CHECK_LIMITS } from '../lib/offline-check-policy';

/**
 * Remote-assistance spot checks via forced internet-off windows
 * (AGENTS.md §6/§7).
 *
 * During CODING sessions in lessons that need no internet, at random
 * intervals the screen blocks behind an overlay asking the student to turn
 * Wi-Fi OFF (Continue becomes available once ping-confirmed). The app
 * confirms the offline state with same-origin pings; EDITOR input rate is
 * measured in the 2 minutes before vs. a 90s offline window (plus
 * FaceGuard face-presence sampling), then Wi-Fi must be restored (ping
 * confirmed) before the student can move to the next lesson — lesson
 * navigations are intercepted while a check is running. Checks never
 * start while the student is merely reading (no recent editor input).
 * Typing-rate changes are uncertain observations only; they cannot establish
 * remote help and never affect marks.
 *
 * The schedule (`nextAt`, checks done) persists in sessionStorage keyed by
 * the student's sub, so lesson-page navigations/remounts do not reset the
 * clock. Trusted-input timestamps are tracked locally (last 6 minutes),
 * separately for events targeting the code editor.
 * A web page cannot cut the machine's network itself; the student toggles
 * internet on the app's prompt and the app verifies via ping failure.
 */

const MAX_CHECKS = OFFLINE_CHECK_LIMITS.maxChecks;
const OFFLINE_WINDOW_MS = OFFLINE_CHECK_LIMITS.offlineWindowMs;
const BASELINE_WINDOW_MS = OFFLINE_CHECK_LIMITS.baselineWindowMs;
const FIRST_MIN_MS = 120_000;
const FIRST_MAX_MS = 180_000;
const NEXT_MIN_MS = 5 * 60_000;
const NEXT_MAX_MS = 10 * 60_000;
const OFF_PROMPT_TIMEOUT_MS = OFFLINE_CHECK_LIMITS.firstPromptTimeoutMs;
const RESTORE_TIMEOUT_MS = OFFLINE_CHECK_LIMITS.restoreTimeoutMs;
const RESTORE_RETRY_TIMEOUT_MS = OFFLINE_CHECK_LIMITS.restoreRetryTimeoutMs;
const MAX_RESTORE_RETRIES = OFFLINE_CHECK_LIMITS.maxRestoreRetries;

type BannerPhase = 'off' | 'during' | 'on' | 'recovery';
type RecoveryAction = 'retry' | 'continue';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function ping(): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch('/favicon.svg', { cache: 'no-store', signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function fmtTimeIST(ts: number): string {
  return (
    new Date(ts).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }) + ' IST'
  );
}

function isExcludedPath(): boolean {
  const p = window.location.pathname;
  // Fetch lesson needs internet; final project lesson grades/downloads via server.
  return p.includes('fetch-api') || p.includes('3-js-logic-and-evaluation');
}

function codingResourcesReady(): boolean {
  if (document.readyState !== 'complete') return false;
  const editor = document.querySelector('.cm-editor, .monaco-editor');
  if (!editor || (editor as HTMLElement).getAttribute('aria-busy') === 'true') return false;
  const rect = editor.getBoundingClientRect();
  if (rect.width < 80 || rect.height < 40) return false;
  return !!editor.querySelector('.cm-content[contenteditable="true"], [contenteditable="true"], textarea.inputarea');
}

function saveCurrentDrafts(): void {
  window.dispatchEvent(new Event('tk-save-drafts'));
}

interface CheckSchedule {
  nextAt: number;
  done: number;
}

function scheduleKey(sub: string): string {
  return `tk_internetcheck_v1_${sub}`;
}

function loadSchedule(sub: string): CheckSchedule | null {
  try {
    const raw = sessionStorage.getItem(scheduleKey(sub));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CheckSchedule;
    return typeof parsed?.nextAt === 'number' && typeof parsed?.done === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function saveSchedule(sub: string, schedule: CheckSchedule): void {
  try {
    sessionStorage.setItem(scheduleKey(sub), JSON.stringify(schedule));
  } catch {
    // ignore storage failures
  }
}

export function InternetOffCheck() {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [phase, setPhase] = useState<BannerPhase | null>(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [canContinue, setCanContinue] = useState(false);
  const [recoveryAttempts, setRecoveryAttempts] = useState(0);

  const inputTimesRef = useRef<number[]>([]);
  const editorInputTimesRef = useRef<number[]>([]);
  const phaseRef = useRef<BannerPhase | null>(null);
  const skipRestoreRef = useRef(false);
  const resumeRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const runningRef = useRef(false);
  const userRef = useRef<ClientUser | null>(null);
  const recoveryActionRef = useRef<((action: RecoveryAction) => void) | null>(null);
  userRef.current = user;

  useEffect(() => {
    const sync = () => setUser(getAuthState().user);
    sync();
    window.addEventListener('tk-auth-changed', sync);
    return () => window.removeEventListener('tk-auth-changed', sync);
  }, []);

  // Track actual editor input separately from general interaction. These
  // client-side counts are uncertain context and cannot identify assistance.
  useEffect(() => {
    if (!user?.sub) return;
    const onActivity = (e: Event) => {
      if (!e.isTrusted) return;
      const now = Date.now();
      inputTimesRef.current.push(now);
      const cutoff = now - 6 * 60_000;
      const prune = (arr: number[]) => {
        while (arr.length > 0 && arr[0] < cutoff) arr.shift();
      };
      prune(inputTimesRef.current);
      prune(editorInputTimesRef.current);
    };
    const onEditorInput = (e: Event) => {
      if (!e.isTrusted) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.('.cm-editor, .monaco-editor')) return;
      const now = Date.now();
      editorInputTimesRef.current.push(now);
      const cutoff = now - 6 * 60_000;
      while (editorInputTimesRef.current.length && editorInputTimesRef.current[0] < cutoff) editorInputTimesRef.current.shift();
    };
    window.addEventListener('keydown', onActivity, true);
    window.addEventListener('pointerdown', onActivity, true);
    window.addEventListener('input', onEditorInput, true);
    return () => {
      window.removeEventListener('keydown', onActivity, true);
      window.removeEventListener('pointerdown', onActivity, true);
      window.removeEventListener('input', onEditorInput, true);
    };
  }, [user?.sub]);

  useEffect(() => {
    phaseRef.current = phase;
    // Share the current Wi-Fi check phase with camera-model retry controls.
    (window as unknown as { __tkInternetCheckPhase?: BannerPhase | null }).__tkInternetCheckPhase = phase;
  }, [phase]);

  // Wi-Fi must be ON to move to another lesson: while a check is running
  // (waiting for Wi-Fi off / offline window / waiting for restore),
  // intercept same-site navigations, cut the check straight to its restore
  // phase, and let the student proceed only once Wi-Fi is ping-confirmed.
  useEffect(() => {
    if (!user?.sub) return;
    const onClickCapture = (e: MouseEvent) => {
      if (!phaseRef.current) return;
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      try {
        const url = new URL(anchor.href, window.location.origin);
        if (url.origin !== window.location.origin) return;
        if (url.pathname === window.location.pathname) return;
      } catch {
        return;
      }
      saveCurrentDrafts();
      if (phaseRef.current === 'recovery') {
        recoveryActionRef.current?.('continue');
        setPhase(null);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      skipRestoreRef.current = true;
      setPhase('on');
    };
    document.addEventListener('click', onClickCapture, true);
    return () => document.removeEventListener('click', onClickCapture, true);
  }, [user?.sub]);

  useEffect(() => {
    cancelledRef.current = false;
    const sub = user?.sub;
    if (!sub) {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      setPhase(null);
      return;
    }
    runningRef.current = false;

    const countInWindow = (from: number, to: number) =>
      inputTimesRef.current.filter((t) => t >= from && t <= to).length;

    const countEditorInWindow = (from: number, to: number) =>
      editorInputTimesRef.current.filter((t) => t >= from && t <= to).length;

    const persistAndSchedule = (schedule: CheckSchedule) => {
      saveSchedule(sub, schedule);
      if (cancelledRef.current || schedule.done >= MAX_CHECKS) return;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      const delay = Math.max(0, schedule.nextAt - Date.now());
      console.info(`[InternetOffCheck] next internet-off check in ${Math.round(delay / 1000)}s (check ${schedule.done + 1}/${MAX_CHECKS})`);
      timerRef.current = window.setTimeout(() => void runCheck(), delay);
    };

    const defer = (minMs: number, maxMs: number, done: number) => {
      const nextAt = Date.now() + minMs + Math.random() * (maxMs - minMs);
      persistAndSchedule({ nextAt, done });
    };

    const runCheck = async () => {
      if (cancelledRef.current || runningRef.current) return;
      const currentSub = userRef.current?.sub;
      if (!currentSub) return;
      const current = loadSchedule(currentSub);
      const done = current?.done ?? 0;
      if (done >= MAX_CHECKS) return;
      // Never start mid-FaceGuard-challenge/violation or on excluded pages:
      // defer briefly (the check stays pending, not done).
      const guard = window as unknown as { __tkFaceGuardPhase?: string; __tkPhoneModelState?: string };
      const canStart = canStartOfflineCheck({
        visible: !document.hidden,
        allowedLesson: !isExcludedPath(),
        documentReady: document.readyState === 'complete',
        editorReady: codingResourcesReady(),
        recentEditorInputs: countEditorInWindow(Date.now() - 60_000, Date.now()),
        faceGuardPhase: guard.__tkFaceGuardPhase,
        phoneModelState: guard.__tkPhoneModelState,
      }, import.meta.env.PUBLIC_FACE_GUARD !== 'false');
      if (!canStart) {
        defer(30_000, 60_000, done);
        return;
      }
      // Only during an active CODING session: require recent editor input
      // (typing code), never while merely reading the lesson — a
      // reading-phase check blocks the student for no reason and its low
      // baseline invites false alarms.
      const gateNow = Date.now();
      if (countEditorInWindow(gateNow - 60_000, gateNow) < 8) {
        defer(30_000, 60_000, done);
        return;
      }
      runningRef.current = true;
      try {
        const promptAt = Date.now();
        const baselineCount = countEditorInWindow(promptAt - BASELINE_WINDOW_MS, promptAt);
        const baselineRate = Math.round((baselineCount / BASELINE_WINDOW_MS) * 60_000);
        const baselineTotalRate = Math.round(
          (countInWindow(promptAt - BASELINE_WINDOW_MS, promptAt) / BASELINE_WINDOW_MS) * 60_000
        );
        skipRestoreRef.current = false;
        resumeRef.current = false;
        setCanContinue(false);
        setRecoveryAttempts(0);

        // Blocked overlay: turn Wi-Fi OFF, then click Continue after it is
        // ping-confirmed. A navigation attempt sets skipRestoreRef, which
        // cuts straight to the restore phase below.
        setPhase('off');
        console.info('[InternetOffCheck] prompting student to turn internet OFF (coding session)');
        let offlineAt: number | null = null;
        let aborted = false;
        let failStreak = 0;
        // Blocked overlay until Wi-Fi OFF is ping-confirmed AND the student
        // clicks Continue.
        const offDeadline = Date.now() + OFF_PROMPT_TIMEOUT_MS;
        while (!cancelledRef.current && !aborted && Date.now() < offDeadline) {
          if (skipRestoreRef.current) { aborted = true; break; }
          if (!offlineAt) {
            if (!navigator.onLine) offlineAt = Date.now();
            else if (await ping()) failStreak = 0;
            else if (++failStreak >= 2) offlineAt = Date.now();
          }
          if (offlineAt) setCanContinue(true);
          if (offlineAt && resumeRef.current) break;
          await sleep(offlineAt ? 400 : 2500);
        }
        if (cancelledRef.current) return;
        if (!aborted && !offlineAt) {
          setPhase(null);
          defer(NEXT_MIN_MS, NEXT_MAX_MS, done);
          return;
        }
        if (skipRestoreRef.current) aborted = true;
        const offlineStart = offlineAt ?? promptAt;

        let duringCount = 0;
        let duringRate = 0;
        let facePct: number | null = null;
        let offlineEndTs = offlineStart;
        if (!aborted && offlineAt) {
          // Offline window: keep coding locally; sample face presence.
          // Sliced sleep so a navigation attempt can cut to restore.
          setPhase('during');
          setRemainingSec(Math.round(OFFLINE_WINDOW_MS / 1000));
          let faceSamples = 0;
          let facePresent = 0;
          const faceTimer = window.setInterval(() => {
            faceSamples += 1;
            const present = (window as unknown as { __tkFacePresent?: boolean }).__tkFacePresent;
            if (present) facePresent += 1;
          }, 3000);
          const countdownTimer = window.setInterval(() => {
            setRemainingSec((s) => Math.max(0, s - 1));
          }, 1000);
          const windowStart = Date.now();
          while (Date.now() - windowStart < OFFLINE_WINDOW_MS && !cancelledRef.current) {
            if (skipRestoreRef.current) { aborted = true; break; }
            await sleep(1000);
          }
          window.clearInterval(faceTimer);
          window.clearInterval(countdownTimer);
          if (cancelledRef.current) return;
          offlineEndTs = Date.now();
          duringCount = countEditorInWindow(offlineStart, offlineEndTs);
          duringRate = Math.round((duringCount / Math.max(1000, offlineEndTs - offlineStart)) * 60_000);
          facePct = faceSamples > 0 ? Math.round((facePresent / faceSamples) * 100) : null;
        }

        // Wi-Fi must be back ON before proceeding to the next lesson.
        // Blocked overlay until restore is ping-confirmed AND the student
        // clicks Continue.
        setPhase('on');
        setCanContinue(false);
        resumeRef.current = false;
        const waitForRestore = async (timeoutMs: number): Promise<boolean> => {
          let restoredNow = false;
          const restoreDeadline = Date.now() + timeoutMs;
          while (!cancelledRef.current) {
            if (!restoredNow && Date.now() >= restoreDeadline) return false;
            if (!restoredNow && navigator.onLine && (await ping())) {
              restoredNow = true;
              setCanContinue(true);
            }
            if (restoredNow && resumeRef.current) return true;
            await sleep(restoredNow ? 400 : 2500);
          }
          return false;
        };
        let restored = await waitForRestore(RESTORE_TIMEOUT_MS);
        if (cancelledRef.current) return;
        let retries = 0;
        while (!restored && !cancelledRef.current) {
          saveCurrentDrafts();
          setRecoveryAttempts(retries);
          setPhase('recovery');
          const action = await new Promise<RecoveryAction>((resolve) => {
            recoveryActionRef.current = resolve;
          });
          recoveryActionRef.current = null;
          if (cancelledRef.current) return;
          if (action === 'continue') {
            setPhase(null);
            defer(NEXT_MIN_MS, NEXT_MAX_MS, done);
            return;
          }
          retries += 1;
          setRecoveryAttempts(retries);
          resumeRef.current = false;
          setCanContinue(false);
          setPhase('on');
          restored = await waitForRestore(RESTORE_RETRY_TIMEOUT_MS);
        }
        if (cancelledRef.current) return;
        setPhase(null);

        if (aborted) {
          // Navigation cut the check short: reschedule without counting
          // this check or logging anything (Wi-Fi restored above).
          console.info('[InternetOffCheck] check aborted for lesson navigation; wifi restored:', restored);
          defer(NEXT_MIN_MS, NEXT_MAX_MS, done);
          return;
        }

        const duringTotalRate = Math.round(
          (countInWindow(offlineStart, offlineEndTs) / Math.max(1000, offlineEndTs - offlineStart)) * 60_000
        );
        const detail =
          `Offline ${fmtTimeIST(offlineStart)}–${fmtTimeIST(offlineEndTs)}: editor input ${baselineRate}/min before, ` +
          `${duringRate}/min during; total input ${baselineTotalRate}/min before, ${duringTotalRate}/min during` +
          (facePct !== null ? `; face present ${facePct}%` : '') +
          `; internet restored: ${restored ? 'yes' : 'not detected'}`;
        // A large change is only an uncertain client-side observation. It
        // cannot identify why typing changed and never affects the score.
        if (hasUncertainTypingChange(baselineRate, baselineTotalRate, duringRate, duringTotalRate)) {
          recordCheatEvent(currentSub, 'offline-typing-change', detail);
        }
        console.info(`[InternetOffCheck] check complete: ${detail}`);
        const newDone = done + 1;
        if (newDone >= MAX_CHECKS) {
          saveSchedule(currentSub, { nextAt: Number.MAX_SAFE_INTEGER, done: newDone });
        } else {
          defer(NEXT_MIN_MS, NEXT_MAX_MS, newDone);
        }
      } finally {
        runningRef.current = false;
      }
    };

    const existing = loadSchedule(sub);
    if (existing && existing.done < MAX_CHECKS) {
      // Survived navigation/remount: schedule only the remaining time.
      persistAndSchedule(existing);
    } else if (!existing) {
      defer(FIRST_MIN_MS, FIRST_MAX_MS, 0);
    }
    return () => {
      cancelledRef.current = true;
      recoveryActionRef.current?.('continue');
      recoveryActionRef.current = null;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [user?.sub]);

  if (!user || !phase) return null;

  if (phase === 'during') {
    return (
      <div
        className="fixed top-16 left-1/2 -translate-x-1/2 z-[9995] bg-amber-500 border-amber-300 text-slate-900 rounded-xl shadow-2xl px-5 py-3 text-center border-2 pointer-events-none max-w-md"
        role="status"
        aria-live="polite"
      >
        <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">Internet-off check</div>
        <div className="text-sm font-semibold mt-0.5">
          Internet off confirmed — keep working locally ({remainingSec}s). Do not turn internet on yet.
        </div>
      </div>
    );
  }

  if (phase === 'recovery') {
    const continueOffline = () => {
      saveCurrentDrafts();
      recoveryActionRef.current?.('continue');
    };
    return (
      <div className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/60 p-4" role="alertdialog" aria-modal="true" aria-labelledby="wifi-recovery-title">
        <div className="w-full max-w-md rounded-2xl border-2 border-amber-500 bg-white p-6 text-center text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
          <h2 id="wifi-recovery-title" className="m-0 text-lg font-bold">Wi-Fi restoration is taking longer</h2>
          <p className="mt-3 text-sm">This check has no effect on marks. Your current editor drafts were saved. Retry the connection check or continue working offline in this lesson.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {recoveryAttempts < MAX_RESTORE_RETRIES && (
              <button type="button" onClick={() => recoveryActionRef.current?.('retry')} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white">Retry Wi-Fi check ({MAX_RESTORE_RETRIES - recoveryAttempts} left)</button>
            )}
            <button type="button" onClick={continueOffline} className="rounded-lg border border-slate-400 px-4 py-2 text-sm font-semibold">Continue offline and save</button>
          </div>
        </div>
      </div>
    );
  }

  // Blocked overlay for the Wi-Fi OFF/ON steps: the screen stays blocked
  // until the ping-confirmed state change, then Continue (genuine click)
  // resumes. Leaving the page to toggle Wi-Fi is allowed. These phases save
  // drafts before an attempted navigation is interrupted.
  const turningOff = phase === 'off';
  return (
    <div
      className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/60 p-4"
      style={{ backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)' }}
      role="alertdialog"
      aria-modal="true"
      aria-label="Internet-off check"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-amber-500 shadow-2xl p-6 text-center">
        <div className="text-4xl mb-2">🌐</div>
        <h2 className="text-lg font-bold m-0">Internet-off check</h2>
        <p className="text-sm mt-2 mb-0">
          {turningOff
            ? 'Please turn OFF your Wi-Fi now (leaving the page to do so is fine), then click Continue.'
            : 'Please turn your Wi-Fi back ON now (leaving the page to do so is fine), then click Continue.'}
        </p>
        <button
          type="button"
          disabled={!canContinue}
          onClick={() => {
            resumeRef.current = true;
          }}
          className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          {canContinue ? 'Continue' : 'Waiting for Wi-Fi change…'}
        </button>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 mb-0">
          Routine integrity spot-check (announced at lab start). The button enables automatically once the connection change is confirmed.
        </p>
      </div>
    </div>
  );
}

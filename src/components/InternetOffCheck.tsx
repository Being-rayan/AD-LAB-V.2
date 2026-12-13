import { useEffect, useRef, useState } from 'react';
import { getAuthState, recordCheatEvent, type ClientUser } from '../lib/client-auth';
import { enterAppFullscreen } from '../lib/fullscreen';

/**
 * Remote-assistance spot checks via forced internet-off windows
 * (AGENTS.md §6/§7).
 *
 * During CODING sessions in lessons that need no internet, at random
 * intervals the screen blocks behind an overlay asking the student to turn
 * Wi-Fi OFF (Continue re-enters fullscreen once ping-confirmed). The app
 * confirms the offline state with same-origin pings; EDITOR input rate is
 * measured in the 2 minutes before vs. a 90s offline window (plus
 * FaceGuard face-presence sampling), then Wi-Fi must be restored (ping
 * confirmed) before the student can move to the next lesson — lesson
 * navigations are intercepted while a check is running. Checks never
 * start while the student is merely reading (no recent editor input), so
 * reading pauses cannot trigger false alarms. If local typing ceases/collapses while offline — the pattern
 * of a remote helper who was driving the machine — a `connectivity-flag`
 * integrity event is recorded for the PDF. Passed/inconclusive checks are
 * not logged. Warn-only evidence for instructor follow-up — never an
 * automatic deduction.
 *
 * The schedule (`nextAt`, checks done) persists in sessionStorage keyed by
 * the student's sub, so lesson-page navigations/remounts do not reset the
 * clock. Trusted-input timestamps are tracked locally (last 6 minutes),
 * separately for events targeting the code editor.
 * A web page cannot cut the machine's network itself; the student toggles
 * internet on the app's prompt and the app verifies via ping failure.
 */

const MAX_CHECKS = 4;
const OFFLINE_WINDOW_MS = 90_000;
const BASELINE_WINDOW_MS = 120_000;
const FIRST_MIN_MS = 120_000;
const FIRST_MAX_MS = 180_000;
const NEXT_MIN_MS = 5 * 60_000;
const NEXT_MAX_MS = 10 * 60_000;
const RESTORE_TIMEOUT_MS = 5 * 60_000;

type BannerPhase = 'off' | 'during' | 'on';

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

  const inputTimesRef = useRef<number[]>([]);
  const editorInputTimesRef = useRef<number[]>([]);
  const phaseRef = useRef<BannerPhase | null>(null);
  const skipRestoreRef = useRef(false);
  const resumeRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);
  const runningRef = useRef(false);
  const userRef = useRef<ClientUser | null>(null);
  userRef.current = user;

  useEffect(() => {
    const sync = () => setUser(getAuthState().user);
    sync();
    window.addEventListener('tk-auth-changed', sync);
    return () => window.removeEventListener('tk-auth-changed', sync);
  }, []);

  // Trusted-input tracking (always on while logged in; pruned to 6 minutes).
  useEffect(() => {
    if (!user?.sub) return;
    const onInput = (e: Event) => {
      if (!e.isTrusted) return;
      const now = Date.now();
      inputTimesRef.current.push(now);
      const t = e.target as HTMLElement | null;
      const ae = document.activeElement as HTMLElement | null;
      const inEditor =
        (!!t && typeof t.closest === 'function' && t.closest('.monaco-editor') !== null) ||
        (!!ae && (ae.classList?.contains('inputarea') || ae.getAttribute?.('aria-label') === 'Editor content'));
      if (inEditor) editorInputTimesRef.current.push(now);
      const cutoff = now - 6 * 60_000;
      const prune = (arr: number[]) => {
        while (arr.length > 0 && arr[0] < cutoff) arr.shift();
      };
      prune(inputTimesRef.current);
      prune(editorInputTimesRef.current);
    };
    window.addEventListener('keydown', onInput, true);
    window.addEventListener('pointerdown', onInput, true);
    return () => {
      window.removeEventListener('keydown', onInput, true);
      window.removeEventListener('pointerdown', onInput, true);
    };
  }, [user?.sub]);

  useEffect(() => {
    phaseRef.current = phase;
    // AntiCheatGuard suppresses its own stacking overlays while a Wi-Fi
    // block screen is showing (phases 'off'/'on').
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
      const facePhase = (window as unknown as { __tkFaceGuardPhase?: string }).__tkFaceGuardPhase;
      if (document.hidden || isExcludedPath() || (facePhase !== undefined && facePhase !== 'monitoring')) {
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

        // Blocked overlay: turn Wi-Fi OFF, then Continue (re-enters fullscreen).
        // ping-confirmed. A navigation attempt sets skipRestoreRef, which
        // cuts straight to the restore phase below.
        setPhase('off');
        console.info('[InternetOffCheck] prompting student to turn internet OFF (coding session)');
        let offlineAt: number | null = null;
        let aborted = false;
        let failStreak = 0;
        // Blocked overlay until Wi-Fi OFF is ping-confirmed AND the student
        // clicks Continue (which re-enters fullscreen).
        while (!cancelledRef.current && !aborted) {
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
        if (!aborted && !offlineAt) return;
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
        // clicks Continue (which re-enters fullscreen).
        setPhase('on');
        setCanContinue(false);
        resumeRef.current = false;
        let restored = false;
        const restoreDeadline = Date.now() + RESTORE_TIMEOUT_MS;
        while (Date.now() < restoreDeadline && !cancelledRef.current) {
          if (!restored && navigator.onLine && (await ping())) {
            restored = true;
            setCanContinue(true);
          }
          if (restored && resumeRef.current) break;
          await sleep(restored ? 400 : 2500);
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
        // Only a genuine collapse is logged: the student WAS coding in the
        // editor before AND stopped interacting altogether while offline
        // (possible remote assistance). A reading pause (total input
        // continues) is inconclusive and never flagged.
        if (
          baselineRate >= 8 &&
          baselineTotalRate >= 8 &&
          (duringCount === 0 || duringRate < 0.1 * baselineRate) &&
          duringTotalRate < 0.5 * baselineTotalRate
        ) {
          recordCheatEvent(currentSub, 'connectivity-flag', detail);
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

  // Blocked overlay for the Wi-Fi OFF/ON steps: the screen stays blocked
  // until the ping-confirmed state change, then Continue (genuine click)
  // re-enters fullscreen and resumes. Leaving the page to toggle Wi-Fi is
  // sanctioned here — AntiCheatGuard suppresses its own overlays while
  // these phases are active (via __tkInternetCheckPhase).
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
            ? 'Please turn OFF your Wi-Fi now (leaving the page to do so is fine), then click Continue to re-enter full screen.'
            : 'Please turn your Wi-Fi back ON now (leaving the page to do so is fine), then click Continue to re-enter full screen.'}
        </p>
        <button
          type="button"
          disabled={!canContinue}
          onClick={() => {
            resumeRef.current = true;
            void enterAppFullscreen();
          }}
          className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          {canContinue ? 'Continue — re-enter full screen' : 'Waiting for Wi-Fi change…'}
        </button>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 mb-0">
          Routine integrity spot-check (announced at lab start). The button enables automatically once the connection change is confirmed.
        </p>
      </div>
    </div>
  );
}
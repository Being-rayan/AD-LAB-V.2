import { useEffect, useRef, useState } from 'react';
import { getAuthState, recordCheatEvent, type ClientUser } from '../lib/client-auth';

/**
 * Remote-assistance spot checks via forced internet-off windows
 * (AGENTS.md §6/§7).
 *
 * During coding lessons that need no internet, at random intervals the
 * screen is BLOCKED behind a prompt asking the student to turn the
 * internet/Wi-Fi OFF. The app confirms the offline state with same-origin
 * pings before proceeding; trusted-input rate is measured in the 2 minutes
 * before vs. a 90s offline window (plus FaceGuard face-presence sampling),
 * then the student is blocked again until internet is restored (ping
 * confirmed). If local typing ceases/collapses while offline — the pattern
 * of a remote helper who was driving the machine — a `connectivity-flag`
 * integrity event is recorded for the PDF. Passed/inconclusive checks are
 * not logged. Warn-only evidence for instructor follow-up — never an
 * automatic deduction.
 *
 * The schedule (`nextAt`, checks done) persists in sessionStorage keyed by
 * the student's sub, so lesson-page navigations/remounts do not reset the
 * clock. Trusted-input timestamps are tracked locally (last 6 minutes).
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

  const inputTimesRef = useRef<number[]>([]);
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
      const cutoff = now - 6 * 60_000;
      while (inputTimesRef.current.length > 0 && inputTimesRef.current[0] < cutoff) {
        inputTimesRef.current.shift();
      }
    };
    window.addEventListener('keydown', onInput, true);
    window.addEventListener('pointerdown', onInput, true);
    return () => {
      window.removeEventListener('keydown', onInput, true);
      window.removeEventListener('pointerdown', onInput, true);
    };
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
      runningRef.current = true;
      try {
        const promptAt = Date.now();
        const baselineCount = countInWindow(promptAt - BASELINE_WINDOW_MS, promptAt);
        const baselineRate = Math.round((baselineCount / BASELINE_WINDOW_MS) * 60_000);

        // BLOCKING prompt: proceed only once offline is confirmed by ping.
        setPhase('off');
        console.info('[InternetOffCheck] prompting student to turn internet OFF (screen blocked)');
        let offlineAt: number | null = null;
        let failStreak = 0;
        while (!cancelledRef.current) {
          if (!navigator.onLine) {
            offlineAt = Date.now();
            break;
          }
          if (await ping()) {
            failStreak = 0;
          } else {
            failStreak += 1;
            if (failStreak >= 2) {
              offlineAt = Date.now();
              break;
            }
          }
          await sleep(2500);
        }
        if (cancelledRef.current || !offlineAt) return;

        // Offline window: keep working locally; sample face presence.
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
        await sleep(OFFLINE_WINDOW_MS);
        window.clearInterval(faceTimer);
        window.clearInterval(countdownTimer);
        if (cancelledRef.current) return;
        const offlineEnd = Date.now();
        const duringCount = countInWindow(offlineAt, offlineEnd);
        const duringRate = Math.round((duringCount / (offlineEnd - offlineAt)) * 60_000);
        const facePct = faceSamples > 0 ? Math.round((facePresent / faceSamples) * 100) : null;

        // BLOCKING prompt: internet back ON (ping-confirmed) to continue.
        setPhase('on');
        let restored = false;
        const restoreDeadline = Date.now() + RESTORE_TIMEOUT_MS;
        while (Date.now() < restoreDeadline && !cancelledRef.current) {
          if (navigator.onLine && (await ping())) {
            restored = true;
            break;
          }
          await sleep(2500);
        }
        if (cancelledRef.current) return;
        setPhase(null);

        const detail =
          `Offline ${fmtTimeIST(offlineAt)}–${fmtTimeIST(offlineEnd)}: input ${baselineRate}/min before, ` +
          `${duringRate}/min during` +
          (facePct !== null ? `; face present ${facePct}%` : '') +
          `; internet restored: ${restored ? 'yes' : 'not detected'}`;
        // Only the suspicious outcome is logged: local typing ceased/collapsed
        // while offline (possible remote assistance was driving before).
        // Passed/inconclusive (low baseline) checks are not recorded.
        if (baselineRate >= 8 && (duringCount === 0 || duringRate < 0.1 * baselineRate)) {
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

  // Blocking phases: full-screen blurred overlay until the required
  // internet state is ping-confirmed. z-index below FaceGuard overlays
  // (9996) so identity screens remain usable if one triggers.
  const turningOff = phase === 'off';
  return (
    <div
      className="fixed inset-0 z-[9995] flex items-center justify-center bg-black/70 p-4"
      style={{ backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }}
      role="alertdialog"
      aria-modal="true"
      aria-label="Internet check required"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-amber-500 shadow-2xl p-6 text-center">
        <div className="text-4xl mb-2" aria-hidden="true">🌐</div>
        <h2 className="text-lg font-bold m-0">Internet-off check</h2>
        <p className="text-sm mt-2 mb-0">
          {turningOff
            ? 'Please turn OFF your internet / Wi-Fi now. The lab works offline — this screen stays blocked until the internet is confirmed off.'
            : 'Please turn your internet / Wi-Fi back ON now to continue the lab.'}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 mb-0">
          This is a routine integrity spot-check (announced at lab start). It clears automatically once the connection change is detected.
        </p>
      </div>
    </div>
  );
}
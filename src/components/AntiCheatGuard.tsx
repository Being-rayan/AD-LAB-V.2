import { useEffect, useRef, useState } from 'react';
import { getAuthState, type ClientUser } from '../lib/client-auth';
import { consumeIntentionalExit, enterAppFullscreen, isFullscreen } from '../lib/fullscreen';

/**
 * Anti-cheat guard, active only while a student is logged in.
 *
 * Blocks (preventDefault + blur/warning overlay):
 *  - Esc key, and exiting fullscreen (browsers reserve Esc to leave
 *    fullscreen, so that case is detected via `fullscreenchange`)
 *  - Ctrl/Cmd+C (copy) and Ctrl/Cmd+V (paste), plus copy/paste/cut events
 *  - PrintScreen key (where the browser/OS delivers it to the page)
 *  - Right-click context menu
 *  - F12 and F2 keys, Ctrl+Shift+I/J/C (DevTools/inspect), Ctrl+U (view
 *    source), Ctrl+S (save page)
 *  - DevTools being opened (viewport-delta + debugger-timing heuristics)
 *
 * DevTools detection is warn-only (it can false-positive on odd window
 * setups): it triggers the same overlay, never an automatic deduction. A
 * page still cannot close the DevTools pane or block the browser menu —
 * see AGENTS.md §6 for the honest limits and the kiosk-flag recommendation.
 *
 * Honest limits: a web page cannot stop OS-level screenshots (e.g. Win+Shift+S,
 * phone cameras) or keys the browser never delivers to the page. This is a
 * deterrent for in-page cheating, not DRM.
 */
export function AntiCheatGuard() {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [violation, setViolation] = useState<string | null>(null);
  const [needsFullscreen, setNeedsFullscreen] = useState(false);
  const wasFullscreenRef = useRef(false);

  useEffect(() => {
    const sync = () => setUser(getAuthState().user);
    sync();
    window.addEventListener('tk-auth-changed', sync);
    return () => window.removeEventListener('tk-auth-changed', sync);
  }, []);

  useEffect(() => {
    if (!user) return;

    const trigger = (message: string) => {
      // Warn-only in the UI; blocked keys/DevTools/fullscreen exits are NOT
      // written to the PDF integrity log (only genuinely suspicious events
      // are — see client-auth CheatEventType). Never a deduction.
      setViolation((prev) => prev ?? message);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (e.key === 'Escape' || e.code === 'Escape') {
        e.preventDefault();
        trigger('The Esc key is disabled during the lab. Press "Continue" to return to full screen.');
      } else if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        e.preventDefault();
        trigger('Screenshots (PrintScreen) are not allowed during the lab.');
      } else if (e.key === 'F12' || e.code === 'F12') {
        e.preventDefault();
        trigger('Developer tools (F12) are disabled during the lab.');
      } else if (e.key === 'F2' || e.code === 'F2') {
        e.preventDefault();
        trigger('The F2 key is disabled during the lab.');
      } else if (mod && e.shiftKey && (e.code === 'KeyI' || e.code === 'KeyJ' || e.code === 'KeyC' || key === 'i' || key === 'j' || key === 'c')) {
        e.preventDefault();
        trigger('Developer tools are disabled during the lab.');
      } else if (mod && (e.code === 'KeyU' || key === 'u')) {
        e.preventDefault();
        trigger('Viewing the page source (Ctrl+U) is disabled during the lab.');
      } else if (mod && (e.code === 'KeyS' || key === 's')) {
        e.preventDefault();
        trigger('Saving the page (Ctrl+S) is disabled during the lab.');
      } else if (mod && (e.code === 'KeyC' || key === 'c')) {
        e.preventDefault();
        trigger('Copying (Ctrl+C) is disabled during the lab.');
      } else if (mod && (e.code === 'KeyV' || key === 'v')) {
        e.preventDefault();
        trigger('Pasting (Ctrl+V) is disabled during the lab. Please type your code yourself.');
      }
    };

    // DevTools-open heuristic (warn-only): in fullscreen the outer and
    // inner window sizes should match; a docked DevTools pane shrinks the
    // inner viewport. Requiring two consecutive suspicious checks avoids
    // one-off jank. NOTE: a previous `debugger;` timing check was removed —
    // with DevTools open it PAUSED all page JavaScript every 900ms,
    // freezing typing/scrolling and delaying this very warning (and
    // exercise evaluation). The size-delta check is free and sufficient
    // for a warn-only deterrent.
    let devtoolsStreak = 0;
    const devtoolsTimer = window.setInterval(() => {
      const widthDelta = window.outerWidth - window.innerWidth;
      const heightDelta = window.outerHeight - window.innerHeight;
      const suspicious = widthDelta > 180 || heightDelta > 160;
      devtoolsStreak = suspicious ? devtoolsStreak + 1 : 0;
      if (devtoolsStreak >= 2) {
        devtoolsStreak = 0;
        trigger('Developer tools appear to be open. They are not allowed during the lab — please close them and press "Continue".');
      }
    }, 2000);

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      trigger('Right-click is disabled during the lab.');
    };

    const onCopyPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      trigger(
        e.type === 'paste'
          ? 'Pasting is disabled during the lab. Please type your code yourself.'
          : 'Copying is disabled during the lab.'
      );
    };

    const onFullscreenChange = () => {
      const nowFullscreen = isFullscreen();
      if (wasFullscreenRef.current && !nowFullscreen) {
        // Deliberate exit via the Exit button: not a violation.
        if (consumeIntentionalExit()) {
          wasFullscreenRef.current = nowFullscreen;
          return;
        }
        trigger('You exited full-screen mode. Full screen is required during the lab — press "Continue" to return.');
      }
      wasFullscreenRef.current = nowFullscreen;
    };

    // Fullscreen gate: browsers only enter fullscreen from a genuine click
    // (automatic attempts after awaited sign-in/detection are rejected),
    // and lesson navigations can drop fullscreen — so whenever signed in
    // and not fullscreen, show a one-click gate overlay. Suppressed while
    // FaceGuard enrollment/challenge/violation screens are active (their
    // inputs must stay usable); it appears as soon as monitoring starts.
    const faceBusy = () => {
      const p = (window as unknown as { __tkFaceGuardPhase?: string }).__tkFaceGuardPhase;
      return p === 'starting' || p === 'enroll' || p === 'challenge' || p === 'violation' || p === 'error';
    };
    const checkFullscreenGate = () => {
      if (isFullscreen()) {
        setNeedsFullscreen(false);
        return;
      }
      if (!document.hidden && !faceBusy()) setNeedsFullscreen(true);
    };
    const gateTimer = window.setInterval(checkFullscreenGate, 1000);
    document.addEventListener('astro:page-load', checkFullscreenGate);

    wasFullscreenRef.current = isFullscreen();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('copy', onCopyPaste, true);
    window.addEventListener('paste', onCopyPaste, true);
    window.addEventListener('cut', onCopyPaste, true);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.clearInterval(devtoolsTimer);
      window.clearInterval(gateTimer);
      document.removeEventListener('astro:page-load', checkFullscreenGate);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('copy', onCopyPaste, true);
      window.removeEventListener('paste', onCopyPaste, true);
      window.removeEventListener('cut', onCopyPaste, true);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [user]);

  if (!user) return null;

  const handleContinue = async () => {
    setViolation(null);
    setNeedsFullscreen(false);
    // This click is a genuine user gesture, so fullscreen re-entry is allowed.
    await enterAppFullscreen();
  };

  if (!violation && needsFullscreen) {
    return (
      <div
        className="fixed inset-0 z-[9997] flex items-center justify-center bg-black/70 p-4"
        style={{ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}
        role="alertdialog"
        aria-modal="true"
        aria-label="Fullscreen required"
      >
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-blue-500 shadow-2xl p-6 text-center">
          <div className="text-4xl mb-2">⛶</div>
          <h2 className="text-lg font-bold m-0">Full screen required</h2>
          <p className="text-sm mt-2 mb-0">
            Full-screen mode is required during the lab and is currently off (this also happens
            when moving to the next lesson). Click below to re-enter full screen and continue.
          </p>
          <button
            type="button"
            onClick={handleContinue}
            className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
          >
            Enter Fullscreen — Continue
          </button>
        </div>
      </div>
    );
  }

  if (!violation) return null;

  return (
    <div
      className="fixed inset-0 z-[9997] flex items-center justify-center bg-black/70 p-4"
      style={{ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }}
      role="alertdialog"
      aria-modal="true"
      aria-label="Warning"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-red-500 shadow-2xl p-6 text-center">
        <div className="text-4xl mb-2" aria-hidden="true">
          ⚠️
        </div>
        <h2 className="text-lg font-bold text-red-600 dark:text-red-400 m-0">Warning</h2>
        <p className="text-sm mt-3 mb-1">{violation}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Your screen has been blurred. Repeated violations may be reported to your instructor.
        </p>
        <button
          type="button"
          onClick={handleContinue}
          className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
        >
          I Understand — Continue
        </button>
      </div>
    </div>
  );
}
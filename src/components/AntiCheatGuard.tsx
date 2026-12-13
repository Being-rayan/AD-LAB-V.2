import { useEffect, useRef, useState } from 'react';
import { getAuthState, recordCheatEvent, type ClientUser } from '../lib/client-auth';
import { consumeIntentionalExit, enterAppFullscreen, isFullscreen } from '../lib/fullscreen';

/**
 * Anti-cheat guard, active only while a student is logged in.
 *
 * Allowlist lockdown (preventDefault + blur/warning overlay): while signed
 * in, the screen is visible only for legitimate actions — typing in the
 * code editor/form inputs, reading navigation keys, scrolling and clicking.
 * EVERYTHING else (Esc, all F-keys, PrintScreen on keydown+keyup, every
 * Ctrl/Cmd/Alt combination, modified clicks opening tabs, drag-out, zoom)
 * immediately raises the block screen. Window blur / tab switching are
 * detected on return (suppressed during FaceGuard busy screens and Wi-Fi
 * block screens). Exit via the top-bar Exit button is the only way out.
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

    // Allowlist lockdown: while signed in the screen is visible only for
    // legitimate actions — typing in the editor/inputs, reading navigation
    // keys, scrolling and clicking. EVERY other key/combination raises the
    // block screen immediately.
    const NAV_KEYS = new Set([
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'PageUp', 'PageDown', 'Home', 'End', 'Tab', 'Enter', ' ',
    ]);
    const logScreenshot = () => {
      if (user?.sub) {
        recordCheatEvent(user.sub, 'screenshot-attempt', 'PrintScreen key pressed during the lab');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      // PrintScreen: block on keydown AND keyup (Windows captures on keyup).
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        e.preventDefault();
        logScreenshot();
        trigger('Screenshots (PrintScreen) are not allowed during the lab.');
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const el = e.target as HTMLElement | null;
      const inMonaco = !!el?.closest?.('.monaco-editor');
      const editable =
        inMonaco || el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable === true;
      if (inMonaco) {
        // Editor: plain typing, undo/redo/select-all/find combos, Alt+Arrow move-line.
        if (e.altKey && !mod && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) return;
        if (mod && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY' || e.code === 'KeyA' || e.code === 'KeyF')) return;
        if (!mod && !e.altKey) return;
      } else if (editable) {
        // Form inputs (FaceGuard code/PIN, profile): plain typing only.
        if (!mod && !e.altKey) return;
      } else if (!mod && !e.altKey && (NAV_KEYS.has(e.key) || NAV_KEYS.has(e.code))) {
        return; // reading/UI navigation: arrows, PgUp/PgDn, Home/End, Tab, Enter, Space
      }
      e.preventDefault();
      if (e.key === 'Escape' || e.code === 'Escape') {
        trigger('The Esc key is disabled during the lab. Press "Continue" to return to full screen.');
      } else if (/^F\d+$/.test(e.key) || /^F\d+$/.test(e.code)) {
        trigger('Function keys are disabled during the lab.');
      } else {
        trigger('Only typing in the code editor, scrolling, and clicking are allowed during the lab.');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        e.preventDefault();
        logScreenshot();
        trigger('Screenshots (PrintScreen) are not allowed during the lab.');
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
    // Wi-Fi block screens (InternetOffCheck 'off'/'on' phases) are the
    // sanctioned block then — AntiCheatGuard must not stack its own.
    const wifiBlockActive = () => {
      const p = (window as unknown as { __tkInternetCheckPhase?: string }).__tkInternetCheckPhase;
      return p === 'off' || p === 'on';
    };
    const checkFullscreenGate = () => {
      if (isFullscreen()) {
        setNeedsFullscreen(false);
        return;
      }
      if (!document.hidden && !faceBusy() && !wifiBlockActive()) setNeedsFullscreen(true);
      else if (faceBusy() || wifiBlockActive()) setNeedsFullscreen(false);
    };
    const gateTimer = window.setInterval(checkFullscreenGate, 1000);
    document.addEventListener('astro:page-load', checkFullscreenGate);

    // Tab/window-switch detection: blur (alt-tab, screenshot tools, DevTools
    // focus) or a hidden tab raises the block screen on return — suppressed
    // while FaceGuard screens are busy and while a Wi-Fi block screen is up
    // (leaving to toggle Wi-Fi is the sanctioned excursion there).
    let blurTimer: number | null = null;
    let hiddenAt = 0;
    const onBlur = () => {
      if (blurTimer !== null) return;
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        if (!document.hidden && !faceBusy() && !wifiBlockActive()) {
          trigger('Window lost focus — switching windows/tabs or taking screenshots is not allowed during the lab. Click Continue to return.');
        }
      }, 600);
    };
    const onFocus = () => {
      if (blurTimer !== null) { window.clearTimeout(blurTimer); blurTimer = null; }
    };
    const onVisibility = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 1000 && !faceBusy() && !wifiBlockActive()) {
        trigger('Tab/window switching is not allowed during the lab. Click Continue to return.');
      }
      hiddenAt = 0;
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    // Modified clicks (new tab/window), drag-out, and Ctrl-zoom are blocked.
    const onModifiedClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (anchor && (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1)) {
        e.preventDefault();
        e.stopPropagation();
        trigger('Opening links in new tabs or windows is not allowed during the lab.');
      }
    };
    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 1) onModifiedClick(e);
    };
    const onDragStart = (e: DragEvent) => {
      e.preventDefault();
      trigger('Dragging content out of the lab is not allowed during the lab.');
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        trigger('Zooming is disabled during the lab.');
      }
    };
    document.addEventListener('click', onModifiedClick, true);
    document.addEventListener('auxclick', onAuxClick, true);
    window.addEventListener('dragstart', onDragStart, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('keyup', onKeyUp, true);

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
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('click', onModifiedClick, true);
      document.removeEventListener('auxclick', onAuxClick, true);
      window.removeEventListener('dragstart', onDragStart, true);
      window.removeEventListener('wheel', onWheel, true);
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
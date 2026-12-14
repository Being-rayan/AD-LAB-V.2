import { useEffect, useRef, useState } from 'react';
import { getAuthState } from '../lib/client-auth';

const CLIPBOARD_MESSAGE = 'Copy, cut, and paste are disabled during the lab. Please type your code.';

function isClipboardShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing) return false;
  const key = event.key.toLowerCase();
  const modifier = event.ctrlKey || event.metaKey;
  return (modifier && ['c', 'v', 'x'].includes(key)) ||
    (event.key === 'Insert' && (event.shiftKey || modifier)) ||
    (event.key === 'Delete' && event.shiftKey && !modifier);
}

function isSnippetCopyButton(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest('button[title="Copy to clipboard"], button[aria-label="Copy to clipboard"]');
}

/** Enforce the lab's clipboard rule without locking unrelated browser keys. */
export function AntiCheatGuard() {
  const [notice, setNotice] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const announce = () => {
      setNotice(true);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        setNotice(false);
      }, 3500);
    };
    const block = (event: Event) => {
      if (!getAuthState().user) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      announce();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (getAuthState().user && isClipboardShortcut(event)) block(event);
    };
    const onCopyButton = (event: MouseEvent) => {
      if (getAuthState().user && isSnippetCopyButton(event.target)) block(event);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('copy', block, true);
    window.addEventListener('cut', block, true);
    window.addEventListener('paste', block, true);
    document.addEventListener('click', onCopyButton, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('copy', block, true);
      window.removeEventListener('cut', block, true);
      window.removeEventListener('paste', block, true);
      document.removeEventListener('click', onCopyButton, true);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  if (!notice) return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-[10003] -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-xl" role="status" aria-live="polite">
      {CLIPBOARD_MESSAGE}
      <button type="button" onClick={() => setNotice(false)} className="ml-3 underline underline-offset-2" aria-label="Dismiss clipboard restriction notice">
        Dismiss
      </button>
    </div>
  );
}

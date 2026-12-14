import { useEffect, useRef, useState } from 'react';
import {
  clearFaceLocalData,
  getAuthState,
  getCompletedLessonIds,
  setAuthState,
  signOut,
  type ClientUser,
} from '../lib/client-auth';
import { CURRICULUM_LESSONS } from '../lib/curriculum';
import { enterAppFullscreen, exitAppFullscreen, isFullscreen } from '../lib/fullscreen';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            auto_select?: boolean;
            callback: (response: { credential: string }) => void;
            prompt_listener?: (notification: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: { theme?: string; size?: string; text?: string; shape?: string; width?: number }
          ) => void;
          prompt: () => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

export function GoogleAuthBar() {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [inFullscreen, setInFullscreen] = useState(false);
  // Dummy login flow (mimics Google sign-in): email entry -> confirmation.
  // NO password is ever collected.
  const [dummyStep, setDummyStep] = useState<'closed' | 'email' | 'confirm'>('closed');
  const [dummyEmail, setDummyEmail] = useState('');
  const [dummyName, setDummyName] = useState('');
  const [dummyRollNo, setDummyRollNo] = useState('');
  // Profile step for signed-in users without a roll number (real Google flow).
  const [profileName, setProfileName] = useState('');
  const [profileRollNo, setProfileRollNo] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showExitOptions, setShowExitOptions] = useState(false);
  const loginScreenBtnRef = useRef<HTMLDivElement>(null);
  const gsiReadyRef = useRef(false);

  // Track fullscreen so the top-bar button can demand a genuine-gesture
  // click when needed. (Automatic attempts after awaited sign-in fetch /
  // face detection have no transient user activation and are rejected by
  // browsers; the button click is the reliable entry path.)
  useEffect(() => {
    const sync = () => setInFullscreen(isFullscreen());
    sync();
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('focus', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      window.removeEventListener('focus', sync);
    };
  }, []);

  const clientId = import.meta.env.PUBLIC_GOOGLE_CLIENT_ID || '';
  // Dummy login (any email, NO password collected, no verification) mimics the
  // Google sign-in flow for lab practice. It is NOT a verified identity —
  // anyone who types an email is signed in as that email. Enable explicitly
  // with PUBLIC_ALLOW_DUMMY_LOGIN=true (e.g. on Vercel). The legacy dev-only
  // flag is still honoured in development. Real Google sign-in (when a
  // Client ID is configured) always takes precedence over the dummy flow.
  const allowDemo =
    import.meta.env.PUBLIC_LAB_MODE === 'practice' &&
    (import.meta.env.PUBLIC_ALLOW_DUMMY_LOGIN === 'true' ||
      (import.meta.env.DEV && import.meta.env.PUBLIC_ALLOW_DEMO_GOOGLE_AUTH === 'true'));

  const syncState = () => {
    const auth = getAuthState();
    setUser(auth.user);
    setCompletedCount(auth.user ? getCompletedLessonIds(auth.user.sub).length : 0);
  };

  useEffect(() => {
    syncState();
    const onAuth = () => syncState();
    const onProg = () => syncState();
    const onOpenModal = () => {
      if (clientId) {
        // Real Google mode: bring the user to the Sign-in button and show the
        // Google One Tap prompt. (Previously this did nothing when a real
        // client ID was configured, so the "Sign in with Google" buttons in
        // ExerciseGate / CalculatorGrader appeared broken.)
        loginScreenBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (gsiReadyRef.current && window.google?.accounts?.id?.prompt) {
          window.google.accounts.id.prompt();
        }
      } else if (allowDemo) {
        setDummyStep('email');
      } else {
        setError('Google Sign-In is not configured. Set PUBLIC_GOOGLE_CLIENT_ID in .env (see README).');
      }
    };
    const onFaceConsentDeclined = () => {
      setShowExitOptions(true);
    };
    window.addEventListener('tk-auth-changed', onAuth);
    window.addEventListener('tk-progress-changed', onProg);
    window.addEventListener('tk-open-google-login', onOpenModal);
    window.addEventListener('tk-face-consent-declined', onFaceConsentDeclined);
    return () => {
      window.removeEventListener('tk-auth-changed', onAuth);
      window.removeEventListener('tk-progress-changed', onProg);
      window.removeEventListener('tk-open-google-login', onOpenModal);
      window.removeEventListener('tk-face-consent-declined', onFaceConsentDeclined);
    };
  }, [clientId, allowDemo]);

  useEffect(() => {
    if (user || !clientId) return;

    const initGsi = () => {
      if (!window.google?.accounts?.id) return false;
      window.google.accounts.id.initialize({
        client_id: clientId,
        auto_select: false,
        callback: async ({ credential }) => {
          setLoading(true);
          setError('');
          try {
            const res = await fetch('/api/auth/google', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Google sign-in failed');
            setAuthState({ user: data.user, sessionToken: data.sessionToken });
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Sign-in error');
          } finally {
            setLoading(false);
          }
        },
      });
      gsiReadyRef.current = true;
      // Also render the Google button on the first-screen login overlay.
      if (loginScreenBtnRef.current) {
        loginScreenBtnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(loginScreenBtnRef.current, {
          theme: 'outline',
          size: 'medium',
          text: 'signin_with',
          shape: 'pill',
          width: 220,
        });
      }
      return true;
    };

    if (!initGsi()) {
      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        if (initGsi()) {
          clearInterval(timer);
        } else if (attempts >= 20) {
          // ~6s: GSI script blocked/offline — tell the user instead of an empty gap.
          clearInterval(timer);
          setError('Google Sign-In failed to load. Check your connection and reload.');
        }
      }, 300);
      return () => clearInterval(timer);
    }
  }, [user, clientId]);

  const handleSignOut = () => {
    // Stop Google from silently re-selecting the account on the next prompt.
    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // GSI script may not be loaded; local sign-out still applies.
    }
    signOut();
  };

  const deriveName = (email: string) =>
    email
      .split('@')[0]
      .replace(/[._-]+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Student';

  const closeDummy = () => {
    setDummyStep('closed');
    setDummyEmail('');
    setDummyName('');
    setDummyRollNo('');
    setError('');
  };

  const handleDummyNext = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const email = dummyEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!dummyRollNo.trim()) {
      setError('Please enter your roll number.');
      return;
    }
    setDummyEmail(email);
    setDummyName(dummyName.trim());
    setDummyRollNo(dummyRollNo.trim());
    setDummyStep('confirm');
  };

  // Prefill the profile-step name from the signed-in (Google) account name.
  useEffect(() => {
    if (user && !user.rollNo) {
      setProfileName(user.name || '');
      setProfileRollNo('');
    }
  }, [user?.sub, user?.rollNo]);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!profileRollNo.trim()) {
      setError('Please enter your roll number.');
      return;
    }
    const { sessionToken } = getAuthState();
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ name: profileName.trim(), rollNo: profileRollNo.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save your roll number');
      setAuthState({ user: data.user, sessionToken: data.sessionToken });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your roll number');
    } finally {
      setLoading(false);
    }
  };

  const handleDummyConfirm = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          demoMode: true,
          name: dummyName.trim() || deriveName(dummyEmail),
          email: dummyEmail,
          rollNo: dummyRollNo.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign-in failed');
      setAuthState({ user: data.user, sessionToken: data.sessionToken });
      closeDummy();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleExit = () => setShowExitOptions(true);

  const completeExit = async (clearFaceData: boolean) => {
    if (clearFaceData && user?.sub) clearFaceLocalData(user.sub);
    setShowExitOptions(false);
    await exitAppFullscreen();
    handleSignOut();
  };

  if (user) {
    const needsProfile = !user.rollNo;
    return (
      <div className="relative flex w-full min-w-0 max-w-full flex-wrap items-center justify-end gap-2 text-sm sm:w-auto">
        {showExitOptions && (
          <div className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="exit-options-title">
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 p-6 text-slate-900 dark:text-slate-100 shadow-2xl">
              <h2 id="exit-options-title" className="m-0 text-lg font-bold">Exit the lab?</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Lesson progress and code drafts stay on this device. Choose whether to erase FaceGuard data from this device too.</p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setShowExitOptions(false)} className="rounded-md border px-3 py-2 text-sm">Cancel</button>
                <button type="button" onClick={() => void completeExit(false)} className="rounded-md border border-blue-600 px-3 py-2 text-sm text-blue-700 dark:text-blue-300">Exit and keep face data</button>
                <button type="button" onClick={() => void completeExit(true)} className="rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white">Exit and erase face data</button>
              </div>
            </div>
          </div>
        )}
        {needsProfile && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <form
              onSubmit={handleProfileSubmit}
              className="w-full max-w-[400px] rounded-2xl bg-white text-slate-900 shadow-2xl p-8"
            >
              <h2 className="text-xl font-bold text-center m-0">Almost there!</h2>
              <p className="text-sm text-center text-slate-600 mt-2 mb-6">
                Signed in as {user.email}. Enter your roll number for the report. Your Google account
                remains your verified identity; the roll number is self-reported.
              </p>
              <label className="block text-sm text-slate-700 mb-1" htmlFor="profile-name">
                Full name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                autoFocus
                value={profileName}
                disabled={user.mode === 'assessed'}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-md border border-slate-300 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none text-sm mb-4"
              />
              <label className="block text-sm text-slate-700 mb-1" htmlFor="profile-roll">
                Roll number
              </label>
              <input
                id="profile-roll"
                type="text"
                required
                maxLength={64}
                pattern="[A-Za-z0-9._-]{1,64}"
                placeholder="e.g. 21CS1042"
                value={profileRollNo}
                onChange={(e) => setProfileRollNo(e.target.value)}
                className="w-full px-3 py-2.5 rounded-md border border-slate-300 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none text-sm"
              />
              {user.mode === 'assessed' && (
                <p className="text-xs text-slate-500 mt-2">This roll number is self-reported and does not change your verified Google account identity.</p>
              )}
              {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
              <div className="flex items-center justify-between mt-6">
                <button
                  type="button"
                  onClick={handleExit}
                  className="text-sm font-medium text-slate-500 hover:bg-slate-100 px-4 py-2 rounded-full cursor-pointer"
                >
                  Sign out
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 rounded-full text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Saving...' : 'Continue to Lab'}
                </button>
              </div>
            </form>
          </div>
        )}
        <span className="hidden md:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
          Progress: {completedCount}/{CURRICULUM_LESSONS.length}
        </span>
        <div className="flex min-w-0 max-w-full items-center gap-2 px-2.5 py-1 rounded-full border border-tk-elements-app-borderColor bg-tk-elements-app-backgroundColor">
          {user.picture ? (
            <img src={user.picture} alt={user.name} className="w-5 h-5 rounded-full" />
          ) : (
            <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center">
              {user.name.charAt(0).toUpperCase()}
            </span>
          )}
          <span className="font-medium max-w-[90px] sm:max-w-[160px] truncate" title={user.email}>
            {user.email}
          </span>
          {user.rollNo && (
            <span className="hidden lg:inline text-xs text-slate-500 dark:text-slate-400" title="Roll number">
              · {user.rollNo}
            </span>
          )}
        </div>
        {inFullscreen ? (
          <button
            type="button"
            onClick={() => void exitAppFullscreen()}
            className="px-2.5 py-1 rounded-md text-xs font-medium border border-tk-elements-app-borderColor hover:bg-blue-500/10 hover:text-blue-600 transition-colors cursor-pointer"
            title="Exit full screen"
          >
            ⛶ <span className="hidden sm:inline">Exit fullscreen</span><span className="sm:hidden">Exit</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void enterAppFullscreen()}
            className="px-3 py-1.5 rounded-md text-xs font-bold border-2 border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300 hover:bg-amber-500/35 transition-colors cursor-pointer animate-pulse"
            title="Enter fullscreen if you prefer a larger lab view"
          >
            ⛶ <span className="hidden sm:inline">Enter Fullscreen (optional)</span><span className="sm:hidden">Fullscreen</span>
          </button>
        )}
        <button
          type="button"
          onClick={handleExit}
          className="px-2.5 py-1 rounded-md text-xs font-medium border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 transition-colors cursor-pointer"
          title="Exit the lab (progress and draft are saved on this device)"
        >
          Exit
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {/* Login screen: the first thing a student sees. It covers the whole
          app until Google sign-in succeeds (no close button). */}
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center bg-slate-950/95 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Login"
      >
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-2xl p-8 text-center">
          <h1 className="text-2xl font-bold m-0">Lab 2 — JavaScript Tutorial</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-3 mb-6">
            Login with your Google email to continue. Your lesson progress is saved to your
            account. Fullscreen is optional; use the top-bar control if you want it.
          </p>
          {clientId ? (
            <div ref={loginScreenBtnRef} className="flex justify-center min-h-[44px]" />
          ) : allowDemo ? (
            <button
              type="button"
              onClick={() => setDummyStep('email')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold bg-white text-slate-800 border border-slate-300 shadow-sm hover:bg-slate-50 cursor-pointer"
            >
              Sign in with Google
            </button>
          ) : (
            <p className="text-sm text-amber-600 dark:text-amber-400 font-medium">
              Google Sign-In is not configured yet. Set PUBLIC_GOOGLE_CLIENT_ID for real Google login, or PUBLIC_ALLOW_DUMMY_LOGIN=true for the demo login (see README).
            </p>
          )}
          {error && <p className="text-xs text-red-500 mt-4">{error}</p>}
          <p className="text-[11px] text-slate-400 mt-6">
            Normal browser, keyboard, zoom and accessibility controls remain available during the lab.
          </p>
        </div>
      </div>
      {error && <span className="text-xs text-red-500">{error}</span>}
      {/* Signed out: no top-bar sign-in button on lesson pages — the
          full-screen login overlay above is the only sign-in entry. */}
      {dummyStep !== 'closed' && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-[400px] rounded-2xl bg-white text-slate-900 shadow-2xl p-8 relative">
            <button
              type="button"
              onClick={closeDummy}
              className="absolute top-3 right-4 text-slate-400 hover:text-slate-600 text-xl font-bold cursor-pointer"
              aria-label="Close"
            >
              ×
            </button>
            {dummyStep === 'email' ? (
              <form onSubmit={handleDummyNext}>
                <div className="flex justify-center mb-3">
                  <svg className="w-7 h-7" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                </div>
                <h2 className="text-2xl font-normal text-center m-0">Sign in</h2>
                <p className="text-sm text-center text-slate-600 mt-1 mb-6">to continue to Lab 2</p>
                <label className="block text-sm text-slate-700 mb-1" htmlFor="dummy-email">
                  Email or phone
                </label>
                <input
                  id="dummy-email"
                  type="email"
                  required
                  autoFocus
                  placeholder="you@example.com"
                  value={dummyEmail}
                  onChange={(e) => setDummyEmail(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-md border border-slate-300 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none text-sm"
                />
                <label className="block text-sm text-slate-700 mb-1 mt-4" htmlFor="dummy-name">
                  Full name
                </label>
                <input
                  id="dummy-name"
                  type="text"
                  required
                  placeholder="Your full name"
                  value={dummyName}
                  onChange={(e) => setDummyName(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-md border border-slate-300 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none text-sm"
                />
                <label className="block text-sm text-slate-700 mb-1 mt-4" htmlFor="dummy-roll">
                  Roll number
                </label>
                <input
                  id="dummy-roll"
                  type="text"
                  required
                  placeholder="e.g. 21CS1042"
                  value={dummyRollNo}
                  onChange={(e) => setDummyRollNo(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-md border border-slate-300 focus:border-blue-600 focus:ring-1 focus:ring-blue-600 outline-none text-sm"
                />
                <p className="text-xs text-slate-500 mt-2">
                  Use your Google Account email. No password is asked for. Your name and roll
                  number are printed on your final PDF report.
                </p>
                {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
                <div className="flex justify-end mt-6">
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-full text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center">
                <div className="flex justify-center mb-3">
                  <svg className="w-6 h-6" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                </div>
                <div className="w-12 h-12 mx-auto rounded-full bg-blue-600 text-white flex items-center justify-center text-lg font-medium">
                  {(dummyName.trim() || deriveName(dummyEmail)).charAt(0).toUpperCase()}
                </div>
                <h2 className="text-xl font-normal mt-3 mb-1">Hi, {dummyName.trim() || deriveName(dummyEmail)}!</h2>
                <p className="text-sm text-slate-600 m-0">{dummyEmail}</p>
                <p className="text-sm text-slate-600 m-0 mt-1">Roll No: {dummyRollNo}</p>
                <p className="text-sm text-slate-600 mt-4 mb-6">Continue to Lab 2 with this account?</p>
                {error && <p className="text-xs text-red-600 mb-3">{error}</p>}
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setDummyStep('email');
                    }}
                    className="text-sm font-medium text-blue-600 hover:bg-blue-50 px-4 py-2 rounded-full cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleDummyConfirm}
                    disabled={loading}
                    className="px-5 py-2 rounded-full text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? 'Signing in...' : 'Continue'}
                  </button>
                </div>
              </div>
            )}
            <p className="text-[10px] leading-tight text-slate-400 text-center mt-6">
              Demo login for lab practice — not a verified Google sign-in. No password is collected.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

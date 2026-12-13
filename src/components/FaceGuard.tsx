import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addFaceSnapshot,
  getAuthState,
  getFaceDescriptors,
  hasFaceOverride,
  saveFaceDescriptors,
  recordCheatEvent,
  saveFaceImage,
  setFaceOverride,
  type CheatEventType,
  type ClientUser,
} from '../lib/client-auth';
import { captureFaceSnapshot, getFaceVideo, registerFaceVideo } from '../lib/face-capture';
import { enterAppFullscreen } from '../lib/fullscreen';
import { generateTypedCode, TYPED_CODE_ATTEMPTS } from '../lib/face-guard';

/**
 * FaceGuard — client-side only face monitoring (see AGENTS.md §6).
 *
 * Runs entirely in the student's browser: webcam frames never leave the
 * device during monitoring. The only server touches are static model files
 * (served once from /models/face-api), the instructor-override PIN check,
 * and the one-time snapshot upload inside the final PDF request.
 *
 * Flow: after sign-in (and roll-number profile step), the student enrolls the
 * most prominent face (descriptor + snapshot image) after a random liveness
 * challenge. While monitoring (~3s ticks), violations — no prominent face,
 * face mismatch, not facing the screen, cell phone in frame, camera switch —
 * blur the screen behind an overlay that only dismisses after successful
 * re-verification. Random challenges also fire every 3–7 minutes. An
 * instructor PIN override (verified server-side) bypasses everything.
 *
 * Honest limits: client-side only means a technical student could tamper in
 * DevTools; photo/video spoofing is deterred by random challenges, not made
 * impossible. False positives route to warning + re-verification, never to
 * automatic mark deductions.
 */
const ENABLED = import.meta.env.PUBLIC_FACE_GUARD !== 'false';

type Phase = 'off' | 'starting' | 'enroll' | 'monitoring' | 'challenge' | 'violation' | 'error';

export function FaceGuard() {
  const [user, setUser] = useState<ClientUser | null>(null);
  const [phase, setPhase] = useState<Phase>('off');
  const [cameraOn, setCameraOn] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [challengeMsg, setChallengeMsg] = useState('');
  const [codeChallenge, setCodeChallenge] = useState<{ code: string; attemptsLeft: number } | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState('');
  const codeResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const [violationReason, setViolationReason] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const phaseRef = useRef<Phase>('off');
  const streamRef = useRef<MediaStream | null>(null);
  const fgRef = useRef<any>(null);
  const faceapiRef = useRef<any>(null);
  const phoneModelRef = useRef<any>(null);
  const descriptorsRef = useRef<number[][]>([]);
  const startedForRef = useRef<string | null>(null);
  const deviceIdRef = useRef<string | null>(null);
  const countersRef = useRef({ absent: 0, mismatch: 0, pose: 0, phone: 0 });
  const tickCountRef = useRef(0);
  const monitorTimerRef = useRef<number | null>(null);
  const challengeTimerRef = useRef<number | null>(null);
  const busyRef = useRef(false);

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    // Shared with InternetOffCheck so spot checks never start mid-challenge.
    (window as unknown as { __tkFaceGuardPhase?: Phase }).__tkFaceGuardPhase = p;
    setPhase(p);
  }, []);

  useEffect(() => {
    const sync = () => setUser(getAuthState().user);
    sync();
    window.addEventListener('tk-auth-changed', sync);
    // Self-healing re-sync: if the auth-changed event was ever missed (island
    // hydrated late, profile saved in another tab), focus/storage re-reads
    // localStorage so FaceGuard can never stay silently off after sign-in.
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('tk-auth-changed', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    registerFaceVideo(el);
    if (el && streamRef.current) {
      el.srcObject = streamRef.current;
      void el.play().catch(() => undefined);
    }
  }, []);

  const stopCamera = useCallback(() => {
    // Resolve any pending typed-code challenge so awaiters never hang.
    if (codeResolverRef.current) {
      codeResolverRef.current(false);
      codeResolverRef.current = null;
    }
    setCodeChallenge(null);
    setCodeInput('');
    setCodeError('');
    if (monitorTimerRef.current) window.clearInterval(monitorTimerRef.current);
    if (challengeTimerRef.current) window.clearTimeout(challengeTimerRef.current);
    monitorTimerRef.current = null;
    challengeTimerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    registerFaceVideo(null);
    setCameraOn(false);
  }, []);

  const waitForVideo = useCallback(async (): Promise<HTMLVideoElement | null> => {
    for (let i = 0; i < 60; i++) {
      const v = getFaceVideo();
      if (v && v.videoWidth > 0) return v;
      await new Promise((r) => setTimeout(r, 50));
    }
    return getFaceVideo();
  }, []);

  const recordEvidence = useCallback(
    (sub: string, kind: 'enroll' | 'violation' | 'final' | 'override', reason?: string) => {
      addFaceSnapshot(sub, {
        at: new Date().toISOString(),
        kind,
        reason,
        image: captureFaceSnapshot(),
      });
    },
    []
  );

  const triggerViolation = useCallback(
    (sub: string, reason: string) => {
      console.info('[FaceGuard] trigger:', reason, JSON.stringify(countersRef.current));
      if (monitorTimerRef.current) window.clearInterval(monitorTimerRef.current);
      if (challengeTimerRef.current) window.clearTimeout(challengeTimerRef.current);
      monitorTimerRef.current = null;
      // Only genuinely suspicious incidents are logged (evidence snapshot +
      // red integrity event in the PDF): a different person, a phone, or a
      // camera change. Routine triggers (face briefly absent, looking away,
      // incomplete re-verification) still pause the screen for
      // re-verification but are NOT logged.
      const cheatType: CheatEventType | null = reason.includes('different person')
        ? 'face-mismatch'
        : reason.includes('Mobile phone')
          ? 'phone-detected'
          : reason.includes('Camera changed')
            ? 'camera-change'
            : null;
      if (cheatType) {
        recordEvidence(sub, 'violation', reason);
        recordCheatEvent(sub, cheatType, reason);
      }
      setViolationReason(reason);
      setShowPin(false);
      setPinError('');
      go('violation');
    },
    [go, recordEvidence]
  );

  /**
   * Liveness: typed-code challenge. A random 4-digit code is shown and the
   * student must type it (3 attempts). This replaced blink/head-movement
   * challenges, whose vision thresholds failed genuine students (glasses,
   * low light, cheap webcams) and spammed the integrity log. Face-match
   * checks run immediately before/after (enrollment capture, re-verification
   * clean checks, resumed monitoring), so presence + identity are still
   * verified. Resolves via the code form rendered in the overlays.
   */
  const runTypedCodeChallenge = useCallback((): Promise<boolean> => {
    setChallengeMsg('Type the code below to verify you are present.');
    setCodeInput('');
    setCodeError('');
    setCodeChallenge({ code: generateTypedCode(), attemptsLeft: TYPED_CODE_ATTEMPTS });
    return new Promise<boolean>((resolve) => {
      codeResolverRef.current = resolve;
    });
  }, []);

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    const resolve = codeResolverRef.current;
    if (!codeChallenge || !resolve) return;
    if (codeInput.trim() === codeChallenge.code) {
      codeResolverRef.current = null;
      setCodeChallenge(null);
      setCodeInput('');
      setCodeError('');
      setChallengeMsg('');
      resolve(true);
      return;
    }
    const attemptsLeft = codeChallenge.attemptsLeft - 1;
    if (attemptsLeft <= 0) {
      codeResolverRef.current = null;
      setCodeChallenge(null);
      setCodeInput('');
      setCodeError('');
      setChallengeMsg('');
      resolve(false);
      return;
    }
    setCodeChallenge({ ...codeChallenge, attemptsLeft });
    setCodeError(`Incorrect code — ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} left.`);
    setCodeInput('');
  };

  const scheduleRandomChallenge = useCallback(() => {
    if (challengeTimerRef.current) window.clearTimeout(challengeTimerRef.current);
    const delay = 180_000 + Math.random() * 240_000; // 3–7 minutes
    challengeTimerRef.current = window.setTimeout(async () => {
      if (phaseRef.current !== 'monitoring') return;
      const fg = fgRef.current;
      const video = getFaceVideo();
      const sub = startedForRef.current;
      if (!fg || !video || !sub) return;
      if (monitorTimerRef.current) window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = null;
      go('challenge');
      const ok = await runTypedCodeChallenge();
      if (ok) {
        // Explicit identity check before resuming monitoring: the typed
        // code only proves *someone* live is present. Poll several frames
        // (the student has just been looking down typing the code — a
        // single immediate frame routinely fails match/facing spuriously
        // and caused repeated re-verification loops).
        const stored = descriptorsRef.current;
        let matched = false;
        let sawFace = false;
        for (let i = 0; i < 8 && !matched; i++) {
          const face = await fg.detectProminentFace(video, faceapiRef.current).catch(() => null);
          if (face) {
            sawFace = true;
            if (stored.length > 0 && fg.minDescriptorDistance(face.descriptor, stored) <= fg.MATCH_THRESHOLD) matched = true;
          }
          if (!matched) await new Promise((r) => setTimeout(r, 500));
        }
        if (matched) {
          enterMonitoring(sub);
        } else if (sawFace) {
          triggerViolation(sub, 'A different person was detected. Only the enrolled student may work on this lab.');
        } else {
          triggerViolation(sub, 'Face not detected. Please sit in front of the screen facing the camera.');
        }
      } else {
        triggerViolation(sub, 'Re-verification challenge was not completed. Please look at the screen and try again.');
      }
    }, delay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, triggerViolation]);

  const enterMonitoring = useCallback(
    (sub: string) => {
      countersRef.current = { absent: 0, mismatch: 0, pose: 0, phone: 0 };
      go('monitoring');
      // Lazy phone-model load (see init): by now enrollment has initialized
      // face-api's backend, so importing tfjs 3.21 cannot cross-wire it.
      if (!phoneModelRef.current && fgRef.current) {
        fgRef.current
          .loadPhoneModel()
          .then((m: any) => {
            phoneModelRef.current = m;
          })
          .catch(() => null);
      }
      if (monitorTimerRef.current) window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = window.setInterval(async () => {
        if (busyRef.current || phaseRef.current !== 'monitoring' || document.hidden) return;
        const fg = fgRef.current;
        const video = getFaceVideo();
        if (!fg || !video) return;
        busyRef.current = true;
        tickCountRef.current += 1;
        try {
          const face = await fg.detectProminentFace(video, faceapiRef.current).catch(() => null);
          // Shared with InternetOffCheck (face-presence sampling). Local-only.
          (window as unknown as { __tkFacePresent?: boolean }).__tkFacePresent = !!face;
          const c = countersRef.current;
          if (!face) {
            c.absent += 1;
            c.mismatch = 0;
            if (c.absent >= 3) { // ~9s+ without a face at 3s ticks (detection itself can take seconds on slow CPUs)
              triggerViolation(sub, 'Face not detected. Please sit in front of the screen facing the camera.');
              return;
            }
          } else {
            c.absent = 0;
            const stored = descriptorsRef.current;
            // Fail closed: no stored templates count as a mismatch tick.
            if (stored.length === 0 || fg.minDescriptorDistance(face.descriptor, stored) > fg.MATCH_THRESHOLD) {
              c.mismatch += 1;
              if (c.mismatch >= 3) {
                triggerViolation(sub, 'A different person was detected. Only the enrolled student may work on this lab.');
                return;
              }
            } else {
              c.mismatch = 0;
            }
            if (!fg.isFacingScreen(face)) {
              c.pose += 1;
              // Head-pose grace period: ~60s of CONTINUOUS off-pose before
              // triggering (1 tick ≈ 3s, counter resets on any facing tick).
              // Deliberately long — pose is warn-only and false positives
              // (looking down at keyboard/paper) must not interrupt the lab.
              // Other checks (absent/mismatch/phone) keep their fast triggers.
              if (c.pose >= 20) { // ~60s continuous off-pose at 3s ticks
                triggerViolation(sub, 'Please look at the screen in front of you.');
                return;
              }
            } else {
              c.pose = 0;
            }
          }
          // Phone net is the priciest per-tick model: run it every tick on
          // GPU, every 3rd tick (~9s) on the CPU fallback backend.
          const phoneEvery = fg.getFaceBackend() === 'cpu' ? 3 : 1;
          if (phoneModelRef.current && tickCountRef.current % phoneEvery === 0) {
            await fg.yieldToUi();
            const phone = await fg.detectCellPhone(video, phoneModelRef.current).catch(() => false);
            if (phone) {
              c.phone += 1;
              if (c.phone >= 3) {
                triggerViolation(sub, 'Mobile phone detected. Phones are not allowed during the lab — please put it away.');
                return;
              }
            } else {
              c.phone = 0;
            }
          }
        } finally {
          busyRef.current = false;
        }
      }, 3000);
      scheduleRandomChallenge();
    },
    [go, scheduleRandomChallenge, triggerViolation]
  );

  const runLiveness = useCallback(async (): Promise<boolean> => {
    // Typed-code challenge (see runTypedCodeChallenge). Used at enrollment
    // and re-verification; face-match checks run around it at call sites.
    return runTypedCodeChallenge();
  }, [runTypedCodeChallenge]);

  const enrollFresh = useCallback(
    async (sub: string, video: HTMLVideoElement): Promise<boolean> => {
      const fg = fgRef.current;
      setChallengeMsg('');
      const live = await runLiveness();
      if (!live) {
        setViolationReason('We could not verify you are present. Please type the code shown and try again.');
        go('violation');
        return false;
      }
      // Capture several templates of the prominent face while it faces the
      // camera, so later verification matches the best template. A single
      // frame (often captured while looking down after typing the code)
      // made returning verification fail across lighting/pose changes.
      const samples: number[][] = [];
      const deadline = Date.now() + 15_000;
      while (samples.length < 6 && Date.now() < deadline) {
        const candidate = await fg.detectProminentFace(video, faceapiRef.current).catch(() => null);
        if (candidate && fg.isFacingScreen(candidate)) samples.push(candidate.descriptor);
        if (samples.length < 6) await new Promise((r) => setTimeout(r, 250));
      }
      if (samples.length === 0) {
        setViolationReason('No face could be detected. Please sit in front of the camera in good light. Look directly at the camera.');
        go('violation');
        return false;
      }
      // Add the mean descriptor (renormalized) as an extra stable template.
      const mean = new Array(128).fill(0) as number[];
      for (const sample of samples) {
        for (let i = 0; i < Math.min(128, sample.length); i++) mean[i] += sample[i] / samples.length;
      }
      const norm = Math.hypot(...mean);
      if (norm > 0) {
        for (let i = 0; i < mean.length; i++) mean[i] /= norm;
        samples.push(mean);
      }
      descriptorsRef.current = samples;
      saveFaceDescriptors(sub, samples);
      const image = captureFaceSnapshot();
      if (image) saveFaceImage(sub, image);
      recordEvidence(sub, 'enroll');
      return true;
    },
    [go, recordEvidence, runLiveness]
  );

  const init = useCallback(
    async (sub: string) => {
      go('starting');
      setStatusMsg('Starting camera and face detection…');
      setPinError('');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false,
        });
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        deviceIdRef.current = track?.getSettings().deviceId || null;
        setCameraOn(true);

        const fg = await import('../lib/face-guard');
        fgRef.current = fg;
        if (track && fg.isVirtualCameraLabel(track.label || '')) {
          throw new Error('A virtual camera was detected. Please use a real webcam for the lab, or ask your instructor for an override.');
        }
        faceapiRef.current = await fg.loadFaceModels();
        // Phone model loads lazily in enterMonitoring (after enrollment):
        // importing tfjs 3.21 before face-api's 1.7 backend is initialized
        // cross-wires the engines and breaks face detection in prod.

        const video = await waitForVideo();
        if (!video) throw new Error('Camera video is not available yet. Please retry.');

        const existing = getFaceDescriptors(sub);
        if (existing.length > 0) {
          // Returning student: re-verify against the stored faceprint instead
          // of enrolling a new identity.
          descriptorsRef.current = existing;
          go('enroll');
          setStatusMsg('Welcome back — verifying your face…');
          const live = await runLiveness();
          // Poll frames for up to ~10s and take the best (minimum) distance
          // over all samples and enrolled templates, so a badly-lit or
          // angled early frame — or a different lighting/pose than at
          // enrollment — doesn't lock out the genuine student.
          let bestFace = null;
          let bestDistance = Infinity;
          if (live) {
            for (let i = 0; i < 15; i++) {
              const candidate = await fg.detectProminentFace(video, faceapiRef.current).catch(() => null);
              if (candidate) {
                const d = fg.minDescriptorDistance(candidate.descriptor, existing);
                if (d < bestDistance) {
                  bestDistance = d;
                  bestFace = candidate;
                }
                if (bestDistance <= fg.MATCH_THRESHOLD) break;
              }
              await new Promise((r) => setTimeout(r, 300));
            }
          }
          if (bestFace && bestDistance <= fg.MATCH_THRESHOLD) {
            recordEvidence(sub, 'enroll', 'Returning student re-verified');
            enterMonitoring(sub);
            return;
          }
          // Mismatch (or no face): NEVER silently re-enroll whoever is in
          // front of the camera as the enrolled student. Route to the
          // violation screen; re-verification or the instructor override
          // PIN are the only ways forward. A detected-but-different face
          // is logged as a suspicious integrity event.
          if (bestFace) {
            const reason = 'A different person was detected. Only the enrolled student may work on this lab.';
            recordEvidence(sub, 'violation', reason);
            recordCheatEvent(sub, 'face-mismatch', reason);
            setViolationReason(reason);
          } else {
            setViolationReason(live
              ? 'Face not detected. Please sit in front of the camera in good light.'
              : 'We could not verify you are present. Please type the code shown and try again.');
          }
          setStatusMsg('');
          go('violation');
          return;
        }

        go('enroll');
        setStatusMsg('Face sign-in: sit in front of the camera and follow the prompt.');
        const enrolled = await enrollFresh(sub, video);
        if (enrolled) enterMonitoring(sub);
      } catch (err) {
        setStatusMsg(
          err instanceof Error
            ? err.message
            : 'Camera/face detection failed to start. Check camera permission, or ask your instructor for an override.'
        );
        go('error');
      }
    },
    [enrollFresh, enterMonitoring, go, recordEvidence, runLiveness, waitForVideo]
  );

  useEffect(() => {
    if (!ENABLED) return;
    if (!user?.sub || !user.rollNo) {
      // Signed out, or signed in but roll number not saved yet (the profile
      // overlay in GoogleAuthBar blocks the lab in that state). Log it so a
      // "FaceGuard never appeared" report is diagnosable from the console.
      if (user?.sub && !user.rollNo) {
        console.info('[FaceGuard] waiting for roll number (profile step incomplete)');
      }
      startedForRef.current = null;
      stopCamera();
      go('off');
      return;
    }
    if (hasFaceOverride(user.sub)) {
      console.info('[FaceGuard] instructor override active — monitoring bypassed');
      startedForRef.current = user.sub;
      go('off');
      return;
    }
    if (startedForRef.current !== user.sub) {
      console.info('[FaceGuard] starting camera + face enrollment for signed-in student');
      startedForRef.current = user.sub;
      void init(user.sub);
    }
  }, [user?.sub, user?.rollNo, ENABLED, go, init, stopCamera]);

  // Camera device switch mid-session -> violation.
  useEffect(() => {
    if (!cameraOn) return;
    const onChange = () => {
      const track = streamRef.current?.getVideoTracks()[0];
      const current = track?.getSettings().deviceId || null;
      const initial = deviceIdRef.current;
      const sub = startedForRef.current;
      if (sub && initial && current && current !== initial && phaseRef.current === 'monitoring') {
        triggerViolation(sub, 'Camera changed during the lab. Please use the original camera.');
      }
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
  }, [cameraOn, triggerViolation]);

  const handleReverify = async () => {
    const sub = startedForRef.current;
    const fg = fgRef.current;
    const video = getFaceVideo();
    if (!sub || !fg || !video || busy) return;
    setBusy(true);
    setViolationReason('Verifying… please follow the prompt.');
    try {
      const live = await runLiveness();
      if (!live) {
        setViolationReason('Re-verification code was not entered correctly. Please try again, or ask your instructor for an override.');
        return;
      }
      // Poll until two confirming samples match the enrolled templates.
      // (Typing the code leaves the head tilted down, so the first frames
      // often fail facing/match spuriously — requiring the first two
      // consecutive frames to pass caused repeated re-verification loops.)
      // A sample confirms when it matches and is either facing the screen
      // or a strong match (<=0.5), with no phone in frame.
      const stored = descriptorsRef.current;
      let confirmations = 0;
      const deadline = Date.now() + 12_000;
      while (confirmations < 2 && Date.now() < deadline) {
        const face = await fg.detectProminentFace(video, faceapiRef.current).catch(() => null);
        if (face && stored.length > 0) {
          const dist = fg.minDescriptorDistance(face.descriptor, stored);
          const phone = phoneModelRef.current
            ? await fg.detectCellPhone(video, phoneModelRef.current).catch(() => false)
            : false;
          if (!phone && dist <= fg.MATCH_THRESHOLD && (fg.isFacingScreen(face) || dist <= 0.5)) {
            confirmations += 1;
            if (confirmations < 2) await new Promise((r) => setTimeout(r, 600));
            continue;
          }
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      if (confirmations < 2) {
        setViolationReason('Face not verified yet. Please sit in front of the camera, look at the screen, and keep phones away — then try again.');
        return;
      }
      setViolationReason('');
      enterMonitoring(sub);
      void enterAppFullscreen();
    } finally {
      setBusy(false);
    }
  };

  const handleOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    const sub = startedForRef.current || user?.sub;
    if (!sub || !pin.trim() || pinBusy) return;
    setPinBusy(true);
    setPinError('');
    try {
      const res = await fetch('/api/auth/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthState().sessionToken || ''}` },
        body: JSON.stringify({ pin: pin.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Override failed');
      setFaceOverride(sub, data.overrideToken, data.exp);
      recordEvidence(sub, 'override', 'Instructor override used');
      setPin('');
      setShowPin(false);
      stopCamera();
      go('off');
      void enterAppFullscreen();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Override failed');
    } finally {
      setPinBusy(false);
    }
  };

  const handleRetry = () => {
    const sub = startedForRef.current;
    stopCamera();
    go('off');
    if (sub) {
      startedForRef.current = sub;
      void init(sub);
    }
  };

  if (!ENABLED || !user || !user.rollNo || phase === 'off') return null;

  const overrideForm = showPin && (
    <form onSubmit={handleOverride} className="mt-4 border-t border-slate-200 dark:border-slate-700 pt-3">
      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1" htmlFor="faceguard-pin">
        Instructor override PIN
      </label>
      <div className="flex gap-2">
        <input
          id="faceguard-pin"
          type="password"
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          className="flex-1 px-3 py-2 rounded-md border border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-sm outline-none"
          placeholder="Ask your instructor"
        />
        <button
          type="submit"
          disabled={pinBusy || !pin.trim()}
          className="px-3 py-2 rounded-md text-xs font-bold bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-50 cursor-pointer"
        >
          {pinBusy ? 'Checking…' : 'Override'}
        </button>
      </div>
      {pinError && <p className="text-xs text-red-600 mt-2 mb-0">{pinError}</p>}
    </form>
  );

  const codeForm = codeChallenge && (
    <form onSubmit={submitCode} className="mt-3">
      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Type this code to verify you are present:</div>
      <div className="text-3xl font-mono font-bold tracking-[0.35em] my-1">{codeChallenge.code}</div>
      <div className="flex gap-2 justify-center">
        <input
          autoFocus
          inputMode="numeric"
          autoComplete="off"
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
          className="w-28 px-3 py-2 rounded-md border border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-center text-base font-mono outline-none"
          placeholder="Code"
          aria-label="Verification code"
        />
        <button
          type="submit"
          disabled={!codeInput}
          className="px-4 py-2 rounded-md text-sm font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
        >
          Verify
        </button>
      </div>
      {codeError && <p className="text-xs text-red-500 mt-1 mb-0">{codeError}</p>}
    </form>
  );

  const overrideToggle = (
    <button
      type="button"
      onClick={() => setShowPin((v) => !v)}
      className="mt-3 text-xs font-medium text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 underline cursor-pointer"
    >
      Instructor override
    </button>
  );

  return (
    <>
      {cameraOn && (
        <div className="fixed bottom-3 right-3 z-[10001] pointer-events-none">
          <video
            ref={attachVideo}
            autoPlay
            muted
            playsInline
            className="w-44 aspect-[4/3] object-cover rounded-lg border-2 border-emerald-500 shadow-xl -scale-x-100 bg-black"
          />
          <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-black/70 text-emerald-300">
            ● FaceGuard on
          </div>
        </div>
      )}

      {phase === 'challenge' && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[9996] bg-slate-900 text-white rounded-xl shadow-2xl px-5 py-3 text-center border-2 border-blue-500" role="status">
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-300">Face re-verification</div>
          <div className="text-sm font-semibold mt-0.5">{challengeMsg}</div>
          {codeForm}
        </div>
      )}

      {(phase === 'starting' || phase === 'enroll') && (
        <div className="fixed inset-0 z-[9996] flex items-center justify-center bg-black/70 p-4" style={{ backdropFilter: 'blur(10px)' }} role="alertdialog" aria-label="Face sign-in">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-blue-500 shadow-2xl p-6 text-center">
            <div className="text-4xl mb-2" aria-hidden="true">🙂</div>
            <h2 className="text-lg font-bold m-0">Face sign-in required</h2>
            <p className="text-sm mt-2 mb-1">{statusMsg || 'Please sit in front of the camera.'}</p>
            {challengeMsg && <p className="text-base font-bold text-blue-600 dark:text-blue-300 mt-2 mb-1">{challengeMsg}</p>}
            {codeForm}
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 mb-0">
              Your camera is processed locally on this device to confirm you are present. A small
              snapshot of your face is saved on this device and printed on your final report. It is
              kept until you submit, then wiped.
            </p>
            {overrideForm}
            {overrideToggle}
          </div>
        </div>
      )}

      {phase === 'violation' && (
        <div className="fixed inset-0 z-[9996] flex items-center justify-center bg-black/70 p-4" style={{ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }} role="alertdialog" aria-label="FaceGuard warning">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-red-500 shadow-2xl p-6 text-center">
            <div className="text-4xl mb-2" aria-hidden="true">⚠️</div>
            <h2 className="text-lg font-bold text-red-600 dark:text-red-400 m-0">Screen paused by FaceGuard</h2>
            <p className="text-sm mt-3 mb-1">{violationReason}</p>
            {challengeMsg && phase === 'violation' && <p className="text-sm font-bold text-blue-600 dark:text-blue-300 mt-1 mb-0">{challengeMsg}</p>}
            {codeForm}
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 mb-0">
              Re-verify your face to continue.
            </p>
            <button
              type="button"
              onClick={() => void handleReverify()}
              disabled={busy}
              className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Verifying…' : 'Re-verify my face'}
            </button>
            {overrideForm}
            {overrideToggle}
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div className="fixed inset-0 z-[9996] flex items-center justify-center bg-black/70 p-4" style={{ backdropFilter: 'blur(10px)' }} role="alertdialog" aria-label="FaceGuard problem">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-2 border-amber-500 shadow-2xl p-6 text-center">
            <div className="text-4xl mb-2" aria-hidden="true">📷</div>
            <h2 className="text-lg font-bold text-amber-600 dark:text-amber-400 m-0">FaceGuard could not start</h2>
            <p className="text-sm mt-3 mb-0">{statusMsg}</p>
            <button
              type="button"
              onClick={handleRetry}
              className="mt-4 px-5 py-2 rounded-lg text-sm font-semibold bg-amber-500 text-white hover:bg-amber-600 cursor-pointer"
            >
              Retry camera
            </button>
            {overrideForm}
            {overrideToggle}
          </div>
        </div>
      )}
    </>
  );
}

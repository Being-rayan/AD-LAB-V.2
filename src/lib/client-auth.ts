import { CURRICULUM_LESSONS } from './curriculum';
import { PROJECT_LESSON_ID, SCORING } from './lab-config';

export interface ClientUser {
  purpose: 'session';
  mode: 'practice' | 'assessed';
  sub: string;
  email: string;
  name: string;
  /** Student roll number (collected at login / profile step; printed in PDF). */
  rollNo?: string;
  picture?: string;
  provider: 'google' | 'google-demo';
  iat?: number;
  exp?: number;
}

export interface AuthState {
  user: ClientUser | null;
  sessionToken: string | null;
}

const AUTH_STORAGE_KEY = 'tk_google_auth_v1';
const PROGRESS_PREFIX = 'tk_lesson_progress_v1_';
const DRAFT_PREFIX = 'tk_draft_v1_';
const ATTEMPTS_PREFIX = 'tk_attempts_v1_';
const SKIPPED_PREFIX = 'tk_skipped_v1_';
const FACE_DESCRIPTOR_PREFIX = 'tk_face_descriptor_v1_';
const FACE_IMAGE_PREFIX = 'tk_face_image_v1_';
const FACE_SNAPS_PREFIX = 'tk_face_snaps_v1_';
const CHEAT_EVENTS_PREFIX = 'tk_cheat_events_v1_';
const FACE_OVERRIDE_PREFIX = 'tk_face_override_v1_';

/** Free attempts ("turns") per exercise before the penalty kicks in. */
export const FREE_ATTEMPTS = SCORING.lessonFreeAttempts;
/** Free attempts for the final project exercise (see lab-config SCORING). */
export const PROJECT_FREE_ATTEMPTS = SCORING.projectFreeAttempts;

/** Free-attempt allowance for a lesson: project lesson gets the higher threshold. */
export function freeAttemptsForLesson(lessonId?: string): number {
  return lessonId === PROJECT_LESSON_ID ? SCORING.projectFreeAttempts : SCORING.lessonFreeAttempts;
}
/** Marks deducted per attempt beyond FREE_ATTEMPTS, per exercise. */
export const PENALTY_PER_EXTRA_ATTEMPT = SCORING.penaltyPerExtraAttemptTenths / 10;
/** Marks deducted per skipped exercise (skip without attempting/passing). */
export const SKIP_PENALTY = SCORING.lessonSkipPenaltyTenths / 10;
export const SKIP_PENALTY_TENTHS = SCORING.lessonSkipPenaltyTenths;
/** Marks deducted for skipping the final project itself (calculator-js).
 *  Mirrored server-side in grade-calculator.ts as 20 tenths — keep in sync. */
export const PROJECT_SKIP_PENALTY = SCORING.projectSkipPenaltyTenths / 10;

/**
 * No-expiry rule: progress, drafts, attempt counts, skips, and face data in
 * localStorage NEVER expire on a timer. They persist on this device until the
 * final assignment submission (PDF report) wipes them via clearAllLocalState.
 * The 24h session token expiry only forces a re-login; re-logging in with the
 * same account restores everything keyed by that student's sub.
 */

export function getAuthState(): AuthState {
  if (typeof window === 'undefined') return { user: null, sessionToken: null };
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return { user: null, sessionToken: null };
    const parsed = JSON.parse(raw) as AuthState;
    const expectedMode = import.meta.env.PUBLIC_LAB_MODE === 'practice' ? 'practice' : 'assessed';
    if (parsed?.user?.sub && parsed?.sessionToken &&
        parsed.user.purpose === 'session' && parsed.user.mode === expectedMode) {
      // Server sessions expire after 24h; drop stale ones locally too.
      if (typeof parsed.user.exp === 'number' && Date.now() > parsed.user.exp) {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        return { user: null, sessionToken: null };
      }
      return parsed;
    }
    localStorage.removeItem(AUTH_STORAGE_KEY);
    return { user: null, sessionToken: null };
  } catch {
    return { user: null, sessionToken: null };
  }
}

export function setAuthState(state: AuthState): void {
  if (typeof window === 'undefined') return;
  if (!state.user || !state.sessionToken) {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } else {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(state));
  }
  window.dispatchEvent(new CustomEvent('tk-auth-changed', { detail: state }));
}

export function signOut(): void {
  setAuthState({ user: null, sessionToken: null });
}

export function getCompletedLessonIds(sub?: string): string[] {
  if (typeof window === 'undefined') return [];
  const userSub = sub || getAuthState().user?.sub;
  if (!userSub) return [];
  try {
    const raw = localStorage.getItem(`${PROGRESS_PREFIX}${userSub}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function markLessonCompleted(lessonId: string): string[] {
  const { user } = getAuthState();
  if (!user?.sub || typeof window === 'undefined') return [];
  const current = new Set(getCompletedLessonIds(user.sub));
  current.add(lessonId);
  const next = Array.from(current);
  localStorage.setItem(`${PROGRESS_PREFIX}${user.sub}`, JSON.stringify(next));
  window.dispatchEvent(new CustomEvent('tk-progress-changed', { detail: next }));
  return next;
}

/**
 * Half-written exercise code ("draft"), preserved locally per student+lesson
 * so exiting and rejoining resumes where the student stopped. Drafts live
 * only in this browser's localStorage and are cleared when the exercise
 * passes or when the full assignment is submitted.
 */
export function saveDraft(sub: string, lessonId: string, files: Record<string, string>): void {
  if (typeof window === 'undefined' || !sub) return;
  try {
    localStorage.setItem(`${DRAFT_PREFIX}${sub}_${lessonId}`, JSON.stringify(files));
  } catch {
    // Storage full/unavailable — draft saving is best-effort.
  }
}

export function getDraft(sub: string, lessonId: string): Record<string, string> | null {
  if (typeof window === 'undefined' || !sub) return null;
  try {
    const raw = localStorage.getItem(`${DRAFT_PREFIX}${sub}_${lessonId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
}

export function clearDraft(sub: string, lessonId: string): void {
  if (typeof window === 'undefined' || !sub) return;
  try {
    localStorage.removeItem(`${DRAFT_PREFIX}${sub}_${lessonId}`);
  } catch {
    // ignore
  }
}

/**
 * Attempt ("turn") tracking: every Run & Evaluate (ExerciseGate) and every
 * project Grade submission (CalculatorGrader) counts as one turn for that
 * lesson. More than FREE_ATTEMPTS turns on an exercise deducts
 * PENALTY_PER_EXTRA_ATTEMPT (0.1) per extra turn from the final score.
 * Counts are client-side localStorage (a deterrent, like the anti-cheat
 * guard — a determined student could tamper with them; see AGENTS.md §7).
 */
export function recordAttempt(sub: string, lessonId: string): number {
  if (typeof window === 'undefined' || !sub) return 0;
  const next = getAttemptCount(sub, lessonId) + 1;
  try {
    localStorage.setItem(`${ATTEMPTS_PREFIX}${sub}_${lessonId}`, String(next));
  } catch {
    // ignore
  }
  return next;
}

export function getAttemptCount(sub: string, lessonId: string): number {
  if (typeof window === 'undefined' || !sub) return 0;
  try {
    const raw = localStorage.getItem(`${ATTEMPTS_PREFIX}${sub}_${lessonId}`);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function getAllAttempts(sub: string): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof window === 'undefined' || !sub) return out;
  try {
    const prefix = `${ATTEMPTS_PREFIX}${sub}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) {
        const lessonId = key.slice(prefix.length);
        const n = parseInt(localStorage.getItem(key) || '0', 10);
        if (lessonId && Number.isFinite(n) && n > 0) out[lessonId] = n;
      }
    }
  } catch {
    // ignore
  }
  return out;
}

/** Penalty for one exercise: 0.1 per attempt beyond the first 3. */
export function penaltyForAttempts(attempts: number, lessonId?: string): number {
  const extra = Math.max(0, attempts - freeAttemptsForLesson(lessonId));
  return Math.round(extra * SCORING.penaltyPerExtraAttemptTenths) / 10;
}

/** Total penalty across all exercises, in integer tenths to avoid float drift. */
export function getTotalPenaltyTenths(attempts: Record<string, number>): number {
  return Object.entries(attempts).reduce(
    (sum, [lessonId, n]) =>
      sum + Math.max(0, n - freeAttemptsForLesson(lessonId)) * SCORING.penaltyPerExtraAttemptTenths,
    0
  );
}

export function getTotalPenalty(attempts: Record<string, number>): number {
  return getTotalPenaltyTenths(attempts) / 10;
}

/**
 * Skipped exercises: a student may skip an exercise without passing it. Each
 * skip deducts SKIP_PENALTY (0.2) marks from the final score in addition to
 * any attempts penalty already accrued on that exercise (penalties stack).
 * Skipping marks the lesson complete for unlocking purposes (see
 * ExerciseGate) but is recorded permanently (until submission) so the final
 * grade and PDF can itemize it.
 */
export function recordSkip(sub: string, lessonId: string): void {
  if (typeof window === 'undefined' || !sub || !lessonId) return;
  try {
    localStorage.setItem(`${SKIPPED_PREFIX}${sub}_${lessonId}`, '1');
  } catch {
    // ignore
  }
}

export function isSkipped(sub: string, lessonId: string): boolean {
  if (typeof window === 'undefined' || !sub || !lessonId) return false;
  try {
    return localStorage.getItem(`${SKIPPED_PREFIX}${sub}_${lessonId}`) === '1';
  } catch {
    return false;
  }
}

export function getSkippedLessonIds(sub: string): string[] {
  if (typeof window === 'undefined' || !sub) return [];
  const out: string[] = [];
  try {
    const prefix = `${SKIPPED_PREFIX}${sub}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) {
        const lessonId = key.slice(prefix.length);
        if (lessonId && localStorage.getItem(key) === '1') out.push(lessonId);
      }
    }
  } catch {
    // ignore
  }
  return out.sort();
}

/** Skip penalty in integer tenths (0.2 = 2 tenths per skipped exercise). */
export function getSkipPenaltyTenths(skippedLessonIds: string[]): number {
  return skippedLessonIds.length * SKIP_PENALTY_TENTHS;
}

export function getSkipPenalty(skippedLessonIds: string[]): number {
  return getSkipPenaltyTenths(skippedLessonIds) / 10;
}

/**
 * FaceGuard data (client-side only, never uploaded except the enrollment
 * snapshot image sent once with the PDF report request at submission):
 *  - descriptor: 128-number faceprint of the most prominent face at enrollment
 *  - image: enrollment snapshot (data URL) printed on PDF page 1
 *  - snaps: evidence snapshots (enrollment/final/violation) + violation log,
 *    capped so localStorage and the PDF request stay small
 *  - override: server-issued instructor bypass token + expiry
 * All are wiped by clearAllLocalState at final submission; none expire on a
 * timer before then.
 */
export interface FaceEvidenceSnapshot {
  at: string;
  kind: 'enroll' | 'violation' | 'final' | 'override';
  reason?: string;
  /** JPEG data URL, downscaled (~10–25 KB). Null when camera was unavailable. */
  image: string | null;
}

export const MAX_EVIDENCE_SNAPSHOTS = 8;

export function saveFaceDescriptor(sub: string, descriptor: number[]): void {
  if (typeof window === 'undefined' || !sub) return;
  try {
    localStorage.setItem(`${FACE_DESCRIPTOR_PREFIX}${sub}`, JSON.stringify(descriptor));
  } catch {
    // ignore
  }
}

export function getFaceDescriptor(sub: string): number[] | null {
  if (typeof window === 'undefined' || !sub) return null;
  try {
    const raw = localStorage.getItem(`${FACE_DESCRIPTOR_PREFIX}${sub}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

/**
 * Multi-template faceprints (same storage key). Enrollment stores several
 * descriptors collected over ~2s so later verification matches against the
 * *best* template instead of one brittle frame — a single enrollment frame
 * (often captured while looking down after typing the liveness code) made
 * returning-student verification fail across lighting/pose changes.
 * Legacy single-descriptor arrays (`[0.1, 0.2, …]`) read as one template.
 */
export function saveFaceDescriptors(sub: string, descriptors: number[][]): void {
  if (typeof window === 'undefined' || !sub || descriptors.length === 0) return;
  try {
    localStorage.setItem(`${FACE_DESCRIPTOR_PREFIX}${sub}`, JSON.stringify(descriptors));
  } catch {
    // ignore
  }
}

export function getFaceDescriptors(sub: string): number[][] {
  if (typeof window === 'undefined' || !sub) return [];
  try {
    const raw = localStorage.getItem(`${FACE_DESCRIPTOR_PREFIX}${sub}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    // Legacy format: a single flat descriptor array of numbers.
    if (typeof parsed[0] === 'number') return [parsed as number[]];
    // Current format: array of descriptor arrays.
    return parsed.filter(
      (d): d is number[] => Array.isArray(d) && d.length > 0 && typeof d[0] === 'number'
    );
  } catch {
    return [];
  }
}

export function saveFaceImage(sub: string, imageDataUrl: string): void {
  if (typeof window === 'undefined' || !sub || !imageDataUrl) return;
  try {
    localStorage.setItem(`${FACE_IMAGE_PREFIX}${sub}`, imageDataUrl);
  } catch {
    // Quota exceeded: face image is best-effort for the PDF.
  }
}

export function getFaceImage(sub: string): string | null {
  if (typeof window === 'undefined' || !sub) return null;
  try {
    return localStorage.getItem(`${FACE_IMAGE_PREFIX}${sub}`);
  } catch {
    return null;
  }
}

export function getFaceSnapshots(sub: string): FaceEvidenceSnapshot[] {
  if (typeof window === 'undefined' || !sub) return [];
  try {
    const raw = localStorage.getItem(`${FACE_SNAPS_PREFIX}${sub}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FaceEvidenceSnapshot[]) : [];
  } catch {
    return [];
  }
}

/** Append an evidence snapshot, keeping enroll/final and the newest violations (capped). */
export function addFaceSnapshot(sub: string, snap: FaceEvidenceSnapshot): FaceEvidenceSnapshot[] {
  if (typeof window === 'undefined' || !sub) return [];
  const snaps = getFaceSnapshots(sub);
  snaps.push(snap);
  let next = snaps;
  if (snaps.length > MAX_EVIDENCE_SNAPSHOTS) {
    const pinned = snaps.filter((s) => s.kind === 'enroll' || s.kind === 'final' || s.kind === 'override');
    const violations = snaps.filter((s) => s.kind === 'violation');
    const room = Math.max(0, MAX_EVIDENCE_SNAPSHOTS - pinned.length);
    next = [...pinned, ...violations.slice(-room)].sort((a, b) => a.at.localeCompare(b.at));
  }
  try {
    localStorage.setItem(`${FACE_SNAPS_PREFIX}${sub}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function getFaceViolationCount(sub: string): number {
  return getFaceSnapshots(sub).filter((s) => s.kind === 'violation').length;
}

export function setFaceOverride(sub: string, token: string, exp: number): void {
  if (typeof window === 'undefined' || !sub) return;
  try {
    localStorage.setItem(`${FACE_OVERRIDE_PREFIX}${sub}`, JSON.stringify({ token, exp }));
  } catch {
    // ignore
  }
}

export function hasFaceOverride(sub: string): boolean {
  if (typeof window === 'undefined' || !sub) return false;
  try {
    const raw = localStorage.getItem(`${FACE_OVERRIDE_PREFIX}${sub}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { token?: string; exp?: number };
    return !!parsed?.token && typeof parsed.exp === 'number' && Date.now() < parsed.exp;
  } catch {
    return false;
  }
}

/**
 * Wipe ALL local state for a student (session, completed lessons, drafts,
 * attempt counts, skips, face descriptor/image/snapshots, face override).
 * Called after the full assignment is submitted so the next student on this
 * device starts fresh. This is the ONLY way progress/face data is cleared —
 * nothing expires on a timer before submission.
 */
/**
 * Integrity ("possible cheat") event log — timestamped suspicious-event
 * records from FaceGuard and AntiCheatGuard. Printed in red at the end of the PDF report
 * for instructor review (never an automatic deduction). Client-reported
 * like attempts/skips: a deterrent/evidence trail, not tamper-proof.
 * No expiry; wiped by clearAllLocalState at final submission.
 */
/**
 * Only genuinely suspicious events are logged (printed in red in the PDF):
 * a different person, a phone, or a camera change.
 * Routine re-verifications (face briefly absent, looking away, challenge
 * retries, blocked keys, fullscreen exits) still warn/re-verify in the UI
 * but are NOT logged.
 */
export type CheatEventType =
  | 'face-mismatch'
  | 'phone-detected'
  | 'camera-change'
  | 'connectivity-flag'
  | 'screenshot-attempt';

export interface CheatEvent {
  at: string;
  type: CheatEventType;
  detail: string;
}

const CHEAT_EVENT_TYPES: CheatEventType[] = [
  'face-mismatch', 'phone-detected', 'camera-change', 'connectivity-flag', 'screenshot-attempt',
];

export function getCheatEvents(sub: string): CheatEvent[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${CHEAT_EVENTS_PREFIX}${sub}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CheatEvent[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e) => e && typeof e.at === 'string' && CHEAT_EVENT_TYPES.includes(e.type) && typeof e.detail === 'string'
    );
  } catch {
    return [];
  }
}

export function recordCheatEvent(sub: string, type: CheatEventType, detail: string): void {
  if (typeof window === 'undefined' || !sub) return;
  try {
    const events = getCheatEvents(sub);
    const now = Date.now();
    // Throttle repeats (e.g. held-down blocked keys, per-tick detections):
    // same type+detail within 30s is recorded once.
    const last = events[events.length - 1];
    if (last && last.type === type && last.detail === detail && now - Date.parse(last.at) < 30_000) {
      return;
    }
    events.push({ at: new Date(now).toISOString(), type, detail: detail.slice(0, 240) });
    localStorage.setItem(`${CHEAT_EVENTS_PREFIX}${sub}`, JSON.stringify(events.slice(-300)));
  } catch {
    // ignore storage failures
  }
}

export function clearAllLocalState(sub?: string): void {
  if (typeof window === 'undefined') return;
  const userSub = sub || getAuthState().user?.sub;
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    if (userSub) {
      localStorage.removeItem(`${PROGRESS_PREFIX}${userSub}`);
      localStorage.removeItem(`${FACE_DESCRIPTOR_PREFIX}${userSub}`);
      localStorage.removeItem(`${FACE_IMAGE_PREFIX}${userSub}`);
      localStorage.removeItem(`${FACE_SNAPS_PREFIX}${userSub}`);
      localStorage.removeItem(`${CHEAT_EVENTS_PREFIX}${userSub}`);
      localStorage.removeItem(`${FACE_OVERRIDE_PREFIX}${userSub}`);
      const prefixes = [
        `${DRAFT_PREFIX}${userSub}_`,
        `${ATTEMPTS_PREFIX}${userSub}_`,
        `${SKIPPED_PREFIX}${userSub}_`,
      ];
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && prefixes.some((p) => key.startsWith(p))) keys.push(key);
      }
      keys.forEach((k) => localStorage.removeItem(k));
    }
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('tk-auth-changed', { detail: { user: null, sessionToken: null } }));
  window.dispatchEvent(new CustomEvent('tk-progress-changed', { detail: [] }));
}

export function isLessonUnlocked(lessonIndex: number, completedIds: string[]): boolean {
  if (lessonIndex <= 0) return true;
  for (let i = 0; i < lessonIndex; i++) {
    if (!completedIds.includes(CURRICULUM_LESSONS[i].id)) {
      return false;
    }
  }
  return true;
}

export function getFurthestUnlockedLessonPath(completedIds: string[]): string {
  for (let i = 0; i < CURRICULUM_LESSONS.length; i++) {
    if (!completedIds.includes(CURRICULUM_LESSONS[i].id)) {
      return CURRICULUM_LESSONS[i].path;
    }
  }
  return CURRICULUM_LESSONS[CURRICULUM_LESSONS.length - 1].path;
}

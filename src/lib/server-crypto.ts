import crypto from 'node:crypto';

function getSecret(): string {
  const secret = process.env.AUTH_SECRET || import.meta.env?.AUTH_SECRET;
  if (secret && (!(import.meta.env?.PROD || process.env.NODE_ENV === 'production') ||
      (secret.length >= 32 && !/change-this|dev-only|example|placeholder/i.test(secret)))) return secret;
  // Never fall back to a hard-coded secret in production: anyone who has seen
  // this repo could forge session/grade tokens with it. Fail closed instead.
  if (import.meta.env?.PROD || process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET environment variable is not configured');
  }
  return 'dev-only-insecure-secret-do-not-use-in-production';
}

export interface AuthUser {
  purpose: 'session';
  mode: 'practice' | 'assessed';
  sub: string;
  email: string;
  name: string;
  /** Student roll number, collected at login (dummy flow) or via the profile
   *  step (real Google flow, which has no roll number). Printed in the PDF. */
  rollNo?: string;
  picture?: string;
  provider: 'google' | 'google-demo';
  iat: number;
  exp: number;
}

export interface GradeCriterionResult {
  id: string;
  name: string;
  passed: boolean;
  points: number;
  maxPoints: number;
  details: string;
}

export interface SignedGradePayload {
  purpose: 'grade';
  mode: 'practice' | 'assessed';
  sub: string;
  email: string;
  sourceHash: string;
  scoringHash: string;
  /** Raw Playwright project score (server-computed, trusted). */
  score: number;
  maxScore: number;
  criteria: GradeCriterionResult[];
  /** Attempts penalty from the official student/lab ledger. */
  penalty?: number;
  /** Skip penalty from the official student/lab ledger. */
  skipPenalty?: number;
  /** Skipped exercise lesson ids at grading time. */
  skipped?: string[];
  /** penalty + skipPenalty (total deduction), 1-decimal. */
  totalPenalty?: number;
  /** score - totalPenalty, floored at 0, rounded to 1 decimal. */
  finalScore?: number;
  /** Per-lesson attempt counts ("turns") at grading time. */
  attempts?: Record<string, number>;
  gradedAt: string;
  iat: number;
  exp: number;
}

export interface OverridePayload {
  purpose: 'face-override';
  sub: string;
  iat: number;
  exp: number;
}

export function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedPayload<T>(token: string, purpose: 'session' | 'grade' | 'face-override'): T | null {
  if (!token || typeof token !== 'string' || token.length > 16_000 || token.split('.').length !== 2) {
    return null;
  }
  try {
    getSecret();
  } catch {
    return null;
  }
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) {
    return null;
  }

  const expectedSig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.purpose !== purpose ||
        typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || parsed.exp <= Date.now() ||
        typeof parsed.iat !== 'number' || !Number.isFinite(parsed.iat) || parsed.iat > Date.now() ||
        parsed.iat > parsed.exp ||
        typeof parsed.sub !== 'string' || !parsed.sub) return null;
    if (purpose === 'session' &&
        (typeof parsed.email !== 'string' || !parsed.email || typeof parsed.name !== 'string' || !parsed.name ||
         !['google', 'google-demo'].includes(String(parsed.provider)) ||
         parsed.mode !== ((process.env.PUBLIC_LAB_MODE || import.meta.env?.PUBLIC_LAB_MODE) === 'practice' ? 'practice' : 'assessed') ||
         (parsed.mode === 'assessed' && parsed.provider !== 'google') ||
         (parsed.rollNo !== undefined && (typeof parsed.rollNo !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(parsed.rollNo))))) return null;
    if (purpose === 'face-override' &&
        (typeof parsed.sub !== 'string' || parsed.sub.length > 255 ||
         parsed.exp - parsed.iat > 2 * 60 * 60 * 1000)) return null;
    if (purpose === 'grade' &&
        (typeof parsed.email !== 'string' || !parsed.email ||
         typeof parsed.sourceHash !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.sourceHash) ||
         typeof parsed.scoringHash !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.scoringHash) ||
         !['practice', 'assessed'].includes(String(parsed.mode)) ||
         typeof parsed.score !== 'number' || !Number.isFinite(parsed.score) || parsed.score < 0 ||
         typeof parsed.maxScore !== 'number' || !Number.isFinite(parsed.maxScore) ||
         parsed.maxScore <= 0 || parsed.score > parsed.maxScore ||
         !Array.isArray(parsed.criteria) || parsed.criteria.length > 20 ||
         !parsed.criteria.every((entry: unknown) => {
           if (!entry || typeof entry !== 'object') return false;
           const criterion = entry as Record<string, unknown>;
           return typeof criterion.id === 'string' && criterion.id.length <= 80 &&
             typeof criterion.name === 'string' && criterion.name.length <= 200 &&
             typeof criterion.passed === 'boolean' &&
             typeof criterion.points === 'number' && Number.isFinite(criterion.points) &&
             typeof criterion.maxPoints === 'number' && Number.isFinite(criterion.maxPoints) &&
             criterion.points >= 0 && criterion.points <= criterion.maxPoints &&
             criterion.maxPoints >= 0 &&
             typeof criterion.details === 'string' && criterion.details.length <= 1000;
         }) ||
         typeof parsed.gradedAt !== 'string' || !Number.isFinite(Date.parse(parsed.gradedAt)) ||
         (parsed.penalty !== undefined && (typeof parsed.penalty !== 'number' || !Number.isFinite(parsed.penalty) || parsed.penalty < 0)) ||
         (parsed.skipPenalty !== undefined && (typeof parsed.skipPenalty !== 'number' || !Number.isFinite(parsed.skipPenalty) || parsed.skipPenalty < 0)) ||
         (parsed.finalScore !== undefined && (typeof parsed.finalScore !== 'number' || !Number.isFinite(parsed.finalScore) || parsed.finalScore < 0 || parsed.finalScore > parsed.maxScore)))) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

export function computeVerificationHash(data: object): string {
  return crypto
    .createHmac('sha256', getSecret())
    .update(JSON.stringify(data))
    .digest('hex')
    .slice(0, 24)
    .toUpperCase();
}

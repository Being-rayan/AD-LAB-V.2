import type { AuthUser } from './server-crypto';
import { CURRICULUM_LESSONS } from './curriculum';

export interface AssessmentLedger {
  attempts: Record<string, number>;
  skipped: string[];
}

export interface RecordedAssessmentEvent {
  attemptCount: number;
  skipped: boolean;
}

export class OfficialRecordsUnavailable extends Error {}

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? { url: url.replace(/\/+$/, ''), key } : null;
}

export function officialRecordsConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

async function rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const config = getSupabaseConfig();
  if (!config) throw new OfficialRecordsUnavailable('Official assessment records are not configured.');
  let response: Response;
  try {
    response = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new OfficialRecordsUnavailable('Official assessment records could not be reached.');
  }
  if (!response.ok) {
    // Never include provider response text: it can contain internal database details.
    throw new OfficialRecordsUnavailable('Official assessment records rejected the request.');
  }
  try {
    return await response.json() as T;
  } catch {
    throw new OfficialRecordsUnavailable('Official assessment records returned an invalid response.');
  }
}

export async function recordAssessmentEvent(
  user: AuthUser,
  lessonId: string,
  eventType: 'attempt' | 'skip',
  eventId: string,
): Promise<RecordedAssessmentEvent> {
  if (!CURRICULUM_LESSONS.some((lesson) => lesson.id === lessonId)) {
    throw new OfficialRecordsUnavailable('Unknown lesson for assessment record.');
  }
  const result = await rpc<{ attempt_count?: unknown; is_skipped?: unknown }>('record_lab_assessment_event', {
    p_event_id: eventId,
    p_lab_id: 'lab-2',
    p_student_sub: user.sub,
    p_student_email: user.email,
    p_student_name: user.name,
    p_roll_number: user.rollNo || null,
    p_lesson_id: lessonId,
    p_event_type: eventType,
  });
  if (!result || !Number.isSafeInteger(result.attempt_count) || (result.attempt_count as number) < 0 ||
      typeof result.is_skipped !== 'boolean') {
    throw new OfficialRecordsUnavailable('Official assessment records returned an invalid event result.');
  }
  return { attemptCount: result.attempt_count as number, skipped: result.is_skipped };
}

export async function getAssessmentLedger(user: AuthUser): Promise<AssessmentLedger> {
  const raw = await rpc<{ attempts?: unknown; skipped?: unknown }>('get_lab_assessment_ledger', {
    p_lab_id: 'lab-2',
    p_student_sub: user.sub,
  });
  if (!raw || !raw.attempts || typeof raw.attempts !== 'object' || Array.isArray(raw.attempts) ||
      !Array.isArray(raw.skipped)) {
    throw new OfficialRecordsUnavailable('Official assessment records returned an invalid ledger.');
  }
  const allowed = new Set(CURRICULUM_LESSONS.map((lesson) => lesson.id));
  const attempts: Record<string, number> = {};
  if (raw?.attempts && typeof raw.attempts === 'object' && !Array.isArray(raw.attempts)) {
    for (const [lessonId, count] of Object.entries(raw.attempts)) {
      if (allowed.has(lessonId) && Number.isSafeInteger(count) && (count as number) > 0) {
        attempts[lessonId] = count as number;
      }
    }
  }
  const skipped = Array.isArray(raw?.skipped)
    ? [...new Set(raw.skipped.filter((id): id is string => typeof id === 'string' && allowed.has(id)))]
    : [];
  return { attempts, skipped };
}

export async function claimSubmission(user: AuthUser, requestId: string): Promise<'claimed' | 'busy' | 'archived'> {
  const status = await rpc<unknown>('claim_lab_submission', {
    p_lab_id: 'lab-2', p_student_sub: user.sub, p_request_id: requestId,
  });
  if (status !== 'claimed' && status !== 'busy' && status !== 'archived')
    throw new OfficialRecordsUnavailable('Invalid submission reservation result.');
  return status;
}

export async function finalizeSubmission(user: AuthUser, requestId: string, fileId: string, sha256: string): Promise<void> {
  const done = await rpc<unknown>('finalize_lab_submission', {
    p_lab_id: 'lab-2', p_student_sub: user.sub, p_request_id: requestId,
    p_drive_file_id: fileId, p_pdf_sha256: sha256,
  });
  if (done !== true) throw new OfficialRecordsUnavailable('Submission archive could not be finalized.');
}

export async function releaseSubmission(user: AuthUser, requestId: string): Promise<void> {
  await rpc<unknown>('release_lab_submission', {
    p_lab_id: 'lab-2', p_student_sub: user.sub, p_request_id: requestId,
  });
}

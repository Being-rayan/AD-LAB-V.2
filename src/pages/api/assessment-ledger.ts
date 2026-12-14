import type { APIRoute } from 'astro';
import { readJsonLimited } from '../../lib/api-guard';
import { getAssessmentLedger, officialRecordsConfigured, OfficialRecordsUnavailable, recordAssessmentEvent } from '../../lib/official-records';
import { verifySignedPayload, type AuthUser } from '../../lib/server-crypto';

export const prerender = false;

function signedIn(request: Request): AuthUser | null {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return verifySignedPayload<AuthUser>(token, 'session');
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

function ensureRecordsAvailable(user: AuthUser): boolean {
  const configured = officialRecordsConfigured();
  if (!configured && user.mode === 'assessed') throw new OfficialRecordsUnavailable('Official assessment storage is not configured.');
  return configured;
}

export const GET: APIRoute = async ({ request }) => {
  const user = signedIn(request);
  if (!user) return json({ error: 'A valid student session is required.' }, 401);
  try {
    if (!ensureRecordsAvailable(user)) return json({ authoritative: false, attempts: {}, skipped: [] });
    return json({ authoritative: true, ...(await getAssessmentLedger(user)) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Assessment ledger unavailable.';
    return json({ error: message }, error instanceof OfficialRecordsUnavailable ? 503 : 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const user = signedIn(request);
  if (!user) return json({ error: 'A valid student session is required.' }, 401);
  try {
    const body = await readJsonLimited(request, 2_000);
    const type = body?.type;
    const lessonId = typeof body?.lessonId === 'string' ? body.lessonId : '';
    const eventId = typeof body?.eventId === 'string' ? body.eventId : '';
    if (!['attempt', 'skip'].includes(type) || !lessonId ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)) {
      return json({ error: 'A valid lesson action and event id are required.' }, 400);
    }
    if (lessonId === 'calculator-js') return json({ error: 'Use the project grading action for the final lesson.' }, 400);
    if (!ensureRecordsAvailable(user)) return json({ authoritative: false });
    const event = await recordAssessmentEvent(user, lessonId, type, eventId);
    return json({ authoritative: true, event, lessonId, type });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Assessment record unavailable.';
    return json({ error: message }, error instanceof OfficialRecordsUnavailable ? 503 : 400);
  }
};

import type { APIRoute } from 'astro';
import { signPayload, verifySignedPayload, type AuthUser } from '../../../lib/server-crypto';
import { isPracticeMode } from '../../../lib/assessment-config';
import { ApiLimitError, readJsonLimited } from '../../../lib/api-guard';

export const prerender = false;

/**
 * Attach/update the student's roll number (and optionally display name) on
 * their signed session. Used by the real-Google flow, where Google provides
 * name/email but no roll number: after sign-in the app asks for the roll
 * number once, then this endpoint re-issues the session token with it baked
 * in, so the PDF report can print it from the verified payload.
 */
export const POST: APIRoute = async ({ request }) => {
  try {
    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = verifySignedPayload<AuthUser>(token, 'session');
    if (!user) {
      return new Response(JSON.stringify({ error: 'Google authentication required.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!isPracticeMode()) {
      return new Response(JSON.stringify({ error: 'Assessed student identity is fixed by the approved roster.' }), {
        status: 403, headers: { 'Content-Type': 'application/json' },
      });
    }

    const body = await readJsonLimited(request, 4_000);
    const rollNo = String(body?.rollNo || '').trim();
    if (!rollNo) {
      return new Response(JSON.stringify({ error: 'Roll number is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const name = String(body?.name || '').trim() || user.name;

    const now = Date.now();
    const updated: AuthUser = {
      ...user,
      name,
      rollNo,
      iat: now,
      exp: now + 24 * 60 * 60 * 1000,
    };
    const sessionToken = signPayload(updated);
    return new Response(JSON.stringify({ user: updated, sessionToken }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Profile update failed';
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof ApiLimitError ? error.status : 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

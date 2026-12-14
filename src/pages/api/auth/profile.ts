import type { APIRoute } from 'astro';
import { signPayload, verifySignedPayload, type AuthUser } from '../../../lib/server-crypto';
import { isPracticeMode } from '../../../lib/assessment-config';
import { ApiLimitError, readJsonLimited } from '../../../lib/api-guard';

export const prerender = false;

/**
 * Attach a self-reported roll number to a verified Google session. The stable
 * account identity remains Google's verified sub; the roll number is report
 * metadata and is not used to approve or identify an assessed account.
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
    const body = await readJsonLimited(request, 4_000);
    const rollNo = String(body?.rollNo || '').trim();
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(rollNo)) {
      return new Response(JSON.stringify({ error: 'Enter a valid roll number (letters, numbers, dot, underscore, or hyphen).' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const practice = isPracticeMode();
    if (!practice && (user.mode !== 'assessed' || user.provider !== 'google')) {
      return new Response(JSON.stringify({ error: 'A verified organization Google account is required.' }), {
        status: 403, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!practice && user.rollNo) {
      return new Response(JSON.stringify({ error: 'Your roll number is already set for this session. Sign in again to update it.' }), {
        status: 409, headers: { 'Content-Type': 'application/json' },
      });
    }

    const submittedName = String(body?.name || '').trim();
    const name = practice ? (submittedName.slice(0, 120) || user.name) : user.name;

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

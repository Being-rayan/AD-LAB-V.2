import type { APIRoute } from 'astro';
import { OAuth2Client } from 'google-auth-library';
import crypto from 'node:crypto';
import { signPayload, type AuthUser } from '../../../lib/server-crypto';
import { approvedGoogleIdentity, isPracticeMode } from '../../../lib/assessment-config';
import { ApiLimitError, readJsonLimited } from '../../../lib/api-guard';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await readJsonLimited(request, 16_000);
    const clientId = process.env.PUBLIC_GOOGLE_CLIENT_ID || import.meta.env.PUBLIC_GOOGLE_CLIENT_ID || '';
    // Dummy login mimics the Google sign-in flow for lab practice: it accepts
    // any typed email with NO password collected and NO verification, so it is
    // NOT a real identity check — anyone who types an email is signed in as
    // that email. Enable it explicitly with PUBLIC_ALLOW_DUMMY_LOGIN=true
    // (e.g. on Vercel for a demo deployment). The legacy dev-only flag is
    // still honoured in development.
    const allowDemo =
      isPracticeMode() && ((process.env.PUBLIC_ALLOW_DUMMY_LOGIN || import.meta.env.PUBLIC_ALLOW_DUMMY_LOGIN) === 'true' ||
      (import.meta.env.DEV &&
        (process.env.PUBLIC_ALLOW_DEMO_GOOGLE_AUTH || import.meta.env.PUBLIC_ALLOW_DEMO_GOOGLE_AUTH) === 'true'));

    let userPayload: AuthUser | null = null;

    if (body?.credential && clientId) {
      const client = new OAuth2Client(clientId);
      const ticket = await client.verifyIdToken({
        idToken: String(body.credential),
        audience: clientId,
      });
      const payload = ticket.getPayload();
      if (!payload || !payload.email || !payload.sub || payload.email_verified !== true) {
        return new Response(JSON.stringify({ error: 'Invalid or unverified Google ID token payload' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const student = approvedGoogleIdentity(payload);
      if (!student) {
        return new Response(JSON.stringify({ error: 'Sign in with a verified Google Workspace account from an allowed organization domain.' }), {
          status: 403, headers: { 'Content-Type': 'application/json' },
        });
      }

      const now = Date.now();
      userPayload = {
        purpose: 'session',
        mode: isPracticeMode() ? 'practice' : 'assessed',
        sub: payload.sub,
        email: payload.email,
        name: student.name,
        rollNo: student.rollNo,
        picture: payload.picture,
        provider: 'google',
        iat: now,
        exp: now + 24 * 60 * 60 * 1000,
      };
    } else if (body?.demoMode && !clientId && allowDemo) {
      const email = String(body.email || '').trim().toLowerCase();
      // Name is optional: derive a display name from the email prefix.
      const name =
        String(body.name || '').trim() ||
        email
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .trim()
          .replace(/\b\w/g, (c: string) => c.toUpperCase()) ||
        'Student';
      if (!email || !email.includes('@')) {
        return new Response(JSON.stringify({ error: 'A valid email address is required' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Roll number is asked for at login and printed on the PDF report.
      const rollNo = String(body.rollNo || '').trim();
      if (!rollNo) {
        return new Response(JSON.stringify({ error: 'Roll number is required' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const now = Date.now();
      const sub = 'demo-' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 16);
      userPayload = {
        purpose: 'session',
        mode: 'practice',
        sub,
        email,
        name,
        rollNo,
        provider: 'google-demo',
        iat: now,
        exp: now + 24 * 60 * 60 * 1000,
      };
    } else {
      return new Response(
        JSON.stringify({
          error: clientId
            ? 'Missing Google credential token'
            : 'Google OAuth Client ID is not configured on the server',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const sessionToken = signPayload(userPayload);
    return new Response(JSON.stringify({ user: userPayload, sessionToken }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Authentication failed';
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof ApiLimitError ? error.status : 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};

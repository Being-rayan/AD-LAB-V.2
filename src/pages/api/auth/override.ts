import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { signPayload, verifySignedPayload, type AuthUser } from '../../../lib/server-crypto';
import { readJsonLimited } from '../../../lib/api-guard';

export const prerender = false;

/**
 * Instructor override for FaceGuard. The PIN is server-only
 * (INSTRUCTOR_OVERRIDE_PIN — never PUBLIC_*, so it cannot leak into the
 * client bundle). On success we issue a short-lived signed bypass token
 * (scope: face-bypass) that FaceGuard stores locally; the PDF report notes
 * that an override was used (client-recorded evidence snapshot).
 *
 * Rate limiting is best-effort per server instance (in-memory): 5 failed
 * attempts per IP per 10 minutes.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_TRIES = 5;
const WINDOW_MS = 10 * 60 * 1000;

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const authorization = request.headers.get('authorization') || '';
  const user = verifySignedPayload<AuthUser>(authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '', 'session');
  if (!user) return new Response(JSON.stringify({ error: 'Student session required.' }), {
    status: 401, headers: { 'Content-Type': 'application/json' },
  });
  const expectedPin = process.env.INSTRUCTOR_OVERRIDE_PIN || import.meta.env.INSTRUCTOR_OVERRIDE_PIN;
  if (!expectedPin) {
    return new Response(
      JSON.stringify({ error: 'Instructor override is not configured on this deployment.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const ip = clientAddress || 'unknown';
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && now < entry.resetAt && entry.count >= MAX_TRIES) {
    return new Response(JSON.stringify({ error: 'Too many failed attempts. Please try again later.' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let pin = '';
  try {
    const body = await readJsonLimited(request, 1_000);
    pin = String(body?.pin || '');
  } catch {
    pin = '';
  }

  const ok = pin.length > 0 && crypto.timingSafeEqual(sha256(pin), sha256(String(expectedPin)));
  if (!ok) {
    const count = entry && now < entry.resetAt ? entry.count + 1 : 1;
    attempts.set(ip, { count, resetAt: now + WINDOW_MS });
    return new Response(JSON.stringify({ error: 'Incorrect instructor PIN.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  attempts.delete(ip);
  const exp = now + 2 * 60 * 60 * 1000;
  const overrideToken = signPayload({ purpose: 'face-override', sub: user.sub, iat: now, exp });
  return new Response(JSON.stringify({ overrideToken, exp }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

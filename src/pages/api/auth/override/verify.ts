import type { APIRoute } from 'astro';
import { readJsonLimited } from '../../../../lib/api-guard';
import { verifySignedPayload, type AuthUser, type OverridePayload } from '../../../../lib/server-crypto';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const authorization = request.headers.get('authorization') || '';
  const session = verifySignedPayload<AuthUser>(
    authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '',
    'session',
  );
  if (!session) return new Response(JSON.stringify({ valid: false, error: 'Student session required.' }), {
    status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
  try {
    const body = await readJsonLimited(request, 20_000);
    const override = verifySignedPayload<OverridePayload>(String(body?.overrideToken || ''), 'face-override');
    const valid = !!override && override.sub === session.sub &&
      override.exp - override.iat <= 2 * 60 * 60 * 1000;
    return new Response(JSON.stringify(valid ? { valid: true, exp: override!.exp } : {
      valid: false, error: 'This instructor override is invalid or expired.',
    }), {
      status: valid ? 200 : 403,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return new Response(JSON.stringify({ valid: false,
      error: error instanceof Error ? error.message : 'Override validation failed.' }), {
      status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};

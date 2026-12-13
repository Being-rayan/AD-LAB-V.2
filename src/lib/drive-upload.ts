/**
 * Instructor Google Drive submission archive — SERVER-ONLY.
 *
 * On final submission the generated PDF report is uploaded to the
 * instructor's Drive folder BEFORE it is returned to the student for
 * download, and the same folder is checked before grading/report
 * generation so a student whose report already exists cannot re-attempt
 * (even from another device/browser — this replaces the old
 * localStorage-only duplicate protection).
 *
 * Auth: a Google **service account** that the instructor shares (editor)
 * on exactly one folder. Credentials live only in server env vars
 * (GOOGLE_SERVICE_ACCOUNT_EMAIL / _PRIVATE_KEY / DRIVE_ROOT_FOLDER_ID) —
 * never `PUBLIC_*`, so they are never shipped to student browsers.
 * The service account can only access folders/files shared with it.
 *
 * If the env vars are not configured (local dev / demo), every function
 * reports 'unconfigured' and the app behaves exactly as before.
 *
 * Vercel load: one files.list + one multipart upload per student, only at
 * final submission — the PDF is already generated server-side.
 */
import crypto from 'node:crypto';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://www.googleapis.com/drive/v3';

interface DriveConfig {
  email: string;
  privateKeyPem: string;
  folderId: string;
}

function getDriveConfig(): DriveConfig | null {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  const folderId = process.env.DRIVE_ROOT_FOLDER_ID?.trim();
  if (!email || !rawKey || !folderId) return null;
  // Vercel env values often carry literal "\\n" sequences; normalize them.
  const privateKeyPem = rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;
  return { email, privateKeyPem, folderId };
}

export function isDriveConfigured(): boolean {
  return getDriveConfig() !== null;
}

/** Deterministic submission filename from the VERIFIED session identity. */
export function submissionFileName(user: { rollNo?: string; sub: string }): string {
  const base = (user.rollNo || user.sub || 'student').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '');
  return `${base || 'student'}.pdf`;
}

let cachedToken: { value: string; exp: number } | null = null;

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

async function getAccessToken(cfg: DriveConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp > now + 60) return cachedToken.value;

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: cfg.email,
    scope: DRIVE_SCOPE,
    aud: TOKEN_URL,
    exp: now + 3600,
    iat: now,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = signer.sign(cfg.privateKeyPem, 'base64url');
  const assertion = `${signingInput}.${signature}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`Drive service-account token exchange failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('Drive token response had no access_token');
  cachedToken = { value: data.access_token, exp: now + (data.expires_in ?? 3600) };
  return cachedToken.value;
}

export type SubmissionState = 'unconfigured' | 'exists' | 'absent';

/** Is this student's submission PDF already in the instructor's Drive? */
export async function checkSubmitted(user: { rollNo?: string; sub: string }): Promise<SubmissionState> {
  const cfg = getDriveConfig();
  if (!cfg) return 'unconfigured';
  const token = await getAccessToken(cfg);
  const name = submissionFileName(user).replace(/'/g, "\\'");
  const q = `name = '${name}' and '${cfg.folderId}' in parents and trashed = false`;
  const url = `${API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    throw new Error(`Drive duplicate check failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  const data = (await res.json()) as { files?: unknown[] };
  return Array.isArray(data.files) && data.files.length > 0 ? 'exists' : 'absent';
}

/**
 * Upload the submission PDF to the instructor's folder.
 * Returns false when Drive is unconfigured (caller proceeds as before);
 * throws on API failure so the caller can refuse the download rather
 * than lose the submission record.
 */
export async function uploadSubmission(
  user: { rollNo?: string; sub: string },
  pdf: Buffer
): Promise<boolean> {
  const cfg = getDriveConfig();
  if (!cfg) return false;
  const token = await getAccessToken(cfg);
  const boundary = `----labreport${crypto.randomBytes(12).toString('hex')}`;
  const metadata = JSON.stringify({ name: submissionFileName(user), parents: [cfg.folderId] });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
    ),
    pdf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await fetch(`${API_BASE}/files?uploadType=multipart&fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
      'Content-Length': String(body.length),
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`Drive upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
  return true;
}
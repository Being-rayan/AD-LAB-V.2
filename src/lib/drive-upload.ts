/**
 * Instructor Google Drive submission archive — SERVER-ONLY.
 *
 * On final submission the generated PDF report is uploaded to the
 * instructor's Drive folder BEFORE it is returned to the student for
 * download. A stable account/lab filename permits retrieval after a dropped
 * response, and a database reservation serializes concurrent submissions.
 *
 * Auth: a Google **service account** that the instructor shares (editor)
 * on exactly one folder. Credentials live only in server env vars
 * (GOOGLE_SERVICE_ACCOUNT_EMAIL / _PRIVATE_KEY / DRIVE_ROOT_FOLDER_ID) —
 * never `PUBLIC_*`, so they are never shipped to student browsers.
 * The service account can only access folders/files shared with it.
 *
 * Assessed mode requires these variables. Practice may run without an archive.
 *
 * Vercel load: one files.list + one multipart upload per student, only at
 * final submission — the PDF is already generated server-side.
 */
import crypto from 'node:crypto';

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://www.googleapis.com/drive/v3';
const UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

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
  return `lab-2-${crypto.createHash('sha256').update(user.sub).digest('hex')}.pdf`;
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
export interface ArchivedSubmission { id: string; sha256: string }

export interface ExpiredArchiveCandidate {
  id: string;
  name: string;
  createdTime: string;
  studentSub: string;
}

function retentionCutoff(days = Number(process.env.DRIVE_RETENTION_DAYS || 180)): Date {
  if (!Number.isInteger(days) || days < 30 || days > 3650) {
    throw new Error('DRIVE_RETENTION_DAYS must be a whole number from 30 through 3650.');
  }
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/** Find only this lab's archived PDFs older than the configured retention. */
export async function listExpiredArchiveSubmissions(
  days = Number(process.env.DRIVE_RETENTION_DAYS || 180),
): Promise<ExpiredArchiveCandidate[]> {
  const cfg = getDriveConfig();
  if (!cfg) throw new Error('Instructor Drive archive is not configured.');
  const cutoff = retentionCutoff(days);
  const token = await getAccessToken(cfg);
  const q = `'${cfg.folderId}' in parents and trashed = false`;
  const candidates: ExpiredArchiveCandidate[] = [];
  let pageToken = '';
  do {
    const url = new URL(`${API_BASE}/files`);
    url.searchParams.set('q', q);
    url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,createdTime,parents,appProperties)');
    url.searchParams.set('spaces', 'drive');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Drive retention scan failed (${response.status}).`);
    const data = await response.json() as {
      nextPageToken?: string;
      files?: Array<{ id?: string; name?: string; mimeType?: string; createdTime?: string; parents?: string[]; appProperties?: Record<string, string> }>;
    };
    for (const file of data.files || []) {
      const studentSub = file.appProperties?.studentSub;
      const created = Date.parse(file.createdTime || '');
      if (!file.id || file.mimeType !== 'application/pdf' || !studentSub || file.appProperties?.labId !== 'lab-2' ||
          file.name !== submissionFileName({ sub: studentSub }) ||
          !file.parents?.includes(cfg.folderId) || !Number.isFinite(created) || created >= cutoff.getTime()) continue;
      candidates.push({ id: file.id, name: file.name, createdTime: new Date(created).toISOString(), studentSub });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return candidates;
}

/** Move validated expired originals to Drive Trash; default caller mode is dry-run. */
export async function pruneExpiredArchiveSubmissions(
  options: { days?: number; apply?: boolean } = {},
): Promise<{ candidates: ExpiredArchiveCandidate[]; trashed: number }> {
  const days = options.days ?? Number(process.env.DRIVE_RETENTION_DAYS || 180);
  const cutoff = retentionCutoff(days);
  const cfg = getDriveConfig();
  if (!cfg) throw new Error('Instructor Drive archive is not configured.');
  const candidates = await listExpiredArchiveSubmissions(days);
  if (!options.apply) return { candidates, trashed: 0 };
  const token = await getAccessToken(cfg);
  let trashed = 0;
  for (const candidate of candidates) {
    const detailResponse = await fetch(`${API_BASE}/files/${encodeURIComponent(candidate.id)}?fields=id,name,mimeType,createdTime,parents,trashed,appProperties`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!detailResponse.ok) throw new Error(`Could not recheck archive ${candidate.id} (${detailResponse.status}).`);
    const detail = await detailResponse.json() as {
      id?: string; name?: string; mimeType?: string; createdTime?: string; parents?: string[]; trashed?: boolean; appProperties?: Record<string, string>;
    };
    const created = Date.parse(detail.createdTime || '');
    if (detail.id !== candidate.id || detail.name !== candidate.name || detail.mimeType !== 'application/pdf' || detail.trashed ||
        detail.appProperties?.labId !== 'lab-2' || detail.appProperties?.studentSub !== candidate.studentSub ||
        detail.name !== submissionFileName({ sub: candidate.studentSub }) ||
        !detail.parents?.includes(cfg.folderId) || !Number.isFinite(created) || created >= cutoff.getTime()) continue;
    const response = await fetch(`${API_BASE}/files/${encodeURIComponent(candidate.id)}?fields=id,trashed`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    if (!response.ok) throw new Error(`Could not move expired archive ${candidate.id} to Drive Trash (${response.status}).`);
    trashed += 1;
  }
  return { candidates, trashed };
}

export async function findArchivedSubmission(user: { sub: string }): Promise<ArchivedSubmission | null> {
  const cfg = getDriveConfig();
  if (!cfg) return null;
  const token = await getAccessToken(cfg);
  const name = submissionFileName(user).replace(/'/g, "\\'");
  const q = `name = '${name}' and '${cfg.folderId}' in parents and trashed = false`;
  const url = `${API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,appProperties)&spaces=drive&pageSize=2`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Drive archive lookup failed (${res.status})`);
  const data = (await res.json()) as { files?: Array<{ id?: string; appProperties?: Record<string, string> }> };
  const files = data.files || [];
  if (files.length > 1) throw new Error('Multiple archived reports exist for this student and lab. Instructor review is required.');
  const file = files[0];
  if (file && (file.appProperties?.labId !== 'lab-2' || file.appProperties?.studentSub !== user.sub)) {
    throw new Error('Archived report identity metadata does not match this student and lab.');
  }
  return file?.id ? { id: file.id, sha256: file.appProperties?.sha256 || '' } : null;
}

export async function downloadArchivedSubmission(file: ArchivedSubmission): Promise<Buffer> {
  const cfg = getDriveConfig();
  if (!cfg) throw new Error('Instructor archive is not configured.');
  const token = await getAccessToken(cfg);
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive archive download failed (${res.status})`);
  const pdf = Buffer.from(await res.arrayBuffer());
  if (!file.sha256 || crypto.createHash('sha256').update(pdf).digest('hex') !== file.sha256) {
    throw new Error('Archived report checksum does not match its stored original.');
  }
  return pdf;
}

/** Is this student's submission PDF already in the instructor's Drive? */
export async function checkSubmitted(user: { rollNo?: string; sub: string }): Promise<SubmissionState> {
  const cfg = getDriveConfig();
  if (!cfg) return 'unconfigured';
  return (await findArchivedSubmission(user)) ? 'exists' : 'absent';
}

/**
 * Upload the submission PDF to the instructor's folder.
 * Returns null when Drive is unconfigured in practice mode. Throws on API
 * failure so the caller can preserve the student's work for a retry.
 */
export async function uploadSubmission(
  user: { rollNo?: string; sub: string },
  pdf: Buffer
): Promise<ArchivedSubmission | null> {
  const cfg = getDriveConfig();
  if (!cfg) return null;
  const token = await getAccessToken(cfg);
  const boundary = `----labreport${crypto.randomBytes(12).toString('hex')}`;
  const sha256 = crypto.createHash('sha256').update(pdf).digest('hex');
  const metadata = JSON.stringify({ name: submissionFileName(user), parents: [cfg.folderId],
    appProperties: { labId: 'lab-2', studentSub: user.sub, sha256 } });
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
        `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`
    ),
    pdf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await fetch(`${UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,appProperties`, {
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
  const data = (await res.json()) as { id?: string };
  if (!data.id) throw new Error('Drive upload returned no file id.');
  return { id: data.id, sha256 };
}

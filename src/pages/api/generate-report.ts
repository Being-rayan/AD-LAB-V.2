import type { APIRoute } from 'astro';
import { generateNonEditableReportPdf } from '../../lib/pdf-report';
import { verifySignedPayload, type AuthUser, type SignedGradePayload } from '../../lib/server-crypto';
import { downloadArchivedSubmission, findArchivedSubmission, isDriveConfigured, uploadSubmission } from '../../lib/drive-upload';
import { acquireWork, ApiLimitError, readJsonLimited } from '../../lib/api-guard';
import { claimSubmission, finalizeSubmission, getAssessmentLedger, officialRecordsConfigured, OfficialRecordsUnavailable, releaseSubmission } from '../../lib/official-records';
import { sourceFingerprint, scoringFingerprint } from '../../lib/submission-fingerprint';
import { CURRICULUM_LESSONS } from '../../lib/curriculum';

export const prerender = false;

function signedIn(request: Request): AuthUser | null {
  const header = request.headers.get('authorization') || '';
  return verifySignedPayload<AuthUser>(header.startsWith('Bearer ') ? header.slice(7).trim() : '', 'session');
}

function pdfResponse(pdf: Buffer, archived: boolean, sha256?: string): Response {
  return new Response(new Uint8Array(pdf), { status: 200, headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="calculator-project-report.pdf"',
    'Cache-Control': 'no-store',
    'X-Report-Archived': String(archived),
    ...(sha256 ? { 'X-Archive-SHA256': sha256 } : {}),
  } });
}

export const GET: APIRoute = async ({ request }) => {
  const user = signedIn(request);
  if (!user) return new Response('Student session required.', { status: 401 });
  if (!isDriveConfigured()) return new Response('Instructor archive is not configured.', { status: 503 });
  try {
    const archived = await findArchivedSubmission(user);
    if (!archived) return new Response('No archived report exists yet.', { status: 404 });
    return pdfResponse(await downloadArchivedSubmission(archived), true, archived.sha256);
  } catch (error) {
    return new Response(error instanceof Error ? error.message : 'Archive unavailable.', { status: 502 });
  }
};

export const HEAD: APIRoute = async ({ request }) => {
  const user = signedIn(request);
  if (!user) return new Response(null, { status: 401 });
  if (!isDriveConfigured()) return new Response(null, { status: 503 });
  try {
    const archived = await findArchivedSubmission(user);
    return new Response(null, { status: archived ? 200 : 404, headers: archived ? {
      'X-Archive-SHA256': archived.sha256, 'Cache-Control': 'no-store',
    } : { 'Cache-Control': 'no-store' } });
  } catch { return new Response(null, { status: 502 }); }
};

export const POST: APIRoute = async ({ request }) => {
  let release = () => {};
  let reservation: { user: AuthUser; id: string } | null = null;
  try {
    const user = signedIn(request);

    if (!user) {
      return new Response(JSON.stringify({ error: 'Google authentication required.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    release = acquireWork('report', user.sub);
    if (user.mode === 'assessed' && !isDriveConfigured())
      throw new OfficialRecordsUnavailable('Instructor Drive archive is required for assessed submissions.');
    if (isDriveConfigured() && !officialRecordsConfigured())
      throw new OfficialRecordsUnavailable('Submission reservation database is required when Drive archiving is enabled.');

    const existing = isDriveConfigured() ? await findArchivedSubmission(user) : null;
    if (existing) return pdfResponse(await downloadArchivedSubmission(existing), true, existing.sha256);

    const body = await readJsonLimited(request, 6_000_000);
    const gradeToken = String(body?.gradeToken || '');
    const grade = verifySignedPayload<SignedGradePayload>(gradeToken, 'grade');

    if (!grade || grade.sub !== user.sub || grade.mode !== user.mode || grade.email !== user.email) {
      return new Response(
        JSON.stringify({ error: 'Valid Playwright grade token for the signed-in user is required.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!((grade.score === 5 && grade.maxScore === 5) ||
          (grade.score === 0 && grade.maxScore === 5 && grade.skipped?.includes('calculator-js')))) {
      return new Response(JSON.stringify({ error: 'A 5/5 project grade or recorded project skip is required.' }), {
        status: 403, headers: { 'Content-Type': 'application/json' },
      });
    }

    const allowedTitles = new Set(CURRICULUM_LESSONS.map((lesson) => lesson.title));
    const completedLessons = Array.isArray(body?.completedLessons)
      ? body.completedLessons.slice(0, 19).filter((title: unknown): title is string => typeof title === 'string' && allowedTitles.has(title))
      : [];

    // Source snapshot printed in the PDF appendix (file structure + code).
    // Sanitized: only {path, content} string pairs, capped count/size.
    const files: { path: string; content: string }[] = [];
    if (Array.isArray(body?.files)) {
      for (const f of body.files.slice(0, 20)) {
        const path = String((f as { path?: unknown })?.path || '').slice(0, 200);
        const content = String((f as { content?: unknown })?.content || '').slice(0, 100_000);
        if (path) files.push({ path, content });
      }
    }
    if (files.reduce((sum, file) => sum + file.content.length, 0) > 300_000) {
      throw new ApiLimitError('Report source is too large.', 413);
    }
    const byPath = new Map(files.map((file) => [file.path.replace(/^\/+/, ''), file.content]));
    if (files.length !== 3 || byPath.size !== 3 ||
        !['index.html', 'style.css', 'main.js'].every((path) => byPath.has(path)) ||
        sourceFingerprint({ html: byPath.get('index.html')!, css: byPath.get('style.css')!, js: byPath.get('main.js')! }) !== grade.sourceHash) {
      return new Response(JSON.stringify({ error: 'Report source does not match the graded files.' }), {
        status: 409, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (officialRecordsConfigured()) {
      const ledger = await getAssessmentLedger(user);
      if (scoringFingerprint({ attempts: ledger.attempts, skipped: ledger.skipped,
        penalty: grade.penalty || 0, skipPenalty: grade.skipPenalty || 0 }) !== grade.scoringHash) {
        return new Response(JSON.stringify({ error: 'Assessment state changed since grading. Grade again before submission.' }), {
          status: 409, headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    const requestId = typeof body?.requestId === 'string' ? body.requestId : '';
    if (isDriveConfigured()) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
        throw new ApiLimitError('A valid submission request id is required.', 400);
      const claim = await claimSubmission(user, requestId);
      if (claim !== 'claimed') {
        const found = await findArchivedSubmission(user);
        if (found) return pdfResponse(await downloadArchivedSubmission(found), true, found.sha256);
        return new Response(JSON.stringify({ error: claim === 'busy' ? 'Submission is processing. Retry shortly.' : 'Archived submission needs instructor review.' }), {
          status: 409, headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
        });
      }
      reservation = { user, id: requestId };
      const found = await findArchivedSubmission(user);
      if (found) return pdfResponse(await downloadArchivedSubmission(found), true, found.sha256);
    }

    // FaceGuard evidence (client-captured, capped): enrollment face image +
    // snapshots. Sanitized: JPEG data URLs only, size/count capped so the
    // request stays tiny (one upload at submission; monitoring is local).
    const isJpegDataUrl = (v: unknown): v is string =>
      typeof v === 'string' &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) &&
      v.length <= 400_000;
    const faceImage = isJpegDataUrl(body?.faceImage) ? body.faceImage : null;
    const validKinds = new Set(['enroll', 'violation', 'final', 'override']);
    const evidenceSnapshots: { at: string; kind: string; reason?: string; image: string | null }[] = [];
    if (Array.isArray(body?.evidenceSnapshots)) {
      for (const s of body.evidenceSnapshots.slice(0, 8)) {
        const rec = s as { at?: unknown; kind?: unknown; reason?: unknown; image?: unknown };
        const kind = String(rec?.kind || 'violation');
        evidenceSnapshots.push({
          at: String(rec?.at || '').slice(0, 40),
          kind: validKinds.has(kind) ? kind : 'violation',
          reason: rec?.reason ? String(rec.reason).slice(0, 200) : undefined,
          image: isJpegDataUrl(rec?.image) ? rec.image : null,
        });
      }
    }

    // Integrity ("possible cheat") events (client-recorded, capped):
    // sanitized to known types with bounded strings; rendered in red at
    // the end of the PDF for instructor review.
    // Only genuinely suspicious types are accepted (different person, phone,
    // camera change, remote-access indicators). Routine re-verification
    // results are never logged client-side; anything else from older
    // clients is filtered out here.
    const validCheatTypes = new Set([
      'face-mismatch', 'phone-detected', 'camera-change', 'connectivity-flag', 'screenshot-attempt',
    ]);
    const cheatEvents: { at: string; type: string; detail: string }[] = [];
    if (Array.isArray(body?.cheatEvents)) {
      for (const ev of body.cheatEvents.slice(0, 300)) {
        const rec = ev as { at?: unknown; type?: unknown; detail?: unknown };
        const type = String(rec?.type || '');
        if (!validCheatTypes.has(type)) continue;
        cheatEvents.push({
          at: String(rec?.at || '').slice(0, 40),
          type,
          detail: String(rec?.detail || '').slice(0, 240),
        });
      }
    }

    const pdfBuffer = await generateNonEditableReportPdf({
      user,
      grade,
      completedLessons,
      files,
      faceImage,
      evidenceSnapshots,
      cheatEvents,
    });

    // Archive to the instructor's Drive BEFORE the student downloads.
    // Unconfigured Drive (dev/demo) skips silently; a configured-but-failed
    // upload refuses the download so the submission is never lost.
    if (isDriveConfigured()) {
      try {
        const uploaded = await uploadSubmission(user, pdfBuffer);
        if (!uploaded) throw new Error('Drive archive is not configured.');
        await finalizeSubmission(user, requestId, uploaded.id, uploaded.sha256);
        reservation = null;
        return pdfResponse(pdfBuffer, true, uploaded.sha256);
      } catch (uploadError) {
        const uploadMessage = uploadError instanceof Error ? uploadError.message : 'Drive upload failed';
        return new Response(JSON.stringify({ error: `Submission upload failed (${uploadMessage}). Please try downloading again.` }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    return pdfResponse(pdfBuffer, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PDF generation failed';
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof ApiLimitError ? error.status : error instanceof OfficialRecordsUnavailable ? 503 : 500,
      headers: { 'Content-Type': 'application/json' },
    });
  } finally {
    if (reservation) await releaseSubmission(reservation.user, reservation.id).catch(() => {});
    release();
  }
};

import type { APIRoute } from 'astro';
import { generateNonEditableReportPdf } from '../../lib/pdf-report';
import { verifySignedPayload, type AuthUser, type SignedGradePayload } from '../../lib/server-crypto';
import { checkSubmitted, uploadSubmission } from '../../lib/drive-upload';
import { acquireWork, ApiLimitError, readJsonLimited } from '../../lib/api-guard';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  let release = () => {};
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
    release = acquireWork('report', user.sub);

    const body = await readJsonLimited(request, 6_000_000);
    const gradeToken = String(body?.gradeToken || '');
    const grade = verifySignedPayload<SignedGradePayload>(gradeToken, 'grade');

    // Duplicate-submission guard: a report already in the instructor's
    // Drive means this student has submitted — refuse regeneration.
    const submissionState = await checkSubmitted(user);
    if (submissionState === 'exists') {
      return new Response(
        JSON.stringify({ error: 'You have already submitted this lab — your report already exists with the instructor.' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!grade || grade.sub !== user.sub || grade.mode !== user.mode || grade.email !== user.email) {
      return new Response(
        JSON.stringify({ error: 'Valid Playwright grade token for the signed-in user is required.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const completedLessons = Array.isArray(body?.completedLessons)
      ? body.completedLessons.slice(0, 19).map((x: unknown) => String(x).slice(0, 120))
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
    if (submissionState === 'absent') {
      try {
        await uploadSubmission(user, pdfBuffer);
      } catch (uploadError) {
        const uploadMessage = uploadError instanceof Error ? uploadError.message : 'Drive upload failed';
        return new Response(JSON.stringify({ error: `Submission upload failed (${uploadMessage}). Please try downloading again.` }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="calculator-project-report.pdf"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PDF generation failed';
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof ApiLimitError ? error.status : 500,
      headers: { 'Content-Type': 'application/json' },
    });
  } finally {
    release();
  }
};

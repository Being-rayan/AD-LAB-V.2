import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import * as pdfkitModule from 'pdfkit';
// @ts-expect-error - pdfkit ships no types for its standard-fonts subpath.
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import { launchChromium } from './chromium-launch';
import { ApiLimitError } from './api-guard';
import { computeVerificationHash, type AuthUser, type SignedGradePayload } from './server-crypto';

// pdfkit is bundled into the Vercel function, so its package-directory font
// loading fails at runtime; register the bundled standard font up front.
(pdfkitModule as any).registerStdFonts?.(Helvetica);
import { LAB_REPORT_TITLE, PROJECT_LESSON_ID, SCORING } from './lab-config';
import { retainFaceEvidence } from './evidence-retention';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


/** Display-format an ISO timestamp in Indian Standard Time (stored values stay ISO/UTC; only rendering changes). */
function fmtIST(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }) + ' IST'
  );
}

export interface ReportSourceFile {
  path: string;
  content: string;
}

export interface ReportEvidenceSnapshot {
  at: string;
  kind: string;
  reason?: string;
  image: string | null;
}

export interface ReportCheatEvent {
  at: string;
  type: string;
  detail: string;
}

const JPEG_DATA_URL_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

/** Hard-wrap long lines so code fits the fixed-width PDF page. */
function wrapCodeLines(content: string, maxChars = 95): string[] {
  const out: string[] = [];
  for (const raw of content.replace(/\t/g, '  ').split('\n')) {
    if (raw.length <= maxChars) {
      out.push(raw);
    } else {
      for (let i = 0; i < raw.length; i += maxChars) out.push(raw.slice(i, i + maxChars));
    }
  }
  return out.length ? out : [''];
}

export async function generateNonEditableReportPdf(params: {
  user: AuthUser;
  grade: SignedGradePayload;
  completedLessons: string[];
  /** Submitted source snapshot printed as a PDF appendix (structure + code). */
  files?: ReportSourceFile[];
  /** FaceGuard enrollment snapshot (JPEG data URL), printed on page 1. */
  faceImage?: string | null;
  /** FaceGuard evidence snapshots (enroll/violation/final/override), appendix. */
  evidenceSnapshots?: ReportEvidenceSnapshot[];
  /** Face signals and uncertain observations; never used as mark deductions. */
  cheatEvents?: ReportCheatEvent[];
}): Promise<Buffer> {
  const { user, grade, completedLessons, files = [], cheatEvents = [] } = params;
  const evidenceSnapshots = retainFaceEvidence(params.evidenceSnapshots);
  const issuedAt = new Date().toISOString();
  const penalty = grade.penalty ?? 0;
  const skipPenalty = grade.skipPenalty ?? 0;
  const skipped = grade.skipped ?? [];
  const totalPenalty = grade.totalPenalty ?? penalty + skipPenalty;
  const finalScore = grade.finalScore ?? grade.score;
  const attempts = grade.attempts ?? {};
  const faceImage =
    params.faceImage && JPEG_DATA_URL_RE.test(params.faceImage) && params.faceImage.length <= 400_000
      ? params.faceImage
      : null;
  const violationCount = evidenceSnapshots.filter((s) => s.kind === 'violation').length;
  const overrideUsed = evidenceSnapshots.some((s) => s.kind === 'override');
  const faceImageHash = faceImage
    ? crypto.createHash('sha256').update(faceImage).digest('hex').slice(0, 16)
    : '';
  const verificationHash = computeVerificationHash({
    sub: user.sub,
    email: user.email,
    rollNo: user.rollNo || '',
    score: grade.score,
    sourceHash: grade.sourceHash,
    scoringHash: grade.scoringHash,
    penalty,
    skipPenalty,
    skippedCount: skipped.length,
    finalScore,
    faceImageHash,
    violationCount,
    gradedAt: grade.gradedAt,
    issuedAt,
  });

  const watermarkText = `GOOGLE AUTH: ${user.email} • ROLL: ${user.rollNo || '-'} • ID: ${user.sub} • FINAL GRADE: ${finalScore}/${grade.maxScore}`;

  const criteriaRows = grade.criteria
    .map(
      (c) => `
      <tr>
        <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-weight: 600; color: #0f172a;">
          ${escapeHtml(c.name)}
        </td>
        <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; text-align: center;">
          <span style="display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; ${
            c.passed
              ? 'background: #dcfce7; color: #166534;'
              : 'background: #fee2e2; color: #991b1b;'
          }">
            ${c.passed ? 'PASS' : 'FAIL'} (${c.points}/${c.maxPoints})
          </span>
        </td>
        <td style="padding: 10px 12px; border-bottom: 1px solid #e2e8f0; font-size: 12px; color: #475569;">
          ${escapeHtml(c.details)}
        </td>
      </tr>
    `
    )
    .join('');

  const lessonBadges =
    completedLessons.length > 0
      ? completedLessons
          .map(
            (l) =>
              `<span style="display:inline-block; margin:3px 6px 3px 0; padding:4px 9px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe; border-radius:6px; font-size:11px; font-weight:600;">✓ ${escapeHtml(
                l
              )}</span>`
          )
          .join('')
      : '<span style="color:#64748b; font-size:12px;">No prerequisite lesson metadata supplied.</span>';

  // Generate diagonal watermark tiles in SVG so they are baked into the rasterized image
  const watermarkSvg = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" width="520" height="260">
      <g transform="rotate(-28 260 130)">
        <text x="20" y="130" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="rgba(15, 23, 42, 0.085)" letter-spacing="1">
          ${escapeHtml(watermarkText)}
        </text>
      </g>
    </svg>
  `);

  const reportHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 794px;
      min-height: 1123px;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #ffffff;
      color: #0f172a;
      position: relative;
    }
    .page {
      position: relative;
      width: 794px;
      min-height: 1123px;
      padding: 44px 48px;
      overflow: hidden;
    }
    .watermark-layer {
      position: absolute;
      inset: 0;
      z-index: 50;
      pointer-events: none;
      background-image: url("data:image/svg+xml,${watermarkSvg}");
      background-repeat: repeat;
    }
    .content {
      position: relative;
      z-index: 10;
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="watermark-layer"></div>
    <div class="content">
      <div style="display:flex; justify-content:space-between; align-items:flex-start; border-bottom: 3px solid #1e293b; padding-bottom: 20px; margin-bottom: 24px;">
        <div>
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #2563eb; font-weight: 700; margin-bottom: 6px;">
            TutorialKit JavaScript &amp; Web Development Lab
          </div>
          <h1 style="margin: 0; font-size: 26px; font-weight: 800; color: #0f172a;">
            ${escapeHtml(LAB_REPORT_TITLE)}
          </h1>
          <p style="margin: 6px 0 0; font-size: 13px; color: #475569;">
            Verified Automated Evaluation via Playwright &amp; Google Authentication
          </p>
        </div>
        <div style="text-align: center; background: #0f172a; color: #ffffff; padding: 14px 22px; border-radius: 12px; min-width: 136px;">
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #94a3b8; font-weight: 600;">
            Final Grade
          </div>
          <div style="font-size: 34px; font-weight: 800; line-height: 1.15; margin-top: 2px; color: ${
            finalScore >= 4 ? '#4ade80' : finalScore >= 3 ? '#facc15' : '#f87171'
          };">
            ${finalScore} / ${grade.maxScore}
          </div>
          <div style="font-size: 10px; color: #cbd5e1; margin-top: 2px;">Playwright Verified${totalPenalty > 0 ? ` · Raw ${grade.score} − ${totalPenalty.toFixed(1)} penalty` : ''}</div>
        </div>
      </div>

      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px 20px; margin-bottom: 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Student Name</div>
          <div style="font-size: 15px; font-weight: 700; color: #0f172a; margin-top: 2px;">${escapeHtml(user.name)}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Google Account Email</div>
          <div style="font-size: 15px; font-weight: 700; color: #0f172a; margin-top: 2px;">${escapeHtml(user.email)}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Google Subject ID</div>
          <div style="font-size: 12px; font-family: monospace; color: #334155; margin-top: 2px;">${escapeHtml(user.sub)}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Roll Number</div>
          <div style="font-size: 15px; font-weight: 700; color: #0f172a; margin-top: 2px;">${escapeHtml(user.rollNo || '-')}</div>
        </div>
        ${faceImage ? `<div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Face ID (Enrollment Snapshot)</div>
          <div style="position: relative; width: 120px; height: 90px; margin-top: 4px;">
            <img src="${faceImage}" style="width: 120px; height: 90px; object-fit: cover; border-radius: 8px; border: 1px solid #e2e8f0; display: block;" />
            <div style="position: absolute; left: 0; right: 0; bottom: 0; background: #ffffff; color: #0f172a; text-align: center; padding: 2px 1px; border-radius: 0 0 8px 8px; border-top: 1px solid #e2e8f0;">
              <div style="font-size: 7px; font-weight: 700; line-height: 1.15;">${escapeHtml(user.name)}</div>
              <div style="font-size: 6px; line-height: 1.15;">Final: ${finalScore}/${grade.maxScore} · ${verificationHash}</div>
            </div>
          </div>
        </div>` : ''}
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Graded Timestamp (IST)</div>
          <div style="font-size: 12px; font-family: monospace; color: #334155; margin-top: 2px;">${escapeHtml(fmtIST(grade.gradedAt))}</div>
        </div>
        <div>
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700;">Report Issued (IST)</div>
          <div style="font-size: 12px; font-family: monospace; color: #334155; margin-top: 2px;">${escapeHtml(fmtIST(issuedAt))}</div>
        </div>
      </div>

      ${(() => {
        const rows = Object.entries(attempts)
          .filter(([, n]) => n > 0)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, n]) => {
            const excess = Math.max(0, n - (id === PROJECT_LESSON_ID ? SCORING.projectFreeAttempts : SCORING.lessonFreeAttempts));
            return `<tr>
              <td style="padding: 7px 12px; border-bottom: 1px solid #e2e8f0; font-family: monospace; font-size: 12px; color: #0f172a;">${escapeHtml(id)}</td>
              <td style="padding: 7px 12px; border-bottom: 1px solid #e2e8f0; text-align: center; font-size: 12px;">${n}</td>
              <td style="padding: 7px 12px; border-bottom: 1px solid #e2e8f0; text-align: center; font-size: 12px;">${excess}</td>
              <td style="padding: 7px 12px; border-bottom: 1px solid #e2e8f0; text-align: center; font-size: 12px; font-weight: 700; color: ${excess > 0 ? '#b45309' : '#166534'};">${excess > 0 ? '−' + ((excess * SCORING.penaltyPerExtraAttemptTenths) / 10).toFixed(1) : '0.0'}</td>
            </tr>`;
          })
          .join('');
        if (!rows && skipPenalty === 0) return '';
        return `
      <h2 style="font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 10px;">
        Attempts & Penalty Breakdown (${SCORING.lessonFreeAttempts} free attempts per lesson exercise, ${SCORING.projectFreeAttempts} for the project, −${(SCORING.penaltyPerExtraAttemptTenths / 10).toFixed(1)} per extra attempt; lesson skip −${(SCORING.lessonSkipPenaltyTenths / 10).toFixed(1)} each; project skip −${(SCORING.projectSkipPenaltyTenths / 10).toFixed(1)})
      </h2>
      <table style="width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; margin-bottom: 10px;">
        <thead>
          <tr style="background: #f1f5f9;">
            <th style="text-align: left; padding: 8px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1;">Exercise (lessonId)</th>
            <th style="text-align: center; padding: 8px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1; width: 110px;">Attempts</th>
            <th style="text-align: center; padding: 8px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1; width: 110px;">Excess</th>
            <th style="text-align: center; padding: 8px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1; width: 110px;">Penalty</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="font-size: 12px; color: #334155; margin-bottom: 24px;">
        Project score: <strong>${grade.score} / ${grade.maxScore}</strong> &nbsp;·&nbsp;
        Attempts penalty: <strong style="color: ${penalty > 0 ? '#b45309' : '#166534'};">−${penalty.toFixed(1)}</strong> &nbsp;·&nbsp;
        Skip penalty: <strong style="color: ${skipPenalty > 0 ? '#b45309' : '#166534'};">−${skipPenalty.toFixed(1)}</strong> &nbsp;·&nbsp;
        <strong>Final score: ${finalScore} / ${grade.maxScore}</strong>
        ${skipped.length > 0 ? `<div style="margin-top: 6px; color: #92400e;">Skipped: ${skipped.filter((id) => id !== 'calculator-js').length > 0 ? `lesson exercises (${skipped.filter((id) => id !== 'calculator-js').length} × −${(SCORING.lessonSkipPenaltyTenths / 10).toFixed(1)}): ${skipped.filter((id) => id !== 'calculator-js').map((id) => `<span style="font-family: monospace;">${escapeHtml(id)}</span>`).join(', ')}` : ''}${skipped.includes('calculator-js') ? `${skipped.filter((id) => id !== 'calculator-js').length > 0 ? ' · ' : ''}final project skipped (−${(SCORING.projectSkipPenaltyTenths / 10).toFixed(1)})` : ''}</div>` : ''}
        ${violationCount > 0 || overrideUsed ? `<div style="margin-top: 6px; color: #475569;">FaceGuard: ${violationCount} violation incident(s) logged${overrideUsed ? ' · Instructor override used' : ''} — see evidence appendix.</div>` : ''}
      </div>`;
      })()}

      <h2 style="font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 10px;">
        Playwright Automated Evaluation Breakdown (Out of 5)
      </h2>
      <table style="width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; margin-bottom: 24px;">
        <thead>
          <tr style="background: #f1f5f9;">
            <th style="text-align: left; padding: 10px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1;">Criterion</th>
            <th style="text-align: center; padding: 10px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1; width: 115px;">Result</th>
            <th style="text-align: left; padding: 10px 12px; font-size: 12px; color: #334155; border-bottom: 1px solid #cbd5e1;">Observation</th>
          </tr>
        </thead>
        <tbody>
          ${criteriaRows}
        </tbody>
      </table>

      <h2 style="font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 10px;">
        On-device lesson navigation (self-reported, ${completedLessons.length})
      </h2>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 26px;">
        ${lessonBadges}
      </div>

      <div style="margin-top: 32px; border-top: 2px dashed #cbd5e1; padding-top: 16px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <div style="font-size: 11px; font-weight: 700; color: #0f172a;">NON-EDITABLE TAMPER-EVIDENT DOCUMENT</div>
          <div style="font-size: 11px; color: #475569; margin-top: 3px;">
            Watermarked with Google Auth identity and rasterized with PDF modification lock.
          </div>
          <div style="font-size: 11px; font-family: monospace; color: #1e293b; margin-top: 5px;">
            Verification Hash: ${verificationHash}
          </div>
        </div>
        <div style="text-align: right; font-size: 11px; color: #64748b;">
          Issued: ${escapeHtml(fmtIST(issuedAt))}
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

  // ---- Appendix pages: file structure + submitted source code ----
  const appendixPagesHtml: string[] = [];
  if (files.length > 0) {
    const structureRows = files
      .map((f) => {
        const lines = f.content.split('\n').length;
        const bytes = Buffer.byteLength(f.content, 'utf8');
        return `<div style="display:flex; justify-content:space-between; padding:8px 12px; border-bottom:1px solid #e2e8f0; font-family: monospace; font-size: 13px;">
          <span style="color:#0f172a;">${escapeHtml(f.path)}</span>
          <span style="color:#64748b;">${lines} lines · ${bytes} bytes</span>
        </div>`;
      })
      .join('');
    const appendixShell = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 794px; height: 1123px; font-family: 'Inter', -apple-system, 'Segoe UI', Roboto, sans-serif; background: #ffffff; color: #0f172a; }
  .page { position: relative; width: 794px; height: 1123px; padding: 44px 48px; overflow: hidden; }
  .watermark-layer { position: absolute; inset: 0; z-index: 50; pointer-events: none; background-image: url("data:image/svg+xml,${watermarkSvg}"); background-repeat: repeat; }
  .content { position: relative; z-index: 10; }
  .row { display: flex; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 16px; }
  .ln { width: 46px; flex: none; text-align: right; padding-right: 12px; color: #94a3b8; user-select: none; }
  .lc { white-space: pre; color: #1e293b; }
</style></head><body><div class="page"><div class="watermark-layer"></div><div class="content">
  <div style="border-bottom: 3px solid #1e293b; padding-bottom: 14px; margin-bottom: 18px;">
    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #2563eb; font-weight: 700;">Appendix — Submitted Source Code</div>
    <h1 style="margin: 4px 0 0; font-size: 20px; font-weight: 800;">${escapeHtml(title)}</h1>
    <div style="font-size: 12px; color: #475569; margin-top: 4px;">${escapeHtml(user.name)} · Roll No: ${escapeHtml(user.rollNo || '-')} · ${escapeHtml(user.email)}</div>
  </div>
  ${body}
</div></div></body></html>`;

    appendixPagesHtml.push(
      appendixShell(
        'File Structure',
        `<div style="border:1px solid #e2e8f0; border-radius: 8px; overflow: hidden;">${structureRows}</div>
         <p style="font-size: 12px; color: #475569; margin-top: 14px;">Source files submitted at grading time, printed verbatim on the following pages.</p>`
      )
    );

    const LINES_PER_PAGE = 50;
    for (const file of files) {
      const lines = wrapCodeLines(file.content);
      for (let start = 0; start < lines.length; start += LINES_PER_PAGE) {
        const chunk = lines.slice(start, start + LINES_PER_PAGE);
        const pageNo = Math.floor(start / LINES_PER_PAGE) + 1;
        const pageCount = Math.ceil(lines.length / LINES_PER_PAGE);
        const rows = chunk
          .map(
            (line, i) =>
              `<div class="row"><span class="ln">${start + i + 1}</span><span class="lc">${escapeHtml(line) || ' '}</span></div>`
          )
          .join('');
        appendixPagesHtml.push(
          appendixShell(
            `${file.path} (page ${pageNo}/${pageCount})`,
            `<div style="border:1px solid #e2e8f0; border-radius: 8px; padding: 12px 0; overflow: hidden;">${rows}</div>`
          )
        );
      }
    }
  }

  // ---- Appendix pages: FaceGuard evidence snapshots ----
  const evidencePagesHtml: string[] = [];
  const snapsWithImages = evidenceSnapshots.filter(
    (s) => s.image && JPEG_DATA_URL_RE.test(s.image) && s.image.length <= 400_000
  );
  if (evidenceSnapshots.length > 0) {
    const evidenceShell = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 794px; height: 1123px; font-family: 'Inter', -apple-system, 'Segoe UI', Roboto, sans-serif; background: #ffffff; color: #0f172a; }
  .page { position: relative; width: 794px; height: 1123px; padding: 44px 48px; overflow: hidden; }
  .watermark-layer { position: absolute; inset: 0; z-index: 50; pointer-events: none; background-image: url("data:image/svg+xml,${watermarkSvg}"); background-repeat: repeat; }
  .content { position: relative; z-index: 10; }
</style></head><body><div class="page"><div class="watermark-layer"></div><div class="content">
  <div style="border-bottom: 3px solid #1e293b; padding-bottom: 14px; margin-bottom: 18px;">
    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #2563eb; font-weight: 700;">Appendix — FaceGuard Evidence (client-captured)</div>
    <h1 style="margin: 4px 0 0; font-size: 20px; font-weight: 800;">${escapeHtml(title)}</h1>
    <div style="font-size: 12px; color: #475569; margin-top: 4px;">${escapeHtml(user.name)} · Roll No: ${escapeHtml(user.rollNo || '-')} · ${escapeHtml(user.email)}</div>
  </div>
  ${body}
</div></div></body></html>`;

    const PER_PAGE = 2;
    if (snapsWithImages.length === 0) {
      evidencePagesHtml.push(
        evidenceShell(
          'FaceGuard Summary',
          `<p style="font-size: 13px; color: #334155;">Violation incidents logged: <strong>${violationCount}</strong></p>
           <p style="font-size: 13px; color: #334155;">Instructor override used: <strong>${overrideUsed ? 'Yes' : 'No'}</strong></p>
           <p style="font-size: 12px; color: #64748b;">No snapshot images were captured (camera unavailable or override without camera). Counts are client-recorded.</p>`
        )
      );
    }
    for (let start = 0; start < snapsWithImages.length; start += PER_PAGE) {
      const chunk = snapsWithImages.slice(start, start + PER_PAGE);
      const pageNo = Math.floor(start / PER_PAGE) + 1;
      const pageCount = Math.ceil(snapsWithImages.length / PER_PAGE);
      const cards = chunk
        .map(
          (s) => `<div style="border:1px solid #e2e8f0; border-radius: 10px; padding: 14px; margin-bottom: 18px;">
            <img src="${s.image}" style="width: 100%; height: 300px; object-fit: cover; border-radius: 8px; border: 1px solid #e2e8f0;" />
            <div style="font-size: 12px; color: #334155; margin-top: 10px;">
              <strong>${escapeHtml(s.kind.toUpperCase())}</strong> · ${escapeHtml(fmtIST(s.at))}${s.reason ? `<br />${escapeHtml(s.reason)}` : ''}
            </div>
          </div>`
        )
        .join('');
      const summary =
        start === 0
          ? `<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 16px; margin-bottom:16px; font-size:12px; color:#334155;">
               Violation incidents logged: <strong>${violationCount}</strong> · Instructor override used: <strong>${overrideUsed ? 'Yes' : 'No'}</strong> · Snapshots attached: <strong>${snapsWithImages.length}</strong>
             </div>`
          : '';
      evidencePagesHtml.push(
        evidenceShell(`Snapshot Evidence (page ${pageNo}/${pageCount})`, summary + cards)
      );
    }
  }

  // ---- Final section: instructor review signals and uncertain observations ----
  // Always rendered (even when empty) as the last pages of the report.
  const integrityPagesHtml: string[] = [];
  {
    const integrityShell = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 794px; height: 1123px; font-family: 'Inter', -apple-system, 'Segoe UI', Roboto, sans-serif; background: #ffffff; color: #0f172a; }
  .page { position: relative; width: 794px; height: 1123px; padding: 44px 48px; overflow: hidden; }
  .watermark-layer { position: absolute; inset: 0; z-index: 50; pointer-events: none; background-image: url("data:image/svg+xml,${watermarkSvg}"); background-repeat: repeat; }
  .content { position: relative; z-index: 10; }
</style></head><body><div class="page"><div class="watermark-layer"></div><div class="content">
  <div style="border-bottom: 3px solid #475569; padding-bottom: 14px; margin-bottom: 18px;">
    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #475569; font-weight: 700;">FaceGuard signals and uncertain observations</div>
    <h1 style="margin: 4px 0 0; font-size: 20px; font-weight: 800; color: #1e293b;">${escapeHtml(title)}</h1>
    <div style="font-size: 12px; color: #475569; margin-top: 4px;">${escapeHtml(user.name)} · Roll No: ${escapeHtml(user.rollNo || '-')} · ${escapeHtml(user.email)}</div>
  </div>
  ${body}
</div></div></body></html>`;

    // Only genuinely suspicious events reach this section (enforced
    // client- and server-side): different person, phone, camera change. Routine re-verifications are not logged.
    const LABELS: Record<string, string> = {
      'face-mismatch': 'Face mismatch (different person)',
      'phone-detected': 'Cell phone detected',
      'camera-change': 'Camera changed',
      'offline-typing-change': 'Typing activity changed during the offline sample (uncertain observation)',
    };
    const summaryLine = `<div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px; padding:12px 16px; margin-bottom:16px; font-size:12px; color:#334155;">
      <strong>${cheatEvents.length}</strong> client-recorded signal(s) or observation(s) for instructor review. Camera and typing signals can be wrong or incomplete and never change marks automatically.
    </div>`;
    if (cheatEvents.length === 0) {
      integrityPagesHtml.push(
        integrityShell(
          'Integrity Events',
          summaryLine + `<p style="font-size: 13px; color: #334155;">No suspicious events recorded during this lab session.</p>`
        )
      );
    } else {
      const PER_PAGE = 12;
      const pageCount = Math.ceil(cheatEvents.length / PER_PAGE);
      for (let start = 0; start < cheatEvents.length; start += PER_PAGE) {
        const pageNo = Math.floor(start / PER_PAGE) + 1;
        const rows = cheatEvents
          .slice(start, start + PER_PAGE)
          .map((e) => {
            const color = e.type === 'offline-typing-change' ? '#92400e' : '#475569';
            const label = LABELS[e.type] || e.type;
            return `<div style="padding:7px 10px; border-bottom:1px solid #e2e8f0; font-size:12px; overflow-wrap:anywhere; color:${color};">
              <strong>${escapeHtml(label)}</strong> · ${escapeHtml(fmtIST(e.at))}<br />
              <span style="color:#334155;">${e.type === 'offline-typing-change' ? 'Uncertain evidence only; no score effect. ' : ''}${escapeHtml(e.detail)}</span>
            </div>`;
          })
          .join('');
        integrityPagesHtml.push(
          integrityShell(
            `Integrity Events (page ${pageNo}/${pageCount})`,
            (pageNo === 1 ? summaryLine : '') + rows
          )
        );
      }
    }
  }

  const pageCount = 1 + appendixPagesHtml.length + evidencePagesHtml.length + integrityPagesHtml.length;
  if (pageCount > 30) throw new ApiLimitError('Report exceeds the 30-page rendering limit.', 413);

  const browser = await launchChromium();
  const pngPages: Buffer[] = [];
  const deadline = setTimeout(() => { void browser.close().catch(() => {}); }, 50_000);
  try {
    const context = await browser.newContext({
      viewport: { width: 794, height: 1123 },
      deviceScaleFactor: 2,
      serviceWorkers: 'block',
    });
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    const ensureFits = async () => {
      const fits = await page.evaluate(() => {
        const content = document.querySelector('.content');
        return !content || content.getBoundingClientRect().bottom <= 1123 - 24;
      });
      if (!fits) throw new ApiLimitError('Report content exceeds a PDF page; shorten the submitted evidence.', 413);
    };
    await page.setContent(reportHtml, { waitUntil: 'load', timeout: 5_000 });
    await ensureFits();
    pngPages.push(await page.screenshot({ type: 'png', fullPage: true, timeout: 5_000 }));
    for (const html of appendixPagesHtml) {
      await page.setContent(html, { waitUntil: 'load', timeout: 5_000 });
      await ensureFits();
      pngPages.push(await page.screenshot({ type: 'png', timeout: 5_000 }));
    }
    for (const html of evidencePagesHtml) {
      await page.setContent(html, { waitUntil: 'load', timeout: 5_000 });
      await ensureFits();
      pngPages.push(await page.screenshot({ type: 'png', timeout: 5_000 }));
    }
    for (const html of integrityPagesHtml) {
      await page.setContent(html, { waitUntil: 'load', timeout: 5_000 });
      await ensureFits();
      pngPages.push(await page.screenshot({ type: 'png', timeout: 5_000 }));
    }
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }

  // Flatten images and request viewer editing restrictions. This is not a digital signature.
  return new Promise<Buffer>((resolve, reject) => {
    const ownerPassword = crypto.randomBytes(24).toString('hex');
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      userPassword: '',
      ownerPassword,
      permissions: {
        printing: 'highResolution',
        modifying: false,
        copying: false,
        annotating: false,
        fillingForms: false,
        contentAccessibility: false,
        documentAssembly: false,
      },
      info: {
        Title: `${LAB_REPORT_TITLE} - ${user.email}`,
        Author: 'TutorialKit JS & Calculator Lab',
        Subject: `Final Grade ${finalScore}/${grade.maxScore} (raw ${grade.score}, attempts penalty ${penalty.toFixed(1)}, skip penalty ${skipPenalty.toFixed(1)}) | Roll ${user.rollNo || '-'} | Hash ${verificationHash}`,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // A4 in PDF points is 595.28 x 841.89. Page 1 = grade report;
    // following pages = file structure + source code appendix.
    pngPages.forEach((png, idx) => {
      if (idx > 0) doc.addPage();
      doc.image(png, 0, 0, { width: 595.28, height: 841.89 });
    });
    doc.end();
  });
}

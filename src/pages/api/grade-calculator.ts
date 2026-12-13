import type { APIRoute } from 'astro';
import { gradeCalculatorWithPlaywright } from '../../lib/playwright-grader';
import { getCalculatorProjectVariant } from '../../lib/variants';
import { CURRICULUM_LESSONS } from '../../lib/curriculum';
import { PROJECT_LESSON_ID, SCORING } from '../../lib/lab-config';
import { checkSubmitted } from '../../lib/drive-upload';
import { signPayload, verifySignedPayload, type AuthUser, type SignedGradePayload } from '../../lib/server-crypto';
import { acquireWork, ApiLimitError, readJsonLimited } from '../../lib/api-guard';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  let release = () => {};
  try {
    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = verifySignedPayload<AuthUser>(token, 'session');

    if (!user) {
      return new Response(JSON.stringify({ error: 'Google authentication required to grade the project.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    release = acquireWork('grade', user.sub);

    // Duplicate-submission guard (instructor Drive): once this student's
    // report exists there, grading is closed — even from another device.
    // No-op when Drive is unconfigured (dev/demo).
    if ((await checkSubmitted(user)) === 'exists') {
      return new Response(
        JSON.stringify({ error: 'You have already submitted this lab — your report already exists with the instructor. Further attempts are not allowed.' }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = await readJsonLimited(request, 350_000);
    const html = String(body?.html || '');
    const css = String(body?.css || '');
    const js = String(body?.js || '');
    if (html.length > 100_000 || css.length > 100_000 || js.length > 100_000) {
      throw new ApiLimitError('Each project file must be at most 100,000 characters.', 413);
    }

    // Attempt counts ("turns") per lesson, tracked client-side. Sanitize:
    // keep only string keys with positive integer counts (cap each at 999).
    // Penalty rule (lab-config SCORING): lessonFreeAttempts free per lesson,
    // projectFreeAttempts for the project; penaltyPerExtraAttemptTenths per
    // extra attempt, summed. Counts are client-reported (see
    // AGENTS.md §7 limitation) — the raw project score stays server-trusted.
    const attempts: Record<string, number> = {};
    if (body?.attempts && typeof body.attempts === 'object') {
      for (const [lessonId, raw] of Object.entries(body.attempts as Record<string, unknown>)) {
        const n = Math.floor(Number(raw));
        if (lessonId && Number.isFinite(n) && n > 0) {
          attempts[String(lessonId).slice(0, 64)] = Math.min(n, 999);
        }
      }
    }
    const penaltyTenths = Object.entries(attempts).reduce(
      (sum, [id, n]) =>
        sum +
        Math.max(0, n - (id === PROJECT_LESSON_ID ? SCORING.projectFreeAttempts : SCORING.lessonFreeAttempts)) *
          SCORING.penaltyPerExtraAttemptTenths,
      0
    );
    const penalty = penaltyTenths / 10;

    // Skipped exercises (client-tracked): each lesson skip deducts 0.2
    // marks; skipping the final project itself deducts 2 marks. Sanitize:
    // keep only known curriculum lesson ids, deduped.
    const validLessonIds = new Set(CURRICULUM_LESSONS.map((l) => l.id));
    const skipped: string[] = [];
    if (Array.isArray(body?.skipped)) {
      for (const raw of body.skipped as unknown[]) {
        const id = String(raw || '');
        if (validLessonIds.has(id) && !skipped.includes(id)) {
          skipped.push(id);
        }
      }
    }
    const projectSkipped = skipped.includes(PROJECT_LESSON_ID);
    const lessonSkipCount = skipped.filter((id) => id !== PROJECT_LESSON_ID).length;
    const skipPenaltyTenths =
      lessonSkipCount * SCORING.lessonSkipPenaltyTenths + (projectSkipped ? SCORING.projectSkipPenaltyTenths : 0);
    const skipPenalty = skipPenaltyTenths / 10;
    const totalPenalty = (penaltyTenths + skipPenaltyTenths) / 10;

    if (!projectSkipped && (!html.trim() || !js.trim())) {
      return new Response(JSON.stringify({ error: 'Both index.html and main.js are required for grading.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Skipped project: no Playwright run — raw score 0, single criterion.
    // Penalties still stack (attempts + lesson skips + 2.0 project skip)
    // and the final score floors at 0 below.
    const graded = projectSkipped
      ? {
          score: 0,
          maxScore: 5,
          criteria: [
            {
              id: 'project-skipped',
              name: 'Calculator project — skipped by student',
              passed: false,
              points: 0,
              maxPoints: 5,
              details: `Student chose to skip the final project (−${SCORING.projectSkipPenaltyTenths / 10} marks). No Playwright grading was run.`,
            },
          ],
          pageErrors: [] as string[],
          gradedAt: new Date().toISOString(),
        }
      // Per-student grading: operands + personal code derived server-side
      // from the verified session sub (never from client-sent data). The
      // calculator itself is identical for every student.
      : await gradeCalculatorWithPlaywright({ html, css, js }, getCalculatorProjectVariant(user.sub));
    const finalScore = Math.max(0, Math.round((graded.score - totalPenalty) * 10) / 10);
    const report = { ...graded, penalty, skipPenalty, skipped, totalPenalty, finalScore, attempts };

    const gradePayload: SignedGradePayload = {
      purpose: 'grade',
      mode: user.mode,
      sub: user.sub,
      email: user.email,
      score: graded.score,
      maxScore: graded.maxScore,
      criteria: graded.criteria,
      penalty,
      skipPenalty,
      skipped,
      totalPenalty,
      finalScore,
      attempts,
      gradedAt: graded.gradedAt,
      iat: Date.now(),
      exp: Date.now() + 2 * 60 * 60 * 1000,
    };

    const gradeToken = signPayload(gradePayload);

    return new Response(JSON.stringify({ report, gradeToken }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Playwright grading failed';
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof ApiLimitError ? error.status : 500,
      headers: { 'Content-Type': 'application/json' },
    });
  } finally {
    release();
  }
};

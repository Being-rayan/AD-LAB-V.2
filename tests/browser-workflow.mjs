import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.LAB_TEST_URL || 'http://127.0.0.1:4322';
const chromePath = process.env.LAB_TEST_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, ...(existsSync(chromePath) ? { executablePath: chromePath } : {}) });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('dialog', (dialog) => void dialog.accept());
const first = `${base}/1-javascript-basics/1-core-syntax/1-variables-and-types`;
const final = `${base}/2-calculator-project/1-guided-calculator/3-js-logic-and-evaluation`;
const signIn = async () => {
  await page.getByRole('button', { name: 'Sign in with Google' }).first().click();
  await page.locator('#dummy-email').fill('workflow@example.com');
  await page.locator('#dummy-name').fill('Workflow Student');
  await page.locator('#dummy-roll').fill('TEST123');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Enter Fullscreen — Continue' }).click({ timeout: 3000 }).catch(() => {});
};
try {
  await page.goto(first);
  await signIn();
  await page.locator('.cm-editor').first().waitFor();
  await page.locator('.cm-content').first().fill('const studentName = "DRAFT_MARKER";');
  await page.waitForTimeout(1700);
  await page.reload();
  await page.locator('.cm-content').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent?.includes('DRAFT_MARKER'), null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Enter Fullscreen — Continue' }).click({ timeout: 3000 }).catch(() => {});
  assert.match(await page.locator('.cm-content').first().innerText(), /DRAFT_MARKER/);
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await signIn();
  await page.locator('.cm-content').first().waitFor();
  assert.match(await page.locator('.cm-content').first().innerText(), /DRAFT_MARKER/);

  const values = await page.getByText('Your personal exercise values').locator('..').locator('li').allTextContents();
  const name = values.join(' ').match(/studentName[^"']*["']([^"']+)["']/)?.[1];
  const age = Number(values.join(' ').match(/age[^0-9]*(\d+)/)?.[1]);
  assert.ok(name && age);
  await page.locator('.cm-content').first().fill(`const studentName = ${JSON.stringify(name)};\nconst age = ${age};\nconst isEnrolled = true;`);
  await page.getByRole('button', { name: 'Run & Evaluate Exercise' }).click();
  await page.getByText('✓ Completed').waitFor({ timeout: 10000 });
  assert.match(await page.locator('body').innerText(), /Attempts used:\s*1/);
  const isolated = await page.evaluate(async () => {
    const { evaluateExerciseIsolated } = await import('/src/lib/evaluate-isolated.ts');
    const access = await evaluateExerciseIsolated('variables-and-types',
      { 'main.js': 'const studentName = localStorage.getItem("tk_google_auth_v1");' }, 'workflow-test-student');
    const start = performance.now();
    const timeout = await evaluateExerciseIsolated('variables-and-types',
      { 'main.js': 'while (true) {}' }, 'workflow-test-student');
    return { access, timeout, elapsed: performance.now() - start };
  });
  assert.equal(isolated.access.passed, false);
  assert.match(isolated.access.checks[0].message, /localStorage/);
  assert.equal(isolated.timeout.passed, false);
  assert.match(isolated.timeout.checks[0].message, /time limit/);
  assert.ok(isolated.elapsed < 5000);

  const auth = await page.evaluate(() => JSON.parse(localStorage.getItem('tk_google_auth_v1')));
  const ids = await (await import('../src/lib/curriculum.ts')).CURRICULUM_LESSONS;
  assert.equal(ids.length, 19);
  await page.evaluate(({ sub, lessonIds }) => localStorage.setItem(`tk_lesson_progress_v1_${sub}`, JSON.stringify(lessonIds)),
    { sub: auth.user.sub, lessonIds: ids.slice(0, 18).map((lesson) => lesson.id) });
  await page.goto(final);
  await page.getByRole('button', { name: 'Enter Fullscreen — Continue' }).click({ timeout: 3000 }).catch(() => {});
  await page.getByText('Final project draft saved on this device.').waitFor({ timeout: 10000 });
  for (const [label, marker] of [['index.html', 'HTML_MARKER'], ['style.css', 'CSS_MARKER'], ['main.js', 'JS_MARKER']]) {
    await page.getByText(label, { exact: true }).last().click();
    await page.waitForTimeout(300);
    await page.locator('.cm-content').first().fill(marker);
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1800);
  await page.reload();
  await page.getByRole('button', { name: 'Enter Fullscreen — Continue' }).click({ timeout: 3000 }).catch(() => {});
  for (const [label, marker] of [['index.html', 'HTML_MARKER'], ['style.css', 'CSS_MARKER'], ['main.js', 'JS_MARKER']]) {
    await page.getByText(label, { exact: true }).last().click();
    await page.waitForFunction((expected) => document.querySelector('.cm-content')?.textContent?.includes(expected), marker, { timeout: 10000 });
    assert.match(await page.locator('.cm-content').first().innerText(), new RegExp(marker));
  }
  await page.route('**/api/grade-calculator', async (route) => route.fulfill({ status: 200,
    contentType: 'application/json', body: JSON.stringify({ report: {
      score: 5, maxScore: 5, criteria: [], pageErrors: [], gradedAt: new Date().toISOString(),
      penalty: 0, skipPenalty: 0, totalPenalty: 0, finalScore: 5, attempts: {},
    }, gradeToken: 'browser-test-grade', ledgerAuthoritative: false }) }));
  await page.route('**/api/generate-report', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fulfill({ status: 200, contentType: 'application/pdf',
      headers: { 'X-Report-Archived': 'true' }, body: Buffer.from('%PDF-1.4\n') });
  });
  await page.getByRole('button', { name: /Grade Calculator with Playwright/ }).click();
  await page.getByRole('button', { name: 'Submit and download PDF report' }).click();
  await page.getByRole('button', { name: 'Finish and clear this device' }).waitFor();
  assert.ok(await page.evaluate((sub) => localStorage.getItem(`tk_draft_v1_${sub}_calculator-js`), auth.user.sub));
  await page.getByRole('button', { name: 'Finish and clear this device' }).click();
  await page.waitForFunction(() => !localStorage.getItem('tk_google_auth_v1'));
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_draft_v1_${sub}_calculator-js`), auth.user.sub), null);
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_project_grade_v1_${sub}`), auth.user.sub), null);
  console.log('browser workflow: refresh, Exit/re-login, rapid evaluation, final drafts, explicit cleanup, 19 routes passed');
} finally {
  await browser.close();
}

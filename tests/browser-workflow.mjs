import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.LAB_TEST_URL || 'http://127.0.0.1:4322';
const chromePath = process.env.LAB_TEST_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
const downloadDirectory = await mkdtemp(path.join(os.tmpdir(), 'lab-browser-workflow-'));
await page.addInitScript(() => {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) return;
  const original = media.getUserMedia.bind(media);
  media.getUserMedia = async (...args) => {
    const stream = await original(...args);
    const track = stream.getVideoTracks()[0];
    window.__syntheticCameraSeen = { label: track?.label || '', settings: track?.getSettings() || {} };
    return stream;
  };
});
const first = `${base}/1-javascript-basics/1-core-syntax/1-variables-and-types`;
const final = `${base}/2-calculator-project/1-guided-calculator/3-js-logic-and-evaluation`;
const overridePin = process.env.LAB_TEST_OVERRIDE_PIN;
if (!overridePin) throw new Error('Set LAB_TEST_OVERRIDE_PIN to the test-only INSTRUCTOR_OVERRIDE_PIN configured on the practice server.');
const finishFaceConsent = async () => {
  await page.waitForFunction(() => !!localStorage.getItem('tk_google_auth_v1'));
  const auth = await page.evaluate(() => JSON.parse(localStorage.getItem('tk_google_auth_v1')));
  await page.evaluate(({ sub }) => localStorage.setItem(`tk_face_override_v1_${sub}`, JSON.stringify({
    token: 'fabricated-local-override', exp: Date.now() + 60 * 60 * 1000,
  })), { sub: auth.user.sub });
  await page.reload();
  await page.getByRole('button', { name: 'I consent — continue' }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'I consent — continue' }).click();
  const faceProblem = page.getByRole('alertdialog', { name: 'FaceGuard problem' });
  await faceProblem.waitFor({ timeout: 10000 });
  assert.match(await faceProblem.innerText(), /virtual camera/i);
  const syntheticCamera = await page.evaluate(() => window.__syntheticCameraSeen);
  assert.match(syntheticCamera.label, /fake/i);
  await page.getByRole('button', { name: 'Retry camera' }).click();
  await page.getByRole('alertdialog', { name: 'FaceGuard problem' }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Instructor override' }).click();
  await page.locator('#faceguard-pin').fill(overridePin);
  await page.getByRole('button', { name: 'Override', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'FaceGuard problem' }).waitFor({ state: 'detached', timeout: 10000 });
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_face_override_v1_${sub}`) !== null, auth.user.sub), true);
};
const signIn = async () => {
  await page.getByRole('dialog', { name: 'Login' })
    .getByRole('button', { name: 'Sign in with Google' }).click();
  await page.locator('#dummy-email').waitFor({ timeout: 10000 });
  await page.locator('#dummy-email').fill('workflow@example.com');
  await page.locator('#dummy-name').fill('Workflow Student');
  await page.locator('#dummy-roll').fill('TEST123');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('Continue to Lab 2 with this account?', { exact: true }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await finishFaceConsent();
};
try {
  await page.goto(first);
  await signIn();
  const controls = await page.evaluate(() => {
    const copy = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true });
    const browser = new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, bubbles: true, cancelable: true });
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(copy);
    document.body.dispatchEvent(browser);
    document.body.dispatchEvent(menu);
    const nav = document.querySelector('nav');
    return { copyBlocked: copy.defaultPrevented, browserShortcutBlocked: browser.defaultPrevented,
      contextMenuBlocked: menu.defaultPrevented,
      headerWidth: nav?.clientWidth || 0, headerScrollWidth: nav?.scrollWidth || 0 };
  });
  assert.equal(controls.copyBlocked, true);
  assert.equal(controls.browserShortcutBlocked, false);
  assert.equal(controls.contextMenuBlocked, false);
  assert.ok(controls.headerScrollWidth <= controls.headerWidth, `header overflows at desktop: ${JSON.stringify(controls)}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const mobileHeader = await page.locator('nav').first().evaluate((nav) => ({ width: nav.clientWidth, scrollWidth: nav.scrollWidth }));
  assert.ok(mobileHeader.scrollWidth <= mobileHeader.width, `header overflows on mobile: ${JSON.stringify(mobileHeader)}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('.cm-editor').first().waitFor();
  await page.locator('.cm-content').first().fill('const studentName = "DRAFT_MARKER";');
  await page.waitForTimeout(1700);
  await page.reload();
  await page.locator('.cm-content').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent?.includes('DRAFT_MARKER'), null, { timeout: 10000 });
  assert.match(await page.locator('.cm-content').first().innerText(), /DRAFT_MARKER/);
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await page.getByRole('button', { name: 'Exit and erase face data' }).click();
  await signIn();
  await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent?.includes('DRAFT_MARKER'), null, { timeout: 10000 });
  assert.match(await page.locator('.cm-content').first().innerText(), /DRAFT_MARKER/);

  const values = await page.getByText('Your personal exercise values').locator('..').locator('li').allTextContents();
  const name = values.join(' ').match(/studentName[^"']*["']([^"']+)["']/)?.[1];
  const age = Number(values.join(' ').match(/age[^0-9]*(\d+)/)?.[1]);
  assert.ok(name && age);
  await page.locator('.cm-content').first().fill(`const studentName = ${JSON.stringify(name)};\nconst age = ${age};\nconst isEnrolled = true;`);
  await page.getByRole('button', { name: 'Run & Evaluate Exercise' }).click();
  await page.getByText('✓ Completed').waitFor({ timeout: 10000 });
  const nextLesson = page.getByRole('link', { name: /Next Lesson:/ });
  const nextColors = await nextLesson.evaluate((link) => {
    const parse = (text) => text.match(/[\d.]+/g).slice(0, 3).map(Number);
    const rgb = (text) => text.startsWith('rgb') ? parse(text) : [255, 255, 255];
    const luminance = (value) => {
      const channels = rgb(value).map((x) => x / 255).map((x) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const style = getComputedStyle(link);
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
  assert.ok(nextColors >= 4.5, `Next Lesson contrast is ${nextColors.toFixed(2)}:1`);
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
  const ids = (await import('../src/lib/curriculum.ts')).CURRICULUM_LESSONS;
  assert.equal(ids.length, 19);
  await page.evaluate(({ sub, lessonIds }) => localStorage.setItem(`tk_lesson_progress_v1_${sub}`, JSON.stringify(lessonIds)),
    { sub: auth.user.sub, lessonIds: ids.slice(0, 18).map((lesson) => lesson.id) });
  await page.goto(final);
  await page.getByText('Final project draft saved on this device.').waitFor({ timeout: 10000 });
  for (const [label, marker] of [['index.html', 'HTML_MARKER'], ['style.css', 'CSS_MARKER'], ['main.js', 'JS_MARKER']]) {
    await page.getByText(label, { exact: true }).last().click();
    await page.waitForTimeout(300);
    await page.locator('.cm-content').first().fill(marker);
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1800);
  await page.reload();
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
  const archivedPdf = Buffer.from('%PDF-1.4\nSynthetic archived original\n');
  let retrievalCount = 0;
  await page.route('**/api/generate-report', async (route) => {
    const method = route.request().method();
    if (method === 'HEAD') return route.fulfill({ status: 404 });
    if (method === 'GET') {
      retrievalCount++;
      return route.fulfill({ status: 200, contentType: 'application/pdf',
        headers: { 'X-Report-Archived': 'true' }, body: archivedPdf });
    }
    if (method !== 'POST') return route.continue();
    await route.fulfill({ status: 200, contentType: 'application/pdf',
      headers: { 'X-Report-Archived': 'true' }, body: archivedPdf });
  });
  await page.getByRole('button', { name: /Grade Calculator with Playwright/ }).click();
  const submittedDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Submit and download PDF report' }).click();
  const submittedDownload = await submittedDownloadPromise;
  const submittedPdfPath = path.join(downloadDirectory, 'submitted-report.pdf');
  await submittedDownload.saveAs(submittedPdfPath);
  assert.deepEqual(await readFile(submittedPdfPath), archivedPdf);
  await page.getByRole('button', { name: 'Finish and clear this device' }).waitFor();
  assert.ok(await page.evaluate((sub) => localStorage.getItem(`tk_draft_v1_${sub}_calculator-js`), auth.user.sub));
  assert.ok(await page.evaluate(() => localStorage.getItem('tk_google_auth_v1')),
    'the report response must not clear the student session');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download archived original' }).click();
  const download = await downloadPromise;
  const downloadedPdf = path.join(downloadDirectory, 'retrieved-report.pdf');
  await download.saveAs(downloadedPdf);
  assert.deepEqual(await readFile(downloadedPdf), archivedPdf);
  assert.equal(retrievalCount, 1);
  assert.ok(await page.evaluate((sub) => localStorage.getItem(`tk_draft_v1_${sub}_calculator-js`), auth.user.sub),
    'retrieving the archived original must preserve work until explicit cleanup');
  await page.getByRole('button', { name: 'Finish and clear this device' }).click();
  await page.waitForFunction(() => !localStorage.getItem('tk_google_auth_v1'));
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_draft_v1_${sub}_calculator-js`), auth.user.sub), null);
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_project_grade_v1_${sub}`), auth.user.sub), null);
  console.log('browser workflow: synthetic camera, forged override rejection, authorized override, normal keyboard/menu, 390px header, contrast, refresh, Exit/re-login, rapid evaluation, isolation, final drafts, archived PDF retrieval and explicit cleanup passed');
} finally {
  await context.close();
  await browser.close();
  await rm(downloadDirectory, { recursive: true, force: true });
}

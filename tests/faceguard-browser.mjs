import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.LAB_TEST_URL || 'http://127.0.0.1:4322';
const pin = process.env.LAB_TEST_OVERRIDE_PIN;
if (!pin) throw new Error('Set LAB_TEST_OVERRIDE_PIN to the test-only INSTRUCTOR_OVERRIDE_PIN configured on the practice server.');
const chromePath = process.env.LAB_TEST_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true,
  ...(existsSync(chromePath) ? { executablePath: chromePath } : {}),
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(10000);
page.setDefaultNavigationTimeout(30000);
await page.addInitScript(() => {
  if (sessionStorage.getItem('test-fullscreen-request-count') === null)
    sessionStorage.setItem('test-fullscreen-request-count', '0');
  const requestFullscreen = Element.prototype.requestFullscreen;
  Element.prototype.requestFullscreen = function (...args) {
    const count = Number(sessionStorage.getItem('test-fullscreen-request-count') || '0');
    sessionStorage.setItem('test-fullscreen-request-count', String(count + 1));
    return requestFullscreen?.apply(this, args) ?? Promise.resolve();
  };
  const oldActivity = Date.now() - 31 * 24 * 60 * 60 * 1000;
  localStorage.setItem('tk_face_descriptor_v1_abandoned-student', '[0.1,0.2]');
  localStorage.setItem('tk_face_activity_v1_abandoned-student', String(oldActivity));
  localStorage.setItem('tk_cheat_events_v1_abandoned-student', '[]');
  localStorage.setItem('tk_face_image_v1_orphaned-student', 'data:image/jpeg;base64,AA==');
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) return;
  window.__syntheticCameraSeen = null;
  window.__cameraFailuresRemaining = 1;
  media.getUserMedia = async () => {
    if (window.__cameraFailuresRemaining-- > 0) throw new DOMException('Synthetic camera busy', 'NotReadableError');
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d');
    context.fillStyle = '#777';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const stream = canvas.captureStream(10);
    const track = stream.getVideoTracks()[0];
    Object.defineProperty(track, 'label', { configurable: true, get: () => 'Synthetic canvas feed' });
    window.__syntheticCameraSeen = { label: track.label, settings: track.getSettings() };
    return stream;
  };
});

try {
  await page.goto(`${base}/1-javascript-basics/1-core-syntax/1-variables-and-types`, { waitUntil: 'commit' });
  await page.waitForTimeout(2000); // let the client islands hydrate before interacting
  await page.waitForFunction(() => localStorage.getItem('tk_face_descriptor_v1_abandoned-student') === null &&
    localStorage.getItem('tk_face_image_v1_orphaned-student') === null &&
    localStorage.getItem('tk_cheat_events_v1_abandoned-student') === null);
  const preLoginClipboard = await page.evaluate(() => {
    const shortcut = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true });
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(shortcut);
    document.body.dispatchEvent(paste);
    return { shortcutBlocked: shortcut.defaultPrevented, pasteBlocked: paste.defaultPrevented };
  });
  assert.deepEqual(preLoginClipboard, { shortcutBlocked: false, pasteBlocked: false },
    'clipboard remains available before a student signs in');
  await page.getByRole('button', { name: 'Sign in with Google' }).first().click();
  await page.locator('#dummy-email').fill('faceguard-workflow@example.com');
  await page.locator('#dummy-name').fill('FaceGuard Workflow');
  await page.locator('#dummy-roll').fill('FACE123');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.waitForFunction(() => !!localStorage.getItem('tk_google_auth_v1'));
  assert.equal(await page.evaluate(() => sessionStorage.getItem('test-fullscreen-request-count')), '0',
    'fullscreen must not be requested automatically after sign-in');
  const auth = await page.evaluate(() => JSON.parse(localStorage.getItem('tk_google_auth_v1')));
  await page.evaluate(({ sub }) => localStorage.setItem(`tk_face_override_v1_${sub}`, JSON.stringify({
    token: 'fabricated-local-override', exp: Date.now() + 60 * 60 * 1000,
  })), { sub: auth.user.sub });
  await page.reload({ waitUntil: 'commit' });
  await page.getByRole('button', { name: 'I consent — continue' }).waitFor({ timeout: 10000 });
  assert.equal(await page.evaluate((sub) => localStorage.getItem(`tk_face_override_v1_${sub}`), auth.user.sub), null,
    'forged local override should be deleted after server rejection');

  const nav = await page.locator('nav').first().evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
  assert.ok(nav.scrollWidth <= nav.width, `mobile header overflowed at 390px: ${JSON.stringify(nav)}`);
  await page.getByRole('button', { name: 'I consent — continue' }).click();
  const cameraError = page.getByRole('alertdialog', { name: 'FaceGuard problem' });
  await cameraError.waitFor({ timeout: 10000 });
  assert.match(await cameraError.innerText(), /camera is busy in another app/i);
  const syntheticCamera = await page.evaluate(() => window.__syntheticCameraSeen);
  assert.equal(syntheticCamera, null);

  await page.getByRole('button', { name: 'Retry camera' }).click();
  await page.waitForFunction(() => window.__syntheticCameraSeen !== null, null, { timeout: 10000 });
  assert.match((await page.evaluate(() => window.__syntheticCameraSeen)).label, /synthetic canvas/i);
  const verificationCode = page.locator('[role="alertdialog"] .text-3xl');
  await verificationCode.waitFor({ timeout: 15000 });
  await page.getByLabel('Verification code').fill(await verificationCode.innerText());
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await page.getByRole('button', { name: 'Restart face enrollment' }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Restart face enrollment' }).click();
  await page.getByLabel('Verification code').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: 'Instructor override' }).click();
  await page.locator('#faceguard-pin').fill(pin);
  await page.getByRole('button', { name: 'Override', exact: true }).click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached', timeout: 10000 });

  await page.evaluate((sub) => {
    localStorage.setItem(`tk_lesson_progress_v1_${sub}`, JSON.stringify(['variables-and-types']));
    window.dispatchEvent(new Event('tk-progress-changed'));
  }, auth.user.sub);
  const nextLesson = page.getByRole('link', { name: /Next Lesson:/ });
  await nextLesson.waitFor({ timeout: 10000 });
  const contrast = await nextLesson.evaluate((link) => {
    const rgb = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const luma = (value) => rgb(value).map((channel) => channel / 255)
      .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const style = getComputedStyle(link);
    const foreground = luma(style.color);
    const background = luma(style.backgroundColor);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
  assert.ok(contrast >= 4.5, `Next Lesson contrast was ${contrast.toFixed(2)}:1`);

  const controls = await page.evaluate(() => {
    const blockedShortcuts = ['c', 'v', 'x'].map((key) => {
      const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    });
    const browserShortcut = new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(browserShortcut);
    const clipboardEvents = ['copy', 'cut', 'paste'].map((type) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    });
    const copyButton = document.querySelector('button[title="Copy to clipboard"]');
    const copyButtonEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    copyButton?.dispatchEvent(copyButtonEvent);
    const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(contextMenu);
    return {
      blockedShortcuts,
      browserShortcutBlocked: browserShortcut.defaultPrevented,
      clipboardEvents,
      copyButtonBlocked: copyButtonEvent.defaultPrevented,
      contextMenuBlocked: contextMenu.defaultPrevented,
    };
  });
  assert.deepEqual(controls.blockedShortcuts, [true, true, true], 'Ctrl+C, Ctrl+V, and Ctrl+X are blocked while signed in');
  assert.deepEqual(controls.clipboardEvents, [true, true, true], 'copy, cut, and paste events are blocked');
  assert.equal(controls.copyButtonBlocked, true, 'lesson code copy buttons are blocked');
  assert.equal(controls.browserShortcutBlocked, false, 'unrelated browser keyboard shortcuts remain available');
  assert.equal(controls.contextMenuBlocked, false, 'normal context menus remain available');
  await page.evaluate((sub) => {
    localStorage.setItem(`tk_face_descriptor_v1_${sub}`, '[0.1,0.2]');
    localStorage.setItem(`tk_face_image_v1_${sub}`, 'data:image/jpeg;base64,AA==');
    localStorage.setItem(`tk_face_snaps_v1_${sub}`, JSON.stringify([{ at: new Date().toISOString(), kind: 'enroll', image: null }]));
    localStorage.setItem(`tk_draft_v1_${sub}_variables-and-types`, JSON.stringify({ 'main.js': 'keep this draft' }));
  }, auth.user.sub);
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await page.getByRole('button', { name: 'Exit and erase face data' }).click();
  const retained = await page.evaluate((sub) => ({
    descriptor: localStorage.getItem(`tk_face_descriptor_v1_${sub}`),
    image: localStorage.getItem(`tk_face_image_v1_${sub}`),
    snapshots: localStorage.getItem(`tk_face_snaps_v1_${sub}`),
    override: localStorage.getItem(`tk_face_override_v1_${sub}`),
    draft: localStorage.getItem(`tk_draft_v1_${sub}_variables-and-types`),
  }), auth.user.sub);
  assert.equal(retained.descriptor, null);
  assert.equal(retained.image, null);
  assert.equal(retained.snapshots, null);
  assert.equal(retained.override, null);
  assert.match(retained.draft, /keep this draft/);
  console.log('FaceGuard browser check: fabricated override rejected; synthetic enrollment/restart and retryable camera failure work; signed override passes; clipboard shortcuts/code-copy buttons are blocked while browser controls, mobile layout, contrast, and shared-device cleanup pass.');
} finally {
  await browser.close();
}

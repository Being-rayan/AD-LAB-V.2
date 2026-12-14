import assert from 'node:assert/strict';
import test from 'node:test';
import { launchChromium } from '../src/lib/chromium-launch.ts';

test('Vercel launcher opens the aligned Sparticuz Chromium binary on Linux', {
  skip: process.platform !== 'linux',
}, async () => {
  const previousVercel = process.env.VERCEL;
  process.env.VERCEL = '1';
  let browser;
  try {
    browser = await launchChromium();
    assert.match(browser.version(), /^158\./, `Unexpected Chromium version: ${browser.version()}`);
    const page = await browser.newPage();
    await page.setContent('<h1>serverless Chromium ready</h1>');
    assert.equal(await page.locator('h1').innerText(), 'serverless Chromium ready');
  } finally {
    if (browser) await browser.close();
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  }
});

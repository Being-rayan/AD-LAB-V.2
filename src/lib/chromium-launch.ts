/**
 * Shared headless-Chromium launcher for server-side grading (Playwright)
 * and PDF report rendering.
 *
 * Locally (dev / self-hosted Node): uses the `playwright` package's
 * downloaded Chromium, exactly as before.
 *
 * On Vercel (serverless functions): uses `playwright-core` +
 * `@sparticuz/chromium`, the serverless-ready Chromium build — the
 * default Playwright browser cache does not exist in a Vercel function
 * sandbox, so `chromium.launch()` with no executable path would fail.
 * Both packages are dynamic-imported so local runs never touch the
 * serverless build (and vice versa).
 */
import type { Browser } from 'playwright';

export async function launchChromium(): Promise<Browser> {
  if (process.env.VERCEL) {
    const sparticuz = (await import('@sparticuz/chromium')).default;
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      args: sparticuz.args,
      executablePath: await sparticuz.executablePath(),
      headless: true,
    });
    return browser as unknown as Browser;
  }
  const { chromium } = await import('playwright');
  return chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
}

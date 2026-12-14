import http from 'node:http';
import { launchChromium } from './chromium-launch';
import type { GradeCriterionResult } from './server-crypto';
import type { CalculatorGradingData } from './variants';
import { isProjectRequestAllowed } from './grader-network';

export interface CalculatorFiles {
  html: string;
  css: string;
  js: string;
}

export interface PlaywrightGradeReport {
  score: number;
  maxScore: 5;
  criteria: GradeCriterionResult[];
  pageErrors: string[];
  gradedAt: string;
}

function startTempServer(files: CalculatorFiles): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/index.html') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'self' data: 'unsafe-inline'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
        });
        res.end(files.html);
      } else if (urlPath === '/style.css' || urlPath === '/styles.css') {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end(files.css);
      } else if (urlPath === '/main.js' || urlPath === '/script.js' || urlPath === '/app.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(files.js);
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind temporary grading server'));
        return;
      }
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

export async function gradeCalculatorWithPlaywright(
  files: CalculatorFiles,
  variant?: CalculatorGradingData,
  launcher: typeof launchChromium = launchChromium
): Promise<PlaywrightGradeReport> {
  // Per-student grading operands (derived server-side from the verified
  // session sub — see variants.ts). The calculator is identical for everyone;
  // only the numbers typed during grading differ. Fallback = original fixed
  // operands when no variant is supplied (dev/internal calls only).
  const grading: CalculatorGradingData =
    variant ??
    {
      code: '',
      digitEntry: '73',
      add: [12, 8],
      mul: [9, 6],
      sub: [15, 4],
      div: [20, 4],
      dec: ['1.5', '2.5'],
      divZeroDividend: 5,
    };
  const digitSeq = (value: string | number): string[][] => [...String(value)].map((d) => [d]);
  const { server, url } = await startTempServer(files);
  let browser: Awaited<ReturnType<typeof launchChromium>> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  const pageErrors: string[] = [];

  try {
    browser = await launcher();
    deadline = setTimeout(() => { void browser?.close().catch(() => {}); }, 35_000);
    const context = await browser.newContext({
      viewport: { width: 800, height: 700 },
      serviceWorkers: 'block',
    });
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (isProjectRequestAllowed(request.url(), url, request.method())) {
        await route.continue();
        return;
      }
      await route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    const page = await context.newPage();
    page.setDefaultTimeout(3_000);

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(url, { waitUntil: 'networkidle', timeout: 10000 });

    const getDisplayValue = async (): Promise<string> => {
      return page.evaluate(() => {
        const el =
          document.querySelector('#display') ||
          document.querySelector('[data-display]') ||
          document.querySelector('.display') ||
          document.querySelector('.calculator-screen') ||
          document.querySelector('input[type="text"]');
        if (!el) return '';
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          return el.value.trim();
        }
        return (el.textContent || '').trim();
      });
    };

    const clickButton = async (candidates: string[]): Promise<boolean> => {
      for (const val of candidates) {
        const byData = page.locator(`button[data-value="${val}"], button[data-key="${val}"], [role="button"][data-value="${val}"]`).first();
        if ((await byData.count()) > 0) {
          await byData.click({ timeout: 2000 });
          return true;
        }
      }
      const clicked = await page.evaluate((cands) => {
        const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="button"]'));
        for (const cand of cands) {
          const match = buttons.find((b) => {
            const txt = (b instanceof HTMLInputElement ? b.value : b.textContent || '').trim();
            return txt === cand;
          });
          if (match instanceof HTMLElement) {
            match.click();
            return true;
          }
        }
        return false;
      }, candidates);
      return clicked;
    };

    const clickSequence = async (seq: string[][]): Promise<boolean> => {
      for (const candidates of seq) {
        const ok = await clickButton(candidates);
        if (!ok) return false;
      }
      return true;
    };

    const clearCalc = async () => {
      await clickButton(['C', 'AC', 'Clear', 'CE']);
    };

    const criteria: GradeCriterionResult[] = [];

    // Criterion 1: UI Structure & Buttons
    const uiCheck = await page.evaluate(() => {
      const display =
        document.querySelector('#display') ||
        document.querySelector('[data-display]') ||
        document.querySelector('.display') ||
        document.querySelector('.calculator-screen') ||
        document.querySelector('input[type="text"]');

      const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="button"]')).map((b) => {
        const txt = (b instanceof HTMLInputElement ? b.value : b.textContent || '').trim();
        const dataVal = b.getAttribute('data-value') || '';
        return { txt, dataVal };
      });

      const hasToken = (tokens: string[]) =>
        buttons.some((b) => tokens.includes(b.txt) || tokens.includes(b.dataVal));

      const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].every((d) => hasToken([d]));
      const ops =
        hasToken(['+']) &&
        hasToken(['-', '−']) &&
        hasToken(['*', '×', 'x']) &&
        hasToken(['/', '÷']) &&
        hasToken(['=']) &&
        hasToken(['C', 'AC', 'Clear']);

      return { hasDisplay: Boolean(display), digits, ops, buttonCount: buttons.length };
    });

    const hasPersonalCode = !grading.code
      ? true
      : await page.evaluate((code) => (document.body?.innerText || '').includes(code), grading.code);
    const c1Pass = uiCheck.hasDisplay && uiCheck.digits && uiCheck.ops && hasPersonalCode;
    criteria.push({
      id: 'ui-structure',
      name: 'Calculator UI & Controls',
      passed: c1Pass,
      points: c1Pass ? 1 : 0,
      maxPoints: 1,
      details: c1Pass
        ? `Display and all required buttons detected (${uiCheck.buttonCount} buttons); personal calculator code ${grading.code || '(none)'} shown.`
        : `Missing elements — display: ${uiCheck.hasDisplay}, digits: ${uiCheck.digits}, operators/clear/equals: ${uiCheck.ops}, personal code ${grading.code} shown: ${hasPersonalCode}.`,
    });

    // Criterion 2: Digit Entry & Display Update (student-specific digits)
    await clearCalc();
    const c2Clicked = await clickSequence(digitSeq(grading.digitEntry));
    const c2Display = await getDisplayValue();
    const c2Pass = c2Clicked && c2Display === grading.digitEntry;
    criteria.push({
      id: 'digit-input',
      name: 'Digit Entry & Display Update',
      passed: c2Pass,
      points: c2Pass ? 1 : 0,
      maxPoints: 1,
      details: c2Pass
        ? `Entering your private digits displayed "${grading.digitEntry}".`
        : `Expected "${grading.digitEntry}", got "${c2Display}".`,
    });

    // Criterion 3: Addition & Multiplication (student-specific operands)
    const [addA, addB] = grading.add;
    const [mulA, mulB] = grading.mul;
    await clearCalc();
    const addOk = await clickSequence([...digitSeq(addA), ['+'], ...digitSeq(addB), ['=']]);
    const addVal = await getDisplayValue();
    await clearCalc();
    const mulOk = await clickSequence([...digitSeq(mulA), ['*', '×', 'x'], ...digitSeq(mulB), ['=']]);
    const mulVal = await getDisplayValue();
    const c3Pass = addOk && mulOk && addVal === String(addA + addB) && mulVal === String(mulA * mulB);
    criteria.push({
      id: 'add-mul',
      name: 'Addition & Multiplication',
      passed: c3Pass,
      points: c3Pass ? 1 : 0,
      maxPoints: 1,
      details: c3Pass
        ? `${addA} + ${addB} = ${addA + addB} and ${mulA} * ${mulB} = ${mulA * mulB} passed.`
        : `${addA}+${addB}="${addVal}" (expected ${addA + addB}), ${mulA}*${mulB}="${mulVal}" (expected ${mulA * mulB}).`,
    });

    // Criterion 4: Subtraction, Division & Clear (student-specific operands)
    const [subA, subB] = grading.sub;
    const [divA, divB] = grading.div;
    await clearCalc();
    const subOk = await clickSequence([...digitSeq(subA), ['-', '−'], ...digitSeq(subB), ['=']]);
    const subVal = await getDisplayValue();
    await clearCalc();
    const divOk = await clickSequence([...digitSeq(divA), ['/', '÷'], ...digitSeq(divB), ['=']]);
    const divVal = await getDisplayValue();
    await clearCalc();
    const clearedVal = await getDisplayValue();
    const clearWorks = clearedVal === '0' || clearedVal === '';
    const c4Pass = subOk && divOk && subVal === String(subA - subB) && divVal === String(divA / divB) && clearWorks;
    criteria.push({
      id: 'sub-div-clear',
      name: 'Subtraction, Division & Clear',
      passed: c4Pass,
      points: c4Pass ? 1 : 0,
      maxPoints: 1,
      details: c4Pass
        ? `${subA} - ${subB} = ${subA - subB}, ${divA} / ${divB} = ${divA / divB}, and Clear reset passed.`
        : `${subA}-${subB}="${subVal}", ${divA}/${divB}="${divVal}", after Clear="${clearedVal}".`,
    });

    // Criterion 5: Decimals & Division by Zero Safety (student-specific operands)
    const [decA, decB] = grading.dec;
    const decExpected = String(parseFloat(decA) + parseFloat(decB));
    await clearCalc();
    const decOk = await clickSequence([...digitSeq(decA), ['+'], ...digitSeq(decB), ['=']]);
    const decVal = await getDisplayValue();
    await clearCalc();
    const divZeroOk = await clickSequence([...digitSeq(grading.divZeroDividend), ['/', '÷'], ['0'], ['=']]);
    const divZeroVal = await getDisplayValue();
    await clearCalc();
    const duplicateDecimalOk = await clickSequence([['1'], ['.'], ['.'], ['2']]);
    const duplicateDecimalVal = await getDisplayValue();
    await clearCalc();
    const recoveryOk = await clickSequence([['2'], ['+'], ['3'], ['=']]);
    const recoveryVal = await getDisplayValue();
    const decPassed = decOk && (decVal === decExpected || decVal === `${decExpected}.0`);
    const divZeroSafe =
      divZeroOk &&
      divZeroVal.trim().toLowerCase() === 'error';
    const c5Pass = decPassed && divZeroSafe && duplicateDecimalOk && duplicateDecimalVal === '1.2' &&
      recoveryOk && recoveryVal === '5' && pageErrors.length === 0;
    criteria.push({
      id: 'edge-cases',
      name: 'Decimals & Division-by-Zero Handling',
      passed: c5Pass,
      points: c5Pass ? 1 : 0,
      maxPoints: 1,
      details: c5Pass
        ? `${decA} + ${decB} = ${decExpected}; division by zero shows Error; repeated decimal and Clear recovery passed.`
        : `${decA}+${decB}="${decVal}" (expected ${decExpected}), ${grading.divZeroDividend}/0="${divZeroVal}" (expected Error), 1..2="${duplicateDecimalVal}" (expected 1.2), after Clear 2+3="${recoveryVal}" (expected 5), pageErrors=${pageErrors.length}.`,
    });

    const score = criteria.reduce((sum, c) => sum + c.points, 0);

    return {
      score,
      maxScore: 5,
      criteria,
      pageErrors,
      gradedAt: new Date().toISOString(),
    };
  } finally {
    if (deadline) clearTimeout(deadline);
    try {
      if (browser) await browser.close();
    } finally {
      await new Promise<void>((res) => server.close(() => res()));
    }
  }
}

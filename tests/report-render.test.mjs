import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
let hasChrome = true;
try { await access(chromePath); } catch { hasChrome = false; }
process.env.CHROME_PATH = chromePath;
process.env.AUTH_SECRET = 'a'.repeat(64);

const directory = await mkdtemp(path.join(process.cwd(), 'node_modules', '.lab-report-render-'));
const bundle = async (entry, name) => {
  const output = path.join(directory, `${name}.mjs`);
  await build({ entryPoints: [entry], outfile: output,
    bundle: true, platform: 'node', format: 'esm', packages: 'external' });
  return import(pathToFileURL(output).href);
};

test('calculator rejects Infinity but accepts taught edge cases', { skip: !hasChrome }, async () => {
  try {
    const { gradeCalculatorWithPlaywright } = await bundle('src/lib/playwright-grader.ts', 'grader');
    const html = `<html><body><h1>CALC-TEST</h1><div id="display">0</div>
      ${[...'0123456789.+-*/='].map((value) => `<button>${value}</button>`).join('')}
      <button>C</button><script src="main.js"></script></body></html>`;
    const js = `let display = '0', left = null, op = null, fresh = false;
      const out = document.querySelector('#display');
      document.querySelectorAll('button').forEach(button => button.onclick = () => {
        const key = button.textContent;
        if (key === 'C') { display = '0'; left = null; op = null; fresh = false; }
        else if ('0123456789'.includes(key) || key === '.') {
          if (key === '.' && display.includes('.')) return;
          display = fresh || display === 'Error' ? (key === '.' ? '0.' : key) :
            display === '0' && key !== '.' ? key : display + key;
          fresh = false;
        } else if ('+-*/'.includes(key)) { left = Number(display); op = key; fresh = true; }
        else if (key === '=' && op) {
          const right = Number(display);
          display = op === '+' ? String(left + right) : op === '-' ? String(left - right) :
            op === '*' ? String(left * right) : right === 0 ? ZERO_RESULT : String(left / right);
          fresh = true; op = null;
        }
        out.textContent = display;
      });`;
    const grading = { code: 'CALC-TEST', digitEntry: '42', add: [12, 7],
      mul: [8, 3], sub: [15, 4], div: [20, 4], dec: ['1.5', '2.5'], divZeroDividend: 5 };
    const correct = await gradeCalculatorWithPlaywright({ html, css: '', js: js.replace('ZERO_RESULT', "'Error'") }, grading);
    assert.equal(correct.score, 5, JSON.stringify(correct.criteria));
    const wrong = await gradeCalculatorWithPlaywright({ html, css: '', js: js.replace('ZERO_RESULT', "'Infinity'") }, grading);
    assert.equal(wrong.score, 4, JSON.stringify(wrong.criteria));
    assert.equal(wrong.criteria.find((criterion) => criterion.id === 'edge-cases').passed, false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('long report paginates integrity evidence and preserves every page', { skip: !hasChrome }, async () => {
  try {
    const { generateNonEditableReportPdf } = await bundle('src/lib/pdf-report.ts', 'pdf');
    const now = new Date().toISOString();
    const pdf = await generateNonEditableReportPdf({
      user: { sub: 'student-one', email: 'one@example.org', name: 'One', rollNo: '17', mode: 'practice', provider: 'google' },
      grade: { purpose: 'grade', mode: 'practice', sub: 'student-one', email: 'one@example.org',
        sourceHash: 'a'.repeat(64), scoringHash: 'b'.repeat(64), score: 5, maxScore: 5,
        criteria: [], gradedAt: now, iat: Date.now(), exp: Date.now() + 60_000 },
      completedLessons: [], files: [{ path: 'index.html', content: 'x'.repeat(1000) }],
      cheatEvents: Array.from({ length: 300 }, (_, index) => ({ at: now,
        type: 'camera-change', detail: `Event ${index}: ${'long detail '.repeat(15)}` })),
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const pages = [...pdf.toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length;
    assert.ok(pages >= 28, `Expected report, structure, source and 25 integrity pages; got ${pages}`);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

import {
  getArrowVariant,
  getArraysVariant,
  getAsyncVariant,
  getCalculatorCode,
  getCalculatorCssVariant,
  getClassesVariant,
  getConditionalsVariant,
  getDomVariant,
  getExternalScriptVariant,
  getFetchVariant,
  getFunctionsVariant,
  getLoopsVariant,
  getModulesVariant,
  getObjectsVariant,
  getOperatorsVariant,
  getPromisesVariant,
  getScriptInlineVariant,
  getVariablesVariant,
} from './variants';
import { exerciseFetchRequests, resetExerciseFetch, SandboxDocument, setExerciseFetchMode } from './exercise-sandbox';

export interface TestResult {
  passed: boolean;
  checks: { name: string; ok: boolean; message: string }[];
}

function setSandboxDocument(markup: string): SandboxDocument {
  const sandboxDocument = new SandboxDocument(markup);
  (globalThis as unknown as { document: SandboxDocument }).document = sandboxDocument;
  return sandboxDocument;
}

function randomFetchFixture(id: number): { id: number; name: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return { id, name: `Student ${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}` };
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return !!value && typeof (value as { then?: unknown }).then === 'function';
}

function getFile(files: Record<string, string>, name: string): string {
  return files[`/${name}`] ?? files[name] ?? '';
}

function runJsModule(code: string, returnExpr: string): unknown {
  const cleaned = code
    .replace(/^\s*import\s+.*?from\s+['"].*?['"];?\s*$/gm, '')
    .replace(/export\s+default\s+/g, '')
    .replace(/export\s+(?=(const|let|var|function|class)\b)/g, '');
  const fn = new Function(`${cleaned}\n;return (${returnExpr});`);
  return fn();
}

export async function evaluateExercise(lessonId: string, files: Record<string, string>, studentSub?: string): Promise<TestResult> {
  // Per-student variant seed: stable for this student account, different for
  // every other student (see src/lib/variants.ts).
  const sub = studentSub || 'anonymous-student';
  const js = getFile(files, 'main.js');
  const html = getFile(files, 'index.html');
  const css = getFile(files, 'style.css');

  try {
    switch (lessonId) {
      case 'variables-and-types': {
        const res = runJsModule(
          js,
          '{ studentName: typeof studentName !== "undefined" ? studentName : undefined, age: typeof age !== "undefined" ? age : undefined, isEnrolled: typeof isEnrolled !== "undefined" ? isEnrolled : undefined }'
        ) as Record<string, unknown>;
        const v = getVariablesVariant(sub);
        const checks = [
          {
            name: `studentName equals your personal value "${v.studentName}"`,
            ok: res.studentName === v.studentName,
            message: `Got ${JSON.stringify(res.studentName)} — use your exact values from the blue box above`,
          },
          {
            name: `age equals your personal value ${v.age}`,
            ok: res.age === v.age,
            message: `Got ${JSON.stringify(res.age)} — use your exact values from the blue box above`,
          },
          {
            name: 'isEnrolled is a boolean (true)',
            ok: res.isEnrolled === true,
            message: `Got ${JSON.stringify(res.isEnrolled)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'operators-and-expressions': {
        const res = runJsModule(
          js,
          '{ sum: typeof sum !== "undefined" ? sum : undefined, product: typeof product !== "undefined" ? product : undefined, isAdult: typeof isAdult !== "undefined" ? isAdult : undefined, summary: typeof summary !== "undefined" ? summary : undefined }'
        ) as Record<string, unknown>;
        const v = getOperatorsVariant(sub);
        const expectedSum = v.a + v.b;
        const expectedProduct = v.c * v.d;
        const expectedAdult = v.age >= 18;
        const checks = [
          {
            name: `sum equals ${v.a} + ${v.b} (${expectedSum})`,
            ok: res.sum === expectedSum,
            message: `Expected ${expectedSum}, got ${JSON.stringify(res.sum)} — use your numbers from the blue box`,
          },
          {
            name: `product equals ${v.c} * ${v.d} (${expectedProduct})`,
            ok: res.product === expectedProduct,
            message: `Expected ${expectedProduct}, got ${JSON.stringify(res.product)} — use your numbers from the blue box`,
          },
          {
            name: `isAdult is ${expectedAdult} (your age ${v.age} >= 18)`,
            ok: res.isAdult === expectedAdult,
            message: `Expected ${expectedAdult}, got ${JSON.stringify(res.isAdult)}`,
          },
          {
            name: `summary includes "${expectedSum}" and "${expectedProduct}"`,
            ok:
              typeof res.summary === 'string' &&
              res.summary.includes(String(expectedSum)) &&
              res.summary.includes(String(expectedProduct)),
            message: `Got ${JSON.stringify(res.summary)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'conditionals': {
        const classify = runJsModule(
          js,
          'typeof classifyNumber === "function" ? classifyNumber : null'
        ) as ((n: number) => string) | null;
        if (!classify) {
          return {
            passed: false,
            checks: [{ name: 'classifyNumber function exists', ok: false, message: 'Define function classifyNumber(n)' }],
          };
        }
        const v = getConditionalsVariant(sub);
        const posRes = classify(v.positive);
        const negRes = classify(v.negative);
        const zeroRes = classify(0);
        const checks = [
          {
            name: `classifyNumber(${v.positive}) === "positive"`,
            ok: posRes === 'positive',
            message: `Got ${JSON.stringify(posRes)}`,
          },
          {
            name: `classifyNumber(${v.negative}) === "negative"`,
            ok: negRes === 'negative',
            message: `Got ${JSON.stringify(negRes)}`,
          },
          {
            name: 'classifyNumber(0) === "zero"',
            ok: zeroRes === 'zero',
            message: `Got ${JSON.stringify(zeroRes)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'loops': {
        const sumToN = runJsModule(js, 'typeof sumToN === "function" ? sumToN : null') as ((n: number) => number) | null;
        if (!sumToN) {
          return {
            passed: false,
            checks: [{ name: 'sumToN function exists', ok: false, message: 'Define function sumToN(n)' }],
          };
        }
        const v = getLoopsVariant(sub);
        const expected = (n: number) => (n <= 0 ? 0 : (n * (n + 1)) / 2);
        const r1 = sumToN(v.n1);
        const r2 = sumToN(v.n2);
        const r0 = sumToN(0);
        const checks = [
          { name: `sumToN(${v.n1}) === ${expected(v.n1)}`, ok: r1 === expected(v.n1), message: `Got ${JSON.stringify(r1)}` },
          { name: `sumToN(${v.n2}) === ${expected(v.n2)}`, ok: r2 === expected(v.n2), message: `Got ${JSON.stringify(r2)}` },
          { name: 'sumToN(0) === 0', ok: r0 === 0, message: `Got ${JSON.stringify(r0)}` },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'functions': {
        const calculate = runJsModule(
          js,
          'typeof calculate === "function" ? calculate : null'
        ) as ((a: number, b: number, op: string) => number | string) | null;
        if (!calculate) {
          return {
            passed: false,
            checks: [{ name: 'calculate function exists', ok: false, message: 'Define function calculate(a, b, op)' }],
          };
        }
        const v = getFunctionsVariant(sub);
        const expAdd = calculate(v.a, v.b, '+');
        const expSub = calculate(v.a, v.b, '-');
        const expMul = calculate(v.a, v.b, '*');
        const expDiv = calculate(v.a, v.b, '/');
        const checks = [
          { name: `calculate(${v.a}, ${v.b}, "+") === ${v.a + v.b}`, ok: expAdd === v.a + v.b, message: `Got ${expAdd}` },
          { name: `calculate(${v.a}, ${v.b}, "-") === ${v.a - v.b}`, ok: expSub === v.a - v.b, message: `Got ${expSub}` },
          { name: `calculate(${v.a}, ${v.b}, "*") === ${v.a * v.b}`, ok: expMul === v.a * v.b, message: `Got ${expMul}` },
          { name: `calculate(${v.a}, ${v.b}, "/") === ${v.a / v.b}`, ok: expDiv === v.a / v.b, message: `Got ${expDiv}` },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'arrays': {
        const doubleEvens = runJsModule(
          js,
          'typeof doubleEvens === "function" ? doubleEvens : null'
        ) as ((nums: number[]) => number[]) | null;
        if (!doubleEvens) {
          return {
            passed: false,
            checks: [{ name: 'doubleEvens function exists', ok: false, message: 'Define function doubleEvens(nums)' }],
          };
        }
        const v = getArraysVariant(sub);
        const expectedFor = (nums: number[]) => nums.filter((n) => n % 2 === 0).map((n) => n * 2);
        const r1 = doubleEvens(v.arr1);
        const r2 = doubleEvens(v.arr2);
        const checks = [
          {
            name: `doubleEvens(${JSON.stringify(v.arr1)}) returns ${JSON.stringify(expectedFor(v.arr1))}`,
            ok: JSON.stringify(r1) === JSON.stringify(expectedFor(v.arr1)),
            message: `Got ${JSON.stringify(r1)}`,
          },
          {
            name: `doubleEvens(${JSON.stringify(v.arr2)}) returns ${JSON.stringify(expectedFor(v.arr2))}`,
            ok: JSON.stringify(r2) === JSON.stringify(expectedFor(v.arr2)),
            message: `Got ${JSON.stringify(r2)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'objects': {
        const calcObj = runJsModule(
          js,
          'typeof calculatorState !== "undefined" ? calculatorState : null'
        ) as { currentValue?: number; add?: (n: number) => number; reset?: () => number } | null;
        if (!calcObj || typeof calcObj !== 'object') {
          return {
            passed: false,
            checks: [{ name: 'calculatorState object exists', ok: false, message: 'Define calculatorState object' }],
          };
        }
        const v = getObjectsVariant(sub);
        const hasMethods = typeof calcObj.add === 'function' && typeof calcObj.reset === 'function';
        let addRes: unknown = null;
        let resetRes: unknown = null;
        if (hasMethods) {
          calcObj.reset!();
          calcObj.add!(v.x);
          addRes = calcObj.add!(v.y);
          resetRes = calcObj.reset!();
        }
        const checks = [
          { name: 'calculatorState has add() and reset() methods', ok: hasMethods, message: hasMethods ? 'OK' : 'Missing methods' },
          { name: `reset() -> add(${v.x}) -> add(${v.y}) results in ${v.x + v.y}`, ok: addRes === v.x + v.y, message: `Got ${JSON.stringify(addRes)}` },
          { name: 'reset() resets currentValue to 0', ok: resetRes === 0 && calcObj.currentValue === 0, message: `Got ${JSON.stringify(calcObj.currentValue)}` },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'dom-and-events': {
        const container = document.createElement('div');
        container.innerHTML = `<button id="inc-btn">+1</button><span id="count-display">0</span>`;
        const setupCounter = runJsModule(
          js,
          'typeof setupClickCounter === "function" ? setupClickCounter : null'
        ) as ((root: HTMLElement) => void) | null;
        if (!setupCounter) {
          return {
            passed: false,
            checks: [{ name: 'setupClickCounter(root) exists', ok: false, message: 'Define setupClickCounter(root)' }],
          };
        }
        setupCounter(container);
        const btn = container.querySelector('#inc-btn') as HTMLButtonElement | null;
        const disp = container.querySelector('#count-display');
        const v = getDomVariant(sub);
        for (let i = 0; i < v.clicks; i++) btn?.click();
        const afterClicks = disp?.textContent?.trim();
        const checks = [
          {
            name: `Clicking #inc-btn ${v.clicks} time(s) updates #count-display to "${v.clicks}"`,
            ok: afterClicks === String(v.clicks),
            message: `Got ${JSON.stringify(afterClicks)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'calculator-html': {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const display = doc.querySelector('#display');
        const buttons = Array.from(doc.querySelectorAll('button')).map((b) => b.textContent?.trim() || '');
        const hasDigits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].every((d) => buttons.includes(d));
        const hasOps = ['+', '-', '*', '/', '=', 'C', '.'].every((op) => buttons.includes(op));
        const code = getCalculatorCode(sub);
        const hasCode = (doc.body?.textContent || '').includes(code);
        const checks = [
          { name: 'Has #display element', ok: Boolean(display), message: display ? 'Found #display' : 'Missing #display' },
          { name: 'Has all digit buttons 0-9', ok: hasDigits, message: hasDigits ? 'All 0-9 present' : 'Missing one or more digits' },
          { name: 'Has +, -, *, /, =, C, . buttons', ok: hasOps, message: hasOps ? 'All operator/control buttons present' : 'Missing one or more operator/control buttons' },
          { name: `Shows your personal calculator code ${code} in a heading`, ok: hasCode, message: hasCode ? 'Personal code found' : `Add a heading containing ${code} (see the blue box above)` },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'calculator-css': {
        const cssCodeOnly = css.replace(/\/\*[\s\S]*?\*\//g, '');
        const hasGrid = /display\s*:\s*grid/i.test(cssCodeOnly);
        const hasDisplayStyle = /#display|\.display/i.test(cssCodeOnly);
        const hasButtonStyle = /button/i.test(cssCodeOnly);
        const assigned = getCalculatorCssVariant(sub);
        const hasAssignedColor = cssCodeOnly.toLowerCase().includes(assigned.hex.toLowerCase());
        const checks = [
          { name: 'Uses CSS Grid (display: grid) for button layout', ok: hasGrid, message: hasGrid ? 'Found display: grid' : 'Add display: grid to your button container' },
          { name: 'Styles #display', ok: hasDisplayStyle, message: hasDisplayStyle ? 'Found #display styles' : 'Add styles for #display' },
          { name: 'Styles button elements', ok: hasButtonStyle, message: hasButtonStyle ? 'Found button styles' : 'Add styles for button' },
          { name: `Uses your assigned color ${assigned.hex} (${assigned.name})`, ok: hasAssignedColor, message: hasAssignedColor ? 'Assigned color found' : `Add ${assigned.hex} somewhere in style.css (see the blue box above)` },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'script-tag-inline': {
        const scriptMatch = html.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
        const scriptCode = scriptMatch ? scriptMatch[1] : '';
        const phrase = getScriptInlineVariant(sub).phrase;
        const scriptIdx = html.toLowerCase().indexOf('<script');
        const bodyCloseIdx = html.toLowerCase().indexOf('</body>');
        const messageIdx = html.toLowerCase().indexOf('id="message"');
        const testDocument = setSandboxDocument(html);
        const logs: unknown[][] = [];
        const originalLog = console.log;
        console.log = (...values: unknown[]) => { logs.push(values); };
        let runtimeError = '';
        try {
          if (scriptMatch && messageIdx >= 0 && scriptIdx > messageIdx) new Function(scriptCode)();
        } catch (error) {
          runtimeError = error instanceof Error ? error.message : String(error);
        } finally {
          console.log = originalLog;
        }
        const messageText = testDocument.getElementById('message')?.textContent?.trim() || '';
        const checks = [
          {
            name: 'Has a <script> tag with JavaScript inside',
            ok: Boolean(scriptMatch) && scriptCode.trim().length > 0,
            message: scriptMatch ? 'Found inline script' : 'No inline <script> block found',
          },
          {
            name: 'Script is placed just before </body>',
            ok: scriptIdx >= 0 && bodyCloseIdx > scriptIdx,
            message: scriptIdx >= 0 && bodyCloseIdx > scriptIdx ? 'Script before </body>' : 'Move the <script> tag before </body>',
          },
          {
            name: 'Script finds #message, changes its text, and logs to console',
            ok: messageText === phrase && logs.length > 0 && !runtimeError,
            message: runtimeError || `After the script ran, #message was ${JSON.stringify(messageText)}; console.log calls: ${logs.length}.`,
          },
          {
            name: `Script sets the text to your personal phrase "${phrase}"`,
            ok: messageText === phrase,
            message: `Expected #message to show "${phrase}" after the inline script ran; got ${JSON.stringify(messageText)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'external-script-file': {
        const scriptTag = html.match(/<script[^>]*\bsrc\s*=\s*["']main\.js["'][^>]*>/i)?.[0] || '';
        const hasDefer = /\bdefer\b/i.test(scriptTag);
        const scriptIdx = html.toLowerCase().indexOf('<script');
        const messageIdx = html.toLowerCase().indexOf('id="message"');
        const canRunAtThisPosition = hasDefer || (scriptIdx >= 0 && messageIdx >= 0 && scriptIdx > messageIdx);
        const testDocument = setSandboxDocument(html);
        const logs: unknown[][] = [];
        const originalLog = console.log;
        console.log = (...values: unknown[]) => { logs.push(values); };
        let runtimeError = '';
        try {
          if (scriptTag && canRunAtThisPosition) runJsModule(js, 'undefined');
        } catch (error) {
          runtimeError = error instanceof Error ? error.message : String(error);
        } finally {
          console.log = originalLog;
        }
        const messageText = testDocument.getElementById('message')?.textContent?.trim() || '';
        const phrase = getExternalScriptVariant(sub).phrase;
        const checks = [
          {
            name: 'Links main.js with <script src="main.js">',
            ok: Boolean(scriptTag),
            message: scriptTag ? 'Found script tag for main.js' : 'Add <script src="main.js" ...>',
          },
          {
            name: 'Script loads safely (defer attribute, or placed after #message)',
            ok: hasDefer || (scriptIdx >= 0 && messageIdx >= 0 && scriptIdx > messageIdx),
            message: hasDefer ? 'defer present' : 'Add defer, or move the script tag after the #message element',
          },
          {
            name: 'main.js finds #message, changes its text, and logs to console',
            ok: canRunAtThisPosition && messageText === phrase && logs.length > 0 && !runtimeError,
            message: runtimeError || `After main.js ran, #message was ${JSON.stringify(messageText)}; console.log calls: ${logs.length}.`,
          },
          {
            name: `Running main.js sets #message to your personal phrase "${phrase}"`,
            ok: messageText === phrase,
            message: `Expected #message to show "${phrase}" after main.js ran; got ${JSON.stringify(messageText)}`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'arrow-functions': {
        const codeOnly = js.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const greet = runJsModule(js, 'typeof greet === "function" ? greet : null') as ((name: string) => string) | null;
        const doubleAll = runJsModule(js, 'typeof doubleAll === "function" ? doubleAll : null') as ((nums: number[]) => number[]) | null;
        const arrowCount = (codeOnly.match(/=>/g) || []).length;
        const v = getArrowVariant(sub);
        const greetOut = greet ? greet(v.name) : null;
        const doubleOut = doubleAll ? doubleAll(v.arr) : null;
        const checks = [
          {
            name: `greet("${v.name}") returns "Hello, ${v.name}!"`,
            ok: greetOut === `Hello, ${v.name}!`,
            message: greet ? `greet("${v.name}") returned ${JSON.stringify(greetOut)}` : 'greet is not defined as a function',
          },
          {
            name: `doubleAll(${JSON.stringify(v.arr)}) returns ${JSON.stringify(v.arr.map((n) => n * 2))}`,
            ok: JSON.stringify(doubleOut) === JSON.stringify(v.arr.map((n) => n * 2)),
            message: doubleAll ? `doubleAll(${JSON.stringify(v.arr)}) returned ${JSON.stringify(doubleOut)}` : 'doubleAll is not defined as a function',
          },
          {
            name: 'Uses arrow function syntax (at least 2 arrows)',
            ok: arrowCount >= 2,
            message: `Found ${arrowCount} arrow function(s); expected at least 2 (greet + map callback)`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'promises': {
        const fns = runJsModule(
          js,
          '{ delay: typeof delay === "function" ? delay : null, fetchStatus: typeof fetchStatus === "function" ? fetchStatus : null, failWithError: typeof failWithError === "function" ? failWithError : null, chainExample: typeof chainExample === "function" ? chainExample : null }'
        ) as Record<string, ((...args: any[]) => unknown) | null>;
        const isThenable = (v: unknown): boolean => !!v && typeof (v as { then?: unknown }).then === 'function';
        const pv = getPromisesVariant(sub);
        const start = performance.now();
        const delayP = fns.delay?.(pv.delayMs);
        const delayIsPromise = isThenable(delayP);
        const delayValue = await Promise.resolve(delayP).catch(() => undefined);
        const delayMs = performance.now() - start;
        const statusP = fns.fetchStatus?.();
        const statusIsPromise = isThenable(statusP);
        const statusValue = await Promise.resolve(statusP).catch(() => undefined);
        const failP = fns.failWithError?.();
        const failIsPromise = isThenable(failP);
        const failure = await Promise.resolve(failP).then(() => null, (error) => error);
        const chainP = fns.chainExample?.();
        const chainIsPromise = isThenable(chainP);
        const chainValue = await Promise.resolve(chainP).catch(() => undefined);
        const checks = [
          {
            name: `delay(${pv.delayMs}) resolves after the delay with the expected message`,
            ok: delayIsPromise && delayValue === `Waited ${pv.delayMs}ms` && delayMs >= Math.max(1, pv.delayMs - 2),
            message: `Resolved ${JSON.stringify(delayValue)} after ${Math.round(delayMs)}ms.`,
          },
          {
            name: `fetchStatus() resolves to your code word "${pv.codeWord}"`,
            ok: statusIsPromise && statusValue === pv.codeWord,
            message: `Resolved ${JSON.stringify(statusValue)}.`,
          },
          {
            name: 'failWithError() returns a rejected Promise with an Error',
            ok: failIsPromise && failure instanceof Error && failure.message === 'Something went wrong',
            message: failure instanceof Error ? `${failure.name}: ${failure.message}` : 'The call did not reject with the expected Error.',
          },
          {
            name: 'chainExample() resolves to 20 after both transformations',
            ok: chainIsPromise && chainValue === 20,
            message: `Resolved ${JSON.stringify(chainValue)}.`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'async-await': {
        const fns = runJsModule(
          js,
          '{ waitAndGreet: typeof waitAndGreet === "function" ? waitAndGreet : null, getValue: typeof getValue === "function" ? getValue : null, safeFetch: typeof safeFetch === "function" ? safeFetch : null }'
        ) as Record<string, ((...args: any[]) => unknown) | null>;
        const av = getAsyncVariant(sub);
        const isAsyncFn = (fn: unknown) => typeof fn === 'function' && (fn as { constructor?: { name?: string } }).constructor?.name === 'AsyncFunction';
        const start = performance.now();
        const greetP = fns.waitAndGreet?.(av.name);
        const greetIsPromise = isThenable(greetP);
        const greetValue = await Promise.resolve(greetP).catch(() => undefined);
        const greetMs = performance.now() - start;
        const valueP = fns.getValue?.();
        const valueIsPromise = isThenable(valueP);
        const valueResult = await Promise.resolve(valueP).catch(() => undefined);

        let rejectionObserved = 0;
        const originalReject = Promise.reject;
        Promise.reject = ((reason: unknown) => ({
          then(_onFulfilled: unknown, onRejected: unknown) {
            if (typeof onRejected !== 'function') return originalReject(reason);
            rejectionObserved++;
            return Promise.resolve().then(() => (onRejected as (reason: unknown) => unknown)(reason));
          },
        })) as typeof Promise.reject;
        let safeValue: unknown;
        let safeError: unknown;
        try { safeValue = await fns.safeFetch?.(); } catch (error) { safeError = error; }
        finally { Promise.reject = originalReject; }
        const checks = [
          {
            name: 'waitAndGreet is an async function',
            ok: isAsyncFn(fns.waitAndGreet) && greetIsPromise,
            message: 'Declare it with async: async function waitAndGreet(...)',
          },
          {
            name: `waitAndGreet("${av.name}") resolves to the expected greeting after waiting`,
            ok: greetValue === `Hello, ${av.name}!` && greetMs >= 7,
            message: `Resolved ${JSON.stringify(greetValue)} after ${Math.round(greetMs)}ms.`,
          },
          {
            name: `getValue() resolves to your personal number ${av.magic}`,
            ok: isAsyncFn(fns.getValue) && valueIsPromise && valueResult === av.magic,
            message: `Resolved ${JSON.stringify(valueResult)}.`,
          },
          {
            name: `safeFetch catches the rejected Promise and resolves to "${av.fallbackWord}"`,
            ok: isAsyncFn(fns.safeFetch) && rejectionObserved > 0 && safeValue === av.fallbackWord && safeError === undefined,
            message: safeError instanceof Error ? safeError.message : `Resolved ${JSON.stringify(safeValue)}; rejected Promise awaited: ${rejectionObserved > 0}.`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'classes': {
        const codeOnly = js.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const Student = runJsModule(
          js,
          'typeof Student !== "undefined" ? Student : null'
        ) as
          | (new (
              name: string,
              rollNo: string
            ) => { name?: string; rollNo?: string; getDetails?: () => string; isPassing?: (m: number) => boolean })
          | null;
        const cv = getClassesVariant(sub);
        let inst: { name?: string; rollNo?: string; getDetails?: () => string; isPassing?: (m: number) => boolean } | null = null;
        try {
          inst = Student ? new Student(cv.name, cv.rollNo) : null;
        } catch {
          inst = null;
        }
        const checks = [
          {
            name: 'Student is declared as a class',
            ok: /\bclass\s+Student\b/.test(codeOnly) && typeof Student === 'function',
            message: 'Declare it with: class Student { constructor(name, rollNo) { ... } }',
          },
          {
            name: 'constructor stores name and rollNo on the instance',
            ok: !!inst && inst.name === cv.name && inst.rollNo === cv.rollNo,
            message: `Got name=${JSON.stringify(inst?.name)}, rollNo=${JSON.stringify(inst?.rollNo)} — use this.name = name and this.rollNo = rollNo in the constructor`,
          },
          {
            name: 'getDetails() returns "Name (RollNo)"',
            ok: !!inst && typeof inst.getDetails === 'function' && inst.getDetails() === `${cv.name} (${cv.rollNo})`,
            message: `Got ${JSON.stringify(inst?.getDetails?.())} — expected "${cv.name} (${cv.rollNo})"`,
          },
          {
            name: 'isPassing(40) is true and isPassing(39) is false',
            ok: !!inst && typeof inst.isPassing === 'function' && inst.isPassing(40) === true && inst.isPassing(39) === false,
            message: 'Return marks >= 40 from isPassing(marks)',
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'modules': {
        const helper = getFile(files, 'helper.js');
        const html = getFile(files, 'index.html');
        const strip = (s: string) => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const helperCode = strip(helper);
        const mainCode = strip(js);
        const total = runJsModule(
          `${helper}\n${js}`,
          'typeof getTotal === "function" ? getTotal() : null'
        );
        const checks = [
          {
            name: 'helper.js exports add()',
            ok: /export\s+function\s+add\s*\(/.test(helperCode),
            message: 'In helper.js write: export function add(a, b) { return a + b; }',
          },
          {
            name: 'helper.js exports multiply()',
            ok: /export\s+function\s+multiply\s*\(/.test(helperCode),
            message: 'In helper.js write: export function multiply(a, b) { return a * b; }',
          },
          {
            name: "main.js imports add and multiply from './helper.js'",
            ok:
              /import\s*\{[^}]*\badd\b[^}]*\}\s*from\s*['"]\.\/helper\.js['"]/.test(mainCode) &&
              /import\s*\{[^}]*\bmultiply\b[^}]*\}\s*from\s*['"]\.\/helper\.js['"]/.test(mainCode),
            message: "At the top of main.js write: import { add, multiply } from './helper.js';",
          },
          {
            name: 'index.html loads main.js with type="module"',
            ok: /type\s*=\s*["']module["']/.test(html),
            message: 'Change the script tag to: <script type="module" src="main.js"></script>',
          },
          {
            name: `getTotal() returns add(${getModulesVariant(sub).a}, ${getModulesVariant(sub).b}) + multiply(${getModulesVariant(sub).c}, ${getModulesVariant(sub).d})`,
            ok: total === getModulesVariant(sub).a + getModulesVariant(sub).b + getModulesVariant(sub).c * getModulesVariant(sub).d,
            message: `Got ${JSON.stringify(total)} — getTotal() must use YOUR numbers from the blue box with the imported helpers`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      case 'fetch-api': {
        const fns = runJsModule(
          js,
          '{ loadUser: typeof loadUser === "function" ? loadUser : null, loadUserName: typeof loadUserName === "function" ? loadUserName : null }'
        ) as Record<string, ((...args: any[]) => unknown) | null>;
        const isAsyncFn = (f: unknown): boolean =>
          typeof f === 'function' && (f as { constructor?: { name?: string } }).constructor?.name === 'AsyncFunction';
        const variant = getFetchVariant(sub);
        const fixture = randomFetchFixture(variant.userId);
        resetExerciseFetch(fixture);
        const userResult = await Promise.resolve(fns.loadUser?.(variant.userId)).then((value) => value, (error: unknown) => ({ error }));
        const expectedUrl = `https://jsonplaceholder.typicode.com/users/${variant.userId}`;
        const successRequests = exerciseFetchRequests();
        setExerciseFetchMode('not-found');
        const notFound = await Promise.resolve(fns.loadUser?.(variant.userId)).then(() => null, (error: unknown) => error);
        const fallbackResult = await Promise.resolve(fns.loadUserName?.(variant.userId)).then((value) => value, (error: unknown) => ({ error }));
        const failureRequests = exerciseFetchRequests().slice(successRequests.length);
        const checks = [
          {
            name: 'loadUser is an async function',
            ok: isAsyncFn(fns.loadUser),
            message: 'Declare it with: async function loadUser(id) { ... }',
          },
          {
            name: 'loadUserName is an async function',
            ok: isAsyncFn(fns.loadUserName),
            message: 'Declare it with: async function loadUserName(id) { ... }',
          },
          {
            name: `loadUser fetches the requested user ${variant.userId} and returns parsed JSON`,
            ok: isAsyncFn(fns.loadUser) && !!userResult && !('error' in (userResult as object)) &&
              (userResult as { id?: number; name?: string }).id === fixture.id &&
              (userResult as { name?: string }).name === fixture.name &&
              successRequests.length === 1 && successRequests[0] === expectedUrl,
            message: `Request log: ${JSON.stringify(successRequests)}; returned ${JSON.stringify(userResult)}.`,
          },
          {
            name: 'loadUser rejects a 404 response instead of treating it as user data',
            ok: notFound instanceof Error && failureRequests[0] === expectedUrl,
            message: notFound instanceof Error ? `${notFound.name}: ${notFound.message}` : `Got ${JSON.stringify(notFound)}.`,
          },
          {
            name: `loadUserName handles the 404 response and returns "${variant.fallbackWord}"`,
            ok: isAsyncFn(fns.loadUserName) && fallbackResult === variant.fallbackWord && failureRequests.length === 2 && failureRequests[1] === expectedUrl,
            message: `Request log: ${JSON.stringify(failureRequests)}; resolved ${JSON.stringify(fallbackResult)}.`,
          },
        ];
        return { passed: checks.every((c) => c.ok), checks };
      }

      default:
        return { passed: false, checks: [{ name: 'Unknown lesson', ok: false, message: lessonId }] };
    }
  } catch (err) {
    return {
      passed: false,
      checks: [
        {
          name: 'Code execution without syntax/runtime errors',
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

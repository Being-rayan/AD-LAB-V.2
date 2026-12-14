# LESSONS.md — Lessons, coding exercises & projects: authoring guide

This file holds everything about **teaching content**: how lessons are structured,
how coding exercises are checked, how per-student variants work, and how to add
lessons or a graded project. It was split out of AGENTS.md; the reusable engine,
auth/security, state, and deploy rules stay in **AGENTS.md** (see its §13 reuse
checklist for what to copy vs. replace when building a similar app).

---

## 3. Content system: parts, chapters, lessons
Content lives in `src/content/tutorial/` with a strict three-level hierarchy:
```
tutorial/
  meta.md                                  (site meta)
  1-<part-slug>/
    meta.md                                type: part
    1-<chapter-slug>/
      meta.md                              type: chapter
      1-<lesson-slug>/
        content.mdx                        type: lesson (frontmatter, see below)
        _files/                            STARTER files shown in the editor
        _solution/                         reference solution — NEVER shipped (see below)
```
Rules:
- **Directory numeric prefixes define sidebar order** (`1-…`, `2-…`, `3-…`). Renaming/moving a directory changes its URL and sidebar position.
- **Lesson frontmatter** (`content.mdx`):
  ```mdx
  ---
  type: lesson
  title: My Lesson Title
  focus: /main.js        # file opened in the editor first
  ---
  import { ExerciseGate } from '../../../../../components/ExerciseGate';
  ```
- **ExerciseGate import depth matters.** The relative import must climb from the lesson folder to `src/components/`. Count the levels: a lesson at `tutorial/<part>/<chapter>/<lesson>/content.mdx` needs **five** `../` (`../../../../../components/ExerciseGate`). If you change nesting depth, recount — a wrong depth breaks the build.
- **`_files/` = starter code.** This is what the student starts from. Keep it incomplete but runnable; put TODOs where the work goes.
- **`_solution/` = reference answers. NEVER ship them.** TutorialKit would otherwise expose solution files to students (there is no per-user hiding). This template deliberately does **not** create `_solution/` folders for lessons, and `.vercel/output` must contain zero `*solution*` artifacts after build (`npm run test:build-output` checks this). If you keep solutions for instructors, store them **outside** `src/content/` (e.g. a private repo/folder) — never inside the tutorial tree.
- The MDX body teaches first, then ends with the exercise instructions and `<ExerciseGate client:load lessonId="<lesson-id>" />`. The `lessonId` must match `curriculum.ts` and `exercise-tests.ts` exactly.
### Beginner-first, informative lessons (mandatory standard)
**Audience: students with no prior knowledge of the topic.** Assume the reader has never programmed (or never seen HTML/CSS/JavaScript) before. Every lesson must be followable standalone, without outside help, videos, or prior lessons’ jargon. Terse “definition + one snippet + exercise” lessons (the original 24–41-line lessons) are **below standard** — when creating or touching a lesson, bring it up to this standard in the same change.
Required lesson structure, in order:
1. **The big picture (why it matters)** — one short plain-English paragraph: what this topic is, what problem it solves, and an everyday analogy (e.g. a variable is a labelled box; a function is a recipe/machine). Never open with syntax.
2. **Words to know first** — define *every* new term in plain English on first use (variable, value, expression, boolean, parameter, argument, return, array, index, object, property, DOM, element, selector, event, callback, asynchronous, promise, …). No unexplained jargon or acronyms; if a term is needed later, define it here or at first use.
3. **Step-by-step worked example(s)** — small, runnable examples *before* abstract rules, each with its expected output shown, walked through line by line (“this line does X, so now Y”). Examples must use different names/values from the exercise — teaching examples are fine, exercise solutions are not (§3 “no solutions” rule still applies in full).
4. **How to run and check your work** — where the code goes (editor file/preview/terminal), how to run it, how to read `console.log` output, and how the ExerciseGate works (Run & Evaluate, checks list, 3 free attempts then −0.1 per extra attempt, §7).
5. **Common beginner mistakes** — the 3–5 errors beginners actually hit on this topic (e.g. `=` vs `===`, forgetting `return`, off-by-one, wrong id, script running before the element exists) and how to fix each.
6. **Quick recap** — a short “you can now …” checklist of what was learned.
7. **Coding Exercise** — exact requirements (aligned with `_files/` starter and `exercise-tests.ts`), ending with `<ExerciseGate client:load lessonId="<lesson-id>" />`.
Style rules:
- Short sentences, one idea at a time; examples before rules; define before use; build up gradually within the lesson.
- Wrap all code, tags, and symbols in backticks or fenced blocks (MDX-safe: no raw `<tag>` or `{` in prose).
- Length: substantially expanded vs. the original terse lessons (typically 100+ lines) — but no padding/fluff; every paragraph must teach something. Project lessons follow the same structure, plus what the finished piece should look/sound like and how each part connects to the next step.
- Keep frontmatter, ExerciseGate import depth, `lessonId`, and exercise requirements exactly aligned with `curriculum.ts`, `_files/`, and `exercise-tests.ts` when enriching a lesson — enrich the *teaching*, never silently change what is asked.
**Beginner test (apply before finishing):** could a student with zero knowledge of this topic read only this lesson, explain the idea back in their own words, and start the exercise without searching the web? If not, the lesson is not done.
Current curriculum (19 lessons): JavaScript Fundamentals (Variables → Operators → Conditionals → Loops → Functions → Arrow Functions → **Classes** → Arrays → Objects → DOM → **Adding JavaScript to HTML** (script tag → external file, taught right after the DOM lesson) → **Modules (import/export)** → Promises → Async/Await → **Fetch API**), then Calculator App Project (HTML → CSS → JS+Grade+PDF).
---

## Exercise tests & per-student variants (from AGENTS.md §7)

- **Per-student variants (`src/lib/variants.ts`):** every exercise is seeded deterministically from the student's signed-session `sub` (`evaluateExercise(lessonId, files, user.sub)`; `ExerciseGate` passes it and renders the matching "🎲 Your personal exercise values" banner via `describeVariant`). Same student → same variant forever; different students → different values. Literal lessons (variables, operators, script-tag phrases, modules numbers, promises code word, async magic number/fallback word, fetch fallback word, calculator personal code `CALC-####`, calculator CSS assigned hex color) show the student's exact targets in the banner and the checks expect those exact values; function lessons (conditionals, loops, functions, arrays, objects, DOM clicks, arrow, classes) are checked with private per-student test inputs, so general code passes and hard-coded answers fail. MDX "Coding Exercise" sections for literal lessons point at the blue banner box instead of class-wide numbers — keep them aligned when editing. Variants contain parameters only, never solutions.
- Checking patterns used in this template:
  - **Behavioral:** execute student JS with `runJsModule(code, returnExpr)` (strips `import`/`export`, wraps in `new Function`) and assert return values, e.g. `calculate(6, 3, '+') === 9`.
  - **DOM:** build a fixture element, run the student’s setup function, simulate clicks, assert text content.
  - **Static source checks:** regex/includes on HTML/CSS/JS (e.g. `<script>` placement, `display: grid`). **Strip comments first** (`codeOnly`) so TODO comments in starter files can’t satisfy checks.
  - **Async topics:** await the returned promise, compare its resolved or rejected value, and test timing where a delay is required. Fetch exercises use the sandbox's local response fixture and assert the requested URL, parsed body, and failure behavior. Wrong implementations must fail.
- Keep checks forgiving about formatting, strict about behavior. Every check needs a student-readable `message` explaining how to fix it.

## 10. Instructions: Adding a Lesson
Use this for a new teaching unit with an in-browser exercise. Worked examples in this repo: `arrow-functions`, `promises`, `async-await`, `objects`.
1. **Create the content directory** under the right part/chapter, with the next numeric prefix:
   `src/content/tutorial/<part>/<chapter>/<n>-<lesson-slug>/`
   - New chapter? Add its `meta.md` (`type: chapter`, `title`) and renumber sibling chapter prefixes if inserting in the middle.
   - New part? Add `<part>/meta.md` (`type: part`, `title`) at the `tutorial/` root level.
2. **Write `content.mdx`:**
   - Frontmatter: `type: lesson`, `title`, `focus: /<main-file>`.
   - Import ExerciseGate with the correct relative depth (five `../` for part/chapter/lesson nesting): `import { ExerciseGate } from '../../../../../components/ExerciseGate';`
   - Teach to the **beginner-first standard in §3** (mandatory): big picture with analogy → words defined in plain English → step-by-step worked examples with expected output → how to run/check → common beginner mistakes → quick recap → “Coding Exercise” section listing exactly what to implement, ending with `<ExerciseGate client:load lessonId="<lesson-id>" />`. Assume zero prior knowledge; a terse definition-plus-snippet lesson is not acceptable.
3. **Write starter files in `_files/`** (e.g. `_files/main.js`): runnable skeleton with TODO comments and stub functions. The starter must fail the checks gracefully (no syntax errors). Do **not** put a completed solution here — and do not create `_solution/` in the tutorial tree (§3).
4. **Add the lesson to `src/lib/curriculum.ts`:** insert `{ id, path, title, part }` at the correct position in `CURRICULUM_LESSONS` and **renumber every title** to match the new order. `id` = the slug used by ExerciseGate/tests; `path` = the URL from the directory structure.
5. **Add tests in `src/lib/exercise-tests.ts`:** add `case '<lesson-id>': { … }` before `default`. Prefer behavioral checks via `runJsModule`; add source-pattern checks (on comment-stripped code) only for syntax the lesson is teaching (e.g. arrow `=>` count). For async topics await the result and assert both success and failure behavior. The worker's three-second limit applies to each evaluation.
6. **Verify:** `npm run build` and `npm run test:regression` pass; after a local practice server starts, `npm run test:routes` confirms all 19 pages return HTTP 200. Confirm the sidebar order, previous-lesson gating, a starter that fails with helpful feedback, and a correct answer that passes (test any answer temporarily; never commit it into `_files/` or the build output).
---

## 11. Instructions: Adding a Lab Exercise / Project
Use this for a multi-step graded project (like the Calculator) with server-side grading and a PDF report. A lab exercise is usually a sequence of lessons (§10) whose final lesson hosts the grader.
1. **Structure the project as lessons** under a new part (e.g. `2-<project-slug>/1-guided-<project>/…`), each lesson teaching/building one layer (HTML → CSS → JS logic), each with its own ExerciseGate where useful. The final lesson gets the grader UI.
2. **Build the grader UI component** (model: `CalculatorGrader.tsx`):
   - Sync auth state (`getAuthState`, `tk-auth-changed` listener); show a sign-in prompt when logged out (dispatch `tk-open-google-login`).
   - On “Grade”: flush the visible editor text, send the files and a unique action id with `Authorization: Bearer <sessionToken>`. The server records the turn and reads the durable ledger to calculate penalties. Save and restore HTML, CSS, and JavaScript drafts locally.
   - On “Submit and download PDF”: `POST` the returned `gradeToken` **plus the exact graded source snapshot** (`files: [{path, content}]` for .html/.css/.js), a stable submission request ID, and FaceGuard data (`faceImage`, `evidenceSnapshots`; capture a `final` snapshot first via `captureFaceSnapshot()`). The server enforces a full score or recorded project skip, matches source and official scoring state to the signed grade, reserves the student/lab submission, archives the PDF, then returns it. Expose authenticated retrieval of the archived original after reload or dropped responses. Preserve local work until the student explicitly selects **Finish and clear this device**.
3. **Write the server grader** (model: `playwright-grader.ts` + `grade-calculator.ts`):
   - Verify the session token first (`verifyPayload`); reject with 401 otherwise.
   - Load student files into headless Chromium (Playwright), run assertions per criterion, return `{ score, maxScore, criteria[], pageErrors }`.
   - Apply penalties (§7) from server-owned student/lab records only: `penalty = Σ max(0, attempts−free allowance) × 0.1`; `skipPenalty = 0.2 × skipped lessons + 2.0 if the project was skipped`; `finalScore = max(0, score − penalty − skipPenalty)`. Assessed mode fails closed when storage is unavailable.
   - Sign the result: `gradeToken = signPayload({ sub, email, score, maxScore, criteria, penalty, skipPenalty, skipped, totalPenalty, finalScore, attempts, gradedAt, exp })` with a short expiry. Never accept a client-sent score.
4. **Wire the PDF report** (model: `pdf-report.ts` + `generate-report.ts`):
   - Verify session **and** grade token; never trust client-sent scores/names (identity + roll number come from the verified session payload).
   - Render the PDF (HTML → screenshot → permission-locked PDFKit): page 1 with student name/roll number/email, enrollment face snapshot, graded + issued timestamps, criteria table, attempts/skip-penalty breakdown and verification hash; appendix pages with the file structure, the full submitted source code, and FaceGuard evidence snapshots. Every page watermarked with the student identity.
   - Return it as a downloadable blob with a sanitized filename.
5. **Register lessons** in `curriculum.ts` (§10 step 4) — the final project lesson’s completion should require a passing grade where appropriate (e.g. `markLessonCompleted` only on full score, as `CalculatorGrader` does).
6. **Verify end-to-end:** sign in (dummy login is fine), grade with intentionally broken code (score < max, helpful details), fix to full marks, download PDF (watermark + correct identity), confirm local work remains until **Finish and clear this device**, then verify the login screen returns. Test a lost download response, reload, archive retrieval, source mismatch, score below full marks, expired grade, and simultaneous requests. If FaceGuard is touched: enrollment + random challenge work with a real/fake camera, violation overlay requires re-verification, override PIN accepts/rejects correctly, and the PDF shows the face image + evidence pages.
---

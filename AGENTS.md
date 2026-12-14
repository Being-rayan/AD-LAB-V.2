# AGENTS.md — Interactive Lab / Tutorial Web App Template

This file is the operating manual for this codebase. It is written so a human
or an AI agent can (a) understand the core architecture quickly, and
(b) reuse this app as a template to build **new** interactive tutorial/lab
web applications (different subject, different lessons, different projects)
by following the checklists in LESSONS.md.

**How to use this file**

1. Read §1–§9 to understand what exists and why.
2. To add teaching content, follow **LESSONS.md (Adding a Lesson)**.
3. To add a graded lab/project exercise, follow **LESSONS.md (Adding a Lab Exercise / Project)**.
4. Before finishing any change, run the verification checklist in §14.

## Work log

After each coding session, add a dated entry to `WORK_LOG.md` before finishing.
Use plain language to record the request or bug, what changed, how it was
resolved, and the checks run with their results. If no bug was found or no
checks were run, say so. Keep entries short and factual.

---

## 1. Core architecture

### Stack

| Layer | Technology |
|---|---|
| Framework | Astro 4 (hybrid output: static lesson pages + server API routes), `@astrojs/vercel/serverless` adapter (v7, Astro 4-compatible; `maxDuration: 60` in `astro.config.ts` — no separate memory option, Fluid Compute scales memory with duration) |
| Tutorial engine | TutorialKit (`@tutorialkit/astro`, `@tutorialkit/runtime`, `@tutorialkit/react`) — renders lessons, sidebar, editor, terminal, preview |
| Code execution | WebContainer (in-browser Node.js) via TutorialKit — student code runs client-side in a sandboxed container |
| UI islands | React components hydrated with `client:load` inside MDX lessons |
| Styling | UnoCSS (`uno.config.ts`) + Tailwind-style utility classes |
| Auth | Google Identity Services (real) or a dummy email/name/roll-number flow (demo); HMAC-signed session tokens (`src/lib/server-crypto.ts`) |
| Server grading | Playwright (headless Chromium) for project grading; PDFKit for watermarked PDF reports |
| Deploy | Vercel (see `vercel.json`); env vars in `.env` locally / Vercel dashboard in production |

### Runtime flow

1. Student opens the site → **login screen** (full-screen overlay) blocks the app until sign-in succeeds.
2. Sign-in (real Google or dummy) → server issues a signed session token → client stores it in `localStorage` → app requests **fullscreen**. The student’s **name and roll number** are collected at login (dummy flow) or from the approved roster (assessed Google flow; practice Google uses a profile step) and baked into the signed session — they are printed on the PDF report.
3. Student works through lessons in order. Each lesson page is a TutorialKit page: MDX content on the left, WebContainer editor/terminal/preview on the right.
4. Each lesson ends with an **ExerciseGate**: the current visible editor text is flushed and checked in a disposable worker with a three-second timeout (`src/lib/evaluate-isolated.ts`, `src/workers/exercise-runner.ts`). Passing marks the lesson complete for local navigation. Assessed attempts and skips are written to the durable student/lab ledger before evaluation or skip; the server computes the final deductions from that ledger. Students may skip an exercise (−0.2 marks, warning dialog first), which unlocks progression but closes that exercise.
5. Project lessons use a **server-side grader** (Playwright) that returns a signed grade token (raw score, attempts penalty, skip penalty, final score, source and scoring fingerprints); the student then downloads a **watermarked PDF report with viewer editing restrictions** containing identity (name, roll number, email, enrollment face snapshot), timestamps, grading breakdown, attempts/skip-penalty breakdown, file structure, the full submitted source code, and FaceGuard evidence snapshots. The restrictions are not a cryptographic document signature.
6. The server archives the final PDF before returning it. A failed or lost download can retrieve the archived original. Local work is erased only after the student selects **Finish and clear this device**.

### Directory map

```
src/
  content/tutorial/        Lesson content (parts → chapters → lessons), see §3
  components/
    GoogleAuthBar.tsx      Login screen, top-bar auth UI, dummy login, Exit button
    AntiCheatGuard.tsx     Blocks Esc/copy/paste/right-click/PrintScreen/F12/F2/DevTools shortcuts while logged in; detects DevTools open (warn-only in UI; blocked attempts are NOT logged to the PDF)
    FaceGuard.tsx          Client-side face enrollment/monitoring, screen-guard overlay + re-verification, instructor override UI
    InternetOffCheck.tsx   Blocking internet-off spot checks during offline-capable lessons (ping-confirmed, speed-change flag; §6)
    ExerciseGate.tsx       Per-lesson exercise evaluation UI + draft autosave/restore + skip (−0.2)
    CalculatorGrader.tsx   Project grader UI + PDF/archive recovery + explicit cleanup
    CustomTopBar.astro     Top bar shell (hosts GoogleAuthBar)
    CustomHeadTags.astro   Redirects locked lessons to the furthest unlocked lesson
  lib/
    curriculum.ts          SINGLE SOURCE OF TRUTH for lesson order/gating (§4)
    lab-config.ts          LAB_REPORT_TITLE — the lab's PDF report title (page-1 heading + PDF metadata); change this one string per lab (§7)
    exercise-tests.ts      In-browser exercise checks, one case per lessonId (§7)
    exercise-sandbox.ts    Worker-only minimal DOM and deterministic Fetch fixture
    evaluate-isolated.ts   Disposable worker runner and three-second timeout
    editor-snapshot.ts     Flushes visible CodeMirror text before evaluation/save
    official-records.ts    Server-only durable assessment ledger RPC client
    client-auth.ts         Session + progress + draft storage in localStorage (§5, §8)
    server-crypto.ts       HMAC sign/verify for session tokens, grade tokens, PDF hashes
    fullscreen.ts          Fullscreen helpers + intentional-exit flag
    chromium-launch.ts     Headless Chromium launcher (local Playwright / Vercel Sparticuz)
    drive-upload.ts        Instructor Drive submission archive + original retrieval (server-only; §7)
    submission-fingerprint.ts  Canonical graded-source and scoring-state hashes
    playwright-grader.ts   Server-side project grading (headless Chromium)
    pdf-report.ts          Watermarked PDF generation (HTML → screenshot → permission-locked PDFKit)
    face-guard.ts          FaceGuard ML helpers (lazy face-api.js + COCO-SSD, prominent face, pose, challenges)
    face-capture.ts        Shared FaceGuard <video> handle + downscaled JPEG snapshot capture
  pages/api/
    auth/google.ts         Google ID-token verification + dummy login endpoint
    auth/profile.ts        Attach roll number/name to a signed session (re-issues token)
    auth/override.ts       Instructor FaceGuard override: server-only PIN → signed bypass token
    grade-calculator.ts    Authenticated project grading endpoint (+ attempts & skip penalties)
    assessment-ledger.ts   Authenticated official attempt/skip and ledger API
    generate-report.ts     Authenticated PDF report endpoint (grade token + source files + face evidence)
  templates/default/       Default WebContainer template files
  workers/                 Isolated lesson exercise worker
  supabase/migrations/        Student/lab records, idempotent event RPCs, atomic submission claims
```

---

## 2. Rendering model (important)

- Lesson pages are **prerendered static HTML**; API routes are **server** (`export const prerender = false`).
- Interactive pieces are React islands (`client:load`) embedded in MDX or Astro layouts.
- Student code never runs on the server for normal lessons — it runs in the browser WebContainer. Only project grading runs student code server-side, inside Playwright’s headless Chromium, from files the client sends.
- Because pages are static, **any secret or answer placed in client code or static assets is public**. This drives the “no solutions” rule in §3.

---

## 3. Content system: parts, chapters, lessons

Lessons live in `src/content/tutorial/` as parts → chapters → lessons (`content.mdx` + `_files/` starter files; directory numeric prefixes define sidebar order). **`_solution/` folders must NEVER ship** — the build must contain zero `*solution*` files. Lesson frontmatter, the ExerciseGate import-depth rule, and the mandatory beginner-first lesson standard are specified in **LESSONS.md**. Lesson order/gating authority is `src/lib/curriculum.ts` (§4).

## 4. Curriculum, gating, and progress

- **`src/lib/curriculum.ts` is the single source of truth** for lesson order. `CURRICULUM_LESSONS` is an ordered array of `{ id, path, title, part }`.
  - Array order = unlock order: lesson *N* is unlocked only when all previous lessons are completed (`isLessonUnlocked` in `client-auth.ts`).
  - `title` strings are manually numbered (`'1. …'`, `'2. …'`). **When inserting/moving lessons, renumber all titles.**
  - `path` must exactly match the content directory URL.
- **Gating enforcement:** `CustomHeadTags.astro` redirects a student who opens a locked lesson URL to their furthest unlocked lesson. `ExerciseGate` shows the “Next Lesson” button only after passing.
- **Progress storage:** completed lesson ids per student in `localStorage` under `tk_lesson_progress_v1_<sub>` (see §8). Completion is a navigation convenience, not an assessed server rule. It remains per-browser/per-device. Assessed attempts and skips are separately stored in the server ledger.

---

## 5. Authentication

Two modes, selected by `PUBLIC_LAB_MODE` (see §9 for variables). Assessed mode is the default and requires an approved hosted domain and server-side roster. Practice mode alone permits unverified dummy sign-in.

### Real Google sign-in (preferred)

- `PUBLIC_GOOGLE_CLIENT_ID` set → Google Identity Services button/prompt (`GoogleAuthBar.tsx`) → Google ID token → `POST /api/auth/google` verifies it server-side with `google-auth-library` (audience = Client ID, `email_verified === true`). Assessed mode also checks the exact `hd` claim, email domain, and a server-side roster entry keyed by the verified Google `sub`. The roster supplies name and roll number. The server signs a purpose-bound 24h session token → client stores `{ user, sessionToken }`.
- The app **never sees or stores a Google password** — authentication happens entirely on Google’s domain; the app only receives the verified ID token.
- **Roll number:** assessed sessions receive the approved roll number from the roster; students cannot change it through `/api/auth/profile`. Practice Google sessions may use the profile step. The roll number is printed in the PDF report and watermark.

### Dummy login (demo/lab practice only)

- Practice mode + no Client ID + `PUBLIC_ALLOW_DUMMY_LOGIN=true` → a Google-style two-step flow: **email + full name + roll number entry → confirmation screen** (“Continue to Lab 2 with this account?”, showing name/email/roll no). **No password is collected, ever** — there is no password field anywhere in this flow. Name and roll number are **required** (roll number missing → server 400) and are signed into the session token for the PDF report.
- The card footer shows a very small disclaimer: “Demo login for lab practice — not a verified Google sign-in. No password is collected.”
- Anyone who types an email is signed in as that email (`sub` = `demo-<sha256(email)[:16]>`; display name = typed full name, falling back to the email prefix). This is **not** an identity check — use it only for practice/demo deployments. The legacy `PUBLIC_ALLOW_DEMO_GOOGLE_AUTH=true` flag enables the same flow in `npm run dev` only.
- If a real Client ID is configured later, real Google sign-in automatically takes precedence and the dummy flow hides.

### Session handling

- Client: `getAuthState()/setAuthState()/signOut()` in `client-auth.ts`; stored under `tk_google_auth_v1`; expired sessions (24h) are dropped client-side too.
- Server: API routes require `Authorization: Bearer <sessionToken>` and verify purpose-bound tokens with `verifySignedPayload()`; invalid/expired → `401`.
- Cross-component sync uses window events: `tk-auth-changed`, `tk-progress-changed`, `tk-open-google-login`.
- **Face sign-in (FaceGuard enrollment):** when FaceGuard is enabled (§6) and the signed-in user has a `rollNo` (profile step complete), `FaceGuard.tsx` blocks the lab until the student enrolls/verifies their face on camera. Returning students are re-verified against the stored faceprint instead of re-enrolling. A mismatched face at sign-in is **never** silently re-enrolled (a prior bug let any person in front of the camera become the enrolled identity) — it routes to the different-person violation (+ `face-mismatch` log); only the instructor PIN resets enrollment. Monitoring fails closed (a missing stored descriptor counts as mismatch ticks). Enrollment requires camera permission + HTTPS (or localhost) and shows a consent line (snapshot saved on-device until submission, printed in the PDF).

### Phase 1 security boundaries

- Assessed mode is the default. `PUBLIC_LAB_MODE=practice` explicitly permits the demo flow when its separate dummy flag is enabled. Assessed Google login needs an exact hosted-domain allowlist and a roster entry keyed by Google's verified `sub`; the profile API cannot edit assessed identity. Old session tokens lacking purpose/mode are cleared client-side on re-login.
- Server tokens have a required `purpose`, `iat`, and `exp`. API routes request the expected purpose and validate the payload shape. Assessed sessions cannot be reused across a mode change.
- The project grader permits only its own local GET project assets, blocks external/internal browser requests and WebSockets, and closes both browser and temporary server on failure. Grading has a 35-second deadline. PDF rendering blocks browser network requests and has a 30-page/50-second cap. The request/body limits and work limiter in `api-guard.ts` are per function instance. Assessed deployments need shared platform rate limiting as well.
- Production signing rejects missing, short, and example `AUTH_SECRET` values. `vercel.json` applies same-origin framing headers alongside WebContainer isolation headers.

---

## 6. Lab experience: login screen, fullscreen, anti-cheat, Exit

- **Login screen first:** unauthenticated visitors see a full-screen login overlay (`GoogleAuthBar`) covering the whole app; there is no close button.
- **Fullscreen after login:** sign-in best-effort requests fullscreen (`src/lib/fullscreen.ts`). Browsers require a user gesture and reserve **Esc** for exiting fullscreen — a page cannot intercept Esc to *stay* in fullscreen, so exit is detected via `fullscreenchange`. Because browsers only enter fullscreen from a genuine click and lesson navigations can drop it, AntiCheatGuard shows a one-click fullscreen gate whenever signed in and not fullscreen (suppressed during FaceGuard enroll/challenge/violation screens) — re-checked on `astro:page-load`, so fullscreen is re-enforced at every lesson boundary.
- **Anti-cheat guard** (`AntiCheatGuard.tsx`, active only while logged in): blocks Esc, Ctrl/Cmd+C, Ctrl/Cmd+V, PrintScreen, right-click, copy/paste/cut events, **F12, F2, Ctrl+Shift+I/J/C (DevTools/inspect), Ctrl+U (view-source), Ctrl+S**, and **detects DevTools being open** (viewport-delta heuristic only, warn-only — two consecutive suspicious checks trigger the blurred warning overlay with a “Continue” button; the click re-enters fullscreen). Honest limits: a web page cannot close the DevTools pane, block the browser menu, or block OS screenshots (Win+Shift+S, phone cameras) — deterrents, not DRM. AntiCheatGuard is an allowlist lockdown: while signed in, only typing in the editor/inputs, reading navigation keys, scrolling and clicks are permitted — every other key/combination (Esc, all F-keys, PrintScreen on keydown+keyup [logged as `screenshot-attempt`], all Ctrl/Cmd/Alt combos, zoom, modified clicks opening tabs, drag-out) immediately raises the block screen, as do window blur/tab-switch on return (suppressed during FaceGuard busy screens and Wi-Fi block screens). Strongest DevTools prevention is machine config (instructor-launched Chrome shortcut with `--kiosk --disable-dev-tools --disable-print-preview`), which is a lab-setup choice, not code.
- **Exit button** (top bar, signed-in state): confirm dialog → sets the intentional-exit flag (`markIntentionalExit`) → exits fullscreen → signs out. `AntiCheatGuard` consumes that flag so a deliberate Exit does **not** trigger the warning. Progress/drafts are preserved (see §8).

- **Internet-off spot checks** (`InternetOffCheck.tsx`): blocked overlay screens for the Wi-Fi OFF/ON steps (Continue enables only after the ping-confirmed change and re-enters fullscreen; the 90s offline coding window shows only a compact banner) at random intervals, only during active CODING (recent editor input required to start; never while merely reading, never on Fetch/final-grading lessons, never tab-hidden or mid-FaceGuard-challenge; schedule persisted in `sessionStorage` per student so navigation can't reset it). Ping-confirmed Wi-Fi OFF → 90s offline window measuring EDITOR input rate vs the 2-minute baseline (plus face-presence sampling) → ping-confirmed Wi-Fi back ON. Lesson navigations are intercepted while a check runs: the check cuts straight to restore (uncounted, unlogged) and the student may proceed only once Wi-Fi is ON — Wi-Fi is never supposed to be off across a lesson change. A `connectivity-flag` is logged only on a genuine collapse (editor rate was high AND total input also collapses while offline); reading pauses are inconclusive and never flagged. Announce the policy (incl. brief banners) at lab start.
### FaceGuard (client-side face monitoring)

- **Runs locally only:** `FaceGuard.tsx` + `src/lib/face-guard.ts` (face-api.js detection/landmarks/descriptor + COCO-SSD phone detection, dynamic-imported, models self-hosted in `public/models/face-api/`). Webcam frames **never leave the browser** during monitoring; Vercel only serves the static model files once. The only server touches are the override PIN check (§9) and the one-time snapshot upload inside the final PDF request. Enabled unless `PUBLIC_FACE_GUARD=false`; active only for signed-in users with a `rollNo`.
- **Enrollment:** camera permission → **typed-code** liveness challenge (random 4-digit code from `generateTypedCode()` in `face-guard.ts`, 3 attempts; blink/head-movement challenges were removed — their vision thresholds failed genuine students with glasses/low light/cheap webcams) → capture the **most prominent face only** (largest bounding box; background faces ignored by design) → store up to 6 such 128-number descriptors (multi-template enrollment; verification/monitoring match the best template, legacy single-descriptor storage reads as one template) + a downscaled JPEG snapshot locally (§8). Head pose is monitored passively during monitoring (`isFacingScreen`). Virtual-camera device labels (OBS etc.) are rejected.
- **Monitoring (~3s ticks):** prominent face present **and** matches the enrolled descriptor (distance ≤ 0.65), facing the screen (landmark head-pose), **no cell phone** large in frame (COCO-SSD, sustained), camera device unchanged. Sustained failures (absent ≥3 ticks (~9s+), mismatch ≥3 ticks, **off-pose ≥20 ticks ≈ 1 minute continuous** — deliberately long grace period so brief look-downs/glances never trigger; only the pose check is this patient, the others keep their fast triggers —, phone ≥3) trigger the **screen-guard overlay**: blurred screen that only dismisses after **re-verification** (typed-code challenge + two consecutive clean checks: match + facing + no phone). Random typed-code challenges also fire every 3–7 minutes during the lab; challenge and re-verification identity checks POLL frames until a template match (never a single frame — students look down typing the code). **Live monitoring and re-verification continue as before; only suspicious incidents are logged** (different person / phone / camera change → evidence snapshot + red integrity event; routine absent/pose/challenge triggers → overlay only, no log entry).
- **Evidence snapshots:** enrollment, final (captured by `CalculatorGrader` at PDF download via `src/lib/face-capture.ts`), override, and suspicious-violation snapshots (different person/phone/camera change only) are stored locally (capped at 8 total, ~10–25 KB each) and printed in the PDF (§7). This capped, one-time-at-submission upload is why photos add negligible Vercel load.
- **Instructor override:** “Instructor override” PIN form on enrollment/violation/error screens → `POST /api/auth/override` verifies the **server-only** `INSTRUCTOR_OVERRIDE_PIN` (never `PUBLIC_*`) and issues a 2h signed bypass token stored per student (§8). Override use is recorded as an evidence snapshot and noted in the PDF.
- **Honest limits:** client-side only → a technical student could tamper in DevTools (the server cannot independently verify continuous presence); random challenges deter photo/video replay but cannot make spoofing impossible; a phone outside the camera FOV is only caught indirectly via head-pose/face-absence. Cell-phone detection additionally depends on the COCO-SSD weights loading from the TFHub CDN at runtime; if that fetch fails (offline lab machines, CDN outage) phone detection is skipped with a visible `[FaceGuard] phone detection unavailable` console warning while face match/pose/challenge checks continue unaffected. **Build requirement (do not break):** COCO-SSD needs a tfjs backend registered — `loadPhoneModel` imports `@tensorflow/tfjs-backend-cpu` (3.21.0, pinned) first. **Do NOT use `manualChunks` for tfjs in `astro.config.ts`** (verified empirically): any manual grouping makes Rollup side-effect-import the tfjs-3.21 chunk from the FaceGuard entry header, loading it EAGERLY at island init; tfjs shares a global backend registry across copies, so 3.21 poisons face-api's nested tfjs-core 1.7 engine before its first detection (`c.toFloat is not a function` / `Kernel 'FromPixels' not registered`) — face detection then never accepts a face in prod (dev works, because esbuild prebundling keeps instances apart). With natural chunking each core stays in its own lazy dynamic-import chunk; `loadFaceModels` probes the WebGL FromPixels kernel and uses WebGL when it works (GPU inference avoids saturating one CPU core in bursts every tick), falling back to CPU only where the probe fails (headless/WebGL2-only envs where tfjs 1.7 WebGL kernels are missing) and FaceGuard defers the COCO-SSD import until after enrollment. Trade-off: Rollup may merge the two cores into shared chunks, in which case COCO-SSD load fails gracefully (`[FaceGuard] phone detection unavailable` warning, face checks unaffected) — acceptable by design; do not chase it with manualChunks. Deduping to one 3.21 core still breaks face-api (`c.toFloat is not a function`). Verified headlessly on the production bundle: enrollment stores the descriptor and monitoring stays stable (fake camera + real-face video). False positives (lighting, glasses, hall background) must route to warning → re-verification → override, **never** automatic mark deductions. Likewise: `AntiCheatGuard` DevTools detection is warn-only.

---

## 7. Exercises and grading

### Per-lesson exercises (in-browser)

- UI: `ExerciseGate.tsx`. On “Run & Evaluate” it flushes the visible CodeMirror text, records the attempt through `/api/assessment-ledger`, then sends a snapshot to a disposable worker. The worker has no lab storage/DOM access, a restricted network policy, and a hard three-second termination deadline.
- `evaluateExercise` is an **async** switch on `lessonId`. Promise and Fetch lessons await actual outcomes, including mocked successful and failed HTTP responses; wrong results fail. Passing calls `markLessonCompleted(lessonId)` for navigation and clears the lesson draft.
- **Exercise authoring (tests + variants):** see **LESSONS.md** — per-student variants (parameters only, never solutions), behavioral/DOM/static checking patterns, and async-topic patterns.
### Attempts penalty (>3 turns ⇒ −0.1 per extra attempt)

- **Rule:** each lesson exercise allows **3 free attempts (“turns”)** and the final project allows **5**. Each extra attempt deducts **0.1 marks**, per exercise, summed over all exercises and deducted from the final project score (**`finalScore = max(0, rawScore − attemptsPenalty − skipPenalty)`**, 1-decimal rounding). `SCORING` in `src/lib/lab-config.ts` is shared by client and server.
- **What counts as a turn:** each “Run & Evaluate” click in `ExerciseGate` **before the exercise passes** (re-running after passing does not count), and each “Grade” submission in `CalculatorGrader` (lessonId `calculator-js`).
- **Storage:** assessed actions are written as immutable idempotent events and aggregates in `lab_assessment_events` / `lab_assessment_records` (migration under `supabase/migrations`). Practice without a configured database keeps local display counters only. The database record survives browser clearing and follows the verified student identity across devices.
- **Student notification (immediate):** `ExerciseGate` shows “Attempts used: N (X free left)” and, once over the limit, an amber banner: *“Excess attempts: you have used N attempts (X over the 3 free attempts). Y.Y marks will be deducted…”*. `CalculatorGrader` shows the grading-attempt count, an excess-penalty banner after grading, and “Attempts penalty: −Y.Y → Final: Z / max” under the raw score.
- **Server application:** `grade-calculator.ts` records the project action, fetches the database ledger, computes penalties, and signs the report. Browser-supplied attempt maps are ignored. Assessed mode fails closed if storage is unavailable. Practice without storage applies no official deduction. Never let the client send the score itself.
- Lesson completion is unaffected: passing an exercise still unlocks the next lesson regardless of attempts; the penalty only reduces the final project score in the PDF.

### Skip penalty (skip without attempting ⇒ −0.2 per exercise)

- **Rule:** `ExerciseGate` offers “Skip this exercise” (hidden after passing/skipping) → inline **warning dialog** (“−0.2 marks, cannot be undone, attempts penalty already accrued still applies”) → Confirm records the skip, closes the exercise (evaluation disabled, banner shown on revisit), and marks the lesson completed **for unlocking** so progression continues.
- **Stacking:** skip penalty **stacks** with attempts penalty for that exercise. The final project lesson (`calculator-js`, hosted by `CalculatorGrader` with no ExerciseGate) can be skipped for **−2.0 marks** and a raw project score of zero; the server accepts this known curriculum id.
- **Storage:** assessed skips are durable, irreversible ledger actions; local `tk_skipped_v1_<sub>_<lessonId>` remains a practice/display cache.
- **Server application:** `grade-calculator.ts` reads known skipped ids from the server ledger, computes `skipPenalty = 0.2 × skipped lessons + 2.0 if the project was skipped`, and signs the result. It does not trust a browser skipped list.
- **Student notification:** the skip button label shows (−0.2), the confirm dialog warns before committing, a persistent “⏭ Skipped (−0.2)” banner/badge shows afterwards, and `CalculatorGrader` shows a skipped-penalty banner + breakdown under the raw score after grading.

### Project exercises (server-side)

- UI pattern: `CalculatorGrader.tsx` — flush visible editor files, `POST` them to a grading endpoint with the session token and an idempotent action id. HTML, CSS, and JavaScript drafts save locally on edit, file selection, page exit, and interval, then restore visibly on reload/re-login.
- Server: `src/pages/api/grade-calculator.ts` verifies the session, then `playwright-grader.ts` loads the student’s HTML/CSS/JS in headless Chromium and scores criteria (points per criterion, total score). **Project grading is per-student:** the server derives the grading operands (digit-entry digits, add/mul/sub/div operands, decimal pair, division-by-zero dividend) and the personal calculator code from the verified `sub` via `getCalculatorProjectVariant` (`variants.ts`) — never from client-sent data. The calculator itself is identical for everyone (same 5 criteria × 1pt); only the typed numbers and the required heading code differ. Criterion 1 also requires the student's own code in the page text, so submitting another student's files loses that point. `CalculatorGrader` shows the student's code + private-numbers note in its banner.
- The grader returns a **signed grade token** (`signPayload` with a short-lived expiry) containing raw `score`, `penalty`, `finalScore`, `attempts`, criteria, `gradedAt`, and SHA-256 fingerprints of the exact HTML/CSS/JavaScript and scoring state. The PDF endpoint verifies that token, the submitted source, the current durable ledger, and the 5/5-or-project-skip rule. Students cannot forge a grade token; the PDF itself is not cryptographically signed.
- PDF (`pdf-report.ts`, HTML → Playwright screenshot → permission-locked PDFKit document, every page watermarked with name/roll/email/final grade):
  - **Page 1 — report:** student name, **roll number**, Google email + subject ID, **FaceGuard enrollment snapshot image** (when captured), **graded timestamp** and **report-issued timestamp** (displayed in IST, Asia/Kolkata; stored ISO/UTC internally so the verification hash is unchanged — evidence/integrity times likewise render in IST), final-grade box (final score, with raw score − total penalty when penalized), Playwright criteria table, **attempts & penalty breakdown table** (per exercise: attempts, excess, penalty; then project score − attempts penalty − skip penalty = final score, with skipped exercise ids listed and a FaceGuard violations/override line when present), completed-lessons badges, verification hash (covers roll number, raw score, attempts penalty, skip penalty + skipped count, final score, face-image hash, violation count, timestamps).
  - **Appendix pages:** a **file-structure page** (each submitted file with line/byte counts) followed by the **full submitted source code** of every file (line numbers, 50 lines/page, long lines hard-wrapped at 95 chars), then **FaceGuard evidence pages** (enrollment/final/violation/override snapshots with timestamps + reasons, 2 per page, capped), and finally **Integrity Events pages** (always rendered, last in the document): only genuinely suspicious events are recorded and listed in **red** with timestamp + detail and a count summary — different person (`face-mismatch`), cell phone (`phone-detected`), camera change (`camera-change`), internet-off speed collapse (`connectivity-flag`), PrintScreen attempts (`screenshot-attempt`). Routine re-verifications (face briefly absent, looking away, challenge retries), other blocked keys, DevTools/fullscreen warnings, override use, and passed/inconclusive connectivity checks are **not** logged (enforced in `client-auth.ts` `CheatEventType`, all `recordCheatEvent` call sites, and the `generate-report.ts` allowlist). The page-1 heading and PDF metadata title come from `LAB_REPORT_TITLE` in `src/lib/lab-config.ts` — **for a new lab, change that one string**. The enrollment face image on page 1 carries a white caption strip (dark small text) with the student name, final score, and the same verification hash printed at the foot of page 1. `CalculatorGrader` sends the editor snapshot (`{path, content}` for .html/.css/.js) plus `faceImage`/`evidenceSnapshots`/`cheatEvents` with the PDF request; `generate-report.ts` sanitizes sources (≤20 files, ≤100k chars each), images (JPEG data URLs only, ≤400k chars each, ≤8 snapshots), and cheat events (known types only, ≤300 events, ≤240-char details) before rendering.
  - Downloading it is the submission event (see §8).

---

## 8. State persistence and submission clearing

Drafts, navigation progress, and FaceGuard state are **local to the browser** (`localStorage`), keyed by the user’s `sub`. The attempt and skip keys below are practice/display caches only; official assessed counts and skips live in the server student/lab ledger and survive final local clearing:

| Key pattern | Contents |
|---|---|
| `tk_google_auth_v1` | `{ user, sessionToken }` session (user includes name + `rollNo`) |
| `tk_lesson_progress_v1_<sub>` | array of completed lesson ids |
| `tk_draft_v1_<sub>_<lessonId>` | half-written editor files for a lesson (JSON) |
| `tk_attempts_v1_<sub>_<lessonId>` | attempt (“turn”) count for a lesson (integer string, §7 penalty) |
| `tk_skipped_v1_<sub>_<lessonId>` | skipped-exercise flag for a lesson (`'1'`, §7 skip penalty) |
| `tk_face_descriptor_v1_<sub>` | FaceGuard enrolled faceprint (128 numbers, prominent face) |
| `tk_face_image_v1_<sub>` | FaceGuard enrollment snapshot (JPEG data URL, printed in PDF) |
| `tk_face_snaps_v1_<sub>` | FaceGuard evidence snapshots + violation/override log (JSON, capped at 8) |
| `tk_face_override_v1_<sub>` | FaceGuard instructor-override bypass `{token, exp}` (server-issued) |
| `tk_cheat_events_v1_<sub>` | Integrity ("possible cheat") event log: `{at, type, detail}` records for **suspicious events only** (`face-mismatch`, `phone-detected`, `camera-change`, `connectivity-flag`; throttled 30s per type+detail, capped 300); sent with the PDF request and printed in red at the end of the PDF (§7). Routine re-verifications are not logged |

- **Drafts:** `ExerciseGate` autosaves the snapshot every 4s, on `pagehide`, and on unmount; on lesson load it restores the draft once `tutorialStore.lessonFullyLoaded` fires, via `tutorialStore.updateFile(path, content)` per file. Drafts clear when the exercise passes (or is skipped).
- **No expiry until submission:** progress, drafts, attempt counts, skips, and all FaceGuard data carry **no TTL** — they persist on this device indefinitely until the final PDF submission wipes them. The 24h session-token expiry only forces a re-login; logging back in with the same account restores everything keyed by that `sub`. Never add expiry timestamps to these keys.
- **Exit/rejoin:** signing out (Exit button or Sign out) keeps progress + drafts + face data, so the same student on the same browser resumes at the furthest unlocked lesson with their draft restored (FaceGuard re-verifies against the stored faceprint, or continues under a valid override token).
- **Final submission:** the server claims `(lab-2, verified Google sub)` in Supabase, archives the PDF to Drive using the stable account/lab filename, and returns the original. A dropped response or reload can retrieve that same archived PDF through authenticated `GET /api/generate-report`; `HEAD` reports availability. The student then selects **Finish and clear this device** to call `clearAllLocalState(sub)` and erase session, progress, drafts, local counters, and FaceGuard data. A click on Download alone never erases work. In practice without Drive, the PDF is returned but there is no remote recovery.
- Limitation to document for instructors: state does **not** follow a student across devices/browsers, and clearing browser storage loses progress/drafts.

---

## 9. API routes and environment variables

### API routes (all require a valid session except auth; the ledger also supports `GET`)

| Route | Purpose |
|---|---|
| `/api/auth/google` | Verify Google ID token **or** dummy-login (email + name + roll number) → `{ user, sessionToken }` |
| `/api/auth/profile` | Session required; attach/update `rollNo` (+ name) and re-issue the session token |
| `/api/auth/override` | Instructor FaceGuard override: verify server-only PIN → signed 2h bypass token `{ overrideToken, exp }` (rate-limited best-effort) |
| `/api/grade-calculator` | Grade project files in Playwright (+ attempts & skip penalties) → `{ report, gradeToken }` |
| `/api/assessment-ledger` | GET official student/lab counts; POST idempotent lesson attempt or skip |
| `/api/generate-report` | POST verifies grade/source/scoring state, reserves and archives the PDF; authenticated GET retrieves the verified original, HEAD checks availability |

### Environment variables (see `.env.example`)

| Variable | Required | Notes |
|---|---|---|
| `PUBLIC_GOOGLE_CLIENT_ID` | For real Google login | OAuth Web client ID; add dev + production origins in Google Console |
| `PUBLIC_LAB_MODE` | Required | `assessed` is the fail-closed default; `practice` explicitly permits demo login when enabled |
| `ORG_ALLOWED_HOSTED_DOMAINS` | Assessed mode | Comma-separated exact Google Workspace `hd` values for the chosen organization; server-only |
| `ORG_STUDENT_ROSTER_JSON` | Assessed mode | Server-only JSON keyed by verified Google `sub`, each with matching email, approved name, and roll number |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Assessed mode | Server-only database connection for official attempts/skips. Apply the migration in `supabase/migrations` first; assessed actions fail closed if unavailable. |
| `PUBLIC_ALLOW_DUMMY_LOGIN` | Practice mode only | `true` enables unverified email/name/roll-number entry when no Client ID is set |
| `PUBLIC_ALLOW_DEMO_GOOGLE_AUTH` | Dev only (legacy) | Enables dummy login under `npm run dev` |
| `AUTH_SECRET` | **Required in production** | HMAC secret for sessions/grade tokens/PDF hashes; generate with `openssl rand -hex 32`. Missing, short, or example values fail closed. |
| `PUBLIC_FACE_GUARD` | Optional | `false` disables FaceGuard enrollment/monitoring (client bundle). Default enabled. Requires HTTPS/localhost for camera. |
| `INSTRUCTOR_OVERRIDE_PIN` | For FaceGuard override | **Server-only** PIN for `POST /api/auth/override`. Never `PUBLIC_*` (it would ship to students). Set a strong PIN in production. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` / `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` / `DRIVE_ROOT_FOLDER_ID` | Assessed mode | **Server-only** service account (shared editor on the instructor folder) + folder ID. Missing settings fail assessed submissions with 503. Optional in practice mode. |

`PUBLIC_*` variables are exposed to the client bundle at **build time** — changing them requires a rebuild/redeploy.

---

## 10. Instructions: Adding a Lesson

Moved to **LESSONS.md** ("Adding a lesson" checklist). Keep `lessonId` aligned across `content.mdx`, `curriculum.ts`, and `exercise-tests.ts`; beginner-first standard is mandatory there.

## 11. Instructions: Adding a Lab Exercise / Project

Moved to **LESSONS.md** ("Adding a lab exercise / project"). Model: `CalculatorGrader.tsx` + `playwright-grader.ts` + `grade-calculator.ts`; attempts/skip penalties come from `SCORING` in `src/lib/lab-config.ts`; the graded PDF is archived to the instructor Drive before download (§7).

## 12. Conventions and do-not-break rules

- **Never ship solutions:** no `_solution/` folders in `src/content/`, no answer code in `_files/`, no solution strings in client bundles. Check `.vercel/output/static` for any `*solution*` files → must be empty.
- **Never collect passwords.** Real auth happens on Google’s domain; dummy login collects email + name + roll number only. No password fields, no credential storage.
- **Roll number is required identity data.** It is collected at login (practice dummy), via the profile step (practice Google), or from the approved roster (assessed Google), stored in the signed session (`rollNo`), and printed in the PDF + watermark. Never trust a client-sent roll number for the PDF — read it from the verified session payload.
- **Scoring rules come from `SCORING` in `src/lib/lab-config.ts`:** client notices and server calculations share 3 free lesson attempts, 5 free project attempts, −0.1 per extra attempt, −0.2 per skipped lesson, and −2.0 for a skipped project. Assessed attempts and skips are server-recorded; the raw score is computed server-side.
- **FaceGuard runs locally, secrets stay server-side:** face detection/matching/phone detection happen only in the browser (frames never upload during monitoring — negligible Vercel load by design: capped snapshots sent once with the PDF request). The instructor override PIN is `INSTRUCTOR_OVERRIDE_PIN` (**never** `PUBLIC_*`); FaceGuard enrollment/monitoring are client-side deterrents (tamperable in DevTools) — never treat face/violation data as server-trusted proof, and never auto-deduct marks from detections.
- **No expiry on student state:** progress, drafts, local counters, and FaceGuard data in `localStorage` carry no TTL and are cleared only by explicit post-download cleanup (`clearAllLocalState`). The 24h session expiry only forces re-login (same-account re-login restores everything by `sub`). Do not add expiry timestamps to these keys.
- **`curriculum.ts` is the order authority.** Content directory prefixes control sidebar order — keep the two consistent, and renumber titles on any insert/move.
- **ExerciseGate import depth** must match the lesson’s nesting depth (§3).
- **Lesson ids must match** across `content.mdx` (`lessonId`), `curriculum.ts` (`id`), and `exercise-tests.ts` (`case`).
- **Server endpoints must verify tokens** (`verifySignedPayload` with the expected purpose) and grade tokens; never trust client-sent identity/score data.
- **`AUTH_SECRET` is mandatory in production**; `PUBLIC_*` changes need a rebuild.
- Keep student-facing check messages actionable (“Use X”, “Expected Y, got Z”).
- Prefer behavioral tests over source-pattern tests; when using source patterns, strip comments first.
- **Lessons are beginner-first and informative (mandatory).** Every lesson targets students with no prior knowledge of the topic and must pass the §3 beginner test: big picture, every term defined in plain English, worked examples with expected output, how to run/check, common beginner mistakes, and a recap — before the exercise. Enriching a lesson must never change its frontmatter, `lessonId`, or exercise requirements away from `_files/`/`exercise-tests.ts` alignment, and must never include exercise solutions.

---

## 13. Reusing this template for a new application

The **engine** is reusable as-is; the **content pack** and **project module** change per application. (TutorialKit requires content under `src/content/tutorial/`, so separation is by file set, not by moving folders.)

**Engine (copy unchanged):** auth (`GoogleAuthBar`, `/api/auth/*`, `server-crypto`, `client-auth`), lab shell (`ExerciseGate`, `AntiCheatGuard`, `FaceGuard` + `face-guard`/`face-capture`, `InternetOffCheck`, fullscreen, CustomTopBar/HeadTags), infrastructure (`curriculum.ts` mechanism, `pdf-report`, `chromium-launch`, `drive-upload`, `lab-config`, `variants` mechanism), build/deploy config (`astro.config.ts`, `vercel.json`, env vars).

**Content pack (replace):** everything under `src/content/tutorial/` (parts/chapters/lessons + `_files`), entries in `src/lib/curriculum.ts` (renumber titles on any insert/move), exercise cases in `src/lib/exercise-tests.ts`, variant definitions in `src/lib/variants.ts`, `LAB_REPORT_TITLE` + `SCORING` in `src/lib/lab-config.ts`. Authoring rules: **LESSONS.md**.

**Project module (replace per graded project):** final-lesson grader UI (model: `CalculatorGrader.tsx`), server grader (model: `playwright-grader.ts` + `grade-calculator.ts`), project lessons inside the content pack. Keep the pattern: client flushes visible editor files → server records action and grades in Chromium → server reads assessment ledger → signed grade token → PDF archived to instructor Drive → download.

**New-app checklist:** 1) copy the engine; 2) write the new content pack with `lessonId`s aligned across MDX/curriculum/tests and update the migration's lesson allowlist/lab id; 3) set `lab-config` title/scoring; 4) set env (`AUTH_SECRET` required; Google Client ID for real login or dummy flag; Supabase URL/service role key and migration for assessed records; `INSTRUCTOR_OVERRIDE_PIN`; Drive service-account vars if archiving); 5) `npm run build` + zero-`*solution*` check (§14); 6) smoke-test login → exercise → grade → PDF/Drive end-to-end.

## 14. Build, deploy, and verification checklist

```bash
npm run dev        # local dev (http://localhost:4321)
npm run build      # astro check + production build → dist/
```

Before declaring any change done:

- [ ] `npm run build` exits 0 (type-check clean).
- [ ] New/moved lesson URLs return HTTP 200; old URLs (if moved) return 404.
- [ ] No `*solution*` files appear under `.vercel/output/static`.
- [ ] Dummy login works end-to-end when enabled: email + name + roll number → confirmation (shows roll no) → signed in with `rollNo` in the session, fullscreen requested (plus the one-click fullscreen gate whenever signed-in without fullscreen, incl. after lesson navigation), progress/draft survive Exit + re-login. Assessed Google flow uses the approved roster; practice Google flow uses the profile step.
- [ ] FaceGuard (when enabled): enrollment blocks the lab until the prominent face passes the typed-code challenge; monitoring triggers the screen-guard on sustained no-face/mismatch/off-pose/phone and only dismisses after re-verification (typed code + two clean checks); wrong override PIN rejected, correct PIN bypasses and is noted in the PDF; `PUBLIC_FACE_GUARD=false` fully disables it. (Camera flows need a manual/fake-camera check — headless CI cannot verify them. Multi-template enrollment (6 facing samples) + monitoring were verified headlessly on the production bundle with Playwright's fake camera (real-face video; benign track label presented, since the fake device label is rejected as virtual by design) — including the WebGL-probe→CPU fallback path in headless SwiftShader. COCO-SSD phone load may still degrade gracefully (console warning) under merged chunks; face checks are unaffected.)
- [ ] Integrity events: only genuinely suspicious events (different person, phone, camera change, internet-off speed collapse, PrintScreen attempts) appear as red Integrity Events at the end of the PDF — routine re-verifications, other blocked keys, and DevTools/fullscreen warnings are NOT logged; `LAB_REPORT_TITLE` change reflects in PDF page-1 heading + metadata; PDF timestamps display in IST (Asia/Kolkata); face caption strip (small text) shows name + final score + same verification hash.
- [ ] ExerciseGate: starter fails with clear messages; a correct solution passes and unlocks the next lesson; attempts counter increments per evaluation and the excess-attempts banner appears after the 3rd attempt; **skip shows the −0.2 warning dialog, then closes the exercise, unlocks the next lesson, and persists the “Skipped (−0.2)” banner on revisit**.
- [ ] Lesson quality (new/edited lessons): passes the §3 beginner test — a zero-knowledge student can follow it standalone (big picture, defined terms, worked example with output, run/check guidance, common mistakes, recap) and start the exercise without outside help; no exercise solutions included.
- [ ] Project flow (if touched): grading applies attempts + skip penalties (final = raw − attempts − skip), report POST rejects scores below 5/5 without a project skip and mismatched source/scoring state, long evidence paginates, archive retries return the same PDF, and only **Finish and clear this device** wipes local work.
- [ ] `.env.example` updated for any new env var; README updated for user-visible behavior changes.

Deploy: push to the connected Git repo; Vercel builds with `npm run build` using the `@astrojs/vercel/serverless` adapter (Build Output API in `.vercel/output`; function `maxDuration: 60` configured in `astro.config.ts`, memory scales via Fluid Compute). `vercel.json` keeps the framework, COOP/COEP isolation, and same-origin framing policy — do **not** re-add `buildCommand`/`outputDirectory`/`functions` pointing at a Node entry file. Server grading/PDF launch Chromium via `src/lib/chromium-launch.ts`: local Playwright Chromium in dev, `playwright-core` + `@sparticuz/chromium@131` (paired with a newer installed Playwright version; verify compatibility on the deployed function) when `VERCEL` is set; pdfkit standard fonts are registered via `registerStdFonts()` in `pdf-report.ts` because the bundled pdfkit cannot read its package directory (do not remove). Node is pinned to **24.x** via `engines.node` + `packageManager` (npm 11) in `package.json` and `.nvmrc` = `v24` (the adapter derives the function runtime from the build Node). Also set Vercel Project Settings > Node.js Version to 24.x: a dashboard pin to 18 overrides the repo and fails the build (Node 18 images are removed). The Astro 4 `@astrojs/vercel` v7 adapter does not know Node 24 (`getRuntime()` falls back to `nodejs18.x` in `_render.func/.vc-config.json`, which Vercel rejects as an invalid runtime); `scripts/fix-vercel-runtime.mjs` runs at the end of `npm run build` and rewrites it to the build Node's runtime (`nodejs24.x`) — do not remove it unless the adapter/Astro is upgraded. Local preview of the production function: `npx vercel dev`, or run the built handler as smoke-tested during migration. Set `AUTH_SECRET` (required), `PUBLIC_GOOGLE_CLIENT_ID`, `ORG_ALLOWED_HOSTED_DOMAINS`, and `ORG_STUDENT_ROSTER_JSON` for assessed mode. Dummy login requires `PUBLIC_LAB_MODE=practice` and `PUBLIC_ALLOW_DUMMY_LOGIN=true`. Set `INSTRUCTOR_OVERRIDE_PIN` for FaceGuard override, and add the production origin to the Google OAuth client. `PUBLIC_FACE_GUARD` is read at build time — toggling it needs a rebuild/redeploy. FaceGuard monitoring itself runs on student devices, so Vercel load stays at static-asset + grading/PDF levels even for a full class.

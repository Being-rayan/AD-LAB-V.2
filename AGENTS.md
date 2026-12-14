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
| Server grading | Playwright 1.65.0 + matching Playwright Core; Chromium 158 via `@sparticuz/chromium` 158.0.1 on Vercel; PDFKit for watermarked PDF reports |
| Deploy | Vercel (see `vercel.json`); env vars in `.env` locally / Vercel dashboard in production |

### Runtime flow

1. Student opens the site → **login screen** (full-screen overlay) blocks the app until sign-in succeeds.
2. Sign-in (real Google or dummy) → server issues a signed session token → client stores it in `localStorage`. Fullscreen is optional and only requested from the explicit top-bar control. Google supplies the verified name and account ID; real Google users enter a self-reported roll number after sign-in. Dummy users enter their name and roll number during login. These values are signed into the session and printed on the PDF report; the roll number is not independently verified.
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
    AntiCheatGuard.tsx     Signed-in clipboard restriction for keyboard shortcuts, clipboard events, and lesson code-copy buttons
    FaceGuard.tsx          Client-side face enrollment/monitoring, screen-guard overlay + re-verification, instructor override UI
    InternetOffCheck.tsx   Bounded internet-off spot checks during eligible coding sessions (§6)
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
    fullscreen.ts          Optional fullscreen helpers
    chromium-launch.ts     Headless Chromium launcher (local Playwright / Vercel Sparticuz)
    drive-upload.ts        Instructor Drive submission archive + original retrieval (server-only; §7)
    submission-fingerprint.ts  Canonical graded-source and scoring-state hashes
    playwright-grader.ts   Server-side project grading (headless Chromium)
    pdf-report.ts          Watermarked PDF generation (HTML → screenshot → permission-locked PDFKit)
    face-guard.ts          FaceGuard ML helpers (lazy face-api.js + COCO-SSD, prominent face, pose, challenges)
    face-capture.ts        Shared FaceGuard <video> handle + downscaled JPEG snapshot capture
    evidence-retention.ts  Strict eight-record evidence cap and retention order
    face-data-retention.ts Thirty-day inactivity expiry for local face data
    offline-check-policy.ts Editor/model readiness, timeouts, retries, uncertain signal policy
  pages/api/
    auth/google.ts         Google ID-token verification + dummy login endpoint
    auth/profile.ts        Attach roll number/name to a signed session (re-issues token)
    auth/override.ts       Instructor FaceGuard override: server-only PIN → signed bypass token
    auth/override/verify.ts Session-bound signature/subject/expiry validation for stored overrides
    grade-calculator.ts    Authenticated project grading endpoint (+ attempts & skip penalties)
    assessment-ledger.ts   Authenticated official attempt/skip and ledger API
    generate-report.ts     Authenticated PDF report endpoint (grade token + source files + face evidence)
  templates/default/       Default WebContainer template files
  workers/                 Isolated lesson exercise worker
  supabase/migrations/        Student/lab records, idempotent event RPCs, atomic submission claims
  scripts/                 Build runtime correction, archive verification, and archive cleanup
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

Two modes, selected by `PUBLIC_LAB_MODE` (see §9 for variables). The server defaults to assessed mode when this variable is unset and requires an allowed hosted domain. The checked-in `.env.example` explicitly selects practice for local development; practice mode alone permits unverified dummy sign-in.

### Real Google sign-in (preferred)

- `PUBLIC_GOOGLE_CLIENT_ID` set → Google Identity Services button/prompt (`GoogleAuthBar.tsx`) → Google ID token → `POST /api/auth/google` verifies it server-side with `google-auth-library` (audience = Client ID, `email_verified === true`). Assessed mode also checks the exact `hd` claim and email domain against the configured organization allowlist. No student roster is required. The server signs a purpose-bound 24h session token → client stores `{ user, sessionToken }`.
- The app **never sees or stores a Google password** — authentication happens entirely on Google’s domain; the app only receives the verified ID token.
- **Roll number:** real Google users enter a self-reported roll number in the profile step. The assessed profile route preserves Google's name and account `sub`, validates the roll format, and signs it into the session. It is report metadata, not an approval rule or verified enrollment number. The roll number is printed in the PDF report and watermark; the Google `sub` identifies assessed records.

### Dummy login (demo/lab practice only)

- Practice mode + no Client ID + `PUBLIC_ALLOW_DUMMY_LOGIN=true` → a Google-style two-step flow: **email + full name + roll number entry → confirmation screen** (“Continue to Lab 2 with this account?”, showing name/email/roll no). **No password is collected, ever** — there is no password field anywhere in this flow. Name and roll number are **required** (roll number missing → server 400) and are signed into the session token for the PDF report.
- The card footer shows a very small disclaimer: “Demo login for lab practice — not a verified Google sign-in. No password is collected.”
- Anyone who types an email is signed in as that email (`sub` = `demo-<sha256(email)[:16]>`; display name = typed full name, falling back to the email prefix). This is **not** an identity check — use it only for practice/demo deployments. The legacy `PUBLIC_ALLOW_DEMO_GOOGLE_AUTH=true` flag enables the same flow in `npm run dev` only.
- If a real Client ID is configured later, real Google sign-in automatically takes precedence and the dummy flow hides.

### Session handling

- Client: `getAuthState()/setAuthState()/signOut()` in `client-auth.ts`; stored under `tk_google_auth_v1`; expired sessions (24h) are dropped client-side too.
- Server: API routes require `Authorization: Bearer <sessionToken>` and verify purpose-bound tokens with `verifySignedPayload()`; invalid/expired → `401`.
- Cross-component sync uses window events: `tk-auth-changed`, `tk-progress-changed`, `tk-open-google-login`.
- **Face sign-in (FaceGuard enrollment):** when FaceGuard is enabled (§6) and the signed-in user has a `rollNo`, `FaceGuard.tsx` asks for consent before accessing the camera. Returning students must match the stored faceprint; they are never silently re-enrolled. A failed first enrollment has a restart path. Camera/model/inference failures are distinguished from absent/mismatched faces and can be retried. Consent is session-scoped; local biometric data expires after 30 days without use or can be erased from Exit options. Submitted PDF evidence follows the instructor archive's 180-day retention policy (§6).

### Phase 1 security boundaries

- Assessed mode is the server default when `PUBLIC_LAB_MODE` is absent. `PUBLIC_LAB_MODE=practice` explicitly permits the demo flow when its separate dummy flag is enabled. Assessed Google login needs an exact hosted-domain allowlist; the profile API cannot edit the verified Google account ID, email, or name. The student supplies the roll number. Old session tokens lacking purpose/mode are cleared client-side on re-login.
- Server tokens have a required `purpose`, `iat`, and `exp`. API routes request the expected purpose and validate the payload shape. Assessed sessions cannot be reused across a mode change.
- The project grader permits only its own local GET project assets, blocks external/internal browser requests and WebSockets, and closes both browser and temporary server on failure. Grading has a 35-second deadline. PDF rendering blocks browser network requests and has a 30-page/50-second cap. The request/body limits and work limiter in `api-guard.ts` are per function instance. Assessed deployments need shared platform rate limiting as well.
- Production signing rejects missing, short, and example `AUTH_SECRET` values. `vercel.json` applies same-origin framing headers alongside WebContainer isolation headers.
- **Dependency release pins:** Playwright and `playwright-core` are both exact `1.65.0` (Playwright targets Chromium 158); Vercel uses exact `@sparticuz/chromium` `158.0.1`. A regression check compares their Chromium major versions. Astro remains on 4.x because TutorialKit 1.6.0 declares Astro `^4.15.0`; the root audit still reports unresolved Astro/Vite/TutorialKit chain advisories. See `AUDIT_REPORT.md`; do not treat the root dependency audit as clean or force a framework-major upgrade without migrating and retesting TutorialKit/WebContainer.

---

## 6. FaceGuard, browser controls, offline checks, and retention

- **FaceGuard consent:** the student sees a consent screen before any camera request. Camera frames and matching run in the browser. A new student can restart a failed first enrollment; a returning student must match the stored faceprint or use a valid instructor override. Camera permission, camera-busy, unavailable-browser, model-load, and inference failures show retryable messages and are not reported as an absent face.
- **Instructor override:** `/api/auth/override` issues a signed, purpose-bound token after the server-only PIN check. A token in local storage is never sufficient by itself: `/api/auth/override/verify` checks its signature, purpose, expiry, and student subject on startup and at least every 30 seconds during a bypass. Invalid or unverifiable tokens are cleared and FaceGuard returns to camera consent/verification. The override does not change marks.
- **Face and phone models:** face models are self-hosted under `public/models/face-api`; a failed model promise is cleared so Retry starts a fresh load. The phone detector fetches COCO-SSD weights from the TFHub CDN. Its request starts only after face initialization and monitoring starts. If it fails, FaceGuard shows a phone-detection-unavailable notice, continues face matching, and offers an online retry. Internet-off checks require FaceGuard state and the phone-model request to settle; an uninitialized FaceGuard or pending request prevents a check from starting. The phone model does not retry while the browser is offline or a check is active.
- **Evidence retention:** at most eight snapshots are kept. Records with invalid timestamps or kinds are rejected; invalid images are removed while their timestamped event may remain. Selection order is the first enrollment, latest final snapshot, latest override snapshot, newest violation snapshots, then newest remaining records; retained records are returned in timestamp order. The server and PDF renderer apply the same cap and order.
- **Local biometric cleanup:** face templates, images, snapshots, overrides, and FaceGuard observations are kept in the browser for up to 30 days after last use. On app startup, expired profiles for all students on that browser (including records without a valid activity timestamp) are removed, not only the currently signed-in student's data. The Exit dialog offers **Exit and erase face data** or **Exit and keep face data**; erasing face data preserves lesson drafts and progress. Face consent lasts for the browser tab session. Students using a shared computer should erase face data when they exit.
- **Instructor archive cleanup:** a submitted PDF may contain face evidence. The configured Drive archive retains reports for 180 days by default (`DRIVE_RETENTION_DAYS`), after which the instructor runs `npm run archives:prune` quarterly to preview candidates and `npm run archives:prune -- --apply` to move validated Lab 2 reports to Drive Trash. The script checks the lab, student, folder, filename, and age before each move. Google Drive Trash follows the account's own purge policy.
- **Offline checks:** checks run only on eligible lessons after the document and visible editor are ready, at least eight trusted editor input events were recorded in the last minute, the page is visible, and FaceGuard/phone-model loading is settled (or FaceGuard is disabled/overridden). If FaceGuard is enabled but has not initialized, checks wait. The request to turn Wi-Fi off expires after two minutes. The offline window lasts 90 seconds. Restore waits up to five minutes, then offers at most two two-minute retries and a **Continue offline and save** choice. Drafts are flushed before an interrupted navigation is blocked or released. A failed or abandoned check is not counted or scored.
- **Typing observations:** an editor-input-rate change is weak client-side context, not proof of outside help. Any recorded observation is labeled uncertain in the PDF, shown in a neutral color, and never changes marks. Camera, pose, and phone signals never cause automatic mark deductions.
- **Clipboard restriction:** while signed in, Ctrl/Cmd+C, Ctrl/Cmd+V, Ctrl/Cmd+X, Ctrl+Insert, Shift+Insert, Shift+Delete, copy/cut/paste events, and lesson “Copy to clipboard” buttons are blocked. A brief accessible notice tells students to type code. This does not affect sign-in fields before login and never changes marks.
- **Normal browser and accessibility controls:** plain typing, undo/redo, unrelated browser shortcuts, context menus, zoom, keyboard navigation, tab/window switching, and exiting fullscreen remain available. The app does not claim to block operating-system screenshots or clipboard access through external tools. Fullscreen is optional, never entered automatically, and the top bar provides explicit enter/exit controls. FaceGuard notices and recovery dialogs use named, keyboard-operable controls.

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
  - **Appendix pages:** a **file-structure page** (each submitted file with line/byte counts) followed by the **full submitted source code** of every file (line numbers, 50 lines/page, long lines hard-wrapped at 95 chars), then **FaceGuard evidence pages** (enrollment/final/violation/override snapshots with timestamps + reasons, 2 per page, capped at eight), and finally **FaceGuard signals and uncertain observations** (always rendered, last in the document): `face-mismatch`, `phone-detected`, `camera-change`, and `offline-typing-change`. They are instructor-review context only and never cause automatic mark deductions; typing changes are explicitly uncertain. Routine re-verifications (face briefly absent, looking away, challenge retries) are not logged. The page-1 heading and PDF metadata title come from `LAB_REPORT_TITLE` in `src/lib/lab-config.ts` — **for a new lab, change that one string**. The enrollment face image on page 1 carries a white caption strip (dark small text) with the student name, final score, and the same verification hash printed at the foot of page 1. `CalculatorGrader` sends the editor snapshot (`{path, content}` for .html/.css/.js) plus `faceImage`/`evidenceSnapshots`/`cheatEvents` with the PDF request; `generate-report.ts` sanitizes sources (≤20 files, ≤100k chars each), images (JPEG data URLs only, ≤400k chars each, ≤8 snapshots), and observations (known types only, ≤300 events, ≤240-char details) before rendering.
  - Downloading it is the submission event (see §8).

---

## 8. State persistence and submission clearing

Drafts, navigation progress, and FaceGuard state are **local to the browser**, keyed by the user’s `sub`. Face data has a 30-day inactivity expiry; see §6. The attempt and skip keys below are practice/display caches only; official assessed counts and skips live in the server student/lab ledger and survive final local clearing:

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
| `tk_face_activity_v1_<sub>` | Last local FaceGuard use; clears face templates, images, snapshots, overrides, and observations after 30 days without use |
| `tk_face_consent_v1_<sub>` | Camera consent for this browser tab session (`sessionStorage`) |
| `tk_cheat_events_v1_<sub>` | FaceGuard signals and uncertain offline typing observations: `{at, type, detail}`; throttled 30s per type+detail, capped at 300. Printed for instructor review; no automatic deductions (§6–7) |

- **Drafts:** `ExerciseGate` autosaves the snapshot every 4s, on `pagehide`, and on unmount; on lesson load it restores the draft once `tutorialStore.lessonFullyLoaded` fires, via `tutorialStore.updateFile(path, content)` per file. Drafts clear when the exercise passes (or is skipped).
- **Retention:** progress, drafts, attempts, and skips have no local timer expiry. FaceGuard data expires after 30 days without use. On Exit, students can erase face data while keeping progress and drafts, or keep face data for their next session. See §6 for instructor Drive PDF retention and cleanup.
- **Exit/rejoin:** Exit options preserve progress and drafts. If face data is kept, the same student on the same browser resumes with face re-verification or a server-verified, unexpired override token.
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
| `/api/auth/override/verify` | Validate a stored override token's signature, purpose, expiry, and matching session subject |
| `/api/grade-calculator` | Grade project files in Playwright (+ attempts & skip penalties) → `{ report, gradeToken }` |
| `/api/assessment-ledger` | GET official student/lab counts; POST idempotent lesson attempt or skip |
| `/api/generate-report` | POST verifies grade/source/scoring state, reserves and archives the PDF; authenticated GET retrieves the verified original, HEAD checks availability |

### Environment variables (see `.env.example`)

| Variable | Required | Notes |
|---|---|---|
| `PUBLIC_GOOGLE_CLIENT_ID` | For real Google login | OAuth Web client ID; add dev + production origins in Google Console |
| `PUBLIC_LAB_MODE` | Required | `assessed` is the fail-closed default; `practice` explicitly permits demo login when enabled |
| `ORG_ALLOWED_HOSTED_DOMAINS` | Assessed mode | Comma-separated exact Google Workspace `hd` values for the chosen organization; server-only |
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

- **Never ship solutions:** no `_solution/` folders in `src/content/`, no answer code in `_files/`, no solution strings in client bundles. Run `npm run test:build-output`; `.vercel/output` must contain zero filenames or folders matching `*solution*`.
- **Never collect passwords.** Real auth happens on Google’s domain; dummy login collects email + name + roll number only. No password fields, no credential storage.
- **Roll number is required report data.** It is collected at login (practice dummy) or via the profile step (real Google), stored in the signed session (`rollNo`), and printed in the PDF + watermark. It is self-reported, so use the verified Google `sub` for assessed record identity. Read the report value from the signed session, not directly from a report request.
- **Scoring rules come from `SCORING` in `src/lib/lab-config.ts`:** client notices and server calculations share 3 free lesson attempts, 5 free project attempts, −0.1 per extra attempt, −0.2 per skipped lesson, and −2.0 for a skipped project. Assessed attempts and skips are server-recorded; the raw score is computed server-side.
- **FaceGuard runs locally, secrets stay server-side:** face detection/matching/phone detection happen only in the browser (frames never upload during monitoring — negligible Vercel load by design: capped snapshots sent once with the PDF request). The instructor override PIN is `INSTRUCTOR_OVERRIDE_PIN` (**never** `PUBLIC_*`); FaceGuard enrollment/monitoring are client-side deterrents (tamperable in DevTools) — never treat face/violation data as server-trusted proof, and never auto-deduct marks from detections.
- **Retention:** progress, drafts, local counters, and skips do not expire automatically. FaceGuard data is different: startup removes profiles unused for over 30 days across all accounts on this browser, and Exit can erase it while preserving drafts/progress. The 24h session expiry only forces re-login; same-account re-login restores non-face state by `sub`.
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

**Engine (copy unchanged):** auth (`GoogleAuthBar`, `/api/auth/*`, `server-crypto`, `client-auth`), lab shell (`ExerciseGate`, `FaceGuard` + `face-guard`/`face-capture`, `InternetOffCheck`, fullscreen, CustomTopBar/HeadTags), infrastructure (`curriculum.ts` mechanism, `pdf-report`, `chromium-launch`, `drive-upload`, `lab-config`, `variants` mechanism), build/deploy config (`astro.config.ts`, `vercel.json`, env vars).

**Content pack (replace):** everything under `src/content/tutorial/` (parts/chapters/lessons + `_files`), entries in `src/lib/curriculum.ts` (renumber titles on any insert/move), exercise cases in `src/lib/exercise-tests.ts`, variant definitions in `src/lib/variants.ts`, `LAB_REPORT_TITLE` + `SCORING` in `src/lib/lab-config.ts`. Authoring rules: **LESSONS.md**.

**Project module (replace per graded project):** final-lesson grader UI (model: `CalculatorGrader.tsx`), server grader (model: `playwright-grader.ts` + `grade-calculator.ts`), project lessons inside the content pack. Keep the pattern: client flushes visible editor files → server records action and grades in Chromium → server reads assessment ledger → signed grade token → PDF archived to instructor Drive → download.

**New-app checklist:** 1) copy the engine; 2) write the new content pack with `lessonId`s aligned across MDX/curriculum/tests and update the migration's lesson allowlist/lab id; 3) set `lab-config` title/scoring; 4) set env (`AUTH_SECRET` required; Google Client ID for real login or dummy flag; Supabase URL/service role key and migration for assessed records; `INSTRUCTOR_OVERRIDE_PIN`; Drive service-account vars if archiving); 5) `npm run build` + zero-`*solution*` check (§14); 6) smoke-test login → exercise → grade → PDF/Drive end-to-end.

## 14. Build, deploy, and verification checklist

```bash
npm run dev        # local dev (http://localhost:4321)
npm run build      # astro check + Vercel production output → .vercel/output
npm run test:regression
npm run test:build-output
```

Before declaring any change done:

- [ ] `npm run build` exits 0 (type-check clean).
- [ ] `npm run test:regression` passes the security, FaceGuard policy, lesson behavior, submission recovery, PDF rendering, and dependency compatibility checks.
- [ ] On Linux or WSL, `npm run test:serverless-chromium` launches the production `VERCEL=1` Chromium path and renders a page; Windows skips this Linux-binary check.
- [ ] `npm run test:build-output` confirms all 19 built lesson pages, no solution-named build artifacts, and the Node 24 Vercel function runtime. With a practice server running on port 4322, `npm run test:routes` confirms all lesson URLs return HTTP 200.
- [ ] With a test-only practice server on port 4322, `npm run test:browser-workflow` checks refresh, Exit/re-login, rapid evaluation, final-project drafts, PDF retrieval, and explicit cleanup. `npm run test:faceguard-browser` checks synthetic camera/model retry and layout; neither opens a physical camera.
- [ ] Dummy login works end-to-end when enabled: email + name + roll number → confirmation (shows roll no) → signed in with `rollNo` in the session; fullscreen is optional; progress/draft survive Exit + re-login. Assessed Google flow checks the configured organization domains and collects a self-reported roll number in the profile step.
- [ ] FaceGuard (when enabled): consent precedes camera access; a failed new enrollment can restart; returning students cannot replace an existing faceprint; fake overrides fail, valid server-signed overrides verify, and transient camera/model failures can retry; `PUBLIC_FACE_GUARD=false` fully disables it. `npm run test:faceguard-browser` checks a synthetic no-face canvas stream, camera error/retry, enrollment restart, and signed override without opening a physical camera. `npm run test:security` covers synthetic model failures. Real face-match/phone-detection accuracy needs a separate consented camera test and is not established by these tests.
- [ ] FaceGuard and offline observations: evidence is capped at eight; biometric signals and uncertain typing observations are for instructor review and never change marks; `LAB_REPORT_TITLE` reflects in PDF heading + metadata; timestamps display in IST (Asia/Kolkata); face caption strip shows name, score, and verification hash.
- [ ] ExerciseGate: starter fails with clear messages; a correct solution passes and unlocks the next lesson; attempts counter increments per evaluation and the excess-attempts banner appears after the 3rd attempt; **skip shows the −0.2 warning dialog, then closes the exercise, unlocks the next lesson, and persists the “Skipped (−0.2)” banner on revisit**.
- [ ] Lesson quality (new/edited lessons): passes the §3 beginner test — a zero-knowledge student can follow it standalone (big picture, defined terms, worked example with output, run/check guidance, common mistakes, recap) and start the exercise without outside help; no exercise solutions included.
- [ ] Project flow (if touched): grading applies attempts + skip penalties (final = raw − attempts − skip), report POST rejects scores below 5/5 without a project skip and mismatched source/scoring state, long evidence paginates, archive retries return the same PDF, and only **Finish and clear this device** wipes local work.
- [ ] `.env.example` updated for any new env var; README updated for user-visible behavior changes.

Deploy: push to the connected Git repo; Vercel builds with `npm run build` using the `@astrojs/vercel/serverless` adapter (Build Output API in `.vercel/output`; function `maxDuration: 60` configured in `astro.config.ts`, memory scales via Fluid Compute). `vercel.json` keeps the framework, COOP/COEP isolation, and same-origin framing policy — do **not** re-add `buildCommand`/`outputDirectory`/`functions` pointing at a Node entry file. Server grading/PDF launch Chromium via `src/lib/chromium-launch.ts`: local Playwright Chromium in dev, `playwright-core@1.65.0` + `@sparticuz/chromium@158.0.1` on Vercel (both target Chromium 158); `tests/dependency-compat.test.mjs` guards the pairing. PDFKit standard fonts are registered via `registerStdFonts()` in `pdf-report.ts` because the bundled pdfkit cannot read its package directory (do not remove). Node is pinned to **24.x** via `engines.node` + `packageManager` (npm 11) in `package.json` and `.nvmrc` = `v24`. The Astro 4 `@astrojs/vercel` v7 adapter does not know Node 24 (`getRuntime()` falls back to `nodejs18.x` in `_render.func/.vc-config.json`); `scripts/fix-vercel-runtime.mjs` rewrites it to `nodejs24.x` — do not remove it unless a verified adapter upgrade makes it unnecessary. `.vercel/output` is locally checked after build; the actual Vercel function still needs a deployed smoke test. Set Vercel Project Settings > Node.js Version to 24.x, `AUTH_SECRET`, `PUBLIC_GOOGLE_CLIENT_ID`, `ORG_ALLOWED_HOSTED_DOMAINS` for assessed mode. Dummy login requires `PUBLIC_LAB_MODE=practice` and `PUBLIC_ALLOW_DUMMY_LOGIN=true`. Set `INSTRUCTOR_OVERRIDE_PIN` for FaceGuard override, and add the production origin to the Google OAuth client. `PUBLIC_FACE_GUARD` is read at build time — toggling it needs a rebuild/redeploy. FaceGuard monitoring itself runs on student devices, so Vercel load stays at static-asset + grading/PDF levels even for a full class. The app's root `npm audit` is not clean; see the audited residuals in `AUDIT_REPORT.md` before assessed production.

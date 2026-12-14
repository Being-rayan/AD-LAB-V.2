# AD Lab V.2 — Interactive Lab 2

An Astro and TutorialKit lab for learning JavaScript and building a calculator with HTML, CSS, and JavaScript. Students read lessons, edit code in a browser WebContainer, complete exercises, and submit a graded PDF report.

## Requirements

- Node.js 24.x and npm 11 (see `.nvmrc` and `package.json`)
- A modern desktop browser with WebContainer support
- HTTPS or localhost when FaceGuard uses a camera

## Run locally

```bash
npm ci
cp .env.example .env
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Open `http://localhost:4321`.

Edit `.env` before starting:

- Set `AUTH_SECRET` to a new random value. Do not use the example placeholder.
- For assessed use, set `PUBLIC_LAB_MODE=assessed`, `PUBLIC_GOOGLE_CLIENT_ID`, and `ORG_ALLOWED_HOSTED_DOMAINS`. List your organization's exact Google Workspace hosted domains; no institution or student roster is built into the app. Google verifies the account, and the server checks its hosted-domain claim and email domain. The student enters a self-reported roll number after sign-in; it appears on the report but does not approve access or establish identity. Records use Google's stable account `sub`. Dummy login is refused in this mode.
- Apply both SQL files in `supabase/migrations/` to the lab's Supabase project in filename order, then set server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. They store assessed attempts/skips and reserve one PDF submission per student and lab. Never expose the service role key to the browser.
- For local practice without Google sign-in, leave the client ID empty and set `PUBLIC_LAB_MODE=practice` and `PUBLIC_ALLOW_DUMMY_LOGIN=true`. This accepts any typed email and does **not** verify student identity.
- Set `INSTRUCTOR_OVERRIDE_PIN` if instructors need FaceGuard camera overrides.
- In assessed mode, configure `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, and `DRIVE_ROOT_FOLDER_ID` for the instructor Drive folder. Missing archive configuration returns 503. Practice mode may omit it; if Drive is enabled in practice, the submission reservation database is required too.

See [`.env.example`](.env.example) for the full variables and setup notes. Never commit `.env`, service account keys, or real student data.

## Build

```bash
npm run build
npm run test:regression
npm run test:build-output
```

The build runs Astro checks, builds the site and API routes, then corrects the Vercel function runtime to Node 24. `test:regression` covers auth/token boundaries, grader isolation, FaceGuard policy, lesson behavior, submission retries/retrieval, PDF grading/rendering, and dependency compatibility. `test:build-output` verifies all 19 built routes, zero solution-named artifacts, and the Node 24 function config. On Linux or WSL, `npm run test:serverless-chromium` launches the production Vercel Chromium path; Windows skips that Linux-binary test. The root `package-lock.json` pins app dependencies; `src/templates/default/package-lock.json` pins the starter WebContainer project. Both are part of the repository.

For HTTP and browser checks, start a practice server on port 4322 with test-only values in one terminal:

```powershell
$env:PUBLIC_LAB_MODE='practice'
$env:PUBLIC_ALLOW_DUMMY_LOGIN='true'
$env:PUBLIC_FACE_GUARD='true'
$env:AUTH_SECRET='practice-test-secret-at-least-32-characters-long'
$env:INSTRUCTOR_OVERRIDE_PIN='test-only-pin'
npm run dev -- --host 127.0.0.1 --port 4322
```

In another terminal, set `$env:LAB_TEST_OVERRIDE_PIN='test-only-pin'`, then run `npm run test:routes`, `npm run test:browser-workflow`, and `npm run test:faceguard-browser`. These use a synthetic camera stream and mocked submission/archive endpoints; they do not open a physical camera or contact real Drive. The journey checks save/rejoin, evaluation, final project drafts, PDF retrieval, and explicit local cleanup. The Playwright grading/PDF tests use local Chrome when installed and skip the browser-render cases if it is absent. Per-instance request limits still need a shared platform rate limit across serverless instances. Grading is capped at 35 seconds; PDF rendering is capped at 30 pages and 50 seconds.

## Dependency status

The WebContainer starter now uses Vite 6.4.6 and audits clean. The application pins Playwright 1.65.0 with serverless Chromium 158.0.1, upgrades Google auth, and applies tested `sharp` and `node-fetch` compatibility overrides. The root `npm audit` still reports critical/high/moderate entries in the Astro 4, Vercel adapter, Vite, TutorialKit, and Zod dependency chain. TutorialKit 1.6.0 requires Astro 4.x, while current Astro fixes require a coordinated framework migration. Do not treat the application audit as clean; see [AUDIT_REPORT.md](AUDIT_REPORT.md) for exact remaining advisories and blockers.

`npm run test:security` also checks synthetic FaceGuard model failures, override validation, evidence retention, and offline readiness. For UI checks, start a practice server on port 4322 with `PUBLIC_LAB_MODE=practice`, `PUBLIC_ALLOW_DUMMY_LOGIN=true`, `PUBLIC_FACE_GUARD=true`, and a test-only `INSTRUCTOR_OVERRIDE_PIN`; set the same test-only value in `LAB_TEST_OVERRIDE_PIN`, then run `npm run test:faceguard-browser`. That browser test uses a synthetic canvas stream and never opens a physical camera. It checks forged override rejection, a retryable camera failure, first-enrollment restart, mobile layout, contrast, signed-in clipboard blocking, availability of unrelated browser controls, and local face-data cleanup.

## Student workflow

1. In assessed mode, sign in with a verified Google Workspace account from an allowed organization domain, then enter a self-reported roll number. Google supplies the name and stable account ID. In practice mode, use Google or dummy sign-in and enter a name and roll number in the profile/demo flow.
2. Complete the 19 lessons in order. Eighteen lesson exercises use browser checks; the final calculator project uses a server-side Playwright grader. Passing or skipping a lesson exercise unlocks the next lesson.
3. Lesson exercises allow **3 free evaluations**. The final project allows **5 free grading attempts**. Each extra attempt deducts **0.1 marks** from the final score. Skipping a lesson exercise deducts **0.2 marks**; skipping the final project deducts **2.0 marks** and gives it a raw score of zero.
4. A 5/5 raw project score or a project skip is required by the server before PDF submission. The signed grade binds the exact HTML/CSS/JavaScript and official scoring state. The report includes the score, penalties, source, identity, and available FaceGuard evidence. In assessed mode the server archives it before returning it.
5. If the download fails, reload and select **Download archived original**. The same signed-in student can retrieve the exact archived PDF without a live grade token. Once the student has saved it, **Finish and clear this device** removes their local session and work. A download click alone never clears work.

To check an archived original, an instructor with the Drive service-account settings can run `node --env-file=.env --experimental-strip-types scripts/verify-archive.mjs <verified-Google-sub>`. The tool downloads the Drive PDF and verifies its SHA-256 against the archive metadata. The PDF is rendered as page images and requests viewer editing restrictions; those restrictions are not a cryptographic signature and can be bypassed by tools. The trusted reference is the original in the instructor archive.

Assessed attempts and skips are recorded in a student/lab database ledger and follow the student across devices. The server calculates deductions from that ledger and ignores browser-reported counts. Practice without database storage keeps only local display counts and applies no official deduction. Drafts and lesson completion remain browser-local; completion only controls navigation and is not an assessed server rule. Drafts do not follow students across devices. The [audit report](AUDIT_REPORT.md) tracks remaining findings.

## Lab controls

- FaceGuard asks for consent before opening the camera. Camera frames and face matching stay in the browser; at most eight snapshots are kept in this order: first enrollment, latest final snapshot, latest override, newest violations, then newest remaining records. A fabricated local override is rejected; instructor overrides are signed and checked by the server. Transient camera/model failures have a retry path, and a failed first enrollment can restart without replacing a returning student's face profile.
- Local face templates, images, snapshots, and FaceGuard observations expire after 30 days without use; app startup cleans expired profiles for all students on that browser. On shared computers, select **Exit and erase face data**. Archived PDFs may contain face evidence and are retained in the instructor Drive for 180 days by default; an administrator should run `npm run archives:prune` quarterly to preview deletion and `npm run archives:prune -- --apply` to move expired reports to Drive Trash. Drive Trash follows its account retention policy. Local browser cleanup does not delete an already archived report.
- The phone detector downloads model weights from an external CDN after face detection starts. If it cannot load, face matching continues and the app shows that phone detection is unavailable. Offline checks wait for this request to settle and do not retry the CDN while offline.
- Internet-off checks start only on eligible lessons after the editor is ready and has recent editing activity, while the page is visible, and after required FaceGuard/model initialization has settled. The Wi-Fi-off prompt expires after two minutes. Restoration waits five minutes, then offers at most two two-minute retries or a saved offline continuation. Navigation and drafts remain recoverable. Typing-rate changes are uncertain instructor-review observations only and never affect marks.
- While signed in, Ctrl/Cmd+C/V/X, Ctrl+Insert, Shift+Insert, Shift+Delete, clipboard events, and lesson code-copy buttons are blocked; sign-in fields remain usable before login. Plain typing, undo/redo, other browser shortcuts, context menus, zoom, keyboard navigation, and tab switching remain available. Fullscreen is optional and only entered from its explicit top-bar control. This client-side control cannot block operating-system or external-tool clipboard access, and it never changes marks.
- No `_solution/` directories or answer bundles are shipped to students.

## Project map

| Path | Purpose |
| --- | --- |
| `src/content/tutorial/` | Lesson MDX, ordering metadata, and starter files |
| `src/components/` | Login, exercise, grading, FaceGuard, and lab-control UI |
| `src/lib/` | Curriculum, checks, state, grading, reports, and Drive integration |
| `src/pages/api/` | Authentication, grading, override, and report routes |
| `src/workers/` | Disposable, timed lesson exercise worker |
| `supabase/migrations/` | Durable assessment ledger and atomic PDF submission claims |
| `src/templates/default/` | Default WebContainer starter project |
| `public/models/face-api/` | Local face model manifests and binary shards |
| `scripts/` | Vercel runtime correction and dry-run/apply archive-retention cleanup |

For architecture and verification rules, read [AGENTS.md](AGENTS.md). For lesson and project authoring, read [LESSONS.md](LESSONS.md). Changes and checks are recorded in [WORK_LOG.md](WORK_LOG.md). Outstanding findings and test limits are in [AUDIT_REPORT.md](AUDIT_REPORT.md). The five implementation prompts are in [UPGRADE_PHASES.md](UPGRADE_PHASES.md).

## Deployment

The app uses Astro 4 with the Vercel serverless adapter. Set the project Node version to 24.x and configure production environment variables before deploying. `.env.example` selects practice mode for local development; set `PUBLIC_LAB_MODE=assessed` and disable dummy login for a real deployment. `PUBLIC_*` values are compiled into the client bundle, so changing them requires a new build. The build writes Vercel output through `astro.config.ts` and `scripts/fix-vercel-runtime.mjs`; `vercel.json` supplies WebContainer isolation headers.

Verify Google sign-in, camera behavior, Chromium grading, Drive upload, PDF retrieval, and mobile usability in the actual deployment before an assessed class. The automated tests use mocks for Drive/Supabase and do not replace that live check.

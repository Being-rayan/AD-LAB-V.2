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
- For assessed use, set `PUBLIC_LAB_MODE=assessed`, `PUBLIC_GOOGLE_CLIENT_ID`, `ORG_ALLOWED_HOSTED_DOMAINS`, and server-only `ORG_STUDENT_ROSTER_JSON` keyed by Google's stable account `sub`. List your organization's exact Google Workspace hosted domains; no institution is built into the app. The roster entry must match the verified email and provide the approved name and roll number. Dummy login is refused in this mode.
- Apply both SQL files in `supabase/migrations/` to the lab's Supabase project in filename order, then set server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. They store assessed attempts/skips and reserve one PDF submission per student and lab. Never expose the service role key to the browser.
- For local practice without Google sign-in, leave the client ID empty and set `PUBLIC_LAB_MODE=practice` and `PUBLIC_ALLOW_DUMMY_LOGIN=true`. This accepts any typed email and does **not** verify student identity.
- Set `INSTRUCTOR_OVERRIDE_PIN` if instructors need FaceGuard camera overrides.
- In assessed mode, configure `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, and `DRIVE_ROOT_FOLDER_ID` for the instructor Drive folder. Missing archive configuration returns 503. Practice mode may omit it; if Drive is enabled in practice, the submission reservation database is required too.

See [`.env.example`](.env.example) for the full variables and setup notes. Never commit `.env`, service account keys, or real student data.

## Build

```bash
npm run build
npm run test:security
node --test tests/workflow.test.mjs
node --experimental-strip-types --test tests/submission.test.mjs
node --test tests/report-render.test.mjs
```

The command runs Astro checks, builds the site and API routes, then corrects the Vercel function runtime to Node 24. Build output is generated under `.vercel/output`. The root `package-lock.json` pins application dependencies; `src/templates/default/package-lock.json` belongs to the starter WebContainer project. Both are part of the repository.

Security checks cover roster matching, token purposes, request limits, grader network policy, and browser-launch cleanup. Workflow checks cover wrong and correct Promise, async, Fetch, and external-script answers plus the server ledger adapter. Submission checks cover score/source/state enforcement, expired grades, retries, collisions, and archive retrieval; browser rendering checks reject `Infinity` and exercise report pagination. Run `node tests/browser-workflow.mjs` with a local practice server at `http://127.0.0.1:4322` to check refresh, Exit/re-login, rapid evaluation, project drafts, and explicit cleanup. Per-instance request limits need a shared platform rate limit across all serverless instances. Grading is capped at 35 seconds; PDF rendering is capped at 30 pages and 50 seconds.

## Student workflow

1. In assessed mode, sign in with an approved organization Google Workspace account; the approved name and roll number come from the server roster. In practice mode, use Google or dummy sign-in and enter a name and roll number in the profile/demo flow.
2. Complete the 19 lessons in order. Eighteen lesson exercises use browser checks; the final calculator project uses a server-side Playwright grader. Passing or skipping a lesson exercise unlocks the next lesson.
3. Lesson exercises allow **3 free evaluations**. The final project allows **5 free grading attempts**. Each extra attempt deducts **0.1 marks** from the final score. Skipping a lesson exercise deducts **0.2 marks**; skipping the final project deducts **2.0 marks** and gives it a raw score of zero.
4. A 5/5 raw project score or a project skip is required by the server before PDF submission. The signed grade binds the exact HTML/CSS/JavaScript and official scoring state. The report includes the score, penalties, source, identity, and available FaceGuard evidence. In assessed mode the server archives it before returning it.
5. If the download fails, reload and select **Download archived original**. The same signed-in student can retrieve the exact archived PDF without a live grade token. Once the student has saved it, **Finish and clear this device** removes their local session and work. A download click alone never clears work.

To check an archived original, an instructor with the Drive service-account settings can run `node --env-file=.env --experimental-strip-types scripts/verify-archive.mjs <verified-Google-sub>`. The tool downloads the Drive PDF and verifies its SHA-256 against the archive metadata. The PDF is rendered as page images and requests viewer editing restrictions; those restrictions are not a cryptographic signature and can be bypassed by tools. The trusted reference is the original in the instructor archive.

Assessed attempts and skips are recorded in a student/lab database ledger and follow the student across devices. The server calculates deductions from that ledger and ignores browser-reported counts. Practice without database storage keeps only local display counts and applies no official deduction. Drafts and lesson completion remain browser-local; completion only controls navigation and is not an assessed server rule. Drafts do not follow students across devices. The [audit report](AUDIT_REPORT.md) tracks remaining findings.

## Lab controls

- FaceGuard uses a local camera for enrollment, face matching, and re-verification. Selected snapshots are included in the final report. Its phone detector loads model weights from an external CDN and may be unavailable offline.
- Internet-off spot checks run during active coding on eligible lessons. The app asks the student to disconnect, observes a short offline coding window, then asks them to reconnect before navigation continues.
- Fullscreen and anti-cheat controls deter common shortcuts and show warnings. Browser and operating-system controls cannot provide a tamper-proof exam environment. Instructor machine setup and review are still needed.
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
| `scripts/` | Vercel runtime correction after build |

For architecture and verification rules, read [AGENTS.md](AGENTS.md). For lesson and project authoring, read [LESSONS.md](LESSONS.md). Changes and checks are recorded in [WORK_LOG.md](WORK_LOG.md). Outstanding findings and test limits are in [AUDIT_REPORT.md](AUDIT_REPORT.md). The five implementation prompts are in [UPGRADE_PHASES.md](UPGRADE_PHASES.md).

## Deployment

The app uses Astro 4 with the Vercel serverless adapter. Set the project Node version to 24.x and configure production environment variables before deploying. `PUBLIC_*` values are compiled into the client bundle, so changing them requires a new build. The build writes Vercel output through `astro.config.ts` and `scripts/fix-vercel-runtime.mjs`; `vercel.json` supplies WebContainer isolation headers.

Verify Google sign-in, camera behavior, Chromium grading, Drive upload, PDF retrieval, and mobile usability in the actual deployment before an assessed class. The automated tests use mocks for Drive/Supabase and do not replace that live check.

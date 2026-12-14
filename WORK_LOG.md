# Work Log

This file records project changes and fixes in plain language. New entries go
at the top.

## 2026-12-14 — Organization-only assessed sign-in

- **Request:** Remove the student roster requirement while keeping assessed sign-in limited to the configured organization Google Workspace domains.
- **Changed:** Removed roster lookup and its environment variable. Assessed login requires Google's verified ID token, exact hosted-domain and email-domain match, and uses the stable Google account ID for records. Google supplies the name; students enter a self-reported roll number for the report. The assessed profile route preserves the verified name and validates the roll number. Updated setup, architecture, audit status, and focused identity tests.
- **Checks:** `npm run test:security` passed 13/13; `npm run build` passed with 0 Astro errors and 0 Astro warnings; `npm run test:build-output` confirmed all 19 pages, no solution artifacts, and Node 24 output. Real organization Google sign-in was not run because OAuth/domain access is not configured locally.
- **Limit:** Roll numbers are not verified against enrollment records and can be claimed by another organization account. Instructors should identify archived originals by verified Google email and account ID.

## 2026-12-14 — Phase 5 dependency triage and release verification

- **Request:** Resolve finding 29, verify the completed workflow, add reusable regression checks, reconcile project documentation, and push to the user's `main` repository.
- **Changed:** Aligned Playwright 1.65.0 with Sparticuz Chromium 158.0.1; upgraded Google auth to 11.4.0; pinned compatible `sharp` 0.35.6 and node-fetch 2.7.0 overrides. Updated the WebContainer starter to Vite 6.4.6. Added dependency compatibility, built-route/runtime/solution-artifact, and 19-route smoke checks. Expanded the synthetic browser journey to download and verify the archived PDF before explicit cleanup. Corrected stale tfjs chunk and output-path documentation.
- **Checks:** `npm run build` passed (0 Astro errors, 0 Astro warnings, 24 lesson-starter hints); `npm run test:regression` passed 27 tests with one Linux-only case skipped on Windows; that case separately passed under WSL Linux using the production `VERCEL=1` launcher, Chromium 158, and a rendered page. `npm run test:build-output` verified all 19 lesson pages, no solution-named artifacts, and Node 24 output. `npm run test:routes` returned 200 for all 19 paths. `npm run test:browser-workflow` and `npm run test:faceguard-browser` passed with synthetic camera/media and mocked archive APIs. The WebContainer reached Preview state after dependency startup. The standalone starter Vite build passed and its audit reported zero vulnerabilities. Desktop (1440px) and mobile (390px) screenshots were reviewed.
- **Dependency status:** Root `npm audit` remains at 20 entries (1 critical, 8 high, 11 moderate); production-only audit reports 16 (1 critical, 7 high, 8 moderate). TutorialKit 1.6.0 requires Astro 4.x; the clean Astro/Vercel fixes require a coordinated major migration. Finding 29 is triaged and partially resolved, not fully closed. Root `npm audit fix --dry-run` proposed no compatible in-range updates.
- **Live checks not run:** No `.env` credentials are configured for real organization Google, Supabase, or Drive. The Vercel app connection requires reauthentication, so no deployed function or preview was tested. No consented physical-camera accuracy check or live Drive retrieval/cleanup was performed. UI submission/archive routes were mocked; separate local Chrome grader and PDF-render tests ran. No production data was changed.

## 2026-12-14 — Restore signed-in clipboard restrictions

- **Request:** Restore the professor's no-copy/paste rule as a key lab feature.
- **Changed:** Added a signed-in clipboard guard for Ctrl/Cmd+C, V, and X; clipboard events; common insert/delete clipboard shortcuts; and TutorialKit lesson copy buttons. Updated the lab docs and browser checks. Sign-in remains usable before authentication; unrelated browser shortcuts, context menus, and normal typing remain available.
- **Resolution:** Students are prompted to type code while signed in. The guard does not affect grades and does not claim to prevent OS-level or external-tool copying.
- **Checks:** `npm run test:security` (12 checks), `npm run test:faceguard-browser`, and `npm run build` passed. The browser test verified the signed-in clipboard restrictions and that unrelated shortcuts and context menus still work. `git diff --check` passed.

## 2026-12-14 — Local practice launch

- **Request:** Run the project and open it in Chrome.
- **Changed:** Started the local server in practice mode with demo login enabled and FaceGuard disabled for this preview. Corrected the login copy to match optional fullscreen behavior.
- **Checks:** Chrome shows the local lesson and practice sign-in form. No production credentials or local `.env` settings were changed.

## 2026-12-14 — Phase 4 FaceGuard, offline checks, privacy, and usability

- **Request:** Fix audit findings 19–23 and 30; document and verify the changes.
- **Changed:** FaceGuard now verifies signed overrides with the server, offers a restart after failed first enrollment, and presents retryable camera/model errors. Offline checks wait for a ready editor and settled FaceGuard/phone-model state, have bounded prompts and recovery, save drafts before navigation, and treat typing-rate changes as uncertain. Evidence keeps at most eight records: first enrollment, latest final, latest override, newest violations, then newest remaining. Expired face profiles and observations are cleared across all browser accounts on startup; shared-computer Exit can erase them without erasing drafts. Added a dry-run-first 180-day Drive archive cleanup tool. Removed the global anti-cheat input blocker and automatic fullscreen requests, fixed Next Lesson contrast, and made the mobile header wrap.
- **Resolution:** Camera, phone, fullscreen, and typing observations never deduct marks. The phone CDN request settles before offline checks begin; a failed request leaves face matching active and can be retried online. Local face data expires after 30 unused days; archived PDFs are retained for 180 days by default and move to Drive Trash only after the administrator runs the explicit apply command.
- **Checks:** `npm run test:security` passed (12); synthetic browser test passed for forged overrides, synthetic no-face enrollment/restart, busy-camera retry, signed override, no automatic fullscreen, 390px header, contrast, keyboard/context-menu behavior, and cleanup of another student's expired face data while preserving drafts. Workflow (4), submission (7, including mocked archive-retention dry run/apply), and report-render (2) tests passed. `npm run build` passed with 0 Astro errors/warnings, 24 starter hints, all 19 lesson routes, Node 24 output, and no solution artifacts. Vite still reports its existing dynamic-import/chunk-size warnings. `git diff --check` passed.
- **Limits:** No physical camera or live Drive credentials were available; camera accuracy and remote archive cleanup were not tested. The build still reports the existing FaceGuard static/dynamic import and large-chunk warnings.

## 2026-12-14 — Phase 3 grading and submission recovery

- **Request:** Fix audit findings 7, 8, 10, 14–18, 24, and 25; document, verify, and push to main.
- **Changed:** The calculator rubric now rejects `Infinity` for division by zero and checks repeated decimals and Clear recovery. Signed grades bind exact HTML/CSS/JavaScript and scoring state; report submission enforces 5/5 or a recorded project skip. Project grade state and request IDs survive reloads. The Drive upload URL is corrected, archive names use the stable Google account ID, a Supabase student/lab claim blocks concurrent duplicates, and the original PDF can be retrieved after a lost response. The student explicitly clears local work after saving the report. PDF evidence paginates and is checked for clipping; an instructor verification script checks the archived PDF SHA-256. Documentation now describes viewer restrictions accurately.
- **Resolution:** A stale source or changed official ledger requires regrading. Missing archive settings fail assessed mode clearly. Archive retries return the same original, including after the grade token expires. A download click alone does not erase work.
- **Checks:** `npm run build` passed with 0 Astro check errors; all 19 lessons generated and no solution artifact was found. Six submission tests passed, including collisions, retries, source/state mismatch, expired token, missing archive settings, Drive URL and checksum. Two real Chrome tests passed: correct edge cases scored 5/5 while `Infinity` scored 4/5, and 300 long integrity events rendered across 25 evidence pages without clipping. Browser workflow passed for refresh, Exit/re-login, rapid evaluation, all three project drafts, and explicit final cleanup. Security and lesson workflow tests passed. `git diff --check` passed.
- **Deployment:** Apply `supabase/migrations/20261214000100_lab_submission_claims.sql` after the assessment-record migration and configure the instructor Drive service account/folder. No live Drive or Supabase account was changed; live assessed archiving and retrieval still need verification after configuration.

## 2026-12-14 — Make assessed sign-in organization based

- **Request:** Remove the KIIT-specific assessed login configuration so the lab can serve any approved organization.
- **Changed:** Renamed the server-only domain and roster settings to `ORG_ALLOWED_HOSTED_DOMAINS` and `ORG_STUDENT_ROSTER_JSON`, removed the KIIT example domain, and updated setup, audit status, upgrade prompts, and identity tests. The server now requires the verified email domain to match the exact Google hosted-domain claim as well as the configured allowlist.
- **Resolution:** An organization supplies its own exact Google Workspace domain and approved account-to-roll roster. Assessed mode still fails closed when either is missing; practice login remains separate.
- **Checks:** Seven security tests and four workflow tests passed; the organization identity test covers wrong hosted domain, wrong email domain, missing configuration, unverified email, and unlisted account. Production build passed.
- **Deployment:** Existing assessed deployments must rename the two environment variables and provide their organization values before students can sign in.

## 2026-12-14 — Phase 2 exercise workflow and official records

- **Request:** Fix audit findings 2, 4, 9, 11, 12, and 13; verify student flows and push to main.
- **Changed:** Moved lesson evaluation to a disposable, timed worker; added a restricted Fetch/DOM fixture and behavioral Promise, async, Fetch, and script checks. Flushed visible editor text at evaluation and file changes. Fixed lesson draft restoration and added final-project HTML/CSS/JavaScript drafts. Added an idempotent Supabase student/lab assessment ledger and made assessed grading compute attempts and skips from server records. Documented that lesson completion controls local navigation only.
- **Resolution:** Wrong answers fail; a rapid correct edit is evaluated on its first attempt. Browser-reported counts cannot set assessed deductions. Assessed recording and grading fail closed until the lab database is configured. Practice without database storage has local display counts and no official deductions.
- **Checks:** Four workflow tests and seven security tests passed. A local Chrome test covered browser storage isolation, worker timeout, refresh, Exit/re-login, rapid first-attempt evaluation, and visible restoration of all three final-project files. `npm run build` passed; all 19 lesson routes were generated; `git diff --check` passed.
- **Remaining live checks:** Apply `supabase/migrations/20261213000100_lab_assessment_records.sql` to the actual lab Supabase project and set its server-only URL/service-role key. The connected Supabase account had no identified active project for this lab, so no production database was changed. Verify the deployed worker CSP and assessed end-to-end flow after configuration.

## 2026-12-13 — Phase 1 identity and server security

- **Request:** Fix audit findings 1, 3, 5, 6, 26, 27, and 28; document and push the result.
- **Changed:** Added assessed/practice mode, exact KIIT hosted-domain and roster checks, fixed assessed identity, purpose-bound session/grade/override tokens, production secret checks, streamed request limits, per-instance work limits, grader/PDF network blocking and render deadlines, a 30-page report cap, reliable browser/server cleanup, and same-origin framing headers. Updated the setup, architecture, audit status, and security tests.
- **Resolution:** Assessed login fails closed without a verified Google account present in the server roster. Submitted projects can load only their own local assets during grading. Browser launch failures release the temporary server. Practice login remains available only in practice mode.
- **Checks:** Seven security tests passed, including a real local Chrome attempt to request an external test server (zero requests), wrong-purpose/expired tokens, roster rejection, byte limits, and forced launch failure. `npm run build` passed with 0 Astro check errors, 0 Astro check warnings, and 23 starter hints; Vite issued two existing FaceGuard chunk warnings, 19 lesson pages and home built, no solution artifact found, Node 24 output. `git diff --check` passed.
- **Remaining live checks at the Phase 1 checkpoint:** The actual KIIT hosted domain and approved Google-sub roster had to be configured securely; real Google sign-in, Vercel Chromium, deployed response headers, and shared deployment-wide rate limiting were not verified. That checkpoint's `npm audit` reported 26 affected entries. Phase 5 later upgraded compatible dependencies; see the current count and remaining Astro/TutorialKit migration blocker in the Phase 5 entry above.

## 2026-12-13 — Plan the fixes in five phases

- **Request:** Prepare detailed prompts to fix the audit findings in five phases while keeping the lab's core teaching and grading workflow.
- **Changed:** Added `UPGRADE_PHASES.md` with a coverage map for all 30 audit findings, implementation prompts, verification criteria, and documentation requirements. Linked it from the README.
- **Resolution:** The phases cover identity/server security, lessons and saved work, grading/submission, FaceGuard/offline usability, and release verification in dependency order.
- **Checks:** The coverage map includes all 30 audit headings exactly once and `git diff --check` passed. `npm run build` exited 0: Astro reported 0 errors, 0 warnings, and 23 starter-file hints; 19 lessons plus the home page built, no solution artifact appeared, and the Vercel runtime is Node 24. No application code or dependencies changed.

## 2026-12-13 — Publish the complete project to AD-LAB-V.2

- **Request:** Connect this project to `Being-rayan/AD-LAB-V.2` and include every project-owned file with clear documentation.
- **Changed:** Brought in the three newer source commits from the original repository, merged the destination's initial commit, added the audit and work log, rewrote the README for this lab, and corrected setup and scoring statements in `AGENTS.md` and `.env.example`. The audit now identifies its original source baseline.
- **Resolution:** The new repository contains the app source, lessons, starter files, model assets, lockfiles, configs, and project documents. Generated build output, installed dependencies, local environment files, and Git internals remain excluded by `.gitignore`.
- **Checks:** `npm run build` passed with 0 Astro errors, 0 warnings, and 23 starter-file hints. All 19 lesson pages built, the Vercel runtime was corrected to Node 24, and no solution file was found in the static output.
- **Open issues:** The findings in `AUDIT_REPORT.md` are documented for later fixes. This publication did not claim to resolve them.

## 2026-12-13 — Security and functionality audit, without fixes

- **Request:** Check security, buttons, and functionality; list issues in easy
  language before changing application code. KIIT-only login is required.
- **Found:** Recorded 30 findings and their examples in `AUDIT_REPORT.md`,
  including the missing KIIT domain check, unsafe exercise execution, weak
  report integrity, lost drafts, and submission recovery failures. Each entry
  explains the evidence and whether it used a mock or a real local flow.
- **Changed:** Documentation only. No application code, dependency versions,
  production accounts, or instructor submissions were changed.
- **Checks:** Build passed; all 19 lesson URLs returned 200; all 18 starter
  exercises failed and all 18 valid test answers passed. Four wrong answers
  also passed. Ran real local calculator grading, generated synthetic PDFs,
  exercised browser controls and failure states, and ran `npm audit`.
- **Limitations:** Real Google login, real face/phone accuracy, production
  hosting, and instructor Drive need their actual configuration to verify.
  Security workbench startup timed out; the detailed report records this.
- **Status:** Findings are open. No fixes were made, as requested.

## 2026-12-13 — Full project review before new work

- **Request:** Review the whole project so later changes have a clear starting point.
- **Scope:** Checked all 121 tracked files: 117 text files and four binary face
  model files. Reviewed the app code, lesson content and starter files,
  configuration, scripts, assets, and documentation. The main flow is login
  → lessons and local progress → browser exercise checks → server project
  grading → PDF report and optional instructor Drive archive.
- **Found — outdated instructions:** `README.md` still says demo login only
  works in development and describes an email-only entry step. The current
  app also supports `PUBLIC_ALLOW_DUMMY_LOGIN` in deployments and asks for
  a name and roll number. The README should be updated before relying on it
  for setup instructions.
- **Found — possible submission mix-up:** `drive-upload.ts` names a PDF using
  only the roll number when present. If two accounts have the same roll
  number, the second account is treated as already submitted.
- **Found — possible lost student download:** `generate-report.ts` archives
  the PDF before returning it and blocks another request when the archive
  exists. `CalculatorGrader.tsx` clears local work immediately after asking
  the browser to download. If that download fails or is blocked, the student
  cannot retry through the normal flow.
- **Found — simultaneous request gap:** The Drive duplicate check and upload
  are separate operations. Two report requests at the same time can both
  pass the check and upload duplicate files.
- **Found — cleanup gap:** `playwright-grader.ts` starts a local HTTP server
  before launching Chromium. If Chromium fails to launch, its cleanup block
  is never entered and the server stays open for that process.
- **Found — grading rule gap:** The UI offers the PDF only for a 5/5 result
  or a skipped project, but `generate-report.ts` accepts any valid signed
  grade token. A direct API request can submit a lower score.
- **Changed:** No application code was changed during this review. These
  findings are recorded for future fixes.
- **Checks:** `npm ci` succeeded on the second try after a temporary network
  reset. `npm run build` passed: Astro reported 0 errors, 0 warnings and 23
  hints from intentionally incomplete lesson starters. All 19 lesson pages
  built, all 18 exercise IDs match their checks and curriculum entries, no
  solution artifact was found, and the output runtime is `nodejs24.x`.
  Both lockfiles parse as JSON. Vite warned that `face-guard.ts` has both a
  static and dynamic import; this review did not verify camera behavior in
  a browser.

## 2026-12-13 — Set up ongoing change notes

- **Request:** Keep clear notes about bugs, changes, and fixes so future work
  is easy to follow.
- **Changed:** Added a work log rule to `AGENTS.md` and created this file.
- **Resolution:** Future coding sessions will record what changed and how it
  was checked, using plain language.
- **Checks:** Reviewed both files and ran `git diff --check`; no formatting
  errors were reported. No build or tests were run.

## 2026-12-13 — Project added to workspace

- **Request:** Save the Lab-2 project locally so we can work on it.
- **Found:** The workspace had no project files before checkout.
- **Changed:** Connected this folder to the GitHub repository and checked out
  its `main` branch at commit `9845aa5`.
- **Resolution:** The project files are now available in this workspace.
- **Checks:** Git reports a clean working tree and `main` tracks `origin/main`.
  No build or tests were run.

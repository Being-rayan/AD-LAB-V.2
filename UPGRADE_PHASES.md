# Five-phase upgrade plan

Use these prompts in order in the `Being-rayan/AD-LAB-V.2` repository. Each phase is a complete coding task, not merely a design exercise. Start from the current `main` after the preceding phase is merged. The numbered references point to the 30 findings in [AUDIT_REPORT.md](AUDIT_REPORT.md); that audit was recorded at an earlier commit, so reproduce each finding on the current source before changing it.

## Non-negotiable project behavior

Keep Astro, TutorialKit, browser WebContainer lessons, the 19-lesson order, real Google sign-in plus a clearly separated practice mode, the calculator project, server-side Playwright grading, the published scoring rules (3 free lesson attempts, 5 free project attempts, −0.1 per extra attempt, −0.2 per skipped lesson, −2.0 for a skipped final project), FaceGuard as an instructor-reviewed deterrent, and the watermarked PDF/instructor archive. Do not ship `_solution/` files, collect passwords, expose secrets, or turn face/anti-cheat flags into automatic mark deductions. Make focused changes within the existing architecture; create new folders only when they genuinely clarify ownership.

Every phase must read `AGENTS.md`, `LESSONS.md`, `WORK_LOG.md`, and `AUDIT_REPORT.md`; inspect the actual code before editing; run relevant checks plus `npm run build`; review the result as a student and instructor where applicable; update documentation and a dated, plain-language `WORK_LOG.md` entry; and mark each addressed audit finding as fixed, still open, or not reproducible with evidence. Do not claim live Google, camera, Drive, or production verification unless it actually ran. Commit the complete phase and push it to the user's `main` branch as explicitly requested for this project. Keep the working tree clean and do not silently discard existing work.

## Coverage map

| Phase | Main findings |
| --- | --- |
| 1. Identity and server security | 1, 3, 5, 6, 26, 27, 28 |
| 2. Lessons, attempts, and drafts | 2, 4, 9, 11, 12, 13 |
| 3. Grading, Drive, and PDF submission | 7, 8, 10, 14, 15, 16, 17, 18, 24, 25 |
| 4. FaceGuard, offline checks, and usability | 19, 20, 21, 22, 23, 30 |
| 5. Dependencies and release verification | 29; cross-phase regression and deployment checks |

### Phase 1 prompt — Identity and server security

Historical prompt: the later organization-only sign-in request removed the
roster and approved roll binding. Current behavior is documented in
`AGENTS.md` and `AUDIT_REPORT.md`.

Work in `Being-rayan/AD-LAB-V.2` on the latest source. Complete the identity and server security fixes for audit findings 1, 3, 5, 6, 26, 27, and 28. Preserve the lab's teaching and grading workflow.

1. Enforce organization-based assessed sign-in on the server after Google ID-token verification. Validate audience, verified email, and the exact approved Google Workspace hosted-domain claim; use a configurable exact allowlist rather than suffix matching. Separate demo/practice mode from assessed mode so an accidentally enabled dummy flag cannot grant an assessed session. Bind the account's stable Google `sub` to an approved roll number/name or roster record. Prevent students from changing that binding through the profile route. If the real roster/domain values are unavailable, implement the validation and configuration cleanly, fail closed in assessed mode, and list only the exact deployment values still needed.
2. Give session, grade, and instructor-override tokens explicit purposes, required expiry, and runtime schema validation. Reject a valid token at the wrong endpoint. Reject weak, missing, and example `AUTH_SECRET` values in production without logging secrets.
3. Contain submitted calculator HTML/CSS/JS in the Playwright grader: allow only the temporary project's own resources, block external and internal network destinations, and prevent a submission from requesting server metadata or unrelated local services. Close the temporary HTTP server and browser on every failure, including browser launch failure.
4. Bound grading and PDF request bytes, source length, file count, render work, and per-student request frequency before starting Chromium. Add a safe concurrency limit with useful 4xx/429 responses. Add an anti-framing policy that works with Google sign-in and WebContainer isolation. Triage currently critical/high dependency advisories and address those safely if compatible; record deferred upgrades for Phase 5.
5. Add focused regression checks: approved managed account succeeds; personal/lookalike/unverified account fails; roll-number reassignment fails; cross-purpose/expired/malformed tokens fail; student HTML cannot contact an external or loopback test server; local project assets still load; oversized or repeated requests are rejected; a forced browser launch failure leaves no server open. Run `npm run build` and verify no solution artifact ships.

Update `.env.example`, `README.md`, `AGENTS.md`, `AUDIT_REPORT.md`, and a dated `WORK_LOG.md` entry for actual behavior and check results. Commit and push to the user's `main` branch. Explain any production-only checks that require real organization/Google or hosting access.

### Phase 2 prompt — Lessons, attempts, and drafts

Starting from the merged Phase 1, complete audit findings 2, 4, 9, 11, 12, and 13 while keeping all 19 lesson URLs, 18 exercise IDs, lesson order, and current scoring amounts intact.

1. Move evaluation of student JavaScript out of the privileged lab page. Use a genuinely isolated execution boundary with time and memory limits; it must not read the lab's localStorage, session token, face data, or parent DOM. Preserve beginner-friendly feedback and support the DOM/async lessons without exposing answer bundles.
2. Replace weak source-word checks with behavioral checks where possible, especially Promise, Async/Await, Fetch, and external-script exercises. Await results and assert values/side effects. Test intentionally wrong answers as well as correct answers; all starters must still fail and all valid answers pass. Do not add reference solutions to `src/content/` or client assets.
3. Make the current editor document authoritative when Evaluate or Grade is clicked. Resolve the delayed editor-store update so rapid clicks cannot grade older code or consume an unfair attempt.
4. Fix lesson draft paths and restoration; verify that visible HTML/CSS/JS after reload match the saved edits. Add the same reliable autosave/restore to the final calculator project. Prevent a late restore or autosave of starter code from overwriting newer student edits. Show a small, accurate save-state indicator if helpful.
5. Make official attempts, skips, and submission eligibility authoritative on the server, keyed by stable student ID and lab ID. Choose a minimal durable store and add schema/migration/configuration; do not trust client-reported counts for mark deductions. Decide explicitly whether lesson completion is an assessed rule or only local navigation; if it is assessed, verify it server-side through a safe evaluator. Handle existing local records without silently treating self-reported history as trusted. Keep face descriptors and monitoring video local.
6. Verify refresh, Exit/re-login, browser restart, rapid Evaluate, skip, penalties, and recovery on at least one normal lesson and the final project. Add meaningful regression checks for draft restoration and wrong-answer rejection. Run `npm run build`.

Document where student work lives, how it recovers, and any cross-device limits in `README.md` and `AGENTS.md`. Update the audit status and dated work log, then commit and push to the user's `main` branch.

### Phase 3 prompt — Grading, Drive, and PDF submission

Starting from the merged Phase 2, complete audit findings 7, 8, 10, 14, 15, 16, 17, 18, 24, and 25. Make grading and submission one recoverable, idempotent workflow; preserve the five-point calculator rubric and published penalties.

1. Make the grader test the written calculator requirements, including a proper division-by-zero error and repeated-decimal handling. Confirm correct calculators earn 5/5 and the known `Infinity` variant fails the relevant criterion. Keep per-student operands and code derived server-side.
2. Bind each signed grade to the exact graded HTML/CSS/JS snapshot, student, lab, scoring state, and expiry. The report must use that same snapshot; client-supplied later files, completed lesson titles, or evidence must never silently change what was graded. Enforce the intended 5/5-or-project-skip submission rule in the report API, not just in the button.
3. Make project skip transactional: record the skip only after the server confirms it and return a recoverable result. Refresh, retry, or a temporary grading failure must not leave the student with grading closed and no report token. Preserve the signed grade/submission state so a reload or short token expiry does not require an extra charged attempt.
4. Fix the Google Drive multipart upload endpoint. Use a stable per-student-per-lab submission key rather than editable roll-number filenames, and make simultaneous requests idempotent with one authoritative submission record. Once archived, permit safe retrieval of the existing PDF by that student. Assessed deployments must fail clearly if archive storage is unconfigured. Do not erase local work merely because a browser download click fired; keep a recovery path if the transfer or save fails.
5. Paginate PDF events and long content by actual rendered height so all accepted evidence is visible. Correct “non-editable” claims: viewer permissions and watermarks are not a digital signature. Provide an instructor verification method tied to the archived original or a server-held signed hash, while keeping the report readable and watermarked.
6. Test with synthetic students and a mock Drive service: upload URL/body, upload failure, dropped response after archive, repeated download, two simultaneous submissions, filename collision, token expiry/reload, mismatched source, lower-score report request, project skip failure, long evidence pages, and final local-state cleanup. Run a real local Playwright grade and PDF render, then `npm run build`. A live instructor Drive check is required before claiming production archive works; document it separately if credentials are unavailable.

Update report wording, `README.md`, `AGENTS.md`, audit status, and a dated `WORK_LOG.md` entry. Commit and push to the user's `main` branch.

### Phase 4 prompt — FaceGuard, offline checks, privacy, and usability

Starting from the merged Phase 3, complete audit findings 19, 20, 21, 22, 23, and 30. Preserve FaceGuard's local monitoring, instructor override, consent, and warn/reverify behavior; never deduct marks automatically from camera, fullscreen, screenshot, or connectivity signals.

1. Stop accepting a fabricated local override. Validate override purpose, signature/expiry through a trusted path, and recheck it during an open session. Keep the server-side PIN secret and rate limiting.
2. Give failed first enrollment a genuine restart path, while returning students must still match their enrolled identity or use an authorized instructor override. Reset failed model-load promises on Retry; distinguish model/camera errors from a truly absent or mismatched face. Keep transient false positives recoverable for real students with glasses, poor lighting, or basic webcams.
3. Enforce a strict eight-snapshot total with a documented retention order for enrollment, final, override, and recent violations. Keep evidence types and timestamps consistent between browser storage, API, and PDF. Define privacy retention and cleanup for abandoned sessions and instructor archives; do not place real face images in the repository.
4. Make internet-off checks start only when the editor and required resources are ready. Provide bounded Wi-Fi off/on prompts and recovery if connectivity cannot be restored. Keep navigation safe; no lost work. Treat input-rate changes as uncertain flags and avoid flagging normal reading/thinking pauses. Remove the phone-detector CDN dependency during required offline windows if feasible without breaking face-api/tfjs loading; keep documented graceful degradation otherwise.
5. Review all browser-control behavior with keyboard, editor, tab, fullscreen, accessibility, and browser workflows. It must not block normal coding or make unsupported claims about OS screenshots. Fix Next Lesson contrast and narrow-screen header overflow; check keyboard access and focus on blocking overlays.
6. Verify with a synthetic media stream and mocked face-model failures. Run a consented real-device camera check only when a camera and consent are available; never claim camera accuracy from mocks. Test Wi-Fi readiness/recovery, navigation, and mobile layout. Record production-only limits. Run `npm run build`.

Update policy text, `README.md`, `AGENTS.md`, audit status, and a dated `WORK_LOG.md` entry. Commit and push to the user's `main` branch.

### Phase 5 prompt — Dependencies, release checks, and final documentation

Starting from the merged Phase 4, resolve audit finding 29 and perform a complete release pass across all preceding phases. This is an implementation and verification phase, not a report-only pass.

**Phase 5 execution status (14 December 2026):** local build, automated
regressions, 19 route checks, synthetic browser journey, mobile/desktop layout
checks, and starter-template dependency audit have been run. Compatible
dependency updates are applied. The Linux Sparticuz Chromium launcher passed
under WSL. The app's root dependency audit is still not clean because the
current TutorialKit release only supports Astro 4; that framework/adapter
migration remains open. Real Google, physical camera, deployed Vercel function,
and live Drive checks were unavailable; see `AUDIT_REPORT.md` and `WORK_LOG.md`
for the exact limits.

1. Re-run the dependency audit, review each applicable advisory, and upgrade compatible packages without breaking Astro/TutorialKit, the two tfjs versions, FaceGuard lazy loading, WebContainer isolation, PDFKit fonts, or the Vercel adapter. Align Playwright with the serverless Chromium executable and prove the deployed-function launch path works. Replace the Node-runtime patch only if a verified adapter upgrade makes it unnecessary.
2. Build an in-repository regression suite for the high-risk paths fixed in Phases 1–4: identity/token purpose, sandbox and grader network isolation, attempt/skip accounting, starter/wrong/correct exercise answers, drafts, grade snapshot binding, idempotent Drive/PDF recovery, FaceGuard override/retry, and PDF pagination. Keep tests meaningful and avoid copied implementation logic or shipped solutions.
3. Run the full build, relevant automated checks, all 19 lesson routes, the zero-solution-artifact check, desktop/mobile human-view review, and an end-to-end synthetic student journey: sign in → lesson → save/rejoin → evaluate/skip → calculator grade → PDF/archive → safe retrieval → final cleanup. Confirm the final score and evidence match the recorded attempt/skip history and the exact graded source.
4. Verify production configuration with real organization Google Workspace, Vercel function, camera devices, and instructor Drive only where access exists. Do not claim those integrations pass from mocks. If credentials or physical access are missing, complete the code and local checks first, then state the exact remaining manual verification step.
5. Reconcile `README.md`, `AGENTS.md`, `LESSONS.md`, `.env.example`, and the audit report with actual code and deployment. Remove stale statements, keep one clear source of truth for scoring and lesson order, and retain a readable project map. Do not reorganize functioning folders solely for appearance. Mark every one of the 30 audit findings with its final status and evidence; list genuine remaining limits without calling them fixed.

Add the dated final `WORK_LOG.md` entry with changes and actual check results. Commit and push to the user's `main` branch. Provide a compact handoff: changed behavior, commands/results, live checks still needed, and any remaining risks.

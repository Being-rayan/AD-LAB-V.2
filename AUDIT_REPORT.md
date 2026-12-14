# Project audit — 13 December 2026

Baseline: Git commit `9845aa5`. Application code and dependency versions were
not changed during this audit. This report records findings at that baseline;
later source commits changed AntiCheatGuard, FaceGuard, and InternetOffCheck.
Recheck those flows on the current commit before treating every observation
below as current. Tests used isolated browser profiles,
synthetic students, local reports, and mocked external services where stated.
No production account, submission, or instructor Drive folder was changed.

The original findings and initial test table below preserve the 13 December
2026 baseline. Phase updates record subsequent fixes; the organization-only
update below is the current sign-in policy, and Phase 5 records release checks.

## Organization-only sign-in update — 14 December 2026

The roster requirement was removed at the user's request. Assessed sign-in now
accepts any Google-verified account whose `hd` claim and email domain both
exactly match a configured `ORG_ALLOWED_HOSTED_DOMAINS` entry. A missing
allowlist fails closed. Google's stable `sub`, verified email, and Google name
identify the student. The student enters a **self-reported** roll number after
sign-in for the PDF; the server signs it into the session but does not verify
enrollment ownership. This changes finding 6 from approved roll binding to a
documented limitation: a student can claim another roll number. Instructors
should use the verified email and `sub` to identify the archived original.
Real organization OAuth and deployed behavior remain untested without access.

## Phase 5 final update — 14 December 2026

| Area | Current status and evidence |
|---|---|
| Finding 29 — dependencies | Partially resolved after compatibility review. Root `npm audit` now reports 20 affected package entries (1 critical, 8 high, 11 moderate, 0 low); production dependencies report 16 (1 critical, 7 high, 8 moderate). Compatible updates are listed below. The Astro 4/TutorialKit/Vercel/Vite/Zod chain still has critical/high advisories; do not describe the application audit as clean. |
| Playwright/serverless Chromium | Pinned `playwright` and `playwright-core` to 1.65.0 and `@sparticuz/chromium` to 158.0.1. The dependency test checks the browser-major pairing; a Linux test launched Chromium through the production `VERCEL=1` code path under WSL and verified page rendering. A deployed Vercel function was not tested because the Vercel connection requires reauthentication. |
| Other dependency changes | Upgraded `google-auth-library` to 11.4.0; pinned the compatible `sharp` 0.35.6 and node-fetch 2.7.0 overrides; upgraded the standalone WebContainer starter to Vite 6.4.6. The starter's own `npm audit` reports zero vulnerabilities and `npm run build` passes. Root `npm audit fix --dry-run` proposes no safe in-range changes. |
| Regression suite | On Windows, `npm run test:regression`: 27 passed, 0 failed, 1 Linux-only launch test skipped. That launch test separately passed under WSL Linux. Coverage includes approved identity/token checks, blocked network requests and browser-launch cleanup, wrong/correct async exercises, durable ledger rules, source/state mismatch, retries/collisions/archive retrieval, calculator edge cases, FaceGuard retry policy, and a paginated real PDF render. |
| Build and routes | `npm run build` passed with 0 Astro errors, 0 Astro warnings, and 24 lesson-starter hints. The build emitted known Vite chunk warnings; the adapter stamped Node 18 then `scripts/fix-vercel-runtime.mjs` corrected the generated function to Node 24. `npm run test:build-output` confirmed all 19 built lesson pages, no solution-named artifacts, and `nodejs24.x`. `npm run test:routes` returned HTTP 200 for all 19 routes on the local practice server. |
| Synthetic browser journey | `npm run test:browser-workflow` passed sign-in, save/rejoin, Exit/re-login, rapid evaluation, final project draft restoration, mocked report download and archived retrieval, and explicit local cleanup. At 1440px and 390px, the test checked header overflow, Next Lesson contrast, browser controls, and keyboard behavior. `npm run test:faceguard-browser` passed with synthetic media. Drive and grader/report endpoints were mocked in the UI journey; separate local Chrome tests exercised grading and PDF rendering. |
| Live integrations | Not tested. Real organization Google sign-in needs the organization's OAuth client and domain allowlist. Physical-camera accuracy needs a consented real device. Vercel requires reconnecting its app integration and a preview deployment. Live Drive retrieval/cleanup needs the configured instructor service account and folder; only mocked Drive/Supabase services and dry-run cleanup tests ran. No production data was touched. |

### Dependency decision and remaining risk

The Astro 4 dependency graph cannot be cleanly upgraded in place: installed
`@tutorialkit/astro@1.6.0` requires Astro `^4.15.0`, while the compatible
security fixes for the critical Astro advisory and the Vercel adapter require
a coordinated Astro 7 / adapter 12 migration. Forcing that major change would
violate TutorialKit's declared peer range and risks the lesson engine,
WebContainer, and Vercel output. The Astro 4 app audit therefore remains open
at finding 29 until that migration is implemented and retested.

Safe compatible changes in this phase:

- `playwright` and `playwright-core`: exact `1.65.0`; `@sparticuz/chromium`:
  exact `158.0.1` (matching Chromium major 158).
- `google-auth-library`: exact `11.4.0` (removes the vulnerable older gaxios/uuid
  chain).
- Root overrides: `sharp` `0.35.6` and only `node-fetch@^2.0.0` `2.7.0`; the
  Vite build and security/workflow suite pass with these pins.
- `src/templates/default`: Vite exact `6.4.6`; its independent lockfile audit
  reports zero vulnerabilities and its production build passes.

The root audit still flags `astro` (critical); TutorialKit runtime/packages,
`tar`, `vite`, `zod`, and `zod-to-ts` (high); plus the connected Astro, UnoCSS,
Vercel and build-tool chain (moderate). The framework migration is required to
remove those blockers. Per-function rate limits also still need shared hosting
configuration before assessed concurrency can be treated as deployment-wide.

## Phase 3 update — 14 December 2026

The descriptions below remain the baseline audit. Findings 7, 8, 10, 14–18,
24, and 25 now have local fixes and regression checks:

| Findings | Current status | Evidence and deployment limit |
|---|---|---|
| 7 — graded source binding | Implemented locally | The signed grade includes canonical HTML/CSS/JavaScript and scoring fingerprints. The report route rejects changed source or stale official ledger state. Expired grade tokens fail for new submissions. |
| 8 — server submission rule | Implemented locally | The report route rejects scores below 5/5 unless the signed grade records a project skip. |
| 10 — calculator edge cases | Implemented locally | A real Chrome test scored a correct calculator 5/5 and an otherwise identical calculator showing `Infinity` for division by zero 4/5. The rubric also checks a repeated decimal and recovery after Clear. |
| 14–18 — skip, archive, download recovery | Implemented in code; live services pending | Project skip and grading use idempotent event IDs; grade/report state and all three source files survive reload. The Drive upload uses `/upload/drive/v3/files`, stores a stable account/lab filename plus SHA-256 metadata, and allows authenticated retrieval of the verified original. A Supabase student/lab claim prevents cross-instance duplicate uploads; local tests covered simultaneous requests, retries, and a dropped-response scenario. Apply the new submission-claims migration and configure Drive/Supabase before assessed use. No live Drive or Supabase project was changed. |
| 24 — PDF evidence pagination | Implemented locally | Integrity evidence is paginated and measured for overflow; a real Chrome test rendered the maximum 300 long events across 25 integrity pages without clipping. The 30-page render cap still rejects oversized combined source/evidence rather than silently clipping it. |
| 25 — PDF editing restrictions | Implemented locally | Student copy describes viewer editing restrictions accurately. The visible PDF verification hash covers the source/scoring fingerprints, while an instructor can verify the original Drive PDF and SHA-256 with `scripts/verify-archive.mjs`. Viewer restrictions are not tamper-proof or a digital signature. |

The browser no longer clears student work on a download click. The student
must explicitly select **Finish and clear this device** after saving the PDF.

## Phase 4 update — 14 December 2026

| Findings | Current status | Evidence and remaining check |
|---|---|---|
| 19 — fabricated local override | Fixed locally | The override API issues a signed purpose-bound token. A separate authenticated endpoint verifies signature, purpose, expiry, lifetime, and matching student subject on startup and at least every 30 seconds. A synthetic browser test stored a forged local token; the server rejected it and the client removed it. |
| 20 — first enrollment recovery | Fixed locally | Failed first enrollment offers **Restart face enrollment** only when no face descriptor exists. Returning students cannot replace an existing faceprint from that route. Synthetic browser coverage exercised the first-enrollment error/retry path; no real face was captured. |
| 21 — transient camera/model failures | Fixed locally; real-device accuracy pending | Permission, missing/busy camera, unsupported browser, model load, and inference failures show distinct retryable messages. Failed face/phone model promises reset. Synthetic model failures were retried successfully; inference errors remain distinct from a genuine no-face result. Real camera, glasses, lighting, and phone-detection accuracy were not tested. |
| 22 — evidence cap | Fixed locally | Browser storage, report API, and PDF rendering share a strict eight-snapshot sanitizer and retention order: first enrollment, latest final, latest override, newest violations, then newest remaining records. A synthetic list beyond the cap retained exactly eight valid records in chronological display order. |
| 23 — offline checks | Fixed locally | Checks wait for a visible, ready editor and eight recent editor-input events; enabled FaceGuard must initialize and the phone-model CDN request must settle. The Wi-Fi-off prompt is bounded at two minutes; restoration is bounded at five minutes with two two-minute retries, then a save-and-continue option. Navigation attempts flush drafts, and typing-rate changes are labeled uncertain with no score effect. Tests cover readiness, bounded timeouts, and uncertainty classification. |
| 30 — mobile controls | Fixed locally | At 390px, the synthetic browser test found no header overflow and measured Next Lesson contrast at or above 4.5:1. The blanket keyboard/input lockdown remains removed; clipboard shortcuts and lesson code-copy buttons are blocked while signed in, with other browser shortcuts and context menus available. Fullscreen is optional. |

Face descriptors, images, snapshots, overrides, and FaceGuard observations are
cleared at app startup after 30 days without local use (or when their activity
timestamp is missing/invalid); shared-computer Exit offers explicit face-data
erasure while preserving drafts. Archived PDFs may contain face evidence and
are retained in Drive for 180 days by default. `npm run archives:prune` previews candidates;
`npm run archives:prune -- --apply` moves validated expired Lab 2 reports to
Drive Trash. The archive cleanup was not run without the instructor's live
Drive credentials. The browser checks used Chrome's synthetic camera; no
consented real-camera test or live archive cleanup was available.

## Organization policy update — 14 December 2026

At this historical checkpoint, assessed sign-in read
`ORG_ALLOWED_HOSTED_DOMAINS` and `ORG_STUDENT_ROSTER_JSON`. The roster
requirement was removed by the organization-only sign-in update above. The
original KIIT wording below remains historical audit context; it is not a
current hard-coded login restriction.

## Phase 2 update — 14 December 2026

| Finding | Current status | Evidence and remaining check |
|---|---|---|
| 2 — exercise access to private browser data | Implemented locally | Exercise JavaScript now runs in a disposable module worker without lab DOM or storage. The worker has a three-second termination deadline and a network-restricting response policy. A browser test rejected a `localStorage` read and stopped an endless loop. Verify the worker CSP on the deployed host. |
| 4 — browser-controlled deductions | Implemented in code; database deployment pending | Idempotent student/lab events and aggregates are defined in the Supabase migration. Assessed mode returns 503 without the database; the grader ignores client attempt/skip maps and computes deductions from the ledger. Practice without storage applies no official deductions. Lesson completion is explicitly local navigation, not an assessed server rule. Apply the migration and configure the lab's Supabase project before assessed use. |
| 9 — weak checks | Implemented locally | Promise and async outcomes are awaited and compared; Fetch uses a local deterministic response fixture, records the requested URL, and checks 404 behavior. Wrong Promise, async, Fetch, and external-script answers failed while working answers passed. |
| 11 — stale editor snapshot | Implemented locally | The visible CodeMirror text is flushed at evaluation and grading. A browser test edited and immediately evaluated the first lesson; the new answer passed on the first attempt. |
| 12 — lesson draft restoration | Implemented locally | Stored paths are normalized to TutorialKit document paths; saves flush visible editor input. Browser refresh and Exit/re-login both restored the visible lesson draft. |
| 13 — final project drafts | Implemented locally | Final HTML, CSS, and JavaScript save and restore independently. Browser refresh restored markers in all three files. |

The original finding descriptions below remain as the baseline audit evidence.

## Phase 1 update — 13 December 2026 (historical status)

| Finding | Current status | Evidence and remaining check |
|---|---|---|
| 1 — organization sign-in | Implemented in code; deployment pending | Assessed mode requires exact configured Google Workspace `hd` values and a server-only roster keyed by verified `sub`. Local identity tests pass. Real organization OAuth and roster values must be configured and checked on the deployed site. |
| 3 — grading-server network requests | Implemented; deployment pending | Playwright blocks requests except the project's local GET assets, blocks WebSockets and service workers, and applies a project CSP. A real local Chrome test confirmed a submitted external image made zero requests. Vercel Chromium still needs verification. |
| 5 — token types | Implemented in code | Session, grade, and override tokens have distinct purposes, required expiry, and checked fields. Wrong-purpose and expired-token tests pass. Existing stored sessions must re-login. |
| 6 — editable report identity | Implemented for assessed mode | The roster supplies the signed name and roll number, and the profile route rejects changes in assessed mode. Practice identities remain editable by design. |
| 26 — resource limits | Partial | Streamed body/source limits, 35-second grader and 50-second/30-page report caps, and per-student frequency/concurrency limits are enforced in each function instance. Shared deployment-wide rate limiting still needs platform configuration; a live PDF stress check was not run. |
| 27 — temporary-server leak | Implemented locally | A forced Chromium launch failure leaves no HTTP server open in the regression test. |
| 28 — third-party framing | Configured; deployment pending | `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'` are in `vercel.json`; verify response headers after deployment. |

At the Phase 1 checkpoint, `npm audit` reported 26 affected entries (1
critical, 10 high, 13 moderate, 2 low). Phase 5 applied the compatible changes
and recalculated the audit; current results appear in the Phase 5 section.

Urgent packages are `astro` (critical, including auth/XSS advisories),
`@tutorialkit/astro`, `@tutorialkit/react`, `@tutorialkit/runtime`,
`@tutorialkit/types`, `sharp`, `vite`, and `zod` (high, no compatible fix in
the current graph). `node-fetch` comes through `face-api.js`; npm's suggested
fix is a major FaceGuard dependency change. `tar` comes through
`@astrojs/vercel → @vercel/nft → @mapbox/node-pre-gyp` and needs tar 8 while
the installed parent uses tar 7. `npm audit fix --dry-run --json` proposed
zero package changes. These unresolved advisories need a coordinated
Astro/TutorialKit/FaceGuard migration and full browser retest before an
assessed production launch; forcing upgrades blindly risks the existing
WebContainer and face-detection paths.

## Findings

### 1. KIIT-only sign-in is missing — high priority

The server checks whether Google verified an email address.\
It does not check whether the account belongs to KIIT.\
A verified personal Google account meets the current checks.\
The server also supports an unverified demo login when enabled.\
The example environment file enables that demo setting.\
This does not meet your KIIT-only login requirement.

Example: a simulated verified `student@gmail.com` account was accepted.\
A lookalike `kiit.ac.in.example.com` address was accepted too.\
These tests mocked Google's verification response, not a real account.\
An unverified email was correctly rejected by the same route.\
KIIT membership needs its own server check after Google verification.\
Demo login must be excluded from the final KIIT-only configuration.

### 2. Exercise code can read the lab's private browser data — high priority

The checker runs student JavaScript inside the lab page itself.\
That code has access to the page and its browser storage.\
Storage contains the sign-in token and saved face evidence.\
It may also contain unfinished work from another student using this browser.\
The checker has no separate execution boundary or execution timeout.\
An endless loop can also stop the page from responding.

Example: test code read a harmless synthetic storage marker.\
The marker was read through the real exercise checker in Chrome.\
No real sign-in token or face photograph was copied.\
This confirms that student code shares the lab's storage access.\
Execution needs an isolated environment that cannot read that storage.\
It also needs a way to stop code that runs too long.

### 3. Submitted projects can make network requests from the grading server — high priority

The server opens submitted HTML in a headless browser.\
That browser is allowed to load URLs supplied by the student.\
The grader does not restrict requests to the submitted project files.\
This lets a submission cause requests from the server's network.\
Internal addresses and external tracking URLs are not explicitly blocked.\
The exact production impact depends on the hosting network.

Example: a submitted image contacted a local test-only server.\
The real Playwright grader made that request while evaluating a calculator.\
The test server recorded the request and was then shut down.\
No cloud metadata address or real internal service was contacted.\
Grading should permit only the small set of project resources it serves.\
Browser network access needs a deliberate allowlist.

### 4. Progress and mark deductions can be changed in the browser — high priority

Completed lessons, attempts, and skips are stored in browser storage.\
The server accepts attempt counts and skipped lessons from the request.\
It has no independent record to compare against those values.\
The page also accepts a locally invented user for lesson navigation.\
Real server grading still rejects an unsigned fake sign-in token.\
The weakness is lesson enforcement and deduction integrity.

Example: a request with no attempt history received no attempt deduction.\
The same route calculated deductions when history was supplied.\
A fake local account also operated the lesson UI in an isolated browser.\
Unknown lesson names in attempt history can wrongly deduct marks too.\
Important progress and attempt records need trusted storage if enforced.\
Client-only records should be described honestly if retained by design.

### 5. Different kinds of signed tokens are treated alike — medium priority

Session tokens, grade tokens, and override tokens share one verifier.\
The verifier checks their signature but not their intended purpose.\
TypeScript type names do not validate the received data at runtime.\
The profile route therefore accepts tokens meant for other operations.\
Required identity fields are not checked consistently either.\
This weakens the boundary between authentication and other permissions.

Example: synthetic grade and override tokens both reached profile updates.\
Those tests returned success without a normal session-shaped payload.\
A session token also reached the report renderer as a supposed grade.\
That last test used a mock renderer; real rendering can fail on missing fields.\
Each token needs a checked purpose and a checked data shape.\
Expiry should be required, rather than optional for signed payloads.

### 6. A student can change the identity printed on a report — high priority

The profile endpoint accepts a new name and roll number.\
It signs those entered values without checking a student registry.\
A signed value proves that the server accepted the input.\
It does not prove that the roll number belongs to that Google account.\
The Drive submission check uses this editable roll number as its filename.\
Changing it can also evade a previous submission's filename check.

Example: the synthetic student changed their roll number to another value.\
The profile endpoint returned success and a newly signed token.\
The Drive filename function then produced a different submission name.\
No real student's name, account, or report was used.\
Student identity should be tied to the verified account or approved roster.\
Submission identity must remain stable when display details change.

### 7. A report can contain code that was never graded — high priority

The grade token contains marks but no fingerprint of the graded files.\
The report endpoint accepts another source snapshot from the browser.\
It does not compare that snapshot with the graded submission.\
Completed lesson titles and evidence are also supplied separately.\
The UI keeps an older grade token after edits or a failed re-grade.\
The resulting report can describe a different state from its score.

Example: a signed grade was combined with different, ungraded source text.\
The report route accepted the new files and an invented lesson title.\
This was tested with a mock renderer to inspect its received inputs.\
The request still needed a valid signed token for that synthetic student.\
The grade should identify the exact files and relevant submission state.\
Report creation should use that same verified snapshot.

### 8. The server does not enforce the report's 5/5 rule — medium priority

The interface says a report unlocks after 5/5 or a project skip.\
That condition is only applied to the download button.\
The report API checks a grade signature and matching student ID.\
It does not check for full marks or an approved skip.\
A direct request therefore bypasses the button's restriction.\
The UI and server implement different submission rules.

Example: a valid synthetic grade with 1/5 reached report generation.\
The report route returned success with its renderer mocked.\
A different student's grade was correctly rejected in a separate test.\
This is a missing rule, rather than a broken signature check.\
The intended acceptance rule needs to be checked by the server.\
The interface should then display the same rule.

### 9. Several exercise checkers pass incorrect answers — medium priority

Some lessons inspect words in source code instead of actual results.\
Words inside unused strings can satisfy several of those checks.\
Promise checks often confirm only that a promise was returned.\
They do not consistently await and compare its final value.\
The Fetch checker can pass without making the required request.\
This can mark unfinished or incorrect work as completed.

Example: deliberately wrong Promise, Async/Await, Fetch, and external-script answers passed.\
The test answers included expected words in unused string values.\
Their functions returned wrong values or did no useful work.\
All four passed the real checker in an isolated browser.\
These checks need observable behavior and correct result comparisons.\
Text matching alone cannot establish that the exercise works.

### 10. The calculator grader accepts the wrong division-by-zero behavior — medium priority

The lesson requires division by zero to show an error.\
The real grader also accepts a display containing `Infinity`.\
Its condition explicitly treats text containing `inf` as safe.\
This allows a calculator that misses the stated requirement to earn 5/5.\
Other taught cases, such as repeated decimal points, are not tested directly.\
A perfect grade therefore does not cover every taught behavior.

Example: a test calculator returned JavaScript's normal infinite result.\
The real headless browser grader still awarded it 5/5.\
A calculator with proper error handling also received 5/5.\
Both used the actual per-student arithmetic inputs.\
The grading criteria should match the written calculator requirements.\
Required edge cases need their own behavioral assertions.

### 11. Grading immediately after an edit can check older code — medium priority

The visible editor and the tutorial store are not updated simultaneously.\
The editor library delays its change notification by about 150 milliseconds.\
Evaluation reads the store and runner snapshot during that gap.\
The custom live-file overlay does not flush the editor's pending change.\
A quick evaluation can therefore check the previous answer.\
That failed evaluation can consume a student's attempt.

Example: the editor displayed a newly entered name.\
Immediate evaluation reported the previous name instead.\
After the editor update settled, evaluation read the correct value.\
This was reproduced through the actual editor and Evaluate button.\
Evaluation needs the current editor document at the moment of the click.\
The same timing should be checked before project grading and reporting.

### 12. Saved lesson drafts are not restored correctly — high priority

Draft saving records paths such as `main.js`.\
The editor expects its document path to be `/main.js`.\
Restore passes the saved path directly into the editor update method.\
That method silently ignores a path it cannot find.\
The stored draft remains present, but the editor shows starter code.\
Later autosaving can then replace the old draft with that starter.

Example: a marked test answer was saved in browser storage.\
Reloading the lesson displayed its original unfinished starter instead.\
The test confirmed that the marked draft was still stored initially.\
The saved keys and editor keys used different path formats.\
Draft paths need one consistent format during saving and restoration.\
A reload check must confirm the visible code was actually restored.

### 13. The final project's unfinished code is not autosaved — high priority

Regular lessons use ExerciseGate to save unfinished code.\
The final project uses CalculatorGrader instead.\
That component has no matching draft save or restore flow.\
The general promise that Exit preserves current work therefore misses this page.\
Reloading or leaving the final project can lose its edits.\
This is especially costly because the final project contains the main submission.

Example: a unique marker was entered in the project's JavaScript file.\
After reload, the marker was gone and starter code returned.\
The browser test used a synthetic student with earlier lessons unlocked.\
No real coursework was overwritten during the check.\
The project needs the same reliable persistence as ordinary lessons.\
Its HTML, CSS, and JavaScript should all survive Exit and reload.

### 14. Skipping the project can leave the student permanently stuck — high priority

Skip is saved locally before the server returns a grade token.\
The component immediately closes grading and marks the project complete.\
If the request fails, the saved skip remains in place.\
There is then no grade token with which to download a report.\
Reloading restores the skip but does not obtain a replacement token.\
The normal controls provide no recovery route.

Example: the local browser simulated a temporary server failure during Skip.\
Grading became disabled and no download button appeared.\
Reloading kept both problems, confirming the dead end.\
The Skip confirmation's Cancel button worked in a separate check.\
Skip completion needs a retryable server result before closing the flow.\
A saved skip also needs a way to recover its report after reload.

### 15. A saved server report does not guarantee a saved student download — high priority

The server archives the PDF before sending it to the browser.\
Once the archive exists, another report request is rejected as a duplicate.\
The browser clears local work immediately after triggering a download click.\
It does not know whether the file was actually saved successfully.\
A broken connection or blocked download can leave no normal retry.\
Submission clearing also redirects away from the success message.

Example: Drive could save the report just before the connection drops.\
The student's next download request would hit the duplicate check.\
This failure ordering is confirmed by source; no live Drive failure was induced.\
A mocked successful download did clear state and redirect to lesson one.\
Submission should support safe retrieval of an already archived report.\
Local cleanup and the success screen should follow a clear completion state.

### 16. Drive uploads use the wrong URL — high priority

The upload helper builds a multipart file request.\
It sends that request to Google's ordinary file metadata endpoint.\
Google's documented multipart upload endpoint includes `/upload/`.\
The current URL leaves that part out.\
Configured Drive archiving can consequently fail and block report delivery.\
The unconfigured local demo skips this path, hiding the problem.

Example: the helper emitted `.../drive/v3/files?uploadType=multipart`.\
The documented upload URL is `.../upload/drive/v3/files`.\
A local mock recorded the emitted URL without contacting a real account.\
The mismatch was checked against Google's current documentation.\
The upload endpoint needs correction before testing instructor archiving.\
A successful real upload still needs credential-based verification afterward.

### 17. Different students can collide on the same report filename — medium priority

Drive report names are based on entered roll numbers.\
They do not include the stable Google account ID when a roll number exists.\
Two students entering the same roll number get the same filename.\
Different inputs can also become identical after filename cleaning.\
The second student can then be told they already submitted.\
This mixes report identity with a changeable display field.

Example: two synthetic accounts using roll number `123` produced `123.pdf`.\
The inputs `a/b` and `a_b` also produced matching filenames.\
These collisions were reproduced with the actual filename function.\
No instructor files were created or renamed.\
Submission keys should use a stable account and lab identity.\
Readable roll numbers can remain descriptive metadata.

### 18. Two simultaneous submissions can both pass the duplicate check — medium priority

The server checks for an existing report before generating a new one.\
Generation and upload happen after that separate check.\
There is no shared reservation or atomic uniqueness check.\
Two requests arriving together can both see no existing report.\
Both can then generate and upload their own copy.\
This is a source-confirmed race; live duplicate uploads were not attempted.

Example: a student submits from two tabs at nearly the same moment.\
Both requests can complete the lookup before either upload finishes.\
Disabling one browser button does not coordinate those separate requests.\
The code currently relies on the lookup having happened earlier.\
Final submission needs one stable, shared uniqueness decision.\
Repeated requests should return the existing submission result safely.

### 19. A made-up local override disables FaceGuard — medium priority

The browser stores an override token and an expiry time.\
Its check only asks whether a token string exists and the time is future.\
It does not verify the token's signature or its purpose.\
FaceGuard uses that local result to skip camera monitoring.\
Anyone able to change their browser storage can therefore bypass it.\
This affects monitoring, not the server's raw calculator score.

Example: `not-a-signed-token` with a future expiry was accepted locally.\
The real browser then skipped FaceGuard with a fabricated override record.\
The instructor PIN endpoint itself rejected wrong PINs in separate tests.\
Five wrong attempts were followed by a rate-limit response.\
The stored bypass needs a trusted validation path if it is enforced.\
Its expiry also needs rechecking while an already-open session continues.

### 20. A failed first face enrollment has a recovery dead end — medium priority

If initial enrollment finds no usable face samples, it opens a violation screen.\
No face templates have been saved at that point.\
The visible recovery button starts re-verification, not fresh enrollment.\
Re-verification requires at least one previously enrolled face template.\
It therefore cannot succeed in this particular first-enrollment state.\
The remaining routes are reload or instructor intervention.

Example: the student is outside the camera frame during first capture.\
They sit correctly and press Re-verify my face afterward.\
The empty-template condition still prevents a successful verification.\
This state transition is confirmed in source, not with a real person's face.\
First-enrollment failures need a way to restart initial enrollment.\
Returning-student identity checks should keep their stricter matching behavior.

### 21. Face model failures can look like an absent face and resist Retry — medium priority

The face loader keeps its first promise for later callers.\
If that promise fails, later calls reuse the same failed promise.\
Retry does not clear that cached failure.\
Separately, an inference error is returned as a missing-face result.\
Monitoring can then tell the student to face the camera despite a model error.\
That message hides the technical reason the check failed.

Example: a synthetic first model download failed once.\
After the simulated service recovered, another load still failed.\
The test recorded only one actual load attempt.\
A separate synthetic inference error returned the same null result as no face.\
Transient load failures need a fresh retry path and clear error state.\
Real-camera false-negative rates still require a separate device test.

### 22. The promised eight-picture evidence limit is not reliable — medium priority

Evidence saving tries to preserve enrollment, final, and override snapshots.\
Those preserved entries are not themselves restricted to eight.\
The remaining-space calculation also mishandles a zero-space case.\
The saved list can therefore grow beyond its stated limit.\
The report endpoint later takes only its first eight entries.\
This can lose recent evidence and use unnecessary local storage.

Example: adding twelve final snapshots left all twelve in storage.\
The real client helper was expected to keep at most eight.\
The behavior was reproduced without creating or reading real photographs.\
Repeated download attempts or returning enrollments can add preserved entries.\
The total list needs a real cap with an explicit retention order.\
The final report should receive the intended newest and important evidence.

### 23. Forced internet-off checks conflict with navigation and dependencies — medium priority

The app asks students to disconnect during most lessons.\
It does not first confirm that the editor and all dependencies are ready.\
Lesson navigation also requests pages that are not reliably available offline.\
The check can hold the screen indefinitely while waiting for disconnection.\
The Fetch and final project pages are excluded, which helps only those pages.\
A slowdown in typing can also be recorded even when the student is just thinking.

Example: opening another lesson while offline failed in the local browser.\
It returned an internet-disconnected navigation error.\
A student following the instruction can therefore lose their route forward.\
This does not mean already loaded code cannot run locally.\
Offline checks need readiness checks and an accessible recovery path.\
Typing-rate evidence must remain an uncertain indicator, never proof of cheating.

### 24. Longer integrity sections are cut off in the PDF — medium priority

The PDF puts up to forty integrity events on one page.\
That page has a fixed height and hides overflowing content.\
Event descriptions can take more than one line each.\
Forty ordinary entries therefore exceed the available page height.\
The screenshot used in the PDF cuts off the lower events.\
The printed event count can be larger than the visible evidence.

Example: a synthetic report containing forty events needed 2,039 pixels.\
The page height was only 1,123 pixels.\
Visual inspection showed the list cut off around its twentieth event.\
The test generated a real local report using the existing renderer.\
Pagination needs to follow rendered height rather than a fixed event count.\
Long descriptions and large file lists need the same layout checks.

### 25. The PDF's non-editable promise is stronger than its protection — medium priority

The report is flattened into images and given PDF editing restrictions.\
Those restrictions depend on the viewer honoring them.\
They are not a cryptographic signature covering the whole document.\
The report opens with an empty reader password.\
Its visible verification hash has no provided verification workflow.\
Calling the document non-editable or tamper-evident can mislead an instructor.

Example: a standard PDF library opened the synthetic report without a secret.\
It then wrote an unrestricted copy while preserving the pages.\
This was tested only on the audit's generated sample PDF.\
Watermarks still discourage casual changes, but do not prevent them.\
The claim should match the protection actually provided.\
Trusted archive lookup or document signing would support stronger verification.

### 26. Expensive endpoints have weak application-level resource limits — medium priority

Project grading launches a browser for each accepted request.\
The route does not limit source length or grading frequency itself.\
PDF generation can also expand accepted source into many rendered pages.\
There is no shared application-level concurrency or submission rate control.\
Platform request and duration limits provide only an outside ceiling.\
A valid account can still cause unnecessary work and cost within that ceiling.

Example: a mocked grading request accepted two million HTML characters.\
The route returned success without a size rejection.\
The expensive browser operation was mocked for this boundary test.\
No load test or denial-of-service attempt was run against production.\
Explicit size, page-count, frequency, and concurrency limits are needed.\
Those limits should return useful errors before starting expensive work.

### 27. A browser launch failure leaves the temporary server open — medium priority

The calculator grader starts a temporary HTTP server first.\
It then tries to launch Chromium before entering its cleanup block.\
If browser launch throws, that cleanup block is never reached.\
The temporary server remains open in the running process.\
Repeated failures can waste sockets and other resources.\
A missing browser installation is one trigger for this path.

Example: the test deliberately made browser launch throw an error.\
One new HTTP server remained active afterward.\
The test detected and closed that leaked server itself.\
This reproduced the cleanup gap without changing the application.\
Cleanup needs to cover failure after either resource is created.\
The original error should still be returned clearly to the student.

### 28. Another website can embed the lab — medium priority

The repository does not set an anti-framing response policy.\
Its opener and embedder isolation headers serve different purposes.\
They do not replace a policy that rejects framing by another website.\
A third-party page can therefore place the lab inside an iframe.\
That creates an opportunity for misleading overlays or surrounding controls.\
No deceptive click attack was attempted during this audit.

Example: a second local website embedded the actual lab successfully.\
The browser rendered the lab's login screen inside that frame.\
The repository's Vercel header configuration has no frame restriction.\
Additional production platform headers were not available to inspect.\
The deployed response needs an intentional frame-ancestor policy.\
Other security headers should be checked against Google and WebContainer needs.

### 29. Installed dependencies have published security advisories — review required

**Current status: partially resolved.** Phase 5 updated compatible packages,
but the root audit remains nonzero and still includes one critical and eight
high-severity entries. See the Phase 5 dependency table and migration blocker.

The current dependency audit reports twenty-six affected package entries.\
Their highest severities are one critical and ten high.\
It also reports thirteen moderate and two low entries.\
These counts include related packages in the same dependency chain.\
They are not twenty-six independently proven attacks on this application.\
Some advisories require features or deployment modes this app does not use.

Example: the installed Astro package has several published advisories.\
The dependency list also includes flagged Vite and Vercel adapter versions.\
The audit ran successfully against the installed dependency tree.\
No automatic dependency fix or version change was applied.\
Each applicable advisory needs review before choosing compatible updates.\
The exact affected package list is included below for follow-up.

### 30. Some controls are hard to read or unavailable in the mobile header — low priority

The Next Lesson button inherits a bright blue link color.\
Its background is green, making the text difficult to distinguish.\
The measured text contrast was about 1.50 to 1.\
The signed-in header also does not fit every control on a narrow screen.\
Some controls fall outside the visible area instead of wrapping clearly.\
These are usability and accessibility problems, not account-access bypasses.

Example: desktop inspection showed blue Next Lesson text on green.\
At a 390-pixel phone width, Exit reached the right edge of the header.\
The following Sign out and theme controls were outside the visible screenshot.\
The signed-out mobile login card itself fit without horizontal overflow.\
Button text needs sufficient contrast and a predictable visible layout.\
The signed-in header should provide wrapping or an accessible compact menu.

## Source locations

Paths and line numbers refer to the unchanged application source reviewed here.

| Finding | Main locations |
|---|---|
| 1 | `src/pages/api/auth/google.ts:18`, `:32`; `.env.example:29` |
| 2 | `src/lib/exercise-tests.ts:31`; `src/lib/client-auth.ts:61` |
| 3 | `src/lib/playwright-grader.ts:77` |
| 4 | `src/lib/client-auth.ts:106`; `src/pages/api/grade-calculator.ts:46`; `src/components/CustomHeadTags.astro:9` |
| 5 | `src/lib/server-crypto.ts:66`; `src/pages/api/auth/profile.ts:17` |
| 6 | `src/pages/api/auth/profile.ts:26`; `src/lib/drive-upload.ts:50` |
| 7 | `src/pages/api/grade-calculator.ts:117`; `src/pages/api/generate-report.ts:42`; `src/components/CalculatorGrader.tsx:89` |
| 8 | `src/pages/api/generate-report.ts:35`; `src/components/CalculatorGrader.tsx:323` |
| 9 | `src/lib/exercise-tests.ts:349`, `:413`, `:468`, `:617` |
| 10 | `src/lib/playwright-grader.ts:257`; final project's `content.mdx:55` |
| 11 | `src/components/ExerciseGate.tsx:34`, `:206`; `src/components/CalculatorGrader.tsx:97`; TutorialKit editor's 150 ms change debounce |
| 12 | `src/components/ExerciseGate.tsx:45`, `:145` |
| 13 | `src/components/CalculatorGrader.tsx:58`; final project's `content.mdx:61` |
| 14 | `src/components/CalculatorGrader.tsx:131`, `:306`, `:323` |
| 15 | `src/pages/api/generate-report.ts:27`, `:119`; `src/components/CalculatorGrader.tsx:225`, `:232` |
| 16 | `src/lib/drive-upload.ts:27`, `:137` |
| 17 | `src/lib/drive-upload.ts:50`, `:103` |
| 18 | `src/pages/api/generate-report.ts:27`, `:119` |
| 19 | `src/lib/client-auth.ts:414`; `src/components/FaceGuard.tsx:493` |
| 20 | `src/components/FaceGuard.tsx:367`, `:522`, `:544` |
| 21 | `src/lib/face-guard.ts:64`, `:134`; `src/components/FaceGuard.tsx:283`, `:590` |
| 22 | `src/lib/client-auth.ts:383`; `src/pages/api/generate-report.ts:66` |
| 23 | `src/components/InternetOffCheck.tsx:65`, `:165`, `:191`, `:253` |
| 24 | `src/lib/pdf-report.ts:484`, `:515`, `:559` |
| 25 | `src/lib/pdf-report.ts:108`, `:568` |
| 26 | `src/pages/api/grade-calculator.ts:35`; `src/pages/api/generate-report.ts:48`; `src/lib/pdf-report.ts:393` |
| 27 | `src/lib/playwright-grader.ts:72`, `:76`, `:285` |
| 28 | `vercel.json:4` |
| 29 | `package.json:14`; `package-lock.json` |
| 30 | `src/components/ExerciseGate.tsx:303`; `src/components/GoogleAuthBar.tsx:306`; `src/components/CustomTopBar.astro:10` |

## What passed, what remains uncertain

| Area | Result and evidence |
|---|---|
| Production build and type check | Passed this run. Astro: 0 errors, 0 warnings, 23 hints in unfinished lesson starters. Vite separately warns about mixed face-helper imports and large bundles. Runtime patch produced `nodejs24.x`. |
| Lesson routing | All 19 lesson URLs returned HTTP 200 locally. All 18 lesson exercise IDs match the curriculum and checker cases. No solution artifacts were found in the previous baseline build; rechecked this run. |
| Exercise checks | All 18 starters failed as expected; all 18 valid test answers passed. Four deliberately wrong answers also passed, as finding 9 explains. Test answers were kept outside the project. |
| Editor | Booted and accepted edits locally in Chrome. The earlier permanent Preparing Environment failure was not reproduced. Full WebContainer startup under the actual deployment remains to be checked. |
| Lesson controls | Evaluate failure and success, attempt increment, completion, Next Lesson, Skip confirmation, Cancel, Skip closure, and unlock were exercised. |
| Other browser controls | Theme and terminal toggles, warning/Continue, fullscreen entry, Exit cancellation, and Sign out were exercised. Real external export was not performed. Reset and other TutorialKit controls were inspected; this is not a claim that every vendor control has an exhaustive test. |
| Draft recovery | Failed for ordinary lesson drafts and final project edits, as findings 12 and 13 explain. |
| Grader | A real local headless browser awarded the reference calculator 5/5. The Infinity variant incorrectly received 5/5 too. System Chrome substituted for the missing local Playwright browser binary in these isolated tests. Production Sparticuz Chromium was not launched. |
| Submission UI | Mocked successful Grade and PDF download worked and cleared the synthetic student's session/progress. A simulated failed Skip reproduced the recovery bug. No real instructor upload was performed. |
| PDF renderer | Generated a real 678,785-byte sample PDF with four pages. Generated and visually checked the forty-event report; confirmed clipping. Only synthetic identities and data were used. |
| Authentication controls | Missing/invalid session tokens returned 401; mismatched student grade tokens returned 403. Expired and tampered signatures were rejected. Production signing without a secret failed closed. KIIT domain testing used mocked verifier payloads, not real Google accounts. |
| Override controls | Five wrong PINs returned 401, the next attempt returned 429, and a valid synthetic PIN from a different test client returned 200. Camera-denial UI, Retry camera, and unconfigured override error were exercised. |
| Real FaceGuard accuracy | Not measured. No real camera session, matching/mismatching person, glasses, lighting, or phone-detection accuracy test was performed. Model failure and retry handling were tested with synthetic model failures. |
| Local storage | Progress remains in this browser and does not follow a student to another device. This is an existing design limitation, not a newly proven vulnerability by itself. Sign-out preserves it as intended. |
| Image privacy | Source captures webcam snapshots, not screen recordings. At submission, images are sent for PDF generation and may be archived in Drive. No retention/deletion schedule for the remote archive is implemented here. Server/platform retention and instructor policy were not available. |
| Deployment | No deployed URL was supplied in this request. Production headers, real Google OAuth origins, KIIT policy, Vercel account settings, and Drive credentials were not tested. |
| Automated security workbench | Startup timed out after 300 seconds and supplied no scan identity. This report is based on direct source review, local tests, browser checks, and dependency audit; it is not a completed workbench scan or an independent second review. |

No finite scan can prove that every possible bug or input has been covered.
The findings above identify the broken behavior or source-backed gap actually
observed, and distinguish simulated-service tests from live integrations.

## Dependency audit detail

Initial baseline `npm audit --json`: 26 affected entries: critical 1, high 10,
moderate 13, low 2. After Phase 5, the root audit reports 20 entries (critical
1, high 8, moderate 11, low 0); the production-only audit reports 16 entries
(critical 1, high 7, moderate 8, low 0). Transitive entries can share an
underlying advisory. These are advisory severities, not individual application
exploit ratings.

| Severity | Affected package entries |
|---|---|
| Critical | `astro` |
| High | `@tutorialkit/astro`, `@tutorialkit/react`, `@tutorialkit/runtime`, `@tutorialkit/types`, `tar`, `vite`, `zod`, `zod-to-ts` |
| Moderate | `@astrojs/mdx`, `@astrojs/react`, `@astrojs/vercel`, `@tutorialkit/theme`, `@unocss/astro`, `@unocss/vite`, `@vercel/nft`, `astro-expressive-code`, `esbuild`, `glob`, `unocss` |
| Low | None in the current root audit |

The initial audit found Playwright 1.66.0 paired with Sparticuz Chromium
131.0.1. Phase 5 replaces that mismatch with the pinned Chromium 158 pair and
adds version-compatibility and real Linux launch regression checks. The actual
deployed Vercel function still needs a preview launch check.

## External references checked

- [Google token verification and hosted-domain checks](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
- [Google Drive file upload endpoint](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/create).
- [Google Drive multipart upload guide](https://developers.google.com/workspace/drive/api/guides/manage-uploads).
- [Vercel adapter advisory returned by npm audit](https://github.com/advisories/GHSA-mr6q-rp88-fx84).
- [Example Astro advisory returned by npm audit](https://github.com/advisories/GHSA-5ff5-9fcw-vg88).

## Local test evidence

Audit scripts and raw evidence were kept outside the repository at
`C:/Users/rayan/.codex/tmp/lab2-audit/`: `results.json`,
`integration-results.json`, `boundaries.log`, `report-check.log`, `build.log`,
screenshots, and synthetic PDFs. No exercise solutions were added to the app.

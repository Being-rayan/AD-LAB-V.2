/**
 * Lab identity configuration — the SINGLE place to set the lab's title.
 *
 * `LAB_REPORT_TITLE` is printed as the heading on page 1 of the final PDF
 * report and used as the PDF document metadata title. For a different lab,
 * change this one string (e.g. 'Lab 3: Todo App Using React') — no other
 * code changes needed. See AGENTS.md §7/§11.
 */
export const LAB_REPORT_TITLE = 'Lab 2: Calculator App Using HTML, CSS, Javascript';
/**
 * Scoring configuration — the SINGLE place for attempt/skip penalty rules.
 * Shared by client (ExerciseGate/CalculatorGrader notices) and server
 * (grade-calculator.ts, pdf-report.ts) so values can never drift apart.
 * Penalties are in integer tenths internally to avoid float drift
 * (e.g. 1 tenth = 0.1 marks, 2 tenths = 0.2 marks, 20 tenths = 2.0 marks).
 * These values are NOT secrets (the raw project score stays server-computed).
 */
export const SCORING = {
  /** Free attempts ("turns") per lesson exercise before penalty. */
  lessonFreeAttempts: 3,
  /** Free attempts ("turns") for the final project before penalty. */
  projectFreeAttempts: 5,
  /** Marks deducted per attempt beyond the free allowance, per exercise. */
  penaltyPerExtraAttemptTenths: 1,
  /** Marks deducted per skipped lesson exercise. */
  lessonSkipPenaltyTenths: 2,
  /** Marks deducted for skipping the final project itself. */
  projectSkipPenaltyTenths: 20,
} as const;

/** Lesson id of the final project (uses projectFreeAttempts; skip = project penalty). */
export const PROJECT_LESSON_ID = 'calculator-js';

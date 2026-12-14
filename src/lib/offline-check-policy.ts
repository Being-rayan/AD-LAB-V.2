export const OFFLINE_CHECK_LIMITS = {
  maxChecks: 4,
  offlineWindowMs: 90_000,
  baselineWindowMs: 120_000,
  firstPromptTimeoutMs: 120_000,
  restoreTimeoutMs: 5 * 60_000,
  restoreRetryTimeoutMs: 120_000,
  maxRestoreRetries: 2,
} as const;

export interface OfflineCheckReadiness {
  visible: boolean;
  allowedLesson: boolean;
  documentReady: boolean;
  editorReady: boolean;
  recentEditorInputs: number;
  faceGuardPhase?: string;
  phoneModelState?: string;
}

/** Prevent starting until editable resources and any phone-model fetch settle. */
export function canStartOfflineCheck(state: OfflineCheckReadiness, faceGuardEnabled = true): boolean {
  if (!state.visible || !state.allowedLesson || !state.documentReady || !state.editorReady ||
      state.recentEditorInputs < 8) return false;
  if (!faceGuardEnabled) return true;
  if (state.faceGuardPhase === 'monitoring')
    return state.phoneModelState === 'ready' || state.phoneModelState === 'unavailable';
  return state.faceGuardPhase === 'off' && state.phoneModelState === 'unavailable';
}

/** A typing-rate change is a weak observation, never proof of remote help. */
export function hasUncertainTypingChange(
  baselineEditorRate: number,
  baselineTotalRate: number,
  currentEditorRate: number,
  currentTotalRate: number,
): boolean {
  return baselineEditorRate >= 8 && baselineTotalRate >= 8 &&
    (currentEditorRate === 0 || currentEditorRate < baselineEditorRate * 0.1) &&
    currentTotalRate < baselineTotalRate * 0.5;
}

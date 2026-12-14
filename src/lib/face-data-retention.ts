export const FACE_DATA_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Face data expires after thirty days without a recorded local use. */
export function isFaceDataExpired(lastActivity: number, now = Date.now()): boolean {
  return Number.isFinite(lastActivity) && lastActivity > 0 && now - lastActivity > FACE_DATA_RETENTION_MS;
}

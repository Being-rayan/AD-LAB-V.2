import crypto from 'node:crypto';

export interface ProjectFiles { html: string; css: string; js: string }

export function sourceFingerprint(files: ProjectFiles): string {
  return crypto.createHash('sha256').update(JSON.stringify([
    ['index.html', files.html], ['style.css', files.css], ['main.js', files.js],
  ])).digest('hex');
}

export function scoringFingerprint(state: {
  attempts: Record<string, number>; skipped: string[]; penalty: number; skipPenalty: number;
}): string {
  return crypto.createHash('sha256').update(JSON.stringify({
    attempts: Object.entries(state.attempts).sort(([a], [b]) => a.localeCompare(b)),
    skipped: [...state.skipped].sort(), penalty: state.penalty, skipPenalty: state.skipPenalty,
  })).digest('hex');
}

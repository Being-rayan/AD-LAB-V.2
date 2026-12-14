export type FaceEvidenceKind = 'enroll' | 'violation' | 'final' | 'override';

export interface FaceEvidenceRecord {
  at: string;
  kind: FaceEvidenceKind;
  reason?: string;
  image: string | null;
}

export const MAX_FACE_EVIDENCE = 8;
const KINDS = new Set<FaceEvidenceKind>(['enroll', 'violation', 'final', 'override']);
const JPEG_DATA_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

/**
 * Retain the first enrollment, then latest final and override, then newest
 * violations, then newest remaining records until the strict limit is reached.
 */
export function retainFaceEvidence(input: unknown, limit = MAX_FACE_EVIDENCE): FaceEvidenceRecord[] {
  if (!Array.isArray(input) || limit < 1) return [];
  const records: FaceEvidenceRecord[] = [];
  for (const value of input) {
    if (!value || typeof value !== 'object') continue;
    const entry = value as Record<string, unknown>;
    if (typeof entry.at !== 'string' || !Number.isFinite(Date.parse(entry.at)) || !KINDS.has(entry.kind as FaceEvidenceKind)) continue;
    const image = entry.image === null ? null :
      typeof entry.image === 'string' && entry.image.length <= 400_000 && JPEG_DATA_URL.test(entry.image) ? entry.image : null;
    records.push({
      at: new Date(entry.at).toISOString(),
      kind: entry.kind as FaceEvidenceKind,
      reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 200) : undefined,
      image,
    });
  }
  if (records.length <= limit) return records;

  const chosen = new Set<number>();
  const choose = (predicate: (record: FaceEvidenceRecord) => boolean, latest: boolean) => {
    const indexes = records.map((_record, index) => index).filter((index) => predicate(records[index]));
    const index = latest ? indexes.at(-1) : indexes[0];
    if (index !== undefined && chosen.size < limit) chosen.add(index);
  };
  choose((record) => record.kind === 'enroll', false);
  choose((record) => record.kind === 'final', true);
  choose((record) => record.kind === 'override', true);

  const fillNewest = (predicate: (record: FaceEvidenceRecord) => boolean) => {
    for (let index = records.length - 1; index >= 0 && chosen.size < limit; index--) {
      if (!chosen.has(index) && predicate(records[index])) chosen.add(index);
    }
  };
  fillNewest((record) => record.kind === 'violation');
  fillNewest(() => true);
  return [...chosen].sort((a, b) => a - b).map((index) => records[index]);
}

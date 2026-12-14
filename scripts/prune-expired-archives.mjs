import { pruneExpiredArchiveSubmissions } from '../src/lib/drive-upload.ts';

const apply = process.argv.includes('--apply');
const days = Number(process.env.DRIVE_RETENTION_DAYS || 180);
const { candidates, trashed } = await pruneExpiredArchiveSubmissions({ days, apply });

console.log(`Retention: ${days} days; mode: ${apply ? 'apply (move to Drive Trash)' : 'dry run'}.`);
for (const file of candidates) console.log(`${file.createdTime}  ${file.name}  ${file.id}`);
console.log(`${candidates.length} expired report(s) found; ${trashed} moved to Drive Trash.`);

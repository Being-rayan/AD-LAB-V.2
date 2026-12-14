import { findArchivedSubmission, downloadArchivedSubmission, isDriveConfigured } from '../src/lib/drive-upload.ts';

const sub = process.argv[2];
if (!sub || !isDriveConfigured()) {
  console.error('Usage: node --env-file=.env --experimental-strip-types scripts/verify-archive.mjs <verified-Google-sub>');
  console.error('Drive service-account email, private key, and folder ID must be configured.');
  process.exitCode = 2;
} else {
  try {
    const archived = await findArchivedSubmission({ sub });
    if (!archived) throw new Error('No archived Lab 2 PDF exists for this Google account.');
    const pdf = await downloadArchivedSubmission(archived);
    console.log(`Verified original: Drive file ${archived.id}`);
    console.log(`SHA-256: ${archived.sha256}`);
    console.log(`Size: ${pdf.length} bytes`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Archive verification failed.');
    process.exitCode = 1;
  }
}

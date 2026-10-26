import { db } from '../config/firebase.js';
import { hydratePaper, inlineBibliographyFields } from '../modules/papers/paper-assets.js';
import type { Paper } from '../modules/papers/papers.types.js';

/**
 * Copies bibliography from each paper's Cloudinary Markdown into inline Firestore fields.
 * Additive only: never deletes fields and never touches Cloudinary. Dry-run unless --apply.
 * Safe to re-run: papers that already have inline bibliography are skipped.
 */
const apply = process.argv.includes('--apply');
/** --verify: read-only gate for phase 2; exits non-zero while any paper still lacks inline bibliography. */
const verify = process.argv.includes('--verify');

const hasInline = (paper: Partial<Paper>) =>
  typeof paper.title === 'string' && paper.title.trim() !== '' && Array.isArray(paper.authors);

async function main() {
  const counts = { inspected: 0, alreadyInline: 0, noMetadataFile: 0, wouldWrite: 0, written: 0, skippedChanged: 0, failed: 0 };
  const snapshot = await db.collectionGroup('papers').get();

  for (const doc of snapshot.docs) {
    if (!doc.ref.path.startsWith('projects/')) continue;
    counts.inspected++;
    const paper = doc.data() as Paper;
    if (hasInline(paper)) { counts.alreadyInline++; continue; }
    if (verify) {
      counts.wouldWrite++;
      console.log(`MISSING ${doc.ref.path}`);
      continue;
    }
    if (!paper.metadataFile?.publicId) {
      counts.noMetadataFile++;
      console.log(`SKIP ${doc.ref.path}: no metadataFile`);
      continue;
    }
    try {
      const fields = inlineBibliographyFields(await hydratePaper(paper));
      if (!hasInline(fields as Partial<Paper>) || fields.title === 'Metadata unavailable') {
        counts.failed++;
        console.error(`FAIL ${doc.ref.path}: Markdown metadata could not be read`);
        continue;
      }
      if (!apply) {
        counts.wouldWrite++;
        console.log(`DRY  ${doc.ref.path}: would write ${Object.keys(fields).join(',')}`);
        continue;
      }
      // Skip if the paper changed since it was read (e.g. the PDF worker swapped the Markdown).
      const wrote = await db.runTransaction(async (transaction) => {
        const current = await transaction.get(doc.ref);
        const data = current.data() as Paper | undefined;
        if (!data || data.metadataFile?.publicId !== paper.metadataFile!.publicId || hasInline(data)) return false;
        transaction.update(doc.ref, fields);
        return true;
      });
      if (wrote) { counts.written++; console.log(`OK   ${doc.ref.path}`); }
      else { counts.skippedChanged++; console.log(`SKIP ${doc.ref.path}: changed during backfill; re-run`); }
    } catch (error) {
      counts.failed++;
      console.error(`FAIL ${doc.ref.path}:`, error);
    }
  }
  console.log(JSON.stringify({ mode: verify ? 'verify' : apply ? 'apply' : 'dry-run', ...counts }));
  if (counts.failed || (verify && counts.wouldWrite)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

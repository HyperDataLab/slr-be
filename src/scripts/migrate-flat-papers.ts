import type { DocumentReference, DocumentSnapshot } from 'firebase-admin/firestore';
import { db } from '../config/firebase.js';
import { PAPERS_COLLECTION } from '../modules/papers/paper-collection.js';

/**
 * Moves every `projects/{projectId}/papers/{paperId}` document, with all of its subcollections, to the
 * top-level `papers/{paperId}` collection and stamps `projectId` on it.
 *
 *   --apply          write the copies (default is a read-only dry run)
 *   --delete-legacy  after a verified copy, remove the old project-scoped document (requires --apply)
 *   --confirm-production  required with --apply when FIRESTORE_EMULATOR_HOST is not set (real Firestore)
 *   --project <id>   limit to one project
 *
 * The copy is idempotent: re-running skips papers that were already copied and reports any paper id that is
 * taken by a different project instead of overwriting it. Legacy documents are only deleted when their copy
 * has been read back and matches.
 */
const apply = process.argv.includes('--apply');
const deleteLegacy = process.argv.includes('--delete-legacy');
const projectIndex = process.argv.indexOf('--project');
const projectFilter = projectIndex >= 0 ? process.argv[projectIndex + 1] : undefined;
if (deleteLegacy && !apply) throw new Error('--delete-legacy requires --apply');
if (apply && !process.env.FIRESTORE_EMULATOR_HOST && !process.argv.includes('--confirm-production')) {
  throw new Error('Refusing to write to a real Firestore without --confirm-production. Run a dry run first and take a backup.');
}

const report = { mode: apply ? (deleteLegacy ? 'apply+delete-legacy' : 'apply') : 'dry-run', scanned: 0, copied: 0, alreadyCopied: 0, conflicts: 0, subDocuments: 0, legacyDeleted: 0, failures: 0, details: [] as string[] };

const sameContent = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function copySubcollections(source: DocumentReference, target: DocumentReference): Promise<void> {
  for (const collection of await source.listCollections()) {
    const snapshot = await collection.get();
    for (const doc of snapshot.docs) {
      const targetDoc = target.collection(collection.id).doc(doc.id);
      report.subDocuments++;
      if (apply) await targetDoc.set(doc.data());
      await copySubcollections(doc.ref, targetDoc);
    }
  }
}

async function verifySubcollections(source: DocumentReference, target: DocumentReference): Promise<boolean> {
  for (const collection of await source.listCollections()) {
    const snapshot = await collection.get();
    for (const doc of snapshot.docs) {
      const copy = await target.collection(collection.id).doc(doc.id).get();
      if (!copy.exists || !sameContent(copy.data(), doc.data())) return false;
      if (!(await verifySubcollections(doc.ref, copy.ref))) return false;
    }
  }
  return true;
}

async function migratePaper(projectId: string, legacy: DocumentSnapshot): Promise<void> {
  const target = db.collection(PAPERS_COLLECTION).doc(legacy.id);
  const data = { ...legacy.data(), id: legacy.id, projectId };
  const existing = await target.get();
  if (existing.exists && existing.data()?.projectId !== projectId) {
    report.conflicts++;
    report.details.push(`CONFLICT papers/${legacy.id} is already owned by project ${existing.data()?.projectId}; ${projectId} skipped`);
    return;
  }
  if (existing.exists) report.alreadyCopied++;
  else report.copied++;
  if (apply) {
    await target.set(data);
    await copySubcollections(legacy.ref, target);
    if (deleteLegacy) {
      const copy = await target.get();
      if (!copy.exists || !sameContent(copy.data(), data) || !(await verifySubcollections(legacy.ref, target))) {
        report.failures++;
        report.details.push(`VERIFY FAILED papers/${legacy.id}; legacy document kept`);
        return;
      }
      await db.recursiveDelete(legacy.ref);
      report.legacyDeleted++;
    }
  }
}

const projects = projectFilter
  ? [await db.collection('projects').doc(projectFilter).get()].filter((doc) => doc.exists)
  : await db.collection('projects').listDocuments().then((refs) => Promise.all(refs.map((ref) => ref.get())));

for (const project of projects) {
  const legacyPapers = await project.ref.collection(PAPERS_COLLECTION).get();
  for (const legacy of legacyPapers.docs) {
    report.scanned++;
    try {
      await migratePaper(project.id, legacy);
    } catch (error) {
      report.failures++;
      report.details.push(`FAILED ${project.id}/${legacy.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

console.log(JSON.stringify(report, null, 2));
if (report.conflicts || report.failures) process.exitCode = 1;

import { db } from '../config/firebase.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
/**
 * Dev helper: put a project's papers into the state Quality Assessment expects, without running
 * Identification and Study Selection by hand. The first `INCLUDED_COUNT` papers become INCLUDED and
 * join the review process; the rest are set to EXCLUDED so the QA filters can be checked too.
 *
 * Usage: npx tsx src/scripts/seed-qa-test-papers.ts <projectId> [includedCount]
 * Safe to run more than once.
 */
const projectId = process.argv[2];
const includedCount = Number(process.argv[3] ?? 4);

const main = async () => {
  if (!projectId) {
    throw new Error('Usage: seed-qa-test-papers.ts <projectId> [includedCount]');
  }

  const projectRef = db.collection('projects').doc(projectId);
  if (!(await projectRef.get()).exists) {
    throw new Error(`Project ${projectId} does not exist`);
  }

  const papers = (await papersForProject(projectRef).orderBy('createdAt').get()).docs;
  if (papers.length === 0) {
    throw new Error('Project has no papers; import some first');
  }

  const now = new Date().toISOString();
  const batch = db.batch();
  const summary: Record<string, string> = {};

  papers.forEach((paper, index) => {
    const included = index < includedCount;
    batch.update(paper.ref, {
      status: included ? 'INCLUDED' : 'EXCLUDED',
      isDuplicate: false,
      updatedAt: now,
    });
    summary[paper.id] = included ? 'INCLUDED' : 'EXCLUDED';

    if (included) {
      batch.set(projectRef.collection('reviewProcessPapers').doc(paper.id), {
        id: paper.id,
        paperId: paper.id,
        reviewProcessId: `rp_${projectId}`,
        status: 1,
        createdAt: now,
        updatedAt: now,
      }, { merge: true });
    }
  });

  await batch.commit();
  console.log(JSON.stringify({ projectId, papers: summary }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

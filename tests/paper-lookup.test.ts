import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/config/firebase.js';
import { findPaperById } from '../src/modules/papers/paper-lookup.js';

describe('findPaperById', () => {
  const run = randomUUID().slice(0, 8);
  const projects = [`test-lookup-a-${run}`, `test-lookup-b-${run}`];
  const paperIds = [`paper-a-${run}`, `paper-b-${run}`];

  beforeAll(async () => {
    await Promise.all(projects.map((projectId, index) =>
      db.collection('papers').doc(paperIds[index]).set({ id: paperIds[index], projectId, status: 'IMPORTED' })));
  });

  afterAll(async () => {
    await Promise.all(paperIds.map((paperId) => db.recursiveDelete(db.collection('papers').doc(paperId))));
    await Promise.all(projects.map((projectId) => db.recursiveDelete(db.collection('projects').doc(projectId))));
  });

  it('finds a paper and the project it belongs to, whichever project that is', async () => {
    for (const [index, paperId] of paperIds.entries()) {
      const found = await findPaperById(paperId);
      expect(found.projectId).toBe(projects[index]);
      expect(found.doc.id).toBe(paperId);
      expect(found.doc.data()).toMatchObject({ id: paperId, status: 'IMPORTED' });
    }
  });

  it('reports a paper that does not exist', async () => {
    await expect(findPaperById(`missing-${run}`)).rejects.toMatchObject({ statusCode: 404 });
  });
});

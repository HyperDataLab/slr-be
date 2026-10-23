import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../src/config/firebase.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createSlrArtifactsRouter } from '../src/modules/slr-artifacts/slr-artifacts.routes.js';
import { SlrArtifactsService } from '../src/modules/slr-artifacts/slr-artifacts.service.js';
import { extractionTemplateVersionRef } from '../src/modules/data-extraction/extraction.persistence.js';
import { fixtureSource } from './fixtures/slr-artifacts/fixture-corpus.js';

const emulatorEnabled = /^(localhost|127\.0\.0\.1):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const describeWhenEmulated = emulatorEnabled ? describe : describe.skip;

describeWhenEmulated('SLR artifacts Firestore emulator integration', () => {
  const projectId = `slr-artifacts-it-${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const projectRef = db.collection('projects').doc(projectId);

  afterAll(async () => {
    await db.recursiveDelete(projectRef);
  });

  it('serves a Firestore-seeded synthesis corpus through run persistence and artifact APIs', async () => {
    const source = fixtureSource();
    await projectRef.set({ ...source.project, title: 'Synthetic SLR artifact integration fixture' });
    await projectRef.collection('protocol').doc('main').set(source.protocol!);

    const template = { ...source.papers[0].template!, projectId };
    const templateRef = projectRef.collection('extractionTemplates').doc(template.templateId);
    await templateRef.set(template);
    await extractionTemplateVersionRef(templateRef, template.version).set(template);

    for (const paperSource of source.papers) {
      const { paperId } = paperSource;
      const paperRef = projectRef.collection('papers').doc(paperId);
      await paperRef.set({ ...paperSource.paper, status: 'INCLUDED' });
      await projectRef.collection('extractionAssignments').doc(paperId).set({
        projectId,
        paperId,
        reviewerIds: ['rev_fx_1', 'rev_fx_2'],
        templateId: template.templateId,
        templateVersion: template.version,
        version: 1,
        assignedBy: 'owner_fixture',
        assignedAt: '2026-10-24T00:00:00.000Z',
        updatedAt: '2026-10-24T00:00:00.000Z',
      });
      if (paperSource.consensus) {
        await paperRef.collection('extractionRecords').doc('consensus').set({ ...paperSource.consensus, projectId, paperId });
      }
      for (const reviewerRecord of paperSource.reviewerRecords) {
        const reviewerId = String(reviewerRecord.reviewerId);
        await paperRef.collection('extractionRecords').doc(reviewerId).set({ ...reviewerRecord, projectId, paperId });
      }
      for (const assessment of paperSource.qualityAssessments) {
        const reviewerId = String(assessment.reviewerId);
        await paperRef.collection('qualityAssessments').doc(reviewerId).set(assessment);
      }
    }

    for (const theme of source.themes) {
      await projectRef.collection('synthesisThemes').doc(theme.id).set(theme.data);
      for (const evidence of theme.evidence) {
        await projectRef.collection('synthesisThemes').doc(theme.id).collection('evidence').doc(evidence.id).set(evidence.data);
      }
    }
    for (const strategy of source.qualityStrategies) {
      await projectRef.collection('qualityTemplates').doc(strategy.id).set(strategy.data);
    }

    const service = new SlrArtifactsService();
    const passAuth: RequestHandler = (req, _res, next) => {
      (req as typeof req & { user?: { uid: string } }).user = { uid: 'owner_fixture' };
      next();
    };
    const allowProjectRole: RequestHandler = (_req, _res, next) => next();
    const app = express();
    app.use(express.json());
    app.use('/projects/:projectId/synthesis/artifacts', createSlrArtifactsRouter({
      service,
      auth: passAuth,
      owner: allowProjectRole,
      member: allowProjectRole,
    }));
    app.use(errorHandler);

    const corpusResponse = await request(app).get(`/projects/${projectId}/synthesis/artifacts/corpus`).expect(200);
    expect(corpusResponse.body.data.corpus_version).toBe('slr-artifact-corpus-v2');
    expect(corpusResponse.body.data.evidence.length).toBeGreaterThan(0);

    const generated = await request(app).post(`/projects/${projectId}/synthesis/artifacts/runs`)
      .send({ a3Mode: 'deterministic' }).expect(201);
    const runId = generated.body.data.run.run_id as string;
    const listed = await request(app).get(`/projects/${projectId}/synthesis/artifacts/runs`).expect(200);
    expect(listed.body.data.map((run: { run_id: string }) => run.run_id)).toContain(runId);

    const [a1, a3, a8] = await Promise.all(['A1', 'A3', 'A8'].map(async (type) => {
      const response = await request(app).get(`/projects/${projectId}/synthesis/artifacts/runs/${runId}/artifacts/${type}`).expect(200);
      return response.body.data;
    }));
    expect(a1.rows.length).toBeGreaterThan(0);
    expect(a3.metadata.validation.status).toBe('valid');
    expect(a8.cells.length).toBeGreaterThan(0);
  });
});

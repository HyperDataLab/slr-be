import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const state = vi.hoisted(() => ({ records: new Map<string, Record<string, any>>(), writes: [] as string[] }));

vi.mock('../src/config/firebase.js', () => {
  const doc = (path: string): any => ({
    path,
    id: path.split('/').at(-1),
    get: async () => ({ id: path.split('/').at(-1), exists: state.records.has(path), data: () => state.records.get(path), ref: doc(path) }),
    set: async (value: Record<string, any>, options?: { merge?: boolean }) => { state.writes.push(path); state.records.set(path, options?.merge ? { ...state.records.get(path), ...value } : value); },
    update: async (value: Record<string, any>) => { state.writes.push(path); state.records.set(path, { ...state.records.get(path), ...value }); },
    delete: async () => { state.writes.push(path); state.records.delete(path); },
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (path: string, filters: Array<[string, string, unknown]> = []): any => ({
    doc: (id?: string) => doc(`${path}/${id ?? 'generated-document'}`),
    where: (field: string, operator: string, value: unknown) => collection(path, [...filters, [field, operator, value]]),
    limit: () => collection(path, filters),
    get: async () => {
      const docs = [...state.records].filter(([key, value]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1 && filters.every(([field, operator, expected]) => operator === '==' ? value[field] === expected : false)).map(([key]) => doc(key).get());
      return { docs: await Promise.all(docs), empty: docs.length === 0 };
    },
  });
  return { db: {
    collection,
    runTransaction: async (operation: (transaction: any) => Promise<unknown>) => {
      const staged: Array<() => void> = [];
      const result = await operation({
        get: (reference: { get: () => Promise<unknown> }) => reference.get(),
        set: (reference: { path: string }, value: Record<string, any>, options?: { merge?: boolean }) => staged.push(() => { state.writes.push(reference.path); state.records.set(reference.path, options?.merge ? { ...state.records.get(reference.path), ...value } : value); }),
        update: (reference: { path: string }, value: Record<string, any>) => staged.push(() => { state.writes.push(reference.path); state.records.set(reference.path, { ...state.records.get(reference.path), ...value }); }),
        delete: (reference: { path: string }) => staged.push(() => { state.writes.push(reference.path); state.records.delete(reference.path); }),
      });
      staged.forEach((commit) => commit());
      return result;
    },
    collection,
    collectionGroup: (name: string) => ({ where: (field: string, operator: string, expected: unknown) => ({
      limit: () => ({ get: async () => { const docs = [...state.records].filter(([key, value]) => key.split('/').at(-2) === name && value[field] === expected).map(([key]) => doc(key).get()); return { docs: await Promise.all(docs), empty: docs.length === 0 }; } }),
      get: async () => { const docs = [...state.records].filter(([key, value]) => key.split('/').at(-2) === name && value[field] === expected).map(([key]) => doc(key).get()); return { docs: await Promise.all(docs), empty: docs.length === 0 }; },
    }) }),
  } };
});
vi.mock('../src/middleware/auth.middleware.js', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.user = { uid: String(req.headers['x-user'] || 'owner'), roles: [] }; next(); } }));

import extractionRouter from '../src/modules/data-extraction/extraction.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';

const app = express();
app.use(express.json());
app.use('/api/projects/:projectId/extraction', extractionRouter);
app.use(errorHandler);
const member = (project: string, uid: string, role: string) => state.records.set(`projects/${project}/members/${uid}`, { role });
const seedProject = (id: string) => { state.records.set(`projects/${id}`, { ownerId: 'owner', dataExtraction: { status: 1, statusText: 'InProgress' } }); member(id, 'owner', 'OWNER'); };
beforeEach(() => { state.records.clear(); state.writes.length = 0; });

describe('data extraction Phase 1 contracts', () => {
  it('lists the built-in Phase 2 extraction template presets without persisting them', async () => {
    seedProject('alpha');
    const response = await request(app).get('/api/projects/alpha/extraction/templates/presets');

    expect(response.status).toBe(200);
    expect(response.body.data.presets.map((preset: { presetId: string }) => preset.presetId)).toEqual([
      'standard_slr',
      'empirical_software_engineering',
      'open_science_reproducibility',
    ]);
    expect(response.body.data.presets).toEqual(expect.arrayContaining([
      expect.objectContaining({
        presetId: 'standard_slr',
        sections: expect.arrayContaining([
          expect.objectContaining({
            name: 'Identification',
            fields: expect.arrayContaining([
              expect.objectContaining({ name: 'Study title', fieldType: 0, isRequired: true }),
              expect.objectContaining({ name: 'Publication year', fieldType: 1, isRequired: true }),
            ]),
          }),
        ]),
      }),
      expect.objectContaining({
        presetId: 'empirical_software_engineering',
        sections: expect.arrayContaining([
          expect.objectContaining({
            name: 'Microservices context',
            fields: expect.arrayContaining([
              expect.objectContaining({ name: 'Microservice pattern / topic', fieldType: 5, isRequired: true }),
            ]),
          }),
        ]),
      }),
      expect.objectContaining({
        presetId: 'open_science_reproducibility',
        sections: expect.arrayContaining([
          expect.objectContaining({ name: 'Research objects' }),
        ]),
      }),
    ]));
    expect(state.writes).toEqual([]);
  });

  it('copies the exact Vietnamese Standard Extraction Form with stable project-specific IDs, order, types, and requiredness', async () => {
    seedProject('alpha');
    state.records.set('projects/alpha/extractionTemplates/custom', { templateId: 'custom', name: 'Custom extraction form', version: 1, sections: [] });
    const response = await request(app).get('/api/projects/alpha/extraction/templates');
    expect(response.status).toBe(200);
    expect(response.body.data.templates.map((item: { templateId: string }) => item.templateId)).toContain('custom');
    const template = response.body.data.templates.find((item: { templateId: string }) => item.templateId === 'tpl_alpha');
    expect(template).toMatchObject({ name: 'Standard Extraction Form', templateId: 'tpl_alpha' });
    expect(template.sections.map((section: any) => [section.sectionId, section.name, section.orderIndex])).toEqual([['sec_identification_alpha', 'Thông tin nghiên cứu', 1], ['sec_findings_alpha', 'Kết quả chính', 2]]);
    expect(template.sections.flatMap((section: any) => section.fields.map((field: any) => [field.fieldId, field.name, field.instruction, field.orderIndex, field.fieldType, field.isRequired]))).toEqual([
      ['fld_title_alpha', 'Tiêu đề nghiên cứu', 'Tiêu đề đầy đủ của bài báo', 1, 0, true],
      ['fld_authors_alpha', 'Tác giả', 'Tác giả của nghiên cứu', 2, 0, false],
      ['fld_year_alpha', 'Năm xuất bản', 'Năm bài báo được xuất bản', 3, 1, true],
      ['fld_summary_alpha', 'Phát hiện chính', 'Tóm tắt kết quả và phát hiện chính', 1, 0, true],
      ['fld_conclusions_alpha', 'Kết luận', 'Kết luận được nêu trong nghiên cứu', 2, 0, false],
    ]);
    const copyPath = 'projects/alpha/extractionTemplates/tpl_alpha';
    const copyBefore = structuredClone(state.records.get(copyPath));
    state.records.set('projects/beta', { ownerId: 'owner' });
    const betaResponse = await request(app).get('/api/projects/beta/extraction/templates');
    const beta = betaResponse.body.data.templates.find((item: { templateId: string }) => item.templateId === 'tpl_beta');
    expect(beta.sections[0].fields[0].fieldId).toBe('fld_title_beta');
    expect(state.records.get(copyPath)).toEqual(copyBefore);
  });

  it('round-trips FE-shaped nested fields, options, and section matrix columns through the typed template API', async () => {
    seedProject('alpha');
    const sections = [{ sectionId: 'sec', name: 'Methods', orderIndex: 1, sectionType: 1, matrixColumns: [{ columnId: 'quality', name: 'Quality', orderIndex: 1 }], fields: [{ fieldId: 'choice', name: 'Design', instruction: '', fieldType: 4, isRequired: true, orderIndex: 1, options: [{ optionId: 'rct', fieldId: 'choice', value: 'RCT', displayOrder: 1 }, { optionId: 'cohort', fieldId: 'choice', value: 'Cohort', displayOrder: 2 }], subFields: [{ fieldId: 'nested', name: 'Notes', instruction: '', fieldType: 0, isRequired: false, orderIndex: 1, options: [], subFields: [] }] }] }];
    const created = await request(app).post('/api/projects/alpha/extraction/templates').send({ name: 'Custom', description: 'Custom form', sections });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ template: { name: 'Custom', sections }, version: expect.anything() });
    const listed = await request(app).get('/api/projects/alpha/extraction/templates');
    expect(listed.status).toBe(200);
    const listedTemplate = listed.body.data.templates.find((template: { name?: string }) => template.name === 'Custom');
    expect(listedTemplate).toMatchObject({
      name: 'Custom',
      sections: [{
        sectionType: 1,
        matrixColumns: [{ columnId: 'quality', name: 'Quality', orderIndex: 1 }],
        fields: [{
          fieldId: 'choice',
          fieldType: 4,
          options: [{ optionId: 'rct', value: 'RCT' }, { optionId: 'cohort', value: 'Cohort' }],
          subFields: [{ fieldId: 'nested', name: 'Notes' }],
        }],
      }],
    });
  });


  it('versions template updates, rejects stale writes, clones independently, and protects assigned templates', async () => {
    seedProject('alpha');
    const sections = [{ sectionId: 's', name: 'Design', orderIndex: 1, sectionType: 0, fields: [] }];
    const created = await request(app).post('/api/projects/alpha/extraction/templates').send({ name: 'Versioned', description: 'Initial', sections });
    expect(created.status).toBe(201);
    const templateId = created.body.data.template.templateId;
    const updated = await request(app).put(`/api/projects/alpha/extraction/templates/${templateId}`).send({ expectedVersion: 1, name: 'Versioned v2', description: 'Updated', sections });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ version: 2, template: { name: 'Versioned v2' } });
    const templatePath = `projects/alpha/extractionTemplates/${templateId}`;
    const afterUpdate = structuredClone(state.records.get(templatePath));
    const beforeStaleWrite = [...state.writes];
    const stale = await request(app).put(`/api/projects/alpha/extraction/templates/${templateId}`).send({ expectedVersion: 1, name: 'Stale overwrite', description: 'Stale', sections });
    expect(stale.status).toBe(409);
    expect(state.writes).toEqual(beforeStaleWrite);
    expect(state.records.get(templatePath)).toEqual(afterUpdate);
    const cloned = await request(app).post(`/api/projects/alpha/extraction/templates/${templateId}/clone`).send({ name: 'Independent copy' });
    expect(cloned.status).toBe(201);
    expect(cloned.body.data.template).toMatchObject({ name: 'Independent copy', sections });
    expect(cloned.body.data.template.templateId).not.toBe(templateId);
    state.records.set('projects/alpha/extractionAssignments/p1', { templateId, templateVersion: 2, reviewerIds: ['r1', 'r2'] });
    const beforeDelete = structuredClone(state.records.get(templatePath));
    const deleted = await request(app).delete(`/api/projects/alpha/extraction/templates/${templateId}`);
    expect(deleted.status).toBe(409);
    expect(state.records.get(templatePath)).toEqual(beforeDelete);
  });

  it('assigns an INCLUDED paper to exactly two project reviewers with the selected template version', async () => {
    seedProject('alpha'); member('alpha', 'r1', 'REVIEWER'); member('alpha', 'r2', 'REVIEWER');
    state.records.set('papers/p1', { projectId: 'alpha', title: 'Paper', status: 'INCLUDED' });
    state.records.set('projects/alpha/extractionTemplates/tpl_alpha', { templateId: 'tpl_alpha', name: 'Template', version: 4, sections: [] });
    const response = await request(app).put('/api/projects/alpha/extraction/papers/p1/assignment').send({ reviewerIds: ['r1', 'r2'], templateId: 'tpl_alpha' });
    expect(response.status).toBe(200);
    expect(response.body.data.assignment).toMatchObject({ paperId: 'p1', reviewerIds: ['r1', 'r2'], templateId: 'tpl_alpha', templateVersion: 4 });
    const persisted = [...state.records.values()].find((record) => record.paperId === 'p1' && Array.isArray(record.reviewerIds));
    expect(persisted).toMatchObject({ reviewerIds: ['r1', 'r2'], templateId: 'tpl_alpha', templateVersion: 4 });
  });
  it('rejects assignment to a paper not marked INCLUDED without writes', async () => {
    seedProject('alpha'); member('alpha', 'r1', 'REVIEWER'); member('alpha', 'r2', 'REVIEWER');
    state.records.set('projects/alpha/extractionTemplates/tpl_alpha', { templateId: 'tpl_alpha', name: 'Template', version: 4, sections: [] });
    state.records.set('papers/p1', { projectId: 'alpha', title: 'Paper', status: 'EXCLUDED' });
    const before = [...state.writes];
    const response = await request(app).put('/api/projects/alpha/extraction/papers/p1/assignment').send({ reviewerIds: ['r1', 'r2'], templateId: 'tpl_alpha' });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(state.writes).toEqual(before);
  });

  it.each([['same reviewer twice', ['r1', 'r1']], ['non-member reviewer', ['r1', 'outsider']], ['non-reviewer member', ['r1', 'lecturer']]])('rejects invalid two-reviewer assignment (%s) without writes', async (_label, reviewerIds) => {
    seedProject('alpha'); member('alpha', 'r1', 'REVIEWER'); member('alpha', 'lecturer', 'LECTURER');
    state.records.set('projects/alpha/extractionTemplates/tpl_alpha', { templateId: 'tpl_alpha', name: 'Template', version: 4, sections: [] });
    state.records.set('papers/p1', { projectId: 'alpha', title: 'Paper', status: 'INCLUDED' });
    const before = [...state.writes];
    const response = await request(app).put('/api/projects/alpha/extraction/papers/p1/assignment').send({ reviewerIds, templateId: 'tpl_alpha' });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(state.writes).toEqual(before);
  });

  it('retires process-centric extraction routes after canonical cutover', async () => {
    const reviewerWorkspace = await request(app)
      .get('/api/data-extraction-processes/de_alpha/papers/p1/reviewer-workspace')
      .set('x-user', 'r1');
    const submit = await request(app)
      .post('/api/data-extraction-processes/de_alpha/papers/p1/submit')
      .set('x-user', 'r1')
      .send({ values: {} });
    expect(reviewerWorkspace.status).toBe(404);
    expect(submit.status).toBe(404);
  });
});

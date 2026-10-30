import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

interface StoredData extends Record<string, unknown> {}
interface Filter {
  field: string;
  operator: string;
  expected: unknown;
}
interface MockSnapshot {
  id: string;
  exists: boolean;
  data(): StoredData | undefined;
  ref: MockDocumentReference;
}
interface MockQuerySnapshot {
  docs: MockSnapshot[];
  empty: boolean;
}
interface MockDocumentReference {
  id: string;
  path: string;
  get(): Promise<MockSnapshot>;
  set(value: unknown, options?: { merge?: boolean }): Promise<void>;
  update(value: unknown): Promise<void>;
  delete(): Promise<void>;
  collection(name: string): MockCollectionReference;
}
interface MockQueryReference {
  path: string;
  filters: Filter[];
  where(field: string, operator: string, expected: unknown): MockQueryReference;
  limit(count: number): MockQueryReference;
  get(): Promise<MockQuerySnapshot>;
}
interface MockCollectionReference extends MockQueryReference {
  doc(id?: string): MockDocumentReference;
}
interface MockTransaction {
  get(reference: MockDocumentReference | MockQueryReference): Promise<MockSnapshot | MockQuerySnapshot>;
  set(reference: MockDocumentReference, value: unknown, options?: { merge?: boolean }): void;
  update(reference: MockDocumentReference, value: unknown): void;
  delete(reference: MockDocumentReference): void;
}

const state = vi.hoisted(() => ({
  records: new Map<string, Record<string, unknown>>(),
  writes: [] as string[],
  provider: 'unavailable' as 'unavailable' | 'invalid' | 'invalid-value',
  fullTextFetches: 0,
}));

vi.mock('../src/config/firebase.js', () => {
  const asData = (value: unknown): StoredData => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('Firestore mock only stores document objects');
    }
    return value as StoredData;
  };
  const persist = (path: string, value: unknown, merge = false): void => {
    state.writes.push(path);
    const incoming = asData(value);
    const existing = state.records.get(path);
    state.records.set(path, merge && existing ? { ...existing, ...incoming } : incoming);
  };
  const matches = (value: StoredData, filters: Filter[]): boolean => filters.every(({ field, operator, expected }) => (
    operator === '==' && value[field] === expected
  ));
  const query = (path: string, filters: Filter[] = []): MockQueryReference => ({
    path,
    filters,
    where: (field, operator, expected) => query(path, [...filters, { field, operator, expected }]),
    limit: () => query(path, filters),
    get: async () => {
      const docs = [...state.records.entries()]
        .filter(([key, value]) => key.startsWith(`${path}/`)
          && key.split('/').length === path.split('/').length + 1
          && matches(value, filters))
        .map(([key]) => document(key).get());
      const resolvedDocs = await Promise.all(docs);
      return { docs: resolvedDocs, empty: resolvedDocs.length === 0 };
    },
  });
  const collection = (path: string): MockCollectionReference => ({
    ...query(path),
    doc: (id) => document(`${path}/${id ?? 'generated-document'}`),
  });
  const document = (path: string): MockDocumentReference => {
    const id = path.split('/').at(-1) ?? '';
    return {
      id,
      path,
      get: async () => ({
        id,
        exists: state.records.has(path),
        data: () => state.records.get(path),
        ref: document(path),
      }),
      set: async (value, options) => persist(path, value, options?.merge),
      update: async (value) => persist(path, value, true),
      delete: async () => {
        state.writes.push(path);
        state.records.delete(path);
      },
      collection: (name) => collection(`${path}/${name}`),
    };
  };
  const collectionGroup = (name: string) => ({
    where: (field: string, operator: string, expected: unknown) => ({
      get: async () => {
        const docs = [...state.records.entries()]
          .filter(([path, value]) => path.split('/').at(-2) === name && matches(value, [{ field, operator, expected }]))
          .map(([path]) => document(path).get());
        const resolvedDocs = await Promise.all(docs);
        return { docs: resolvedDocs, empty: resolvedDocs.length === 0 };
      },
      limit: () => ({ get: async () => ({ docs: [], empty: true }) }),
    }),
  });
  const runTransaction = async <T>(operation: (transaction: MockTransaction) => Promise<T>): Promise<T> => {
    const staged: Array<() => void> = [];
    const transaction: MockTransaction = {
      get: (reference) => reference.get(),
      set: (reference, value, options) => staged.push(() => persist(reference.path, value, options?.merge)),
      update: (reference, value) => staged.push(() => persist(reference.path, value, true)),
      delete: (reference) => staged.push(() => {
        state.writes.push(reference.path);
        state.records.delete(reference.path);
      }),
    };
    const result = await operation(transaction);
    staged.forEach((commit) => commit());
    return result;
  };
  return { db: { collection, collectionGroup, runTransaction } };
});

vi.mock('../src/modules/papers/paper-assets.js', () => ({
  hydratePaper: async (paper: Record<string, unknown>) => ({
    ...paper,
    title: 'Hydrated Study',
    authors: ['Hydrated Author'],
    doi: '10.1234/hydrated-study',
    year: 2026,
  }),
  hydratePapers: async (papers: Array<Record<string, unknown>>) => papers.map((paper) => ({
    ...paper,
    title: 'Hydrated Study',
    authors: ['Hydrated Author'],
    doi: '10.1234/hydrated-study',
    year: 2026,
  })),
}));

vi.mock('../src/middleware/auth.middleware.js', () => ({
  requireAuth: (request: Request & { user?: { uid: string; roles: string[] } }, _response: Response, next: NextFunction) => {
    request.user = { uid: String(request.headers['x-user'] || 'owner'), roles: [] };
    next();
  },
}));
vi.mock('axios', () => ({
  default: {
    get: async () => {
      state.fullTextFetches += 1;
      return { data: '# Extracted paper\n\nEvidence text from the study.' };
    },
    post: async () => state.provider === 'invalid'
      ? { data: { candidates: [{ content: { parts: [{ text: 'not json' }] } }] } }
      : state.provider === 'invalid-value'
        ? { data: { candidates: [{ content: { parts: [{ text: JSON.stringify({ values: { required: 42 }, evidenceRefs: [] }) }] } }] } }
        : Promise.reject(new Error('provider unavailable')),
  },
}));

import { env } from '../src/config/env.js';
import extractionRouter from '../src/modules/data-extraction/extraction.routes.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { isExtractionDocumentData } from '../src/modules/data-extraction/extraction.persistence.js';

const app = express();
app.use(express.json());
app.use('/api/projects/:projectId/extraction', extractionRouter);
app.use(errorHandler);
const base = '/api/projects/p/extraction';
const recordPath = (reviewerId: string): string => `papers/p1/extractionRecords/${reviewerId}`;
const stored = (path: string): StoredData | undefined => state.records.get(path);
const nestedValue = (value: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((current, key) => (
  isExtractionDocumentData(current) ? current[key] : undefined
), value);
const makeValues = (required: Record<string, unknown>, numericValue = 0, booleanValue = false): StoredData => ({
  required,
  zero: { numericValue },
  flag: { booleanValue },
});
const draft = (reviewerId: string, values: StoredData, expectedVersion = 0) => request(app)
  .put(`${base}/papers/p1/reviewer/draft`)
  .set('x-user', reviewerId)
  .send({ templateVersion: 1, values, expectedVersion });
const submit = (reviewerId: string, values: StoredData, expectedVersion = 0) => request(app)
  .post(`${base}/papers/p1/reviewer/submit`)
  .set('x-user', reviewerId)
  .send({ templateVersion: 1, values, expectedVersion });
const submitValid = async (reviewerId: string, title = reviewerId): Promise<void> => {
  const currentVersion = stored(recordPath(reviewerId))?.version;
  const expectedVersion = typeof currentVersion === 'number' ? currentVersion : 0;
  await submit(reviewerId, makeValues({ stringValue: title }), expectedVersion);
};
const finalizeAgreement = async (title = 'Agreed') => {
  const values = makeValues({ stringValue: title });
  await submit('r1', values);
  await submit('r2', values);
  const checked = await request(app).post(`${base}/papers/p1/consensus/check`).set('x-user', 'owner')
    .send({ submissionVersions: { r1: 1, r2: 1 } });
  const saved = await request(app).put(`${base}/papers/p1/consensus/draft`).set('x-user', 'owner')
    .send({ expectedVersion: 0, values, findings: checked.body.data.findings });
  if (saved.status !== 200) throw new Error('Consensus draft setup failed');
  return request(app).post(`${base}/papers/p1/consensus/finalize`).set('x-user', 'owner')
    .send({ expectedVersion: 1 });
};

const seed = (): void => {
  state.records.set('projects/p', {
    ownerId: 'owner',
    dataExtraction: {
      status: 1,
      statusText: 'InProgress',
      version: 1,
      startedAt: '2026-10-12T10:00:00.000Z',
      updatedAt: '2026-10-12T10:05:00.000Z',
    },
  });
  for (const [uid, role] of [['owner', 'OWNER'], ['lecturer', 'LECTURER'], ['r1', 'REVIEWER'], ['r2', 'REVIEWER']] as const) {
    state.records.set(`projects/p/members/${uid}`, { role });
  }
  state.records.set('papers/p1', { projectId: 'p',
    paperId: 'p1', title: 'Study', status: 'INCLUDED', authors: ['A. Researcher'], year: 2025,
    pdfUrl: 'https://res.cloudinary.com/test/raw/upload/study.pdf',
    pdf: { url: 'https://res.cloudinary.com/test/raw/upload/study.pdf', processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
    metadataFile: { url: 'https://res.cloudinary.com/test/raw/upload/study.md' },
  });
  const template = {
    templateId: 'tpl', version: 1, name: 'Snapshot',
    sections: [
      { sectionId: 's', name: 'Findings', sectionType: 0, fields: [
        { fieldId: 'required', name: 'Required', fieldType: 0, isRequired: true, options: [], subFields: [] },
        { fieldId: 'zero', name: 'Zero', fieldType: 1, isRequired: false, options: [], subFields: [] },
        { fieldId: 'flag', name: 'Flag', fieldType: 3, isRequired: false, options: [], subFields: [] },
        {
          fieldId: 'multi', name: 'Methods', fieldType: 5, isRequired: false,
          options: [{ optionId: 'opt-a', value: 'A', displayOrder: 1 }, { optionId: 'opt-b', value: 'B', displayOrder: 2 }],
          subFields: [],
        },
      ] },
      {
        sectionId: 'matrix', name: 'Outcomes', sectionType: 1,
        matrixColumns: [
          { columnId: 'measure', name: 'Measure', orderIndex: 1 },
          { columnId: 'result', name: 'Result', orderIndex: 2 },
        ],
        fields: [{ fieldId: 'outcome', name: 'Outcome', fieldType: 0, isRequired: false, options: [], subFields: [] }],
      },
    ],
  };
  state.records.set('projects/p/extractionTemplates/tpl', template);
  state.records.set('projects/p/extractionTemplates/tpl/versions/1', template);
  state.records.set('projects/p/extractionAssignments/p1', {
    projectId: 'p', paperId: 'p1', reviewerIds: ['r1', 'r2'], templateId: 'tpl', templateVersion: 1, version: 1,
  });
  env.AI_API_KEY = 'test-key';
};
beforeEach(() => {
  state.records.clear();
  state.writes.length = 0;
  state.fullTextFetches = 0;
  state.provider = 'unavailable';
  seed();
});

describe('Phase 2 extraction workflow', () => {
  it('rejects blank required submissions without writes, but accepts explicit Not reported', async () => {
    const before = [...state.writes];
    const blank = await submit('r1', makeValues({ stringValue: '  ' }));
    expect(blank.status).toBe(400);
    expect(state.writes).toEqual(before);
    expect(state.records.has(recordPath('r1'))).toBe(false);

    const reported = await submit('r1', makeValues({ isNotReported: true }));
    expect(reported.status).toBe(200);
    expect(stored(recordPath('r1'))).toMatchObject({
      status: 'SUBMITTED', values: { required: { isNotReported: true } }, version: 1,
    });
  });

  it('persists zero and false as legitimate typed draft values', async () => {
    const response = await draft('r1', makeValues({ stringValue: 'Study' }, 0, false));
    expect(response.status).toBe(200);
    expect(stored(recordPath('r1'))?.draftValues).toEqual({
      required: { stringValue: 'Study' }, zero: { numericValue: 0 }, flag: { booleanValue: false },
    });
  });

  it('keeps reviewer drafts and official submissions independent and private', async () => {
    await draft('r1', makeValues({ stringValue: 'private draft A' }));
    await draft('r2', makeValues({ stringValue: 'private draft B' }));
    expect(nestedValue(stored(recordPath('r1'))?.draftValues, 'required', 'stringValue')).toBe('private draft A');
    expect(nestedValue(stored(recordPath('r2'))?.draftValues, 'required', 'stringValue')).toBe('private draft B');

    const readOwn = await request(app).get(`${base}/papers/p1/reviewer`).set('x-user', 'r1');
    expect(JSON.stringify(readOwn.body)).not.toContain('private draft B');
    await submit('r1', makeValues({ stringValue: 'official A' }), 1);
    expect(stored(recordPath('r1'))).toMatchObject({
      status: 'SUBMITTED', values: { required: { stringValue: 'official A' } },
      draftValues: { required: { stringValue: 'private draft A' } }, version: 2,
    });
    const readAfterSubmit = await request(app).get(`${base}/papers/p1/reviewer`).set('x-user', 'r1');
    expect(JSON.stringify(readAfterSubmit.body)).not.toContain('private draft B');
    expect(readAfterSubmit.body.data.ownSubmission).toMatchObject({
      values: { required: { stringValue: 'official A' } }, version: 2,
    });
    expect(readAfterSubmit.body.data.ownDraft.status).toBe('SUBMITTED');
  });

  it('rejects reviewer access without canonical assignment even if an old paper field lists the user', async () => {
    state.records.set('papers/p1', { projectId: 'p', status: 'INCLUDED', assignedReviewers: ['outsider'] });
    state.records.set('projects/p/members/outsider', { role: 'REVIEWER' });
    const response = await request(app).get(`${base}/papers/p1/reviewer`).set('x-user', 'outsider');
    expect(response.status).toBe(404);
    expect(state.records.has(recordPath('outsider'))).toBe(false);
  });

  it('exposes a read-only leader preview before both assigned reviewers submit', async () => {
    await submitValid('r1');
    const response = await request(app).get(`${base}/papers/p1/consensus`).set('x-user', 'lecturer');
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      reviewer1Status: 'SUBMITTED', reviewer2Status: 'DRAFT', consensusReady: false,
    });
    expect(response.body.data.sections[0].fields[0].answers[0].reviewer1Answer).not.toBeNull();
    expect(response.body.data.sections[0].fields[0].answers[0].reviewer2Answer).toBeNull();
    expect(state.records.has(recordPath('consensus'))).toBe(false);
  });

  it('requires findings resolved and current expected version before finalizing consensus', async () => {
    await submitValid('r1', 'Reviewer A');
    await submitValid('r2', 'Reviewer B');
    const checked = await request(app).post(`${base}/papers/p1/consensus/check`).set('x-user', 'owner')
      .send({ submissionVersions: { r1: 1, r2: 1 } });
    expect(checked.status).toBe(200);
    const invalid = await request(app).post(`${base}/papers/p1/consensus/finalize`).set('x-user', 'owner')
      .send({ expectedVersion: 99 });
    expect(invalid.status).toBe(409);
    expect(state.records.has(recordPath('consensus'))).toBe(false);

    const unresolved = await request(app).put(`${base}/papers/p1/consensus/draft`).set('x-user', 'owner')
      .send({ expectedVersion: 0, values: makeValues({ stringValue: 'Final' }), findings: checked.body.data.findings });
    expect(unresolved.status).toBe(200);
    const blocked = await request(app).post(`${base}/papers/p1/consensus/finalize`).set('x-user', 'owner')
      .send({ expectedVersion: 1 });
    expect(blocked.status).toBe(409);
    expect(stored(recordPath('consensus'))?.status).not.toBe('COMPLETED');
  });
  it('rejects consensus drafts that omit a submitted-reviewer disagreement', async () => {
    await submitValid('r1', 'Reviewer A');
    await submitValid('r2', 'Reviewer B');
    const checked = await request(app).post(`${base}/papers/p1/consensus/check`).set('x-user', 'owner')
      .send({ submissionVersions: { r1: 1, r2: 1 } });
    const beforeWrites = [...state.writes];
    const response = await request(app).put(`${base}/papers/p1/consensus/draft`).set('x-user', 'owner')
      .send({ expectedVersion: 0, values: makeValues({ stringValue: 'Final' }), findings: [] });
    expect(response.status).toBe(409);
    expect(state.records.has(recordPath('consensus'))).toBe(false);
    expect(state.writes).toEqual(beforeWrites);
    expect(checked.body.data.findings).toHaveLength(1);
  });


  it('reopens only selected reviewer and archives the prior final consensus', async () => {
    await submitValid('r1');
    await submitValid('r2');
    state.records.set(recordPath('consensus'), {
      id: 'consensus', projectId: 'p', paperId: 'p1', templateId: 'tpl', templateVersion: 1,
      reviewerIds: ['r1', 'r2'], citation: { title: 'Study', authors: [] },
      status: 'COMPLETED', values: makeValues({ stringValue: 'Final value' }), findings: [], version: 4,
    });
    const response = await request(app).post(`${base}/papers/p1/reopen`).set('x-user', 'owner')
      .send({ target: 'reviewer1', reason: 'Correct source transcription', expectedVersion: 4 });
    expect(response.status).toBe(200);
    expect(stored(recordPath('consensus'))?.status).toBe('REOPENED');
    expect(stored(`${recordPath('consensus')}/versions/4`)).toMatchObject({ status: 'COMPLETED', version: 4 });
    expect(stored(recordPath('r1'))?.status).toBe('REOPENED');
    expect(stored(recordPath('r1'))?.draftValues).toEqual(makeValues({ stringValue: 'r1' }));
    const reviewerWorkspace = await request(app).get(`${base}/papers/p1/reviewer`).set('x-user', 'r1');
    expect(reviewerWorkspace.body.data.ownDraft).toMatchObject({
      values: { required: { stringValue: 'r1' } }, status: 'REOPENED',
    });
    expect(stored(recordPath('r2'))?.status).toBe('SUBMITTED');
  });

  it('blocks canonical completion until every included paper has final consensus', async () => {
    state.records.set('papers/p2', { projectId: 'p', paperId: 'p2', status: 'INCLUDED' });
    await submitValid('r1');
    await submitValid('r2');
    const beforeProject = structuredClone(stored('projects/p'));
    const beforeWrites = [...state.writes];
    const response = await request(app).post(`${base}/phase/complete`).set('x-user', 'owner');
    expect(response.status).toBe(409);
    expect(stored('projects/p')).toEqual(beforeProject);
    expect(state.writes).toEqual(beforeWrites);
  });

  it('exports only final JSON consensus values through JSON, Markdown and CSV projections', async () => {
    await submitValid('r1', 'submission only');
    await submitValid('r2', 'other submission');
    state.records.set(recordPath('consensus'), {
      status: 'COMPLETED', values: makeValues({ stringValue: 'canonical final' }), findings: [], version: 2,
    });
    const json = await request(app).get(`${base}/export?format=json`).set('x-user', 'owner');
    expect(json.status).toBe(200);
    expect(json.body.data.items[0].values).toEqual(makeValues({ stringValue: 'canonical final' }));
    expect(JSON.stringify(json.body)).toContain('canonical final');
    expect(JSON.stringify(json.body)).not.toContain('submission only');

    const markdown = await request(app).get(`${base}/export?format=markdown`).set('x-user', 'owner');
    expect(markdown.status).toBe(200);
    expect(markdown.text).toContain('canonical final');
    expect(markdown.text).not.toContain('submission only');
    const csv = await request(app).get(`${base}/export?format=csv`).set('x-user', 'owner');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('canonical final');
    expect(csv.text).not.toContain('submission only');
  });

  it('returns dashboard counts derived from canonical reviewer and consensus records', async () => {
    await submitValid('r1');
    const response = await request(app).get(`${base}/dashboard`).set('x-user', 'owner');
    expect(response.status).toBe(200);
    expect(JSON.stringify(response.body)).toContain('awaitingConsensus');
    expect(JSON.stringify(response.body)).toContain('p1');
    expect(response.body.data.tasks.items[0]).toMatchObject({
      paperId: 'p1',
      title: 'Hydrated Study',
      citation: {
        title: 'Hydrated Study',
        authors: ['Hydrated Author'],
        doi: '10.1234/hydrated-study',
        year: 2026,
      },
      pdfUrl: 'https://res.cloudinary.com/test/raw/upload/study.pdf',
    });
    expect(response.body.data.metadata).toMatchObject({
      startedAt: '2026-10-12T10:00:00.000Z',
      lastUpdatedAt: stored(recordPath('r1'))?.updatedAt,
    });
  });

  it('hydrates bibliography in the eligible-paper assignment list', async () => {
    const response = await request(app).get(`${base}/papers`).set('x-user', 'owner');
    expect(response.status).toBe(200);
    expect(response.body.data.items[0]).toMatchObject({
      paperId: 'p1',
      title: 'Hydrated Study',
      citation: { title: 'Hydrated Study', authors: ['Hydrated Author'] },
    });
  });

  it('fails AI proposals when provider output is invalid without changing official records', async () => {
    state.provider = 'invalid';
    const beforeWrites = [...state.writes];
    const response = await request(app).post(`${base}/papers/p1/ai-draft`).set('x-user', 'r1').send({});
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(state.records.has(recordPath('r1'))).toBe(false);
    expect(state.records.has(recordPath('r2'))).toBe(false);
    expect(state.records.has(recordPath('consensus'))).toBe(false);
    expect(state.writes).toEqual(beforeWrites);
  });
  it('rejects provider values incompatible with the field type without writes', async () => {
    state.provider = 'invalid-value';
    const beforeWrites = [...state.writes];
    const response = await request(app).post(`${base}/papers/p1/ai-draft`).set('x-user', 'r1').send({});
    expect(response.status).toBe(502);
    expect(response.body.error.code).toBe('AI_EXTRACTION_INVALID_VALUE');
    expect(state.records.has(recordPath('r1'))).toBe(false);
    expect(state.records.has(recordPath('consensus'))).toBe(false);
    expect(state.writes).toEqual(beforeWrites);
  });

  it('rejects AI proposals when full text is unavailable without calling a provider', async () => {
    state.provider = 'invalid';
    state.records.set('papers/p1', { projectId: 'p', status: 'INCLUDED', title: 'Study' });
    const response = await request(app).post(`${base}/papers/p1/ai-draft`).set('x-user', 'r1').send({});
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(state.records.has(recordPath('r1'))).toBe(false);
    expect(state.records.has(recordPath('consensus'))).toBe(false);
  });
  it('scopes comment threads to each reviewer and rejects stale thread writes', async () => {
    const draftResponse = await draft('r1', makeValues({ stringValue: 'Draft' }));
    expect(draftResponse.status).toBe(200);
    const comment = await request(app).post(`${base}/papers/p1/fields/required/comments`).set('x-user', 'r1')
      .send({ text: 'Verify source transcription', expectedVersion: 0 });
    expect(comment.status).toBe(201);
    expect(comment.body.data.comments).toHaveLength(1);
    const beforeStaleWrite = [...state.writes];
    const stale = await request(app).post(`${base}/papers/p1/fields/required/comments`).set('x-user', 'r1')
      .send({ text: 'Stale comment', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(state.writes).toEqual(beforeStaleWrite);

    const otherReviewer = await request(app).get(`${base}/papers/p1/fields/required/comments`).set('x-user', 'r2');
    expect(otherReviewer.status).toBe(200);
    expect(otherReviewer.body.data.comments).toEqual([]);
    await submit('r1', makeValues({ stringValue: 'Draft' }), 1);
    await submit('r2', makeValues({ stringValue: 'Draft' }));
    const leader = await request(app).get(`${base}/papers/p1/fields/required/comments`).set('x-user', 'owner');
    expect(leader.status).toBe(200);
    expect(leader.body.data.comments).toHaveLength(1);
  });

  it('updates grid cells with version checks, archives final state, and audits the mutation', async () => {
    const finalized = await finalizeAgreement();
    expect(finalized.status).toBe(200);
    const initialGrid = await request(app).get(`${base}/grid`).set('x-user', 'owner');
    expect(initialGrid.status).toBe(200);
    expect(JSON.stringify(initialGrid.body.data)).toContain('Agreed');

    const updated = await request(app).put(`${base}/grid/cells`).set('x-user', 'owner')
      .send({ paperId: 'p1', fieldId: 'required', value: { stringValue: 'Grid edit' }, expectedVersion: 2 });
    expect(updated.status).toBe(200);
    expect(stored(recordPath('consensus'))).toMatchObject({
      status: 'COMPLETED', version: 3, values: { required: { stringValue: 'Grid edit' } },
    });
    expect(stored(`${recordPath('consensus')}/versions/2`)).toMatchObject({
      status: 'COMPLETED', version: 2, values: { required: { stringValue: 'Agreed' } },
    });
    const beforeStaleWrite = [...state.writes];
    const stale = await request(app).put(`${base}/grid/cells`).set('x-user', 'owner')
      .send({ paperId: 'p1', fieldId: 'required', value: { stringValue: 'Stale edit' }, expectedVersion: 2 });
    expect(stale.status).toBe(409);
    expect(state.writes).toEqual(beforeStaleWrite);
    const audit = await request(app).get(`${base}/audit-logs`).set('x-user', 'owner');
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body.data)).toContain('CONSENSUS_GRID_UPDATED');
  });

  it('starts and completes the phase only after valid consensus is finalized', async () => {
    const finalized = await finalizeAgreement('Complete');
    expect(finalized.status).toBe(200);
    state.records.set('projects/p', {
      ownerId: 'owner',
      studySelection: { status: 2, statusText: 'Completed' },
      dataExtraction: { status: 0, statusText: 'NotStarted', version: 1 },
    });
    const started = await request(app).post(`${base}/phase/start`).set('x-user', 'owner').send({ expectedVersion: 1 });
    expect(started.status).toBe(200);
    expect(started.body.data).toMatchObject({ phaseStatus: 'InProgress', version: 2 });
    const completed = await request(app).post(`${base}/phase/complete`).set('x-user', 'owner').send({ expectedVersion: 2 });
    expect(completed.status).toBe(200);
    expect(completed.body.data).toMatchObject({ phaseStatus: 'Completed', version: 3 });
    expect(stored('projects/p')?.dataExtraction).toMatchObject({ status: 2, version: 3 });
  });
  it('does not start before study selection is completed', async () => {
    state.records.set('projects/p', {
      ownerId: 'owner',
      studySelection: { status: 1, statusText: 'InProgress' },
      dataExtraction: { status: 0, statusText: 'NotStarted', version: 1 },
    });
    const started = await request(app).post(`${base}/phase/start`).set('x-user', 'owner').send({ expectedVersion: 1 });
    expect(started.status).toBe(409);
    expect(started.body.error.code).toBe('PHASE_PREREQUISITE_NOT_MET');
    expect(stored('projects/p')?.dataExtraction).toMatchObject({ status: 0, version: 1 });
  });
  it('rejects status-only completed records with invalid required values', async () => {
    await submitValid('r1');
    await submitValid('r2');
    state.records.set(recordPath('consensus'), {
      status: 'COMPLETED', templateId: 'tpl', templateVersion: 1, values: { required: { stringValue: ' ' } }, findings: [],
    });
    const beforeProject = structuredClone(stored('projects/p'));
    const beforeWrites = [...state.writes];
    const response = await request(app).post(`${base}/phase/complete`).set('x-user', 'owner').send({ expectedVersion: 1 });
    expect(response.status).toBe(409);
    expect(stored('projects/p')).toEqual(beforeProject);
    expect(state.writes).toEqual(beforeWrites);
  });

  it('projects matrix cells by column and row and preserves targeted edits', async () => {
    const finalized = await finalizeAgreement();
    expect(finalized.status).toBe(200);
    const consensus = stored(recordPath('consensus'));
    if (!consensus || !isExtractionDocumentData(consensus.values)) throw new Error('Consensus setup failed');
    state.records.set(recordPath('consensus'), {
      ...consensus,
      values: {
        ...consensus.values,
        outcome: [
          { matrixColumnId: 'measure', matrixRowIndex: 0, value: { stringValue: 'Baseline' } },
          { matrixColumnId: 'result', matrixRowIndex: 0, value: { stringValue: 'No change' } },
          { matrixColumnId: 'measure', matrixRowIndex: 1, value: { stringValue: 'Follow-up' } },
          { matrixColumnId: 'result', matrixRowIndex: 1, value: { stringValue: 'Improved' } },
        ],
      },
    });

    const grid = await request(app).get(`${base}/grid`).set('x-user', 'owner');
    expect(grid.status).toBe(200);
    const rows = grid.body.data.rows as Array<{ rowId: string; cells: Record<string, StoredData> }>;
    expect(rows).toHaveLength(2);
    expect(rows[0].cells['Outcomes — Outcome — Measure']).toMatchObject({
      fieldId: 'outcome', matrixColumnId: 'measure', matrixRowIndex: 0, value: 'Baseline',
    });
    expect(rows[1].cells['Outcomes — Outcome — Result']).toMatchObject({
      fieldId: 'outcome', matrixColumnId: 'result', matrixRowIndex: 1, value: 'Improved',
    });

    const edited = await request(app).put(`${base}/grid/cells`).set('x-user', 'owner')
      .send({
        paperId: 'p1', fieldId: 'outcome', columnId: 'result', row: 1,
        value: { stringValue: 'Edited follow-up' }, expectedVersion: 2,
      });
    expect(edited.status).toBe(200);
    const updatedCells = (stored(recordPath('consensus'))?.values as StoredData).outcome as Array<StoredData>;
    expect(updatedCells.find((cell) => cell.matrixColumnId === 'result' && cell.matrixRowIndex === 1))
      .toMatchObject({ value: { stringValue: 'Edited follow-up' } });
    const exported = await request(app).get(`${base}/export?format=json`).set('x-user', 'owner');
    expect(exported.body.data.items[0].values.outcome).toEqual(updatedCells);
  });
  it('rejects paper-text URLs outside Cloudinary before making a network request', async () => {
    state.records.set('papers/p1', { projectId: 'p',
      status: 'INCLUDED',
      pdf: { processingStatus: 'COMPLETED', fullText: { status: 'COMPLETED' } },
      metadataFile: { url: 'https://169.254.169.254/latest/meta-data' },
    });
    const beforeWrites = [...state.writes];
    const response = await request(app).post(`${base}/papers/p1/ai-draft`).set('x-user', 'r1').send({});
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('FULLTEXT_UNAVAILABLE');
    expect(state.fullTextFetches).toBe(0);
    expect(state.writes).toEqual(beforeWrites);
  });
  it('stores canonical multi-select values with evidence coordinates', async () => {
    const response = await request(app).post(`${base}/papers/p1/reviewer/submit`).set('x-user', 'r1')
      .send({
        templateVersion: 1,
        expectedVersion: 0,
        values: {
          required: { stringValue: 'Study' },
          multi: { optionIds: ['opt-a', 'opt-b'], evidenceCoordinates: 'page:2' },
        },
      });
    expect(response.status).toBe(200);
    expect(stored(recordPath('r1'))?.values).toMatchObject({
      multi: { optionIds: ['opt-a', 'opt-b'], evidenceCoordinates: 'page:2' },
    });
  });
});

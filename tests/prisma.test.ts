import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/config/firebase.js';
import { PrismaCalculator, type PrismaPaperFacts } from '../src/modules/prisma/prisma.calculator.js';
import { classifySourceSchema } from '../src/modules/prisma/prisma.schemas.js';
import { PrismaService } from '../src/modules/prisma/prisma.service.js';

const paper = (overrides: PrismaPaperFacts): PrismaPaperFacts => ({ isDuplicate: false, ...overrides });

describe('PrismaCalculator', () => {
  it('counts every stage of the flow from the papers', () => {
    const stats = PrismaCalculator.fromPapers([
      paper({ status: 'DUPLICATE', isDuplicate: true }),
      paper({ status: 'IMPORTED', isDuplicate: true }),
      paper({ status: 'IMPORTED' }),
      paper({ status: 'SCREENING_TITLE_ABSTRACT' }),
      paper({ status: 'EXCLUDED', screeningStage: 'TITLE_ABSTRACT' }),
      paper({ status: 'EXCLUDED' }),
      paper({ status: 'SCREENING_FULL_TEXT', pdfUrl: 'https://example.org/a.pdf' }),
      paper({ status: 'SCREENING_FULL_TEXT', pdf: { storagePath: 'papers/b.pdf' } }),
      paper({ status: 'SCREENING_FULL_TEXT' }),
      paper({ status: 'EXCLUDED', screeningStage: 'FULL_TEXT' }),
      paper({ status: 'INCLUDED', screeningStage: 'FULL_TEXT' }),
      paper({ status: 'INCLUDED', screeningStage: 'FULL_TEXT' }),
    ]);

    expect(stats).toEqual({
      recordsIdentified: 12,
      duplicatesRemoved: 2,
      recordsScreenedTitleAbstract: 9,
      recordsExcludedTitleAbstract: 2,
      reportsSoughtForRetrieval: 6,
      reportsNotRetrieved: 1,
      reportsAssessedForEligibility: 3,
      reportsExcludedFullText: 1,
      studiesIncluded: 2,
    });
  });

  it('does not count papers that are still undecided as excluded', () => {
    const stats = PrismaCalculator.fromPapers([
      paper({ status: 'IMPORTED' }),
      paper({ status: 'SCREENING_TITLE_ABSTRACT' }),
      paper({ status: 'SCREENING_FULL_TEXT', pdfUrl: 'https://example.org/a.pdf' }),
    ]);

    expect(stats.recordsExcludedTitleAbstract).toBe(0);
    expect(stats.reportsExcludedFullText).toBe(0);
    expect(stats.reportsAssessedForEligibility).toBe(0);
  });

  it('is all zeros for a project without papers', () => {
    expect(Object.values(PrismaCalculator.fromPapers([])).every((value) => value === 0)).toBe(true);
  });
});

describe('PrismaService', () => {
  const projectId = `test-prisma-${randomUUID()}`;
  const projectRef = db.collection('projects').doc(projectId);
  const service = new PrismaService();
  const actor = 'lecturer-1';

  beforeAll(async () => {
    await projectRef.set({ id: projectId, title: 'Test review' });
    const papers: Array<[string, Record<string, unknown>]> = [
      ['dup', { status: 'DUPLICATE', isDuplicate: true }],
      ['ta-out', { status: 'EXCLUDED', isDuplicate: false, screeningStage: 'TITLE_ABSTRACT' }],
      ['ft-out', { status: 'EXCLUDED', isDuplicate: false, screeningStage: 'FULL_TEXT', pdf: { storagePath: 'x.pdf' } }],
      ['in-1', { status: 'INCLUDED', isDuplicate: false, pdfUrl: 'https://example.org/1.pdf' }],
      ['in-2', { status: 'INCLUDED', isDuplicate: false, pdf: { storagePath: 'y.pdf' } }],
      ['waiting', { status: 'SCREENING_FULL_TEXT', isDuplicate: false }],
    ];
    await Promise.all(papers.map(([id, data]) => db.collection('papers').doc(id).set({ id, projectId, title: id, ...data })));
  });

  afterAll(async () => {
    await Promise.all((await db.collection('papers').where('projectId', '==', projectId).get()).docs.map((paper) => db.recursiveDelete(paper.ref)));
    await db.recursiveDelete(projectRef);
  });

  it('reads the live numbers from the project papers', async () => {
    expect(await service.calculateLiveStatistics(projectId)).toEqual({
      recordsIdentified: 6,
      duplicatesRemoved: 1,
      recordsScreenedTitleAbstract: 5,
      recordsExcludedTitleAbstract: 1,
      reportsSoughtForRetrieval: 4,
      reportsNotRetrieved: 1,
      reportsAssessedForEligibility: 3,
      reportsExcludedFullText: 1,
      studiesIncluded: 2,
    });
  });

  it('has no latest report until one is saved, and reading never creates one', async () => {
    expect(await service.getLatestReport(projectId)).toBeNull();
    expect(await service.getLatestReport(projectId)).toBeNull();
    expect(await service.listReports(projectId)).toEqual([]);
  });

  it('saves a snapshot with the live numbers', async () => {
    const report = await service.generateReport(projectId, actor, { notes: 'First' });

    expect(report).toMatchObject({ projectId, version: '1.0', generatedBy: actor, notes: 'First' });
    expect(report.statistics.studiesIncluded).toBe(2);
    expect(report.included).toMatchObject({ stage: 'StudiesIncludedInReview', total: 2 });
    expect(await service.getLatestReport(projectId)).toMatchObject({ id: report.id });
  });

  it('returns the latest snapshot instead of saving an identical one', async () => {
    const [first] = await service.listReports(projectId);
    const again = await service.generateReport(projectId, actor, { notes: 'Ignored' });

    expect(again.id).toBe(first.id);
    expect(await service.listReports(projectId)).toHaveLength(1);
  });

  it('saves the next version once the numbers change, keeping the older snapshot as it was', async () => {
    const [first] = await service.listReports(projectId);
    await db.collection('papers').doc('waiting').update({ status: 'INCLUDED', pdfUrl: 'https://example.org/w.pdf' });

    const next = await service.generateReport(projectId, actor, { generatedBy: 'Dr. Lecturer' });
    expect(next).toMatchObject({ version: '1.1', generatedBy: 'Dr. Lecturer' });
    expect(next.statistics.studiesIncluded).toBe(3);

    const reports = await service.listReports(projectId);
    expect(reports.map((report) => report.id)).toEqual([next.id, first.id]);
    expect(await service.getReportById(projectId, first.id)).toMatchObject({ version: '1.0' });
    expect((await service.getReportById(projectId, first.id))?.statistics.studiesIncluded).toBe(2);
  });

  it('uses the version the caller names', async () => {
    await db.collection('papers').doc('ta-out').update({ status: 'IMPORTED' });
    expect(await service.generateReport(projectId, actor, { version: 'final' })).toMatchObject({ version: 'final' });
  });

  it('has no snapshot for an unknown id', async () => {
    expect(await service.getReportById(projectId, 'missing')).toBeNull();
  });

  it('allows clearing a saved source classification', async () => {
    const sourceRef = projectRef.collection('searchSources').doc('source-to-clear');
    await sourceRef.set({ name: 'PubMed', prismaSourceGroup: 'DATABASES_AND_REGISTERS' });

    await service.classifySearchSource(projectId, 'source-to-clear', null);

    expect((await sourceRef.get()).data()).not.toHaveProperty('prismaSourceGroup');
  });

  it('accepts null as the request to clear a source classification', () => {
    expect(classifySourceSchema.safeParse({
      params: { sourceId: 'source-to-clear' },
      body: { group: null },
    }).success).toBe(true);
  });

  it('exports a snapshot as DOCX, and the live numbers when none is saved', async () => {
    const [latest] = await service.listReports(projectId);
    const docx = await service.generateDocxReport(projectId, latest.id);
    expect(docx.subarray(0, 2).toString()).toBe('PK');

    const empty = `${projectId}-empty`;
    await db.collection('projects').doc(empty).set({ id: empty });
    expect((await service.generateDocxReport(empty)).subarray(0, 2).toString()).toBe('PK');
    await db.recursiveDelete(db.collection('projects').doc(empty));
  });

  it('refuses to export a snapshot that does not exist instead of exporting another one', async () => {
    await expect(service.generateDocxReport(projectId, 'missing'))
      .rejects.toMatchObject({ statusCode: 404, code: 'PRISMA_REPORT_NOT_FOUND' });
  });
});

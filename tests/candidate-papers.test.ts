import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  alive: vi.fn(),
  fulltext: vi.fn(),
  privateDownloadUrl: vi.fn((publicId: string, format: string) =>
    `https://cloudinary.test/raw/upload/${publicId}.${format}`),
}));

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: {
    url: (publicId: string) => `https://cloudinary.test/raw/upload/${publicId}`,
    utils: { private_download_url: mocks.privateDownloadUrl },
  },
  uploadToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));

vi.mock('../src/modules/pdf-processing/pdf-download.js', () => ({
  downloadPaperPdf: mocks.download,
  PDF_DOWNLOAD_TIMEOUT_MS: 1,
}));
vi.mock('../src/modules/grobid/grobid.service.js', () => ({
  GrobidService: class {
    isAlive = mocks.alive;
    processFulltext = mocks.fulltext;
  },
}));

import { db } from '../src/config/firebase.js';
import { parseTei } from '../src/modules/grobid/tei-parser.js';
import { PdfProcessingError } from '../src/modules/grobid/grobid.errors.js';
import { buildCandidates, candidateIdOf, countDuplicateCandidates, normalizeTitle } from '../src/modules/papers/candidate-references.js';
import { CandidatePapersService } from '../src/modules/papers/candidate-papers.service.js';
import { CandidateStatus } from '../src/modules/papers/candidate-papers.types.js';

const tei = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'),
  'utf8',
);
const references = parseTei(tei).references;
const noKnownPapers = { dois: new Set<string>(), titles: new Set<string>() };

describe('buildCandidates', () => {
  const origin = { id: 'paper-1', title: 'Origin' };

  it('makes one candidate per reference, with the same id every time', () => {
    const candidates = buildCandidates(origin, references, noKnownPapers);

    expect(candidates).toHaveLength(references.length);
    expect(new Set(candidates.map((candidate) => candidate.candidateId)).size).toBe(references.length);
    expect(buildCandidates(origin, references, noKnownPapers).map((c) => c.candidateId))
      .toEqual(candidates.map((c) => c.candidateId));
    expect(candidates[0].candidateId).toBe(candidateIdOf('paper-1', references[0]));
    expect(candidateIdOf('paper-2', references[0])).not.toBe(candidates[0].candidateId);
  });

  it('copies what GROBID recognised and scores how much of the citation that is', () => {
    const [sackett] = buildCandidates(origin, references, noKnownPapers);

    expect(sackett).toMatchObject({
      originPaperId: 'paper-1',
      originPaperTitle: 'Origin',
      title: 'Evidence-based medicine: how to practice',
      authors: 'David Sackett',
      publicationYear: '1996',
      doi: '10.1136/bmj.312.7023.71',
      rawReference: 'D. Sackett, Evidence-based medicine: how to practice, BMJ 312 (1996) 71-72.',
      status: CandidateStatus.Detected,
      extractionQualityScore: 1,
      matchConfidenceScore: 0,
      isSelectedInProjectRepository: false,
    });
    expect(sackett.validationNote).toBeUndefined();

    const incomplete = buildCandidates(origin, [{ text: 'Anonymous, undated.', authors: [] }], noKnownPapers)[0];
    expect(incomplete).toMatchObject({ title: 'Anonymous, undated.', extractionQualityScore: 0 });
    expect(incomplete.validationNote).toContain('title, authors, year, DOI');
  });

  it('marks a reference that is already a paper of the project by its DOI or its title', () => {
    const byDoi = buildCandidates(origin, references, { dois: new Set(['10.1136/bmj.312.7023.71']), titles: new Set() });
    expect(byDoi[0]).toMatchObject({ status: CandidateStatus.Matched, isSelectedInProjectRepository: true, matchConfidenceScore: 1 });
    expect(byDoi[1].status).toBe(CandidateStatus.Detected);

    const secondTitle = normalizeTitle(references[1].title);
    const byTitle = buildCandidates(origin, references, { dois: new Set(), titles: new Set([secondTitle]) });
    expect(byTitle[1]).toMatchObject({ status: CandidateStatus.Matched, matchConfidenceScore: 1 });
  });
});

describe('countDuplicateCandidates', () => {
  it('does not count candidates promoted into the repository as duplicates', () => {
    expect(countDuplicateCandidates([
      { status: CandidateStatus.Matched },
      { status: CandidateStatus.Matched, selectedAt: '2026-10-17T00:00:00.000Z' },
      { status: CandidateStatus.Detected },
    ])).toBe(1);
  });
});

describe('candidate papers', () => {
  const run = randomUUID().slice(0, 8);
  const projectId = `test-candidates-${run}`;
  const otherProjectId = `test-candidates-other-${run}`;
  const paperId = `paper-${run}`;
  const bare = `paper-bare-${run}`;
  const service = new CandidatePapersService();
  const as = (uid: string) => ({ uid, roles: [] as string[] });
  const owner = as(`owner-${run}`);
  const reviewer = as(`reviewer-${run}`);
  const outsider = as(`outsider-${run}`);
  const projectRef = db.collection('projects').doc(projectId);

  beforeAll(async () => {
    await projectRef.set({ id: projectId, ownerId: owner.uid });
    await projectRef.collection('members').doc(owner.uid).set({ role: 'OWNER' });
    await projectRef.collection('members').doc(reviewer.uid).set({ role: 'REVIEWER' });
    await db.collection('papers').doc(paperId).set({ id: paperId, projectId, title: 'Source paper', status: 'INCLUDED', pdf: { storagePath: 'papers/source.pdf' } });
    await db.collection('papers').doc(bare).set({ id: bare, projectId, title: 'No file', status: 'INCLUDED' });
    await db.collection('projects').doc(otherProjectId).set({ id: otherProjectId, ownerId: owner.uid });
  });

  afterAll(async () => {
    await Promise.all((await db.collection('papers').where('projectId', '==', projectId).get()).docs.map((paper) => db.recursiveDelete(paper.ref)));
    await db.recursiveDelete(projectRef);
    await db.recursiveDelete(db.collection('projects').doc(otherProjectId));
    const roots = await db.collection('candidate_papers').where('originPaperId', 'in', [paperId, bare]).get();
    await Promise.all(roots.docs.map((doc) => doc.ref.delete()));
  });

  beforeEach(() => {
    mocks.alive.mockReset().mockResolvedValue(true);
    mocks.download.mockReset().mockResolvedValue(Buffer.from('%PDF-1.7 test'));
    mocks.fulltext.mockReset().mockResolvedValue(tei);
  });

  it('stores the references GROBID finds, and adds nothing the second time', async () => {
    const first = await service.extractReferences(paperId, owner);
    expect(first).toMatchObject({ found: references.length, added: references.length });
    expect(mocks.download).toHaveBeenCalledWith('papers/source.pdf', 'upload');

    const stored = await db.collection('papers').doc(paperId).collection('candidates').get();
    expect(stored.size).toBe(references.length);
    const root = await db.collection('candidate_papers').where('originPaperId', '==', paperId).get();
    expect(root.docs.every((doc) => doc.data().projectId === projectId)).toBe(true);
    expect((await db.collection('papers').doc(paperId).get()).data()).toMatchObject({
      candidateCount: references.length,
      hasReferencesExtracted: true,
    });

    expect((await service.extractReferences(paperId, owner)).added).toBe(0);
    expect((await db.collection('papers').doc(paperId).collection('candidates').get()).size).toBe(references.length);
  });

  it('keeps a decision made on a candidate when references are extracted again', async () => {
    const [candidate] = (await db.collection('papers').doc(paperId).collection('candidates').get()).docs;
    await candidate.ref.update({ status: CandidateStatus.Rejected });

    await service.extractReferences(paperId, owner);
    expect((await candidate.ref.get()).data()?.status).toBe(CandidateStatus.Rejected);
  });

  it('lists a paper\'s candidates to members only', async () => {
    const page = await service.getCandidatesByPaperId(paperId, {}, reviewer);
    expect(page.totalCount).toBe(references.length);

    await expect(service.getCandidatesByPaperId(paperId, {}, outsider)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getCandidatesByPaperId(`missing-${run}`, {}, owner)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('lets reviewers read candidates but not extract, select or reject them', async () => {
    await expect(service.extractReferences(paperId, reviewer)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.extractReferences(paperId, outsider)).rejects.toMatchObject({ statusCode: 403 });

    const [candidate] = (await db.collection('candidate_papers').where('originPaperId', '==', paperId).get()).docs;
    const before = candidate.data();
    await expect(service.selectCandidates({ projectId, candidateIds: [candidate.id] }, reviewer)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.rejectCandidates({ candidateIds: [candidate.id] }, reviewer)).rejects.toMatchObject({ statusCode: 403 });
    expect((await candidate.ref.get()).data()).toEqual(before);
  });

  it('never selects a candidate that belongs to another project', async () => {
    const [candidate] = (await db.collection('candidate_papers').where('originPaperId', '==', paperId).get()).docs;

    await expect(service.selectCandidates({ projectId: otherProjectId, candidateIds: [candidate.id] }, owner))
      .rejects.toMatchObject({ statusCode: 404, code: 'CANDIDATE_NOT_FOUND' });
    await expect(service.selectCandidates({ projectId, candidateIds: [`missing-${run}`] }, owner))
      .rejects.toMatchObject({ statusCode: 404, code: 'CANDIDATE_NOT_FOUND' });
    await expect(service.rejectCandidates({ candidateIds: [`missing-${run}`] }, owner))
      .rejects.toMatchObject({ statusCode: 404, code: 'CANDIDATE_NOT_FOUND' });
  });

  it('rejects candidates for the owner', async () => {
    const [candidate] = (await db.collection('candidate_papers').where('originPaperId', '==', paperId).get()).docs;
    await service.rejectCandidates({ candidateIds: [candidate.id] }, owner);

    expect((await candidate.ref.get()).data()).toMatchObject({ status: CandidateStatus.Rejected, rejectedBy: owner.uid });
    expect((await db.collection('papers').doc(paperId).collection('candidates').doc(candidate.id).get()).data()?.status)
      .toBe(CandidateStatus.Rejected);
  });

  it('lists a review process\'s candidates to its members only', async () => {
    const page = await service.getCandidatesByReviewProcess(`rp_${projectId}`, {}, owner);
    expect(page.totalCount).toBe(references.length);
    await expect(service.getCandidatesByReviewProcess(`rp_${projectId}`, {}, outsider)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('needs the paper\'s full text, and says why when it cannot read it', async () => {
    await expect(service.extractReferences(bare, owner)).rejects.toMatchObject({ statusCode: 409, code: 'PAPER_PDF_REQUIRED' });

    mocks.alive.mockResolvedValue(false);
    await expect(service.extractReferences(paperId, owner)).rejects.toMatchObject({ statusCode: 503, code: 'GROBID_UNAVAILABLE' });

    mocks.alive.mockResolvedValue(true);
    mocks.download.mockResolvedValue(Buffer.from('not a pdf'));
    await expect(service.extractReferences(paperId, owner)).rejects.toMatchObject({ statusCode: 422, code: 'INVALID_PDF' });

    mocks.download.mockRejectedValue(new PdfProcessingError('PDF_NOT_FOUND', 'The uploaded PDF could not be found in storage'));
    await expect(service.extractReferences(paperId, owner)).rejects.toMatchObject({ statusCode: 422, code: 'PDF_NOT_FOUND' });
  });
});

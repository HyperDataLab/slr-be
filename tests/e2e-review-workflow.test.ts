import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * One systematic review driven end to end through the HTTP API, the way the frontend drives it:
 * Identification -> Study Selection (title/abstract, full text, conflicts) -> Data Extraction and Quality
 * Assessment side by side -> Synthesis -> PRISMA. Every phase is checked against the data the previous
 * ones really produced, so a number on the PRISMA report that disagrees with the papers fails here.
 *
 * Cloudinary is replaced by an in-memory store; everything else (Express, middleware, Firestore emulator) is real.
 */
const cloudinary = vi.hoisted(() => ({ files: new Map<string, Buffer>() }));
vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: { url: (publicId: string) => `https://cloudinary.test/raw/upload/${publicId}` },
  uploadToCloudinary: async (buffer: Buffer, options: { folder?: string; public_id?: string }) => {
    const publicId = [options.folder, options.public_id].filter(Boolean).join('/');
    cloudinary.files.set(publicId, buffer);
    return { public_id: publicId, secure_url: `https://cloudinary.test/raw/upload/${publicId}` };
  },
  deleteFromCloudinary: async (publicId: string) => {
    cloudinary.files.delete(publicId);
    return { result: 'ok' };
  },
}));

const run = randomUUID().slice(0, 8);
const users = {
  owner: `e2e-owner-${run}`,
  first: `e2e-first-${run}`,
  second: `e2e-second-${run}`,
  outsider: `e2e-outsider-${run}`,
};

type Body = Record<string, unknown> | unknown[];

// Several steps cast dozens of votes one request at a time against the emulator; the 5s default is too tight.
const STEP_TIMEOUT_MS = 30_000;

describe('systematic review, end to end', { timeout: STEP_TIMEOUT_MS }, () => {
  let app: Parameters<typeof request>[0];
  let db: typeof import('../src/config/firebase.js').db;
  let projectId = '';
  const ids: Record<string, string> = {};

  const as = (uid: string) => ({ Authorization: `Bearer dev-${uid}` });
  const call = {
    get: (uid: string, path: string, query?: Record<string, unknown>) => request(app).get(path).query(query ?? {}).set(as(uid)),
    post: (uid: string, path: string, body?: Body) => request(app).post(path).set(as(uid)).send(body ?? {}),
    put: (uid: string, path: string, body?: Body) => request(app).put(path).set(as(uid)).send(body ?? {}),
  };
  /** Expects a successful response and returns its `data`. */
  const ok = (response: request.Response, status = 200) => {
    expect(response.body, JSON.stringify(response.body)).toBeDefined();
    expect(response.status, JSON.stringify(response.body)).toBe(status);
    return response.body.data;
  };
  const paperStatus = async (paperId: string) => (await db.collection('projects').doc(projectId).collection('papers').doc(paperId).get()).data()?.status;

  const processIds = () => ({ studySelection: `sp_${projectId}`, quality: `qa_${projectId}`, synthesis: `sy_${projectId}` });

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DEV_AUTH_ENABLED', 'true');
    vi.stubEnv('DEV_AUTH_EXTRA_USERS_JSON', JSON.stringify(Object.entries(users).map(([name, uid]) => ({
      uid, email: `${name}@e2e.test`, displayName: `E2E ${name}`, globalRole: 'USER',
    }))));
    ({ db } = await import('../src/config/firebase.js'));
    const { createApp } = await import('../src/app.js');
    app = createApp();
  }, 120_000);

  afterAll(async () => {
    if (projectId) {
      await db.recursiveDelete(db.collection('projects').doc(projectId));
      const logs = await db.collection('auditLogs').where('projectId', '==', projectId).get();
      const invitations = await db.collection('invitations').where('projectId', '==', projectId).get();
      await Promise.all([...logs.docs, ...invitations.docs].map((doc) => doc.ref.delete()));
    }
  });

  // ---- 1. Project, team and protocol ----------------------------------------------------------------

  it('sets up the project, the team and the protocol', async () => {
    const created = ok(await call.post(users.owner, '/api/projects', { name: `E2E review ${run}`, domain: 'Software Engineering' }), 201);
    projectId = created.id;
    expect(created).toMatchObject({ ownerId: users.owner });

    ok(await call.post(users.owner, `/api/projects/${projectId}/invitations`, {
      userIds: [users.first, users.second], role: 'REVIEWER',
    }));
    const members = ok(await call.get(users.owner, `/api/projects/${projectId}/members`));
    const memberList = Array.isArray(members) ? members : members.items;
    expect(memberList.map((member: { userId: string }) => member.userId).sort()).toEqual([users.owner, users.first, users.second].sort());

    ok(await call.put(users.owner, `/api/projects/${projectId}/protocol`, {
      researchQuestions: [{ id: 'rq1', code: 'RQ1', question: 'Which techniques are evaluated?' }],
      inclusionCriteria: [{ id: 'ic1', description: 'Empirical study' }],
      exclusionCriteria: [{ id: 'ec1', description: 'Position paper' }],
    }));

    expect((await call.get(users.outsider, `/api/projects/${projectId}`)).status).toBe(403);
  });

  // ---- 2. Identification ---------------------------------------------------------------------------

  it('imports papers and removes the duplicates', async () => {
    const unique = Array.from({ length: 10 }, (_, index) => ({
      title: `Unique study number ${index + 1} of ${run}`,
      abstract: `Abstract of study ${index + 1}. It reports an empirical evaluation. It has results.`,
      authors: [`Author ${index + 1}`],
      doi: `10.1000/e2e.${run}.${index + 1}`,
      year: 2020 + (index % 5),
      journal: 'Journal of Evidence',
    }));
    const duplicates = [
      { ...unique[0], title: `Same DOI as study 1 (${run})` },
      { title: unique[1].title.toUpperCase(), abstract: 'Same title, no DOI.', authors: [], year: unique[1].year },
    ];
    const imported = ok(await call.post(users.owner, `/api/projects/${projectId}/papers/import`, {
      source: 'IEEE', papers: [...unique, ...duplicates],
    }), 201);
    expect(imported.importedCount).toBe(12);
    unique.forEach((_, index) => { ids[`u${index + 1}`] = imported.importedPaperIds[index]; });

    expect((await call.post(users.first, `/api/projects/${projectId}/deduplication/run`)).status).toBe(403);
    const dedup = ok(await call.post(users.owner, `/api/projects/${projectId}/deduplication/run`));
    expect(dedup.duplicatesFound).toBe(2);

    // Of each pair one paper is kept and the other becomes the duplicate; which one depends on the order they are read in.
    const pairs: Array<[string, string]> = [[ids.u1, imported.importedPaperIds[10]], [ids.u2, imported.importedPaperIds[11]]];
    for (const [index, pair] of pairs.entries()) {
      const statuses = await Promise.all(pair.map(paperStatus));
      expect(statuses.slice().sort(), `pair ${index + 1}`).toEqual(['DUPLICATE', 'SCREENING_TITLE_ABSTRACT']);
      ids[`u${index + 1}`] = pair[statuses.indexOf('SCREENING_TITLE_ABSTRACT')];
    }

    const live = ok(await call.get(users.owner, `/api/projects/${projectId}/prisma`));
    expect(live).toMatchObject({ recordsIdentified: 12, duplicatesRemoved: 2, recordsScreenedTitleAbstract: 10, studiesIncluded: 0 });
  });

  // ---- 3. Study Selection: title and abstract -------------------------------------------------------

  const unique = Array.from({ length: 10 }, (_, index) => `u${index + 1}`);
  const vote = (uid: string, paper: string, phase: 0 | 1, decision: 0 | 1 | 2) =>
    call.post(uid, `/api/study-selection/sp_${projectId}/papers/${ids[paper]}/decision`, { phase, decision, comment: `${paper} by ${uid}` });
  const resolve = (paper: string, phase: 0 | 1, finalDecision: 0 | 1) =>
    call.post(users.owner, `/api/study-selection/sp_${projectId}/papers/${ids[paper]}/resolve`, { phase, finalDecision, resolutionNotes: 'Leader decision' });

  it('adds the unique papers to the review process, assigns them to two reviewers and starts the phase', async () => {
    expect((await call.post(users.first, `/api/review-processes/rp_${projectId}/papers`, { paperIds: unique.map((paper) => ids[paper]) })).status).toBe(403);
    ok(await call.post(users.owner, `/api/review-processes/rp_${projectId}/papers`, { paperIds: unique.map((paper) => ids[paper]) }));

    const assign = { paperIds: unique.map((paper) => ids[paper]), memberIds: [users.first, users.second], studySelectionProcessId: `sp_${projectId}`, phase: 1 };
    expect((await call.post(users.first, '/api/papers/assign', assign)).status).toBe(403);
    ok(await call.post(users.owner, '/api/papers/assign', assign));

    expect((await call.post(users.first, `/api/study-selection/sp_${projectId}/start`)).status).toBe(403);
    const process = ok(await call.post(users.owner, `/api/study-selection/sp_${projectId}/start`));
    expect(process).toMatchObject({ statusText: 'InProgress' });
  });

  it('screens title and abstract: agreement, exclusion and two conflicts', async () => {
    for (const paper of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']) {
      ok(await vote(users.first, paper, 0, 0), 201);
      ok(await vote(users.second, paper, 0, 0), 201);
    }
    for (const paper of ['u7', 'u8']) {
      ok(await vote(users.first, paper, 0, 1), 201);
      ok(await vote(users.second, paper, 0, 1), 201);
    }
    ok(await vote(users.first, 'u9', 0, 0), 201);

    // Double blind: before the second vote the other reviewer sees none, and the owner sees the one that exists.
    const secondView = ok(await call.get(users.second, `/api/study-selection/sp_${projectId}/papers/${ids.u9}`));
    expect(secondView.decisions).toEqual([]);
    const ownerView = ok(await call.get(users.owner, `/api/study-selection/sp_${projectId}/papers/${ids.u9}`));
    expect(ownerView.decisions).toHaveLength(1);

    ok(await vote(users.second, 'u9', 0, 1), 201);
    ok(await vote(users.first, 'u10', 0, 2), 201);
    ok(await vote(users.second, 'u10', 0, 0), 201);

    // Once both have voted a reviewer still sees only their own vote; the owner sees both.
    const reviewerView = ok(await call.get(users.first, `/api/study-selection/sp_${projectId}/papers/${ids.u9}`));
    expect(reviewerView.decisions.map((decision: { reviewerId: string }) => decision.reviewerId)).toEqual([users.first]);
    const bothVotes = ok(await call.get(users.owner, `/api/study-selection/sp_${projectId}/papers/${ids.u9}`));
    expect(bothVotes.decisions).toHaveLength(2);

    for (const paper of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']) expect(await paperStatus(ids[paper]), paper).toBe('SCREENING_FULL_TEXT');
    for (const paper of ['u7', 'u8']) expect(await paperStatus(ids[paper]), paper).toBe('EXCLUDED');
    for (const paper of ['u9', 'u10']) {
      const data = (await db.collection('projects').doc(projectId).collection('papers').doc(ids[paper]).get()).data();
      expect([paper, data?.isConflict]).toEqual([paper, true]);
    }
  });

  it('lets only the owner see and settle the conflicts', async () => {
    expect((await call.get(users.first, `/api/study-selection/sp_${projectId}/conflicts`)).status).toBe(403);
    expect((await resolve('u9', 0, 1).set(as(users.first))).status).toBe(403);

    const conflicts = ok(await call.get(users.owner, `/api/study-selection/sp_${projectId}/conflicts`));
    expect(conflicts.map((conflict: { paperId?: string; id?: string }) => conflict.paperId ?? conflict.id).sort()).toEqual([ids.u9, ids.u10].sort());

    ok(await resolve('u9', 0, 1));
    ok(await resolve('u10', 0, 0));
    expect(await paperStatus(ids.u9)).toBe('EXCLUDED');
    expect(await paperStatus(ids.u10)).toBe('SCREENING_FULL_TEXT');
    expect(ok(await call.get(users.owner, `/api/study-selection/sp_${projectId}/conflicts`))).toEqual([]);
  });

  it('reports the PRISMA flow after title and abstract without counting retrieved papers as assessed before full-text review', async () => {
    const awaiting = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u10'];
    // Five of the seven have their PDF; the other two are still to be retrieved.
    await Promise.all(awaiting.slice(0, 5).map((paper) =>
      db.collection('projects').doc(projectId).collection('papers').doc(ids[paper]).update({ pdfUrl: `https://cloudinary.test/${paper}.pdf` })));

    expect(ok(await call.get(users.owner, `/api/projects/${projectId}/prisma`))).toEqual({
      recordsIdentified: 12,
      duplicatesRemoved: 2,
      recordsScreenedTitleAbstract: 10,
      recordsExcludedTitleAbstract: 3,
      reportsSoughtForRetrieval: 7,
      reportsNotRetrieved: 2,
      reportsAssessedForEligibility: 0,
      reportsExcludedFullText: 0,
      studiesIncluded: 0,
    });
  });

  // ---- 4. Study Selection: full text ----------------------------------------------------------------

  it('will not complete while papers wait for a full text decision', async () => {
    await Promise.all(['u6', 'u10'].map((paper) =>
      db.collection('projects').doc(projectId).collection('papers').doc(ids[paper]).update({ pdfUrl: `https://cloudinary.test/${paper}.pdf` })));

    const early = await call.post(users.owner, `/api/study-selection/sp_${projectId}/complete`);
    expect([early.status, early.body.error.code]).toEqual([409, 'SCREENING_INCOMPLETE']);
  });

  it('screens the full text and settles the last conflict', async () => {
    for (const paper of ['u1', 'u2', 'u3', 'u4']) {
      ok(await vote(users.first, paper, 1, 0), 201);
      ok(await vote(users.second, paper, 1, 0), 201);
    }
    for (const paper of ['u5', 'u10']) {
      ok(await vote(users.first, paper, 1, 1), 201);
      ok(await vote(users.second, paper, 1, 1), 201);
    }
    ok(await vote(users.first, 'u6', 1, 0), 201);
    ok(await vote(users.second, 'u6', 1, 1), 201);
    expect(await paperStatus(ids.u6)).toBe('SCREENING_FULL_TEXT');
    ok(await resolve('u6', 1, 0));

    for (const paper of ['u1', 'u2', 'u3', 'u4', 'u6']) expect(await paperStatus(ids[paper]), paper).toBe('INCLUDED');
    for (const paper of ['u5', 'u10']) expect(await paperStatus(ids[paper]), paper).toBe('EXCLUDED');
  });

  it('completes Study Selection and the PRISMA flow now balances', async () => {
    const done = ok(await call.post(users.owner, `/api/study-selection/sp_${projectId}/complete`));
    expect(done).toMatchObject({ statusText: 'Completed' });

    const stats = ok(await call.get(users.owner, `/api/projects/${projectId}/prisma`));
    expect(stats).toEqual({
      recordsIdentified: 12,
      duplicatesRemoved: 2,
      recordsScreenedTitleAbstract: 10,
      recordsExcludedTitleAbstract: 3,
      reportsSoughtForRetrieval: 7,
      reportsNotRetrieved: 0,
      reportsAssessedForEligibility: 7,
      reportsExcludedFullText: 2,
      studiesIncluded: 5,
    });
    // Every record is somewhere in the flow.
    expect(stats.recordsScreenedTitleAbstract - stats.recordsExcludedTitleAbstract).toBe(stats.reportsSoughtForRetrieval);
    expect(stats.reportsAssessedForEligibility - stats.reportsExcludedFullText).toBe(stats.studiesIncluded);
  });

  // ---- 5. Data Extraction ---------------------------------------------------------------------------

  const included = ['u1', 'u2', 'u3', 'u4', 'u6'];
  const extraction = () => `/api/projects/${projectId}/extraction`;
  type Template = { templateId: string; version: number; sections: Array<{ fields: Array<{ fieldId: string; name: string; fieldType: number }> }> };
  let template: Template;
  const fieldsOf = () => template.sections.flatMap((section) => section.fields);
  const summaryField = () => fieldsOf().find((field) => field.name === 'Phát hiện chính')!;
  /** A value of the right type for every field of the template; `summaryTag` makes only the summary differ. */
  const valuesFor = (paper: string, summaryTag = '') => Object.fromEntries(fieldsOf().map((field) => [
    field.fieldId,
    field.fieldType === 1
      ? { numericValue: 2000 + included.indexOf(paper) }
      : { stringValue: `${field.name} of ${paper}${field === summaryField() ? summaryTag : ''}` },
  ]));

  it('runs Data Extraction: templates, assignment and reviewer submissions', async () => {
    expect((await call.post(users.first, `${extraction()}/phase/start`)).status).toBe(403);
    ok(await call.post(users.owner, `${extraction()}/phase/start`));

    template = ok(await call.get(users.owner, `${extraction()}/templates`)).templates[0];
    expect(template.templateId).toBeDefined();
    expect(fieldsOf().length).toBeGreaterThan(0);

    for (const paper of included) {
      ok(await call.put(users.owner, `${extraction()}/papers/${ids[paper]}/assignment`, {
        reviewerIds: [users.first, users.second], templateId: template.templateId,
      }));
    }

    for (const paper of included) {
      const submit = (uid: string, tag = '') => call.post(uid, `${extraction()}/papers/${ids[paper]}/reviewer/submit`, {
        templateVersion: template.version, values: valuesFor(paper, tag), expectedVersion: 0,
      });
      expect((await submit(users.outsider)).status).toBe(403);
      ok(await submit(users.first));
      // The second reviewer reads the summary of u3 differently.
      ok(await submit(users.second, paper === 'u3' ? ' (second reading)' : ''));
    }
  });

  it('keeps reviewers out of the consensus and finishes it as the owner, resolving the disagreement', async () => {
    expect((await call.get(users.first, `${extraction()}/papers/${ids.u1}/consensus`)).status).toBe(403);

    for (const paper of included) {
      const path = `${extraction()}/papers/${ids[paper]}/consensus`;
      const workspace = ok(await call.get(users.owner, path));
      const versions = Object.fromEntries(workspace.reviewerSubmissions.map((submission: { reviewerId: string; version: number }) => [submission.reviewerId, submission.version]));
      const checked = ok(await call.post(users.owner, `${path}/check`, { submissionVersions: versions }));

      // Only u3 has a disagreement, and it is about the summary.
      expect(checked.findings.map((finding: { fieldId: string }) => finding.fieldId)).toEqual(paper === 'u3' ? [summaryField().fieldId] : []);

      const values = { ...checked.proposedValues };
      const findings = checked.findings.map((finding: { fieldId: string; reviewer2Value: unknown }) => {
        values[finding.fieldId] = finding.reviewer2Value;
        return { ...finding, status: 'RESOLVED', resolution: finding.reviewer2Value };
      });
      const draft = ok(await call.put(users.owner, `${path}/draft`, { expectedVersion: 0, values, findings }));

      expect((await call.post(users.first, `${path}/finalize`, { expectedVersion: draft.version })).status).toBe(403);
      const finalized = ok(await call.post(users.owner, `${path}/finalize`, { expectedVersion: draft.version }));
      expect(finalized.status).toBe('COMPLETED');
    }
  });

  it('completes Data Extraction only when every included paper has a consensus', async () => {
    const done = ok(await call.post(users.owner, `${extraction()}/phase/complete`));
    expect(done.phaseStatus).toBe('Completed');
    expect((await db.collection('projects').doc(projectId).get()).data()?.dataExtraction).toMatchObject({ status: 2 });
  });

  // ---- 6. Quality Assessment (it ran beside Data Extraction; Synthesis waits for both) ----------------

  const qaRoot = '/api/quality-assessment';
  const quality = () => `${qaRoot}/qa_${projectId}`;
  const synthesis = () => `/api/synthesis-execution/sy_${projectId}`;
  const QUESTIONS = 3;
  const YES = 0;
  const NO = 1;
  let criterionIds: string[] = [];

  it('keeps Synthesis locked while Quality Assessment is not completed', async () => {
    const locked = await call.post(users.owner, `${synthesis()}/start`);
    expect([locked.status, locked.body.error.code]).toEqual([409, 'PHASE_PREREQUISITE_NOT_MET']);
  });

  it('sets up the criteria, assigns the included papers and lets the reviewers score them blind', async () => {
    const criteria = Array.from({ length: QUESTIONS }, (_, index) => ({ question: `Quality question ${index + 1}?`, weight: 1 }));
    expect((await call.post(users.first, `/api/projects/${projectId}/quality/templates`, { name: 'Checklist', criteria })).status).toBe(403);
    ok(await call.post(users.owner, `/api/projects/${projectId}/quality/templates`, { name: 'Checklist', criteria }), 201);

    const [strategy] = ok(await call.get(users.owner, `${quality()}/strategies`));
    criterionIds = strategy.checklists.flatMap((checklist: { criteria: Array<{ criterionId: string }> }) => checklist.criteria.map((criterion) => criterion.criterionId));
    expect(criterionIds).toHaveLength(QUESTIONS);

    ok(await call.post(users.owner, `${quality()}/start`));
    ok(await call.post(users.owner, `${qaRoot}/assignments`, {
      qualityAssessmentProcessId: `qa_${projectId}`,
      userIds: [users.first, users.second],
      paperIds: included.map((paper) => ids[paper]),
    }));

    for (const paper of included) {
      for (const uid of [users.first, users.second]) {
        // The reviewers answer Yes everywhere, except for u6 where both answer No.
        const answer = paper === 'u6' ? NO : YES;
        ok(await call.post(uid, `${qaRoot}/decisions`, {
          paperId: ids[paper],
          qualityAssessmentProcessId: `qa_${projectId}`,
          decisionItems: criterionIds.map((qualityCriterionId) => ({ qualityCriterionId, value: answer })),
        }));
      }
    }
    // An outsider cannot score, and a reviewer cannot resolve.
    expect((await call.post(users.outsider, `${qaRoot}/decisions`, { paperId: ids.u1, qualityAssessmentProcessId: `qa_${projectId}`, decisionItems: [{ qualityCriterionId: criterionIds[0], value: YES }] })).status).toBe(403);
    expect((await call.post(users.first, `${qaRoot}/auto-resolve`, { qualityAssessmentProcessId: `qa_${projectId}`, percentage: 50 })).status).toBe(403);
  });

  it('will not complete with unresolved papers, then resolves them from the scores and completes', async () => {
    const early = await call.post(users.owner, `${quality()}/complete`);
    expect([early.status, early.body.error.code]).toEqual([409, 'QA_UNRESOLVED_PAPERS']);

    const resolved = ok(await call.post(users.owner, `${qaRoot}/auto-resolve`, { qualityAssessmentProcessId: `qa_${projectId}`, percentage: 50 }));
    expect(resolved).toMatchObject({ resolved: included.length, skipped: 0 });

    for (const paper of included) {
      const verdict = (await db.collection('projects').doc(projectId).collection('papers').doc(ids[paper]).get()).data()?.qualityResolution;
      expect([paper, verdict.finalDecision, verdict.finalScore]).toEqual(paper === 'u6' ? [paper, 0, 0] : [paper, 1, QUESTIONS]);
    }
    expect(ok(await call.post(users.owner, `${quality()}/complete`))).toMatchObject({ statusText: 'Completed' });
  });

  // ---- 7. Synthesis ---------------------------------------------------------------------------------

  it('starts Synthesis now that Extraction and Quality Assessment are completed', async () => {
    expect((await call.post(users.first, `${synthesis()}/start`)).status).toBe(403);
    expect(ok(await call.post(users.owner, `${synthesis()}/start`))).toMatchObject({ status: 'InProgress' });
  });

  it('offers the consensus data of the included papers, with their quality', async () => {
    const groups = ok(await call.get(users.first, `${synthesis()}/extracted-data`));

    expect(groups).toHaveLength(fieldsOf().length);
    for (const group of groups) {
      expect(group.values.map((value: { paperId: string }) => value.paperId).sort()).toEqual(included.map((paper) => ids[paper]).sort());
    }
    const summary = groups.find((group: { fieldId: string }) => group.fieldId === summaryField().fieldId);
    const byPaper = Object.fromEntries(summary.values.map((value: { paperId: string }) => [value.paperId, value]));

    // The consensus for u3 took the second reviewer's reading.
    expect(byPaper[ids.u3].displayValue).toBe(`${summaryField().name} of u3 (second reading)`);
    expect(byPaper[ids.u1].displayValue).toBe(`${summaryField().name} of u1`);
    for (const paper of included) {
      expect(byPaper[ids[paper]], paper).toMatchObject(paper === 'u6' ? { qaScore: 0, isHighQuality: false } : { qaScore: QUESTIONS, isHighQuality: true });
    }
  });

  it('builds a theme from that evidence and answers the research question', async () => {
    const theme = `${synthesis()}/themes`;
    expect((await call.post(users.first, theme, { name: 'Reviewers cannot add themes' })).status).toBe(403);
    const created = ok(await call.post(users.owner, theme, { name: 'Techniques', researchQuestionId: 'rq1' }), 201);
    ids.theme = created.id;

    const groups = ok(await call.get(users.owner, `${synthesis()}/extracted-data`));
    const summary = groups.find((group: { fieldId: string }) => group.fieldId === summaryField().fieldId);
    for (const value of summary.values.filter((item: { paperId: string }) => item.paperId !== ids.u6)) {
      ok(await call.post(users.owner, `/api/synthesis-execution/themes/${ids.theme}/evidence`, { extractedDataValueId: value.extractedDataValueId }), 201);
    }
    const duplicate = await call.post(users.owner, `/api/synthesis-execution/themes/${ids.theme}/evidence`, { extractedDataValueId: summary.values[0].extractedDataValueId });
    expect([duplicate.status, duplicate.body.error.code]).toEqual([409, 'SYNTHESIS_EVIDENCE_EXISTS']);

    const findingId = `${projectId}__rq1`;
    ok(await call.put(users.owner, `/api/synthesis-execution/findings/${findingId}`, { answerText: 'Four techniques were evaluated.', status: 'Finalized' }));

    const workspace = ok(await call.get(users.first, `${synthesis()}/workspace`));
    expect(workspace.totalExtractedPapers).toBe(included.length);
    expect(workspace.themes).toHaveLength(1);
    expect(workspace.themes[0].evidences).toHaveLength(included.length - 1);
    expect(workspace.findings).toMatchObject([{ researchQuestionId: 'rq1', questionText: 'Which techniques are evaluated?', status: 'Finalized' }]);
  });

  it('requires approved AIF graphs before completing Synthesis', async () => {
    for (const paper of included) {
      const graph = ok(await call.put(users.owner, `${synthesis()}/argument-graphs/${ids[paper]}`, {
        expectedVersion: 0,
        nodes: [{
          id: `claim-${paper}`,
          type: 'I',
          text: `Claim from ${paper}`,
          source: { exactQuote: `Evidence quote from ${paper}` },
        }],
        edges: [],
      }));
      expect(graph.status).toBe('DRAFT');
      expect(ok(await call.get(users.first, `${synthesis()}/argument-graphs/${ids[paper]}`))).toBeNull();
      ok(await call.post(users.owner, `${synthesis()}/argument-graphs/${ids[paper]}/submit`));
      ok(await call.post(users.owner, `${synthesis()}/argument-graphs/${ids[paper]}/approve`));
    }

    const web = ok(await call.get(users.first, `${synthesis()}/argument-web`));
    expect(web).toMatchObject({ approvedGraphs: included.length, totalNodes: included.length });
  });

  it('completes Synthesis, which then becomes read-only', async () => {
    expect(ok(await call.post(users.owner, `${synthesis()}/complete`, undefined))).toBeNull();
    const late = await call.post(users.owner, `${synthesis()}/themes`, { name: 'Too late' });
    expect([late.status, late.body.error.code]).toEqual([409, 'SYNTHESIS_COMPLETED']);
  });

  // ---- 8. PRISMA report ------------------------------------------------------------------------------

  it('saves the PRISMA report as an immutable snapshot of the real numbers', async () => {
    const prisma = `/api/projects/${projectId}/prisma`;
    const live = ok(await call.get(users.owner, prisma));
    expect(live).toMatchObject({ recordsIdentified: 12, duplicatesRemoved: 2, studiesIncluded: included.length });
    expect((await call.get(users.owner, `${prisma}/reports/latest`)).status).toBe(404);

    expect((await call.post(users.first, `${prisma}/reports`, { notes: 'Reviewers cannot' })).status).toBe(403);
    const report = ok(await call.post(users.owner, `${prisma}/reports`, { notes: 'Final' }), 201);
    expect(report).toMatchObject({ version: '1.0', generatedBy: users.owner, notes: 'Final', statistics: live });
    expect(report.included.total).toBe(included.length);

    // Asking again with the same numbers returns the same snapshot instead of a new version.
    expect(ok(await call.post(users.owner, `${prisma}/reports`, {}), 201).id).toBe(report.id);
    expect(ok(await call.get(users.first, `${prisma}/reports`))).toHaveLength(1);
    expect(ok(await call.get(users.first, `${prisma}/reports/latest`)).id).toBe(report.id);

    const docx = await call.get(users.first, `${prisma}/reports/${report.id}/docx`).buffer(true)
      .parse((res, callback) => { const chunks: Buffer[] = []; res.on('data', (chunk: Buffer) => chunks.push(chunk)); res.on('end', () => callback(null, Buffer.concat(chunks))); });
    expect(docx.status).toBe(200);
    expect((docx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });

  // ---- 9. The whole review left a trace --------------------------------------------------------------

  it('ends with every phase completed and the actions on the project\'s audit trail', async () => {
    const project = (await db.collection('projects').doc(projectId).get()).data();
    for (const phase of ['studySelection', 'dataExtraction', 'qualityAssessment', 'synthesis']) {
      expect([phase, project?.[phase]?.status]).toEqual([phase, 2]);
    }

    expect((await call.get(users.first, `/api/auditlog/project-leader/${projectId}`)).status).toBe(403);
    const audit = ok(await call.get(users.owner, `/api/auditlog/project-leader/${projectId}`, { pageSize: 100 }));
    const actions: string[] = audit.items.map((entry: { action: string }) => entry.action);
    for (const action of ['Started quality assessment phase', 'Completed quality assessment phase', 'Started synthesis phase', 'Created synthesis theme', 'Added synthesis evidence', 'Saved synthesis finding', 'Completed synthesis phase']) {
      expect(actions, action).toContain(action);
    }
  });
});

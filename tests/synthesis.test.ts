import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/config/firebase.js';
import { buildStandardExtractionTemplate } from '../src/modules/data-extraction/extraction.templates.js';
import { extractionTemplateVersionRef } from '../src/modules/data-extraction/extraction.persistence.js';
import {
  buildEvidenceId,
  buildFindingId,
  buildSourceValueId,
  buildThemeId,
  parseEvidenceId,
  parseFindingId,
  parseThemeId,
  projectIdFromProcessId,
  toProcessId,
} from '../src/modules/synthesis/synthesis-ids.js';
import { SynthesisPhaseService } from '../src/modules/synthesis/synthesis-phase.service.js';
import { SynthesisService } from '../src/modules/synthesis/synthesis.service.js';
import { SynthesisArgumentService } from '../src/modules/synthesis/synthesis-argument.service.js';

const done = { status: 2, statusText: 'Completed' };
const actor = 'lecturer-1';

describe('synthesis ids', () => {
  it('round-trips ids that carry their project', () => {
    expect(parseThemeId(buildThemeId('proj-1', 't1'))).toEqual({ projectId: 'proj-1', themeId: 't1' });
    expect(parseEvidenceId(buildEvidenceId('proj-1', 't1', 'e1'))).toEqual({ projectId: 'proj-1', themeId: 't1', evidenceId: 'e1' });
    expect(parseFindingId(buildFindingId('proj-1', 'rq1'))).toEqual({ projectId: 'proj-1', researchQuestionId: 'rq1' });
  });

  it('keeps a project id that contains the separator', () => {
    expect(parseThemeId(buildThemeId('a__b', 't1'))).toEqual({ projectId: 'a__b', themeId: 't1' });
  });

  it('rejects ids that name no project', () => {
    expect(() => parseThemeId('t1')).toThrow(expect.objectContaining({ statusCode: 400, code: 'INVALID_SYNTHESIS_ID' }));
    expect(() => parseEvidenceId('proj__t1')).toThrow(expect.objectContaining({ code: 'INVALID_SYNTHESIS_ID' }));
    expect(() => parseThemeId('proj__')).toThrow(expect.objectContaining({ code: 'INVALID_SYNTHESIS_ID' }));
  });

  it('maps process ids to projects', () => {
    expect(projectIdFromProcessId(toProcessId('proj-1'))).toBe('proj-1');
    expect(projectIdFromProcessId('rp_proj-1')).toBe('proj-1');
    expect(projectIdFromProcessId('  rp_proj-1  ')).toBe('proj-1');
    expect(projectIdFromProcessId('proj-1')).toBe('proj-1');
    expect(() => projectIdFromProcessId('sy_')).toThrow(expect.objectContaining({ code: 'INVALID_SYNTHESIS_ID' }));
    expect(() => projectIdFromProcessId('rp_')).toThrow(expect.objectContaining({ code: 'INVALID_SYNTHESIS_ID' }));
  });
});

describe('synthesis', () => {
  const projectId = `test-synthesis-${randomUUID()}`;
  const projectRef = db.collection('projects').doc(projectId);
  const phase = new SynthesisPhaseService();
  const service = new SynthesisService();
  const argumentService = new SynthesisArgumentService();
  const template = buildStandardExtractionTemplate(projectId);
  const [firstSection] = template.sections;
  const textField = firstSection.fields.find((field) => field.fieldType === 0)!;
  const numberField = template.sections.flatMap((section) => section.fields).find((field) => field.fieldType === 1)!;
  const sourceId = (paperId: string) => buildSourceValueId(paperId, textField.fieldId as string);

  const addPaper = async (paperId: string, overrides: Record<string, unknown>, consensus?: Record<string, unknown>) => {
    await projectRef.collection('papers').doc(paperId).set({ id: paperId, status: 'INCLUDED', isDuplicate: false, title: `Title of ${paperId}`, ...overrides });
    if (consensus) {
      await projectRef.collection('papers').doc(paperId).collection('extractionRecords').doc('consensus').set({
        id: 'consensus', templateId: template.templateId, templateVersion: template.version, findings: [], ...consensus,
      });
    }
  };

  beforeAll(async () => {
    await projectRef.set({
      id: projectId,
      studySelection: done,
      dataExtraction: done,
      qualityAssessment: done,
    });
    await projectRef.collection('extractionTemplates').doc(template.templateId).set(template);
    await extractionTemplateVersionRef(projectRef.collection('extractionTemplates').doc(template.templateId), template.version).set(template);
    await projectRef.collection('protocol').doc('main').set({
      researchQuestions: [{ id: 'rq1', question: 'What is studied?' }, { id: 'rq2', question: 'How?' }],
    });

    const values = { [textField.fieldId as string]: { stringValue: 'Finding A' }, [numberField.fieldId as string]: { numericValue: 2024 } };
    await addPaper('paper-a', { qualityResolution: { finalDecision: 1, finalScore: 3.5 } }, { status: 'COMPLETED', values });
    await addPaper('paper-b', {}, { status: 'COMPLETED', values: { [textField.fieldId as string]: { stringValue: 'Finding B' } } });
    await addPaper('paper-draft', {}, { status: 'DRAFT', values });
    await addPaper('paper-duplicate', { isDuplicate: true }, { status: 'COMPLETED', values });
    await addPaper('paper-excluded', { status: 'EXCLUDED' }, { status: 'COMPLETED', values });
    await addPaper('paper-no-record', {});
  });

  afterAll(async () => {
    await db.recursiveDelete(projectRef);
  });

  it('lists only completed consensus data of included, non-duplicate papers', async () => {
    const groups = await service.listSourceData(projectId);
    const text = groups.find((group) => group.fieldId === textField.fieldId)!;

    expect(text.fieldName).toBe(textField.name);
    expect(text.values.map((value) => value.paperId)).toEqual(['paper-a', 'paper-b']);
    expect(text.values[0]).toMatchObject({
      extractedDataValueId: sourceId('paper-a'),
      paperTitle: 'Title of paper-a',
      stringValue: 'Finding A',
      displayValue: 'Finding A',
      qaScore: 3.5,
      isHighQuality: true,
    });
    expect(text.values[1]).toMatchObject({ qaScore: null, isHighQuality: false });

    const numeric = groups.find((group) => group.fieldId === numberField.fieldId)!;
    expect(numeric.values).toHaveLength(1);
    expect(numeric.values[0]).toMatchObject({ numericValue: 2024, displayValue: '2024' });
  });

  it('refuses to start before Data Extraction and Quality Assessment are completed', async () => {
    const early = `${projectId}-early`;
    await db.collection('projects').doc(early).set({ studySelection: done, dataExtraction: done });
    await expect(phase.start(early)).rejects.toMatchObject({ statusCode: 409, code: 'PHASE_PREREQUISITE_NOT_MET' });
    await db.recursiveDelete(db.collection('projects').doc(early));
  });

  it('keeps themes, evidence and findings closed until the phase starts', async () => {
    await expect(service.createTheme(projectId, actor, { name: 'Early' }))
      .rejects.toMatchObject({ statusCode: 409, code: 'SYNTHESIS_NOT_STARTED' });
    await expect(phase.complete(projectId)).rejects.toMatchObject({ code: 'SYNTHESIS_NOT_STARTED' });
    await expect(service.saveFinding(projectId, 'rq1', actor, { answerText: 'x', status: 'Draft' }))
      .rejects.toMatchObject({ code: 'SYNTHESIS_NOT_STARTED' });
  });

  it('lets the strategy be planned before the phase starts', async () => {
    const strategy = await service.upsertStrategy(projectId, {
      synthesisType: 'NarrativeThematic',
      description: 'Group by theme',
      targetResearchQuestionIds: ['rq1'],
    });
    expect(strategy).toMatchObject({ synthesisProcessId: toProcessId(projectId), dataGroupingPlan: null });

    const updated = await service.upsertStrategy(projectId, {
      synthesisStrategyId: strategy.synthesisStrategyId,
      synthesisType: 'DescriptiveStatistics',
      description: 'Changed',
      targetResearchQuestionIds: ['rq1', 'rq2'],
    });
    expect(updated.createdAt).toBe(strategy.createdAt);
    expect(await service.listStrategies(projectId)).toHaveLength(1);

    await expect(service.upsertStrategy(projectId, { synthesisType: 'NarrativeThematic', description: 'x', targetResearchQuestionIds: ['nope'] }))
      .rejects.toMatchObject({ statusCode: 400, code: 'SYNTHESIS_RQ_NOT_FOUND' });
    await expect(service.upsertStrategy(projectId, { synthesisStrategyId: 'missing', synthesisType: 'NarrativeThematic', description: 'x', targetResearchQuestionIds: [] }))
      .rejects.toMatchObject({ statusCode: 404, code: 'SYNTHESIS_STRATEGY_NOT_FOUND' });
  });

  it('starts the phase once and records when', async () => {
    const first = await phase.start(projectId);
    expect(first.changed).toBe(true);
    expect(first.process).toMatchObject({ id: toProcessId(projectId), reviewProcessId: `rp_${projectId}`, status: 'InProgress', completedAt: null });
    expect(first.process.startedAt).toEqual(expect.any(String));

    const again = await phase.start(projectId);
    expect(again.changed).toBe(false);
    expect(again.process.startedAt).toBe(first.process.startedAt);
  });

  it('manages themes and rejects an unknown research question', async () => {
    await expect(service.createTheme(projectId, actor, { name: 'Bad', researchQuestionId: 'nope' }))
      .rejects.toMatchObject({ statusCode: 404, code: 'SYNTHESIS_RQ_NOT_FOUND' });

    const theme = await service.createTheme(projectId, actor, { name: 'Productivity', colorCode: '#fff', researchQuestionId: 'rq1' });
    const { themeId } = parseThemeId(theme.id);
    expect(theme).toMatchObject({ name: 'Productivity', description: null, colorCode: '#fff', researchQuestionId: 'rq1', createdById: actor, evidences: [] });

    await service.updateTheme(projectId, themeId, { description: 'About speed', colorCode: null });
    const [updated] = await service.listThemes(projectId);
    expect(updated).toMatchObject({ name: 'Productivity', description: 'About speed', colorCode: null });

    await expect(service.updateTheme(projectId, 'missing', { name: 'x' })).rejects.toMatchObject({ statusCode: 404, code: 'SYNTHESIS_THEME_NOT_FOUND' });
  });

  it('cites extracted values as evidence and reads them live', async () => {
    const [theme] = await service.listThemes(projectId);
    const { themeId } = parseThemeId(theme.id);

    await expect(service.addEvidence(projectId, themeId, actor, { extractedDataValueId: sourceId('paper-draft') }))
      .rejects.toMatchObject({ statusCode: 404, code: 'SYNTHESIS_SOURCE_NOT_FOUND' });

    const evidence = await service.addEvidence(projectId, themeId, actor, { extractedDataValueId: sourceId('paper-a'), notes: 'key result' });
    expect(evidence).toMatchObject({
      themeId: theme.id,
      paperId: 'paper-a',
      paperTitle: 'Title of paper-a',
      fieldName: textField.name,
      displayValue: 'Finding A',
      qaScore: 3.5,
      isHighQuality: true,
      notes: 'key result',
      createdById: actor,
    });

    await expect(service.addEvidence(projectId, themeId, actor, { extractedDataValueId: sourceId('paper-a') }))
      .rejects.toMatchObject({ statusCode: 409, code: 'SYNTHESIS_EVIDENCE_EXISTS' });

    await projectRef.collection('papers').doc('paper-a').collection('extractionRecords').doc('consensus')
      .update({ [`values.${textField.fieldId}`]: { stringValue: 'Corrected' } });
    const [reloaded] = await service.listThemes(projectId);
    expect(reloaded.evidences).toHaveLength(1);
    expect(reloaded.evidences[0].displayValue).toBe('Corrected');
  });

  it('keeps cited evidence readable after the extraction no longer has the value', async () => {
    const [theme] = await service.listThemes(projectId);
    await projectRef.collection('papers').doc('paper-a').collection('extractionRecords').doc('consensus').update({ status: 'REOPENED' });

    const [reloaded] = await service.listThemes(projectId);
    expect(reloaded.evidences[0]).toMatchObject({ id: theme.evidences[0].id, paperTitle: 'Title of paper-a', displayValue: 'Finding A' });

    await projectRef.collection('papers').doc('paper-a').collection('extractionRecords').doc('consensus').update({ status: 'COMPLETED' });
  });

  it('builds the workspace from live data', async () => {
    const workspace = await service.getWorkspace(projectId);
    expect(workspace.process.status).toBe('InProgress');
    expect(workspace.totalExtractedPapers).toBe(2);
    expect(workspace.themes).toHaveLength(1);
    expect(workspace.findings).toEqual([]);
  });

  it('keeps one finding per research question and takes its wording from the protocol', async () => {
    const saved = await service.saveFinding(projectId, 'rq1', actor, { answerText: 'Draft answer', status: 'Draft' });
    expect(saved).toMatchObject({ id: buildFindingId(projectId, 'rq1'), questionText: 'What is studied?', status: 'Draft', authorId: actor });

    const final = await service.saveFinding(projectId, 'rq1', 'other', { answerText: 'Final answer', status: 'Finalized' });
    expect(final.createdAt).toBe(saved.createdAt);
    expect(await service.listFindings(projectId)).toHaveLength(1);

    await expect(service.saveFinding(projectId, 'nope', actor, { answerText: 'x', status: 'Draft' }))
      .rejects.toMatchObject({ code: 'SYNTHESIS_RQ_NOT_FOUND' });
  });

  it('removes evidence, and deletes a theme together with its evidence', async () => {
    const [theme] = await service.listThemes(projectId);
    const { themeId } = parseThemeId(theme.id);
    const { evidenceId } = parseEvidenceId(theme.evidences[0].id);

    await service.removeEvidence(projectId, themeId, evidenceId);
    await expect(service.removeEvidence(projectId, themeId, evidenceId)).rejects.toMatchObject({ code: 'SYNTHESIS_EVIDENCE_NOT_FOUND' });

    await service.addEvidence(projectId, themeId, actor, { extractedDataValueId: sourceId('paper-b') });
    await service.deleteTheme(projectId, themeId);
    expect(await service.listThemes(projectId)).toEqual([]);
    expect((await projectRef.collection('synthesisThemes').doc(themeId).collection('evidence').get()).empty).toBe(true);
  });

  it('builds evidence-bound AIF graphs, hides drafts, and links approved papers into an Argument Web', async () => {
    const graphFor = (paperId: string) => ({
      expectedVersion: 0,
      nodes: [
        {
          id: `claim-${paperId}`,
          type: 'I' as const,
          text: `Claim from ${paperId}`,
          source: { exactQuote: `Exact evidence from ${paperId}` },
        },
        {
          id: `support-${paperId}`,
          type: 'RA' as const,
          text: `Support relation for ${paperId}`,
        },
      ],
      edges: [{ id: `edge-${paperId}`, fromNodeId: `support-${paperId}`, toNodeId: `claim-${paperId}` }],
    });

    const before = await argumentService.listGraphs(projectId, true);
    expect(before.filter((graph) => ['paper-a', 'paper-b', 'paper-draft', 'paper-no-record'].includes(graph.paperId)))
      .toHaveLength(4);
    expect(before.every((graph) => graph.status === 'NOT_STARTED')).toBe(true);

    const firstDraft = await argumentService.upsertGraph(projectId, 'paper-a', actor, graphFor('paper-a'));
    expect(firstDraft).toMatchObject({ paperId: 'paper-a', status: 'DRAFT', version: 1 });
    expect(firstDraft.nodes[0].source?.quoteHash).toBeDefined();
    expect(await argumentService.getGraph(projectId, 'paper-a')).toBeNull();

    await expect(argumentService.createLink(projectId, actor, {
      fromPaperId: 'paper-a',
      fromNodeId: 'claim-paper-a',
      toPaperId: 'paper-b',
      toNodeId: 'claim-paper-b',
      relation: 'MA',
    })).rejects.toMatchObject({ code: 'ARGUMENT_GRAPH_NOT_APPROVED' });

    for (const paperId of ['paper-a', 'paper-b', 'paper-draft', 'paper-no-record']) {
      if (paperId !== 'paper-a') await argumentService.upsertGraph(projectId, paperId, actor, graphFor(paperId));
      await argumentService.submitGraph(projectId, paperId, actor);
      await argumentService.approveGraph(projectId, paperId, actor);
    }

    const link = await argumentService.createLink(projectId, actor, {
      fromPaperId: 'paper-a',
      fromNodeId: 'claim-paper-a',
      toPaperId: 'paper-b',
      toNodeId: 'claim-paper-b',
      relation: 'MA',
      note: 'Both papers address the same normalized claim',
    });
    expect(link.relation).toBe('MA');

    const web = await argumentService.getArgumentWeb(projectId);
    expect(web).toMatchObject({ totalGraphs: 4, approvedGraphs: 4, totalLinks: 1, totalNodes: 8, totalEdges: 4 });
    expect(web.links[0].note).toBe('Both papers address the same normalized claim');
  });

  it('completes once and then becomes read-only', async () => {
    const first = await phase.complete(projectId);
    expect(first.changed).toBe(true);
    expect(first.process).toMatchObject({ status: 'Completed' });
    expect(first.process.startedAt).toEqual(expect.any(String));
    expect(first.process.completedAt).toEqual(expect.any(String));
    expect((await phase.complete(projectId)).changed).toBe(false);

    await expect(phase.start(projectId)).rejects.toMatchObject({ statusCode: 409, code: 'SYNTHESIS_COMPLETED' });
    await expect(service.createTheme(projectId, actor, { name: 'Late' })).rejects.toMatchObject({ code: 'SYNTHESIS_COMPLETED' });
    await expect(service.upsertStrategy(projectId, { synthesisType: 'NarrativeThematic', description: 'x', targetResearchQuestionIds: [] }))
      .rejects.toMatchObject({ code: 'SYNTHESIS_COMPLETED' });
    expect(await service.listThemes(projectId)).toEqual([]);
  });
});

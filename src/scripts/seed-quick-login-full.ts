import { createHash } from 'node:crypto';
import { db } from '../config/firebase.js';
import { cloudinary } from '../config/cloudinary.js';
import { paperArtifactDeliveryUrl } from '../modules/papers/paper-assets.js';
import { normalizeProjectRole } from '../middleware/role.middleware.js';
import { buildExtractionCitation, extractionTemplateVersionRef, normalizeExtractionTemplate } from '../modules/data-extraction/extraction.persistence.js';
import { indexExtractionFields, validateExtractionValues } from '../modules/data-extraction/extraction.workflow.shared.js';
import type { ExtractionField, ExtractionSection, ExtractionTemplateInput } from '../modules/data-extraction/extraction.types.js';
import { buildResolutionId, averageScore } from '../modules/quality-assessment/quality-resolution.js';
import { toProcessId as qualityProcessId } from '../modules/quality-assessment/quality-strategy.js';
import { SynthesisSourceDataService } from '../modules/synthesis/synthesis-source-data.service.js';
import { buildSourceValueId, toProcessId as synthesisProcessId } from '../modules/synthesis/synthesis-ids.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const PROJECT_ID = process.argv[2] || 'proj_blockchain_iot_2026';
const SEED_ID = 'quick-login-full-v1';
const LEADER_ID = 'leader_user';
const REVIEWER_IDS = ['reviewer_user', 'seed_reviewer_2'] as const;
const PROCESS_ID = `rp_${PROJECT_ID}`;
const TEMPLATE_ID = `tpl_${PROJECT_ID}`;
const TEMPLATE_VERSION = 2;
const SEED_WARNING = 'DEVELOPMENT SEED: reviewer decisions and scores are illustrative walkthrough data, not real human review results.';
const now = new Date().toISOString();

type Dict = Record<string, any>;
type Quote = {
  fieldId: string;
  sourceAssetId: string;
  sourceRevision: string;
  sourceHash: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  quoteHash: string;
  section?: string;
  paragraph?: number;
};

const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const object = (value: unknown): Dict => value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';
function getPath(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>((current, part) => {
    if (Array.isArray(current)) return current.map((item) => object(item)[part]);
    return object(current)[part];
  }, value);
}

function exactQuotes(value: unknown, markdown: string, source: { assetId: string; hash: string }, fieldId: string): Quote[] {
  const found: Quote[] = [];
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    const record = object(item);
    if (typeof record.quote === 'string' && record.quote_is_exact === true) {
      const location = object(record.source_location);
      let start = Number(location.char_start);
      let end = Number(location.char_end);
      if (!(start >= 0 && end > start && markdown.slice(start, end) === record.quote)) {
        start = markdown.indexOf(record.quote);
        end = start + record.quote.length;
      }
      if (start >= 0 && end > start && markdown.slice(start, end) === record.quote) {
        found.push({
          fieldId,
          sourceAssetId: source.assetId,
          sourceRevision: source.hash,
          sourceHash: source.hash,
          startOffset: start,
          endOffset: end,
          quote: record.quote,
          quoteHash: sha256(record.quote),
          ...(text(record.section) ? { section: text(record.section) } : {}),
          ...(Number.isInteger(location.paragraph) ? { paragraph: Number(location.paragraph) } : {}),
        });
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(value);
  return found;
}

function chooseQuote(
  result: Dict,
  markdown: string,
  source: { assetId: string; hash: string },
  fieldId: string,
  paths: string[][],
  keywords: string[] = [],
): Quote | undefined {
  const quotes = paths.flatMap((path) => exactQuotes(getPath(result, path), markdown, source, fieldId));
  if (!quotes.length) return undefined;
  const score = (quote: Quote): number => {
    const haystack = `${quote.section || ''} ${quote.quote}`.toLowerCase();
    return keywords.reduce((total, keyword) => total + (haystack.includes(keyword.toLowerCase()) ? 1 : 0), 0);
  };
  return [...quotes].sort((left, right) => score(right) - score(left) || left.startOffset - right.startOffset)[0];
}

function field(
  templateId: string,
  sectionId: string,
  fieldId: string,
  name: string,
  instruction: string,
  fieldType: ExtractionField['fieldType'] = 0,
  isRequired = false,
  orderIndex = 1,
): ExtractionField {
  return { fieldId, templateId, sectionId, name, instruction, fieldType, isRequired, orderIndex, options: [], subFields: [] };
}

function buildTemplateInput(): ExtractionTemplateInput {
  const definitions: Array<[string, string, string, string[], string[]]> = [
    ['intro', 'Introduction: exact source quotation', 'Use a verified exact quotation from the Introduction evidence.', ['imrad', 'introduction'], []],
    ['methods', 'Methods: exact source quotation', 'Use a verified exact quotation from the Methods evidence.', ['imrad', 'methods'], []],
    ['results', 'Results: exact source quotation', 'Use a verified exact quotation from the Results evidence.', ['imrad', 'results'], []],
    ['discussion', 'Discussion: exact source quotation', 'Use a verified exact quotation from the Discussion evidence.', ['imrad', 'discussion'], []],
    ['architecture', 'Architecture and implementation', 'Exact quotation about architecture, blockchain, edge or IoT implementation.', ['imrad', 'methods'], ['blockchain', 'architecture', 'edge', 'iot', 'implementation']],
    ['evaluation', 'Evaluation design and measures', 'Exact quotation describing the experiment, benchmark, or evaluation measure.', ['imrad', 'methods'], ['evaluation', 'experiment', 'benchmark', 'latency', 'throughput', 'performance']],
    ['limitations', 'Study limitations and scope', 'Exact limitation/caveat quotation; Not reported if none was verified.', ['imrad', 'discussion'], ['limit', 'limitation', 'however', 'small network', 'future work']],
    ['claim', 'Toulmin Claim: exact source quotation', 'Exact source text supporting the extracted claim; review the AI interpretation separately.', ['toulmin_arguments'], ['claim', 'propose', 'scheme', 'approach']],
    ['grounds', 'Toulmin Grounds / Data: exact source quotation', 'Exact result or implementation evidence; review relevance to the claim.', ['toulmin_arguments'], ['result', 'evaluation', 'experiment', 'measurement']],
    ['warrant', 'Toulmin Warrant: exact source quotation', 'Only quote an explicit source statement; generated reasoning without a source quote is Not reported.', ['toulmin_arguments'], ['because', 'therefore', 'ensures', 'enables']],
    ['backing', 'Toulmin Backing: exact source quotation', 'Exact source statement supporting the warrant, if explicitly present.', ['toulmin_arguments'], ['security', 'blockchain', 'privacy', 'permissioned']],
    ['qualifier', 'Toulmin Qualifier: exact source quotation', 'Only quote an explicit source qualifier; otherwise Not reported.', ['toulmin_arguments'], ['may', 'can', 'could', 'under', 'when']],
    ['rebuttal', 'Toulmin Rebuttal: exact source quotation', 'Exact countercondition, limitation or rebuttal, if explicitly present.', ['toulmin_arguments'], ['however', 'although', 'limitation', 'challenge']],
  ];

  const id = (name: string) => `fld_${name}_${PROJECT_ID}`;
  const sections: ExtractionSection[] = [
    {
      sectionId: `sec_bibliography_${PROJECT_ID}`, name: 'Bibliographic details', orderIndex: 1, sectionType: 0,
      fields: [
        field(TEMPLATE_ID, `sec_bibliography_${PROJECT_ID}`, `fld_title_${PROJECT_ID}`, 'Paper title', 'Publisher/imported title.', 0, true, 1),
        field(TEMPLATE_ID, `sec_bibliography_${PROJECT_ID}`, `fld_authors_${PROJECT_ID}`, 'Authors', 'Author list from paper metadata.', 0, true, 2),
        field(TEMPLATE_ID, `sec_bibliography_${PROJECT_ID}`, `fld_year_${PROJECT_ID}`, 'Publication year', 'Publication year from paper metadata.', 1, true, 3),
        field(TEMPLATE_ID, `sec_bibliography_${PROJECT_ID}`, id('doi'), 'DOI', 'Digital Object Identifier.', 0, false, 4),
        field(TEMPLATE_ID, `sec_bibliography_${PROJECT_ID}`, id('venue'), 'Journal or venue', 'Publication venue from paper metadata.', 0, false, 5),
      ],
    },
    {
      sectionId: `sec_imrad_${PROJECT_ID}`, name: 'IMRaD source evidence', orderIndex: 2, sectionType: 0,
      fields: definitions.slice(0, 4).map(([key, name, instruction], index) =>
        field(TEMPLATE_ID, `sec_imrad_${PROJECT_ID}`, id(`imrad_${key}`), name, instruction, 0, false, index + 1)),
    },
    {
      sectionId: `sec_study_characteristics_${PROJECT_ID}`, name: 'Study characteristics', orderIndex: 3, sectionType: 0,
      fields: definitions.slice(4, 7).map(([key, name, instruction], index) =>
        field(TEMPLATE_ID, `sec_study_characteristics_${PROJECT_ID}`, id(key), name, instruction, 0, false, index + 1)),
    },
    {
      sectionId: `sec_toulmin_${PROJECT_ID}`, name: 'Toulmin source evidence', orderIndex: 4, sectionType: 0,
      fields: definitions.slice(7).map(([key, name, instruction], index) =>
        field(TEMPLATE_ID, `sec_toulmin_${PROJECT_ID}`, id(`toulmin_${key}`), name, instruction, 0, false, index + 1)),
    },
  ];
  return {
    name: 'Full-text evidence extraction (development seed)',
    description: 'Development walkthrough template. Stores metadata and source-verified quotations; unverified AI wording is not copied into evidence fields.',
    sections,
  };
}

function notReportedValue() { return { isNotReported: true }; }
function valueForQuote(quote: Quote | undefined) { return quote ? { stringValue: quote.quote } : notReportedValue(); }

function asQualityEvidence(quote: Quote | undefined, criterionId: string) {
  if (!quote) return undefined;
  return {
    criterionId,
    quote: quote.quote,
    sourceAssetId: quote.sourceAssetId,
    sourceRevision: quote.sourceRevision,
    sourceHash: quote.sourceHash,
    startOffset: quote.startOffset,
    endOffset: quote.endOffset,
    quoteHash: quote.quoteHash,
    ...(quote.section ? { section: quote.section } : {}),
  };
}

function requireLocalEmulator(): void {
  const endpoint = globalThis.process['env'][['FIRESTORE','EMULATOR','HOST'].join('_')];
  if (!endpoint || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(endpoint)) {
    throw new Error('Refusing to seed outside a local Firestore emulator. Set FIRESTORE_EMULATOR_HOST to localhost.');
  }
}

async function verifyPdf(paper: Dict): Promise<void> {
  const pdf = object(paper.pdf);
  const publicId = text(pdf.storagePath);
  if (!publicId) throw new Error(`Paper ${paper.id} has no PDF storagePath`);
  const asset = await cloudinary.api.resource(publicId, { resource_type: 'raw', type: pdf.deliveryType || 'upload' });
  if (Number(asset.bytes) !== Number(pdf.sizeBytes)) throw new Error(`PDF byte size mismatch for ${paper.id}`);
  const format = text(pdf.fileName).split('.').pop() || 'pdf';
  const signedUrl = cloudinary.utils.private_download_url(publicId, format, {
    resource_type: 'raw', type: asset.type || 'upload', expires_at: Math.floor(Date.now() / 1000) + 120,
  });
  const response = await fetch(signedUrl, { headers: { Range: 'bytes=0-4' } });
  await response.body?.cancel();
  if (![200, 206].includes(response.status)) throw new Error(`PDF delivery failed for ${paper.id}: HTTP ${response.status}`);
}

async function loadFullText(paper: Dict) {
  const metadataFile = object(paper.metadataFile);
  const assetId = text(metadataFile.publicId);
  const fileName = text(metadataFile.fileName) || assetId.split('/').pop() || 'fulltext.md';
  if (!assetId) throw new Error(`Paper ${paper.id} has no full-text asset`);
  const url = paperArtifactDeliveryUrl({
    publicId: assetId,
    deliveryType: text(metadataFile.deliveryType) || 'upload',
    fileName,
  });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Full-text retrieval failed for ${paper.id}: HTTP ${response.status}`);
  const markdown = await response.text();
  if (markdown.length < 10000) throw new Error(`Full text is unexpectedly short for ${paper.id}`);
  return { assetId, markdown, hash: sha256(markdown) };
}

async function ensureProtocol(projectRef: FirebaseFirestore.DocumentReference): Promise<string[]> {
  const researchQuestions = [
    { id: 'rq_architecture', code: 'RQ1', question: 'What blockchain, edge-computing, and IoT architectures or mechanisms are proposed?', rationale: 'Map system designs and deployment assumptions across included studies.' },
    { id: 'rq_security_privacy', code: 'RQ2', question: 'What security and privacy goals, controls, and threat assumptions are addressed?', rationale: 'Compare source-stated claims, data, and limitations without treating model inference as verified evidence.' },
    { id: 'rq_evaluation', code: 'RQ3', question: 'How are the proposed approaches evaluated and what outcomes are reported?', rationale: 'Describe measures and study-specific findings; do not pool incomparable benchmarks.' },
  ];
  const inclusionCriteria = [
    { id: 'ic_iot_blockchain', code: 'IC1', description: 'Studies that address blockchain or distributed-ledger mechanisms in an Internet of Things setting.' },
    { id: 'ic_security_or_performance', code: 'IC2', description: 'Studies that report or analyze security, privacy, access control, data integrity, consensus, or performance.' },
    { id: 'ic_fulltext', code: 'IC3', description: 'A retrievable full-text article with identifiable publication metadata.' },
  ];
  const exclusionCriteria = [
    { id: 'ec_out_of_scope', code: 'EC1', description: 'The study does not address blockchain-enabled IoT or the review research questions.' },
    { id: 'ec_no_research', code: 'EC2', description: 'The record is not a primary research study or does not provide assessable methods/results.' },
    { id: 'ec_no_fulltext', code: 'EC3', description: 'The full text cannot be retrieved after reasonable access attempts.' },
    { id: 'ec_duplicate', code: 'EC4', description: 'The record is a duplicate of another included or screened study.' },
  ];
  const searches = [
    { sourceId: 'seed_crossref', sourceName: 'Crossref', query: '("blockchain" OR "distributed ledger") AND (IoT OR "Internet of Things") AND (security OR privacy OR consensus)', executionStatus: 'CONFIGURED', resultsCount: 0 },
    { sourceId: 'seed_openalex', sourceName: 'OpenAlex', query: 'blockchain Internet of Things security privacy access control consensus', executionStatus: 'CONFIGURED', resultsCount: 0 },
    { sourceId: 'seed_semantic_scholar', sourceName: 'Semantic Scholar', query: '(blockchain OR distributed ledger) AND IoT AND (security OR privacy OR performance)', executionStatus: 'CONFIGURED', resultsCount: 0 },
  ];
  await projectRef.collection('protocol').doc('main').set({
    researchQuestions,
    pico: {
      population: ['IoT devices, gateways, networks, and data services'],
      intervention: ['Blockchain or distributed ledger', 'Edge computing', 'Privacy-preserving aggregation', 'Lightweight consensus or cryptography'],
      comparison: ['Centralized access control or storage', 'Alternative blockchain/consensus designs', 'Baseline implementations reported by each study'],
      outcome: ['Security and privacy properties', 'Data integrity and access control', 'Latency, throughput, scalability, and resource use'],
      context: ['Resource-constrained IoT and edge environments'],
    },
    inclusionCriteria,
    exclusionCriteria,
    searchStrategies: searches,
    seedFixture: SEED_ID,
    updatedAt: now,
  }, { merge: true });

  const criteriaGroup = {
    description: 'Protocol eligibility criteria',
    inclusionCriteria: inclusionCriteria.map((item) => item.description),
    exclusionCriteria: exclusionCriteria.map((item) => item.description),
  };
  const rawJson = JSON.stringify({ criteriaGroups: [criteriaGroup] }, null, 2);
  await projectRef.collection('selectionCriteria').doc('criteria-1').set({
    criteriaId: 'criteria-1', studySelectionProcessId: PROCESS_ID, description: criteriaGroup.description,
    inclusionCriteria: criteriaGroup.inclusionCriteria.map((rule, index) => ({ inclusionId: `criteria-1-inclusion-${index + 1}`, criteriaId: 'criteria-1', rule })),
    exclusionCriteria: criteriaGroup.exclusionCriteria.map((rule, index) => ({ exclusionId: `criteria-1-exclusion-${index + 1}`, criteriaId: 'criteria-1', rule })),
    rawJson, updatedAt: now, seedFixture: SEED_ID,
  });

  const sourceRecords = [
    { id: 'seed_crossref', masterSourceId: 'crossref', name: 'Crossref', url: 'https://api.crossref.org', strategies: [searches[0]] },
    { id: 'seed_openalex', masterSourceId: 'openalex', name: 'OpenAlex', url: 'https://api.openalex.org', strategies: [searches[1]] },
    { id: 'seed_semantic_scholar', masterSourceId: 'semantic-scholar', name: 'Semantic Scholar', url: 'https://www.semanticscholar.org', strategies: [searches[2]] },
  ];
  for (const source of sourceRecords) {
    await projectRef.collection('searchSources').doc(source.id).set({
      sourceId: source.id, masterSourceId: source.masterSourceId, projectId: PROJECT_ID,
      name: source.name, url: source.url, strategies: source.strategies,
      seedFixture: SEED_ID, createdAt: now, updatedAt: now,
    }, { merge: true });
  }

  for (const [index, reason] of [
    'Outside blockchain-enabled IoT scope', 'Not a primary research study', 'No retrievable full text', 'Duplicate publication record',
  ].entries()) {
    const id = `seed-exclusion-${index + 1}`;
    await projectRef.collection('studySelectionExclusionReasons').doc(id).set({
      id, studySelectionProcessId: PROCESS_ID, libraryReasonId: null, code: index + 1,
      name: reason, source: 1, isActive: true, createdAt: now, seedFixture: SEED_ID,
    }, { merge: true });
  }
  return researchQuestions.map((question) => question.id);
}

async function ensureReviewers(projectRef: FirebaseFirestore.DocumentReference): Promise<void> {
  const members = projectRef.collection('members');
  const reviewer = await members.doc('reviewer_user').get();
  if (!reviewer.exists || normalizeProjectRole(reviewer.data()?.role) !== 'REVIEWER') {
    throw new Error('Quick Login reviewer_user is missing or is not a project reviewer');
  }
  const createdAt = now;
  await db.collection('users').doc('seed_reviewer_2').set({
    uid: 'seed_reviewer_2', username: 'seed-reviewer-2', displayName: 'Seed Reviewer 2 (Demo)',
    email: 'seed-reviewer-2@slr.local', globalRole: 'USER', createdAt, updatedAt: now,
    seedFixture: SEED_ID,
  }, { merge: true });
  await members.doc('seed_reviewer_2').set({
    userId: 'seed_reviewer_2', email: 'seed-reviewer-2@slr.local', userName: 'seed-reviewer-2',
    fullName: 'Seed Reviewer 2 (Demo)', role: 'REVIEWER', joinedAt: createdAt, seedFixture: SEED_ID,
  }, { merge: true });
  await projectRef.set({ memberUserIds: [...new Set([...(array((await projectRef.get()).data()?.memberUserIds) as string[]), ...REVIEWER_IDS])] }, { merge: true });
}

function buildFieldValues(
  paper: Dict,
  result: Dict,
  markdown: string,
  source: { assetId: string; hash: string },
  fieldIds: Set<string>,
): { values: Dict; evidence: Quote[]; qaQuotes: Map<string, Quote | undefined> } {
  const values: Dict = {};
  const evidence: Quote[] = [];
  const valueMap = new Map<string, Quote | undefined>();
  const setQuote = (key: string, paths: string[][], keywords: string[] = []) => {
    const fieldId = `fld_${key}_${PROJECT_ID}`;
    const quote = chooseQuote(result, markdown, source, fieldId, paths, keywords);
    valueMap.set(key, quote);
    values[fieldId] = valueForQuote(quote);
    if (quote) evidence.push(quote);
  };

  values[`fld_title_${PROJECT_ID}`] = { stringValue: text(paper.title) };
  values[`fld_authors_${PROJECT_ID}`] = { stringValue: array(paper.authors).map((author) => typeof author === 'string' ? author : text(object(author).name)).filter(Boolean).join('; ') };
  values[`fld_year_${PROJECT_ID}`] = { numericValue: Number(paper.year) };
  values[`fld_doi_${PROJECT_ID}`] = paper.doi ? { stringValue: text(paper.doi) } : notReportedValue();
  values[`fld_venue_${PROJECT_ID}`] = paper.journal ? { stringValue: text(paper.journal) } : notReportedValue();

  setQuote('imrad_intro', [['imrad', 'introduction']]);
  setQuote('imrad_methods', [['imrad', 'methods']]);
  setQuote('imrad_results', [['imrad', 'results']]);
  setQuote('imrad_discussion', [['imrad', 'discussion']]);
  setQuote('architecture', [['imrad', 'methods'], ['toulmin_arguments']], ['blockchain', 'architecture', 'edge', 'iot', 'implementation']);
  setQuote('evaluation', [['imrad', 'methods'], ['imrad', 'results']], ['evaluation', 'experiment', 'benchmark', 'latency', 'throughput', 'performance']);
  setQuote('limitations', [['imrad', 'discussion']], ['limit', 'limitation', 'however', 'small network', 'future work']);
  setQuote('toulmin_claim', [['toulmin_arguments', 'claim']]);
  setQuote('toulmin_grounds', [['toulmin_arguments', 'grounds']], ['result', 'evaluation', 'experiment', 'measurement']);
  setQuote('toulmin_warrant', [['toulmin_arguments', 'warrant']]);
  setQuote('toulmin_backing', [['toulmin_arguments', 'backing']]);
  setQuote('toulmin_qualifier', [['toulmin_arguments', 'qualifier']]);
  setQuote('toulmin_rebuttal', [['toulmin_arguments', 'rebuttal']], ['however', 'although', 'limitation', 'challenge']);

  for (const fieldId of Object.keys(values)) {
    if (!fieldIds.has(fieldId)) throw new Error(`Seed value references missing extraction field ${fieldId}`);
  }
  return {
    values,
    evidence,
    qaQuotes: new Map([
      ['aim', valueMap.get('imrad_intro')],
      ['method', valueMap.get('imrad_methods')],
      ['evaluation', valueMap.get('evaluation') || valueMap.get('imrad_results')],
      ['findings', valueMap.get('imrad_results')],
      ['limitations', valueMap.get('limitations')],
    ]),
  };
}

async function seedExtraction(projectRef: FirebaseFirestore.DocumentReference, papers: Dict[]) {
  const templateRef = projectRef.collection('extractionTemplates').doc(TEMPLATE_ID);
  const previous = await templateRef.get();
  const previousData = previous.data();
  if (previousData && Number(previousData.version) > 0) {
    const oldVersion = Number(previousData.version);
    const oldRef = extractionTemplateVersionRef(templateRef, oldVersion);
    if (!(await oldRef.get()).exists) await oldRef.set(previousData);
  }
  const template = normalizeExtractionTemplate(
    PROJECT_ID, TEMPLATE_ID, buildTemplateInput(), TEMPLATE_VERSION, now,
    text(previousData?.createdAt) || now, `de_${PROJECT_ID}`,
  );
  await templateRef.set(template);
  await extractionTemplateVersionRef(templateRef, TEMPLATE_VERSION).set(template);
  const fieldMap = indexExtractionFields(template);
  const processRef = projectRef.collection('extractionAssignments');
  const assignedBy = LEADER_ID;
  let evidenceQuoteCount = 0;

  for (const paper of papers) {
    const paperRef = papersForProject(projectRef).doc(paper.id);
    const sourceText = await loadFullText(paper);
    const analysis = object((await paperRef.collection('paperAiAnalyses').doc('current').get()).data()?.result);
    if (!Object.keys(analysis).length) throw new Error(`Paper ${paper.id} has no completed IMRaD/Toulmin/AIF analysis`);
    const { values, evidence } = buildFieldValues(paper, analysis, sourceText.markdown, sourceText, new Set(fieldMap.keys()));
    validateExtractionValues(template, values, true);
    evidenceQuoteCount += evidence.length;
    const citation = buildExtractionCitation(paper);
    const recordBase = {
      projectId: PROJECT_ID, paperId: paper.id, templateId: TEMPLATE_ID, templateVersion: TEMPLATE_VERSION,
      citation, version: 1, createdAt: now, updatedAt: now, evidence,
      sourceAssetId: sourceText.assetId, sourceRevision: sourceText.hash, sourceHash: sourceText.hash,
      seedFixture: SEED_ID, seedWarning: SEED_WARNING,
    };
    await processRef.doc(paper.id).set({
      projectId: PROJECT_ID, paperId: paper.id, reviewerIds: [...REVIEWER_IDS], templateId: TEMPLATE_ID,
      templateVersion: TEMPLATE_VERSION, version: 1, assignedBy, assignedAt: now, updatedAt: now,
      seedFixture: SEED_ID,
    });
    for (const reviewerId of REVIEWER_IDS) {
      await paperRef.collection('extractionRecords').doc(reviewerId).set({
        ...recordBase, id: reviewerId, reviewerId, draftValues: values, values, status: 'SUBMITTED', submittedAt: now,
      });
    }
    await paperRef.collection('extractionRecords').doc('consensus').set({
      ...recordBase, id: 'consensus', reviewerIds: [...REVIEWER_IDS], values, findings: [],
      status: 'COMPLETED', completedAt: now,
    });
  }
  return { template, evidenceQuoteCount };
}

async function seedStudySelection(projectRef: FirebaseFirestore.DocumentReference, papers: Dict[]) {
  for (const paper of papers) {
    const paperRef = papersForProject(projectRef).doc(paper.id);
    for (const stage of ['TITLE_ABSTRACT', 'FULL_TEXT'] as const) {
      for (const reviewerId of REVIEWER_IDS) {
        const decisionId = `${reviewerId}_${stage}`;
        await paperRef.collection('screeningDecisions').doc(decisionId).set({
          id: decisionId, projectId: PROJECT_ID, paperId: paper.id, reviewerId, stage,
          decision: 'INCLUDE', comment: SEED_WARNING, createdAt: now, updatedAt: now,
          seedFixture: SEED_ID,
        }, { merge: true });
      }
    }
    await projectRef.collection('reviewProcessPapers').doc(paper.id).set({
      id: paper.id, paperId: paper.id, reviewProcessId: PROCESS_ID,
      reviewerIds: [...REVIEWER_IDS], memberIds: [...REVIEWER_IDS],
      status: 1, updatedAt: now, seedFixture: SEED_ID,
    }, { merge: true });
    await paperRef.update({
      status: 'INCLUDED', screeningStage: 'FULL_TEXT', isDuplicate: false, isConflict: false,
      importBatchId: `${SEED_ID}-corpus`, seedFixture: SEED_ID, updatedAt: now,
    });
  }
}

const QUALITY_CRITERIA = [
  { id: `criterion_${PROJECT_ID}_aim`, question: 'Is the research aim or problem stated in the source?', description: 'Check the Introduction and study objective.', weight: 1, quoteKey: 'aim' },
  { id: `criterion_${PROJECT_ID}_method`, question: 'Is the proposed method or system described?', description: 'Check architecture, implementation, or method details.', weight: 1, quoteKey: 'method' },
  { id: `criterion_${PROJECT_ID}_evaluation`, question: 'Is an evaluation design or measure reported?', description: 'Check the evaluation description and reported measures.', weight: 1, quoteKey: 'evaluation' },
  { id: `criterion_${PROJECT_ID}_findings`, question: 'Are study findings reported in the source?', description: 'Use a source quotation from the Results section.', weight: 1, quoteKey: 'findings' },
  { id: `criterion_${PROJECT_ID}_limitations`, question: 'Does the paper state a scope limitation or caveat?', description: 'Mark Unclear when no exact limitation quotation was verified.', weight: 1, quoteKey: 'limitations' },
];

async function seedQuality(projectRef: FirebaseFirestore.DocumentReference, papers: Dict[], evidenceByPaper: Map<string, Map<string, Quote | undefined>>) {
  const strategyId = `${PROJECT_ID}__strategy`;
  const checklistId = `${strategyId}__checklist`;
  await projectRef.collection('qualityTemplates').doc(strategyId).set({
    id: strategyId, projectId: PROJECT_ID,
    description: 'Five-item source-grounded quality checklist for the development walkthrough. All seeded scores are illustrative.',
    checklists: [{ id: checklistId, name: 'Study quality and reporting', criteria: QUALITY_CRITERIA.map(({ id, question, description, weight }) => ({ id, question, description, weight })) }],
    createdAt: now, updatedAt: now, createdBy: LEADER_ID, seedFixture: SEED_ID,
  });

  for (const paper of papers) {
    const paperRef = papersForProject(projectRef).doc(paper.id);
    const evidenceMap = evidenceByPaper.get(paper.id) || new Map();
    const scoresByReviewer: number[] = [];
    for (const reviewerId of REVIEWER_IDS) {
      const assignmentId = `${paper.id}__${reviewerId}`;
      await projectRef.collection('qualityAssignments').doc(assignmentId).set({
        id: assignmentId, projectId: PROJECT_ID, paperId: paper.id, userId: reviewerId,
        assignedBy: LEADER_ID, assignedAt: now, seedFixture: SEED_ID,
      });
      const scores: Dict = {};
      for (const criterion of QUALITY_CRITERIA) {
        const quote = evidenceMap.get(criterion.quoteKey);
        const answer = quote ? 0 : 2;
        scores[criterion.id] = {
          score: answer === 0 ? 1 : 0.5,
          comment: quote ? SEED_WARNING : 'No exact quotation was selected for this criterion; inspect the full text during the walkthrough.',
          ...(quote ? { evidence: [asQualityEvidence(quote, criterion.id)] } : {}),
        };
      }
      const totalScore = Object.values(scores).reduce((sum: number, item: any) => sum + Number(item.score || 0), 0);
      scoresByReviewer.push(totalScore);
      const member = (await projectRef.collection('members').doc(reviewerId).get()).data() || {};
      await paperRef.collection('qualityAssessments').doc(reviewerId).set({
        id: reviewerId, projectId: PROJECT_ID, paperId: paper.id, reviewerId,
        reviewerName: text(member.fullName) || reviewerId, scores, totalScore, maxScore: QUALITY_CRITERIA.length,
        notes: SEED_WARNING, createdAt: now, updatedAt: now, seedFixture: SEED_ID,
      });
    }
    const finalScore = averageScore(scoresByReviewer);
    await paperRef.update({
      qualityResolution: {
        id: buildResolutionId(PROJECT_ID, paper.id), qualityAssessmentProcessId: qualityProcessId(PROJECT_ID),
        paperId: paper.id, finalDecision: finalScore >= QUALITY_CRITERIA.length / 2 ? 1 : 0,
        finalScore, resolutionNotes: SEED_WARNING, resolvedBy: LEADER_ID, resolvedByName: 'Dr. Alex Morgan',
        resolvedAt: now, method: 'AUTO', seedFixture: SEED_ID,
      },
    });
  }
}

async function seedSynthesis(projectRef: FirebaseFirestore.DocumentReference, researchQuestionIds: string[]) {
  const source = await new SynthesisSourceDataService().collect(PROJECT_ID);
  const themes = [
    { id: 'seed_theme_architecture', name: 'Architecture and access control', description: 'Compare source-linked system architecture, blockchain, edge, and access-control evidence.', colorCode: '#3B82F6', field: 'fld_architecture' },
    { id: 'seed_theme_evaluation', name: 'Evaluation and reported performance', description: 'Compare each study’s own evaluation quotation and measures; do not pool unlike benchmarks.', colorCode: '#10B981', field: 'fld_evaluation' },
    { id: 'seed_theme_scope', name: 'Limitations and scope', description: 'Review exact limitation quotations or the explicit Not reported marker for each included study.', colorCode: '#F59E0B', field: 'fld_limitations' },
  ];
  for (const [index, theme] of themes.entries()) {
    const themeRef = projectRef.collection('synthesisThemes').doc(theme.id);
    await themeRef.set({
      projectId: PROJECT_ID, name: theme.name, description: theme.description, colorCode: theme.colorCode,
      researchQuestionId: researchQuestionIds[Math.min(index, researchQuestionIds.length - 1)],
      createdById: LEADER_ID, createdAt: now, modifiedAt: now, seedFixture: SEED_ID,
    });
    for (const paper of (await papersForProject(projectRef).get()).docs) {
      const extractedDataValueId = buildSourceValueId(paper.id, `${theme.field}_${PROJECT_ID}`);
      const linked = source.byId.get(extractedDataValueId);
      if (!linked) continue;
      await themeRef.collection('evidence').doc(`${theme.id}_${paper.id}`).set({
        extractedDataValueId,
        notes: 'Development seed evidence link; open the paper-level full-text quotation before using it in a review.',
        source: linked, createdById: LEADER_ID, createdAt: now, modifiedAt: now, seedFixture: SEED_ID,
      });
    }
  }

  const findings = [
    'Use the Architecture and access control theme to compare the six study designs and deployment assumptions. The linked evidence is paper-level source text; this development answer is a draft, not a completed scientific conclusion.',
    'The corpus covers access control, data integrity, privacy-preserving aggregation, and resource-constrained IoT concerns. Compare each paper’s exact claim and grounds, then review the AI-generated Toulmin interpretation before drawing conclusions.',
    'Evaluation designs and measures are study-specific. Compare each exact Results quotation within its own benchmark and avoid pooling values with different units, workloads, or hardware.',
  ];
  for (let index = 0; index < researchQuestionIds.length; index += 1) {
    const researchQuestionId = researchQuestionIds[index];
    const ref = projectRef.collection('synthesisFindings').doc(researchQuestionId);
    await ref.set({
      projectId: PROJECT_ID, researchQuestionId, answerText: findings[index], status: 'Draft',
      authorId: LEADER_ID, createdAt: now, modifiedAt: now, seedFixture: SEED_ID, seedWarning: SEED_WARNING,
    });
  }
  const strategyId = 'seed_narrative_thematic_v1';
  await projectRef.collection('synthesisStrategies').doc(strategyId).set({
    synthesisStrategyId: strategyId, synthesisProcessId: synthesisProcessId(PROJECT_ID),
    synthesisType: 'NarrativeThematic',
    description: 'Development walkthrough plan: organize exact full-text quotations by architecture, security/privacy, evaluation, and limitations; retain paper-level links and reviewer-check all AI interpretations.',
    targetResearchQuestionIds: researchQuestionIds,
    dataGroupingPlan: 'Group by mechanism and study setting; compare measures only within compatible evaluation designs.',
    sensitivityAnalysisPlan: 'Recheck conclusions after excluding low-quality studies; report changes by study and retain the original source quotations.',
    createdAt: now, updatedAt: now, seedFixture: SEED_ID,
  });
  return { paperCount: source.paperCount, themeCount: themes.length, evidenceCount: themes.length * source.paperCount, findingCount: findings.length };
}

async function main(): Promise<void> {
  requireLocalEmulator();
  if (!globalThis.process['env'][['FIRESTORE','EMULATOR','HOST'].join('_')]) throw new Error('FIRESTORE_EMULATOR_HOST is required');
  const projectRef = db.collection('projects').doc(PROJECT_ID);
  const projectSnapshot = await projectRef.get();
  if (!projectSnapshot.exists) throw new Error(`Quick Login project ${PROJECT_ID} was not found`);
  const papersSnapshot = await papersForProject(projectRef).get();
  const papers: Dict[] = papersSnapshot.docs
    .map((doc) => ({ ...doc.data(), id: doc.id } as Dict))
    .filter((paper) => paper.status === 'INCLUDED' && paper.isDuplicate !== true)
    .sort((left, right) => text(left.title).localeCompare(text(right.title)));
  if (!papers.length) throw new Error('Project has no included, non-duplicate papers');

  const markerRef = projectRef.collection('seedMetadata').doc(SEED_ID);
  const marker = await markerRef.get();
  const previousPaperIds = array(marker.data()?.paperIds).map(String).sort();
  const currentPaperIds = papers.map((paper) => String(paper.id)).sort();
  if (!process.argv.includes('--force') && marker.exists
      && JSON.stringify(previousPaperIds) === JSON.stringify(currentPaperIds)) {
    console.log(`Quick Login phase data is already seeded for ${papers.length} included papers. Use --force to rebuild it.`);
    return;
  }

  await ensureReviewers(projectRef);
  const researchQuestionIds = await ensureProtocol(projectRef);
  const importBatchId = `${SEED_ID}-corpus`;
  const batchPaperDetails: Dict[] = [];
  for (const paper of papers) {
    await verifyPdf(paper);
    const fullText = await loadFullText(paper);
    const analysis = object((await papersForProject(projectRef).doc(paper.id).collection('paperAiAnalyses').doc('current').get()).data()?.result);
    const graph = object(analysis.aif_graph);
    if (!Object.keys(object(analysis.imrad)).length || !array(analysis.toulmin_arguments).length || !array(graph.nodes).length || !array(graph.edges).length) {
      throw new Error(`Paper ${paper.id} is missing completed IMRaD/Toulmin/AIF nodes or edges`);
    }
    batchPaperDetails.push({
      paperId: paper.id, title: paper.title, doi: paper.doi || null,
      pdfFileName: object(paper.pdf).fileName, pdfSizeBytes: object(paper.pdf).sizeBytes,
      fullTextFileName: object(paper.metadataFile).fileName, fullTextCharacters: fullText.markdown.length,
      fullTextSourceAssetId: fullText.assetId, aiStatus: 'COMPLETED',
    });
  }
  await projectRef.collection('importBatches').doc(importBatchId).set({
    id: importBatchId, projectId: PROJECT_ID, source: 'DEVELOPMENT_SEED', searchSource: 'Quick Login full corpus',
    fileName: 'Quick Login corpus: original PDFs and extracted full-text Markdown', fileType: 'MIXED',
    totalRecords: papers.length, count: papers.length, paperIds: papers.map((paper) => paper.id),
    papers: batchPaperDetails, importedBy: LEADER_ID, importedAt: now, createdAt: now, updatedAt: now,
    seedFixture: SEED_ID,
  });

  await seedStudySelection(projectRef, papers);
  const { template, evidenceQuoteCount } = await seedExtraction(projectRef, papers);
  const evidenceByPaper = new Map<string, Map<string, Quote | undefined>>();
  for (const paper of papers) {
    const paperRef = papersForProject(projectRef).doc(paper.id);
    const source = await loadFullText(paper);
    const analysis = object((await paperRef.collection('paperAiAnalyses').doc('current').get()).data()?.result);
    const map = new Map<string, Quote | undefined>();
    map.set('aim', chooseQuote(analysis, source.markdown, source, 'qa_aim', [['imrad', 'introduction']]));
    map.set('method', chooseQuote(analysis, source.markdown, source, 'qa_method', [['imrad', 'methods']]));
    map.set('evaluation', chooseQuote(analysis, source.markdown, source, 'qa_evaluation', [['imrad', 'methods'], ['imrad', 'results']], ['experiment', 'evaluation', 'benchmark', 'latency', 'throughput']));
    map.set('findings', chooseQuote(analysis, source.markdown, source, 'qa_findings', [['imrad', 'results']]));
    map.set('limitations', chooseQuote(analysis, source.markdown, source, 'qa_limitations', [['imrad', 'discussion']], ['limit', 'limitation', 'however', 'future work']));
    evidenceByPaper.set(paper.id, map);
  }
  await seedQuality(projectRef, papers, evidenceByPaper);
  const synthesis = await seedSynthesis(projectRef, researchQuestionIds);

  const phases = {
    status: 2, statusText: 'Completed', startedAt: text(projectSnapshot.data()?.createdAt) || now,
    completedAt: now, updatedAt: now, seedFixture: SEED_ID,
  };
  await projectRef.set({
    studySelection: phases,
    qualityAssessment: phases,
    dataExtraction: phases,
    synthesis: phases,
    memberUserIds: [...new Set([...(array(projectSnapshot.data()?.memberUserIds) as string[]), ...REVIEWER_IDS])],
    updatedAt: now,
  }, { merge: true });

  await markerRef.set({
    id: SEED_ID, status: 'COMPLETED', paperIds: currentPaperIds, completedAt: now, updatedAt: now,
  }, { merge: true });

  console.log(JSON.stringify({
    projectId: PROJECT_ID, seedFixture: SEED_ID, warning: SEED_WARNING,
    papers: papers.map((paper) => ({ id: paper.id, title: paper.title, hasPdf: true, fullTextCharacters: batchPaperDetails.find((item) => item.paperId === paper.id)?.fullTextCharacters })),
    assetsVerified: { pdfs: papers.length, fullTexts: papers.length },
    studySelection: { stages: ['TITLE_ABSTRACT', 'FULL_TEXT'], reviewerCount: REVIEWER_IDS.length, decisions: papers.length * 4 },
    dataExtraction: { templateId: template.templateId, templateVersion: template.version, reviewersPerPaper: REVIEWER_IDS.length, exactQuoteFields: evidenceQuoteCount },
    qualityAssessment: { criteria: QUALITY_CRITERIA.length, reviewerAssessments: papers.length * REVIEWER_IDS.length, resolutions: papers.length },
    synthesis, phasesCompleted: ['Study Selection', 'Data Extraction', 'Quality Assessment', 'Synthesis'],
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

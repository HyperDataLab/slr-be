import { db, auth } from '../config/firebase.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';

import { papersForProject } from '../modules/papers/paper-collection.js';
const logger = createLogger('SEED');

export async function seedDatabase() {
  logger.info('🌱 Starting database seeding with comprehensive mock data for UI testing...');

  if (!env.SEED_ADMIN_PASSWORD || !env.SEED_REVIEWER_PASSWORD) {
    throw new Error('SEED_ADMIN_PASSWORD and SEED_REVIEWER_PASSWORD must be set before seeding');
  }

  const now = new Date().toISOString();
  const pastDays = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const pastHours = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  // =========================================================================
  // 1. SEED USERS & FIREBASE AUTH
  // =========================================================================
  logger.info('👤 Seeding Users & Auth Accounts...');

  const usersList = [
    {
      uid: 'admin_user',
      email: 'admin@slr.local',
      displayName: 'Admin Reviewer',
      username: 'admin',
      globalRole: 'ADMIN' as const,
      password: env.SEED_ADMIN_PASSWORD,
    },
    {
      uid: 'leader_user',
      email: 'leader@slr.local',
      displayName: 'Dr. Alex Morgan (Project Leader)',
      username: 'leader',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_user',
      email: 'reviewer@slr.local',
      displayName: 'Jane Doe (Senior Reviewer)',
      username: 'janedoe',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_test_1',
      email: 'reviewer1@slr.local',
      displayName: 'Test Reviewer 1',
      username: 'reviewer1',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_test_2',
      email: 'reviewer2@slr.local',
      displayName: 'Test Reviewer 2',
      username: 'reviewer2',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_test_3',
      email: 'reviewer3@slr.local',
      displayName: 'Test Reviewer 3',
      username: 'reviewer3',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_test_4',
      email: 'reviewer4@slr.local',
      displayName: 'Test Reviewer 4',
      username: 'reviewer4',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'reviewer_test_5',
      email: 'reviewer5@slr.local',
      displayName: 'Test Reviewer 5',
      username: 'reviewer5',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
    {
      uid: 'student_user',
      email: 'student@slr.local',
      displayName: 'John Smith (Student Researcher)',
      username: 'johnsmith',
      globalRole: 'USER' as const,
      password: env.SEED_REVIEWER_PASSWORD,
    },
  ];

  for (const u of usersList) {
    const userDoc = {
      uid: u.uid,
      email: u.email,
      displayName: u.displayName,
      username: u.username,
      globalRole: u.globalRole,
      createdAt: pastDays(30),
      updatedAt: now,
    };
    await db.collection('users').doc(u.uid).set(userDoc, { merge: true });

    // Seed in Firebase Auth Emulator / Cloud
    try {
      await auth.createUser({
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        password: u.password,
      });
    } catch {
      // User might already exist in auth emulator, safely ignore
    }
  }

  // =========================================================================
  // 2. MASTER SEARCH SOURCES (Admin Portal)
  // =========================================================================
  logger.info('🌐 Seeding Master Search Sources...');

  const masterSources = [
    { id: 'source_ieee', sourceName: 'IEEE Xplore', baseUrl: 'https://ieeexplore.ieee.org', isActive: true, logoUrl: 'https://cdn.simpleicons.org/ieee/006699', usageCount: 42 },
    { id: 'source_acm', sourceName: 'ACM Digital Library', baseUrl: 'https://dl.acm.org', isActive: true, logoUrl: 'https://cdn.simpleicons.org/acm/0085CA', usageCount: 38 },
    { id: 'source_scopus', sourceName: 'Scopus', baseUrl: 'https://www.scopus.com', isActive: true, logoUrl: 'https://cdn.simpleicons.org/elsevier/FF6C00', usageCount: 56 },
    { id: 'source_sciencedirect', sourceName: 'ScienceDirect', baseUrl: 'https://www.sciencedirect.com', isActive: true, logoUrl: 'https://cdn.simpleicons.org/elsevier/FF6C00', usageCount: 29 },
    { id: 'source_wos', sourceName: 'Web of Science', baseUrl: 'https://www.webofscience.com', isActive: true, logoUrl: '', usageCount: 24 },
    { id: 'source_pubmed', sourceName: 'PubMed', baseUrl: 'https://pubmed.ncbi.nlm.nih.gov', isActive: true, logoUrl: '', usageCount: 15 },
    { id: 'source_springer', sourceName: 'SpringerLink', baseUrl: 'https://link.springer.com', isActive: true, logoUrl: '', usageCount: 22 },
    { id: 'source_crossref', sourceName: 'Crossref', baseUrl: 'https://api.crossref.org', isActive: true, logoUrl: '', usageCount: 35 },
    { id: 'source_semanticscholar', sourceName: 'Semantic Scholar', baseUrl: 'https://api.semanticscholar.org', isActive: true, logoUrl: '', usageCount: 48 },
    { id: 'source_openalex', sourceName: 'OpenAlex', baseUrl: 'https://api.openalex.org', isActive: true, logoUrl: '', usageCount: 31 },
    { id: 'source_arxiv', sourceName: 'arXiv', baseUrl: 'https://arxiv.org', isActive: true, logoUrl: 'https://cdn.simpleicons.org/arxiv/B31B1B', usageCount: 65 },
    { id: 'source_google_scholar', sourceName: 'Google Scholar', baseUrl: 'https://scholar.google.com', isActive: true, logoUrl: 'https://cdn.simpleicons.org/googlescholar/4285F4', usageCount: 50 },
  ];

  for (const src of masterSources) {
    await db.collection('masterSearchSources').doc(src.id).set({
      ...src,
      createdAt: pastDays(60),
      updatedAt: now,
    });
  }

  // =========================================================================
  // 3. EXCLUSION REASON LIBRARY (Admin Portal & Study Selection)
  // =========================================================================
  logger.info('📚 Seeding Exclusion Reasons Library...');

  const exclusionReasons = [
    { id: 'ex_1', code: 1, name: 'Not relevant to primary research questions', isActive: true },
    { id: 'ex_2', code: 2, name: 'Non-English language publication', isActive: true },
    { id: 'ex_3', code: 3, name: 'Duplicate publication / Superseded by extended version', isActive: true },
    { id: 'ex_4', code: 4, name: 'Short paper, extended abstract, poster or editorial (< 4 pages)', isActive: true },
    { id: 'ex_5', code: 5, name: 'Full text unavailable or behind restricted paywall', isActive: true },
    { id: 'ex_6', code: 6, name: 'Publication date outside target window (not 2021-2026)', isActive: true },
    { id: 'ex_7', code: 7, name: 'Lack of empirical evaluation or benchmark validation', isActive: true },
    { id: 'ex_8', code: 8, name: 'Secondary gray literature / Non-peer-reviewed blog post', isActive: true },
  ];

  for (const ex of exclusionReasons) {
    await db.collection('exclusionReasonLibraries').doc(ex.id).set({
      ...ex,
      createdAt: pastDays(60),
    });
  }

  // =========================================================================
  // 4. SYSTEM CHECKLIST TEMPLATES (PRISMA 2020 & Kitchenham Guidelines)
  // =========================================================================
  logger.info('📋 Seeding Checklist Templates...');

  const prismaChecklistId = 'tpl_sys_prisma_2020';
  await db.collection('checklistTemplates').doc(prismaChecklistId).set({
    id: prismaChecklistId,
    name: 'PRISMA 2020 Statement Checklist',
    description: 'Preferred Reporting Items for Systematic Reviews and Meta-Analyses (PRISMA 2020 standard with 27 checklist items).',
    type: 0,
    isSystem: true,
    version: '2020.1',
    createdAt: pastDays(90),
    updatedAt: now,
    sections: [
      {
        id: `${prismaChecklistId}_sec_title`,
        templateId: prismaChecklistId,
        name: 'Title & Abstract',
        description: 'Identification of the study and structured summary',
        order: 1,
        sectionNumber: '1',
        items: [
          {
            id: `${prismaChecklistId}_item_1`,
            templateId: prismaChecklistId,
            sectionId: `${prismaChecklistId}_sec_title`,
            itemNumber: '1',
            section: 'Title',
            topic: 'Title',
            description: 'Identify the report as a systematic review.',
            order: 1,
            isRequired: true,
            hasLocationField: true,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
          {
            id: `${prismaChecklistId}_item_2`,
            templateId: prismaChecklistId,
            sectionId: `${prismaChecklistId}_sec_title`,
            itemNumber: '2',
            section: 'Abstract',
            topic: 'Structured summary',
            description: 'Provide an abstract including background, objectives, eligibility criteria, sources, risk of bias, synthesis results, and conclusions.',
            order: 2,
            isRequired: true,
            hasLocationField: true,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
        ],
      },
      {
        id: `${prismaChecklistId}_sec_methods`,
        templateId: prismaChecklistId,
        name: 'Methods',
        description: 'Methodology and study selection protocol',
        order: 2,
        sectionNumber: '2',
        items: [
          {
            id: `${prismaChecklistId}_item_5`,
            templateId: prismaChecklistId,
            sectionId: `${prismaChecklistId}_sec_methods`,
            itemNumber: '5',
            section: 'Methods',
            topic: 'Eligibility criteria',
            description: 'Specify the inclusion and exclusion criteria for the review and how studies were grouped for syntheses.',
            order: 1,
            isRequired: true,
            hasLocationField: true,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
          {
            id: `${prismaChecklistId}_item_6`,
            templateId: prismaChecklistId,
            sectionId: `${prismaChecklistId}_sec_methods`,
            itemNumber: '6',
            section: 'Methods',
            topic: 'Information sources',
            description: 'Specify all databases, registers, websites, and dates consulted.',
            order: 2,
            isRequired: true,
            hasLocationField: true,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
          {
            id: `${prismaChecklistId}_item_8`,
            templateId: prismaChecklistId,
            sectionId: `${prismaChecklistId}_sec_methods`,
            itemNumber: '8',
            section: 'Methods',
            topic: 'Selection process',
            description: 'State the methods used to decide which studies were eligible, including how many reviewers screened each record.',
            order: 3,
            isRequired: true,
            hasLocationField: true,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
        ],
      },
    ],
    items: [],
  });

  const kitchenhamChecklistId = 'tpl_sys_kitchenham_2007';
  await db.collection('checklistTemplates').doc(kitchenhamChecklistId).set({
    id: kitchenhamChecklistId,
    name: 'Kitchenham 2007 Guidelines for SLR in SE',
    description: 'Evidence-based Software Engineering (EBSE) guidelines checklist for software engineering systematic reviews.',
    type: 1,
    isSystem: true,
    version: '1.0',
    createdAt: pastDays(90),
    updatedAt: now,
    sections: [
      {
        id: `${kitchenhamChecklistId}_sec_protocol`,
        templateId: kitchenhamChecklistId,
        name: 'Review Protocol',
        description: 'Protocol definition and validation',
        order: 1,
        sectionNumber: '1',
        items: [
          {
            id: `${kitchenhamChecklistId}_item_1`,
            templateId: kitchenhamChecklistId,
            sectionId: `${kitchenhamChecklistId}_sec_protocol`,
            itemNumber: 'Q1',
            section: 'Protocol',
            topic: 'Research Questions',
            description: 'Are research questions clearly defined and meaningful for software engineering practitioners/researchers?',
            order: 1,
            isRequired: true,
            hasLocationField: false,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
          {
            id: `${kitchenhamChecklistId}_item_2`,
            templateId: kitchenhamChecklistId,
            sectionId: `${kitchenhamChecklistId}_sec_protocol`,
            itemNumber: 'Q2',
            section: 'Protocol',
            topic: 'Search Strategy',
            description: 'Is the search string construct documented and tested against a known set of primary studies?',
            order: 2,
            isRequired: true,
            hasLocationField: false,
            isSectionHeaderOnly: false,
            hasChildren: false,
            canRespond: true,
            children: [],
          },
        ],
      },
    ],
    items: [],
  });

  // =========================================================================
  // 5. SEED PROJECTS
  // =========================================================================

  // -------------------------------------------------------------------------
  // Project 1: Systematic Literature Review on AI-assisted Software Engineering
  // -------------------------------------------------------------------------
  const p1Id = 'proj_ai_se_2026';
  logger.info(`🚀 Seeding Main Project: ${p1Id}...`);

  const p1Ref = db.collection('projects').doc(p1Id);
  await p1Ref.set({
    id: p1Id,
    code: 'AISE26',
    name: 'Systematic Literature Review on AI-assisted Software Engineering',
    title: 'Systematic Literature Review on AI-assisted Software Engineering',
    description: 'A comprehensive review examining the adoption, efficacy, correctness, security vulnerabilities, and developer productivity impacts of Large Language Models in software development.',
    domain: 'Computer Science / Software Engineering',
    status: 'COMPLETED',
    statusText: 'Completed',
    ownerId: 'leader_user',
    memberUserIds: ['leader_user', 'admin_user', 'reviewer_user', 'reviewer_test_1', 'reviewer_test_2'],
    startDate: pastDays(45),
    endDate: pastDays(-60),
    createdAt: pastDays(45),
    updatedAt: now,
    identification: { status: 2, statusText: 'Completed', startedAt: pastDays(35), completedAt: pastDays(25) },
    studySelection: { status: 2, statusText: 'Completed', startedAt: pastDays(24), completedAt: pastDays(15) },
    qualityAssessment: { status: 2, statusText: 'Completed', startedAt: pastDays(14), completedAt: pastDays(8) },
    dataExtraction: { status: 2, statusText: 'Completed', startedAt: pastDays(7), completedAt: pastDays(3) },
    synthesis: { status: 2, statusText: 'Completed', startedAt: pastDays(3), completedAt: pastDays(1) },
    reviewProcess: {
      id: `rp_${p1Id}`,
      projectId: p1Id,
      name: 'AI-assisted Software Engineering Review Process',
      notes: 'Focus on empirical benchmarks and developer field studies.',
      status: 2,
      statusText: 'Completed',
      startedAt: pastDays(35),
      completedAt: pastDays(1),
      createdBy: 'leader_user',
      createdAt: pastDays(25),
      updatedAt: now,
    },
  });

  // Project 1 Members
  const p1Members = [
    { userId: 'leader_user', role: 'OWNER', email: 'leader@slr.local', fullName: 'Dr. Alex Morgan (Project Leader)', userName: 'leader' },
    { userId: 'admin_user', role: 'OWNER', email: 'admin@slr.local', fullName: 'Admin Reviewer', userName: 'admin' },
    { userId: 'reviewer_user', role: 'REVIEWER', email: 'reviewer@slr.local', fullName: 'Jane Doe (Senior Reviewer)', userName: 'janedoe' },
    { userId: 'reviewer_test_1', role: 'REVIEWER', email: 'reviewer1@slr.local', fullName: 'Test Reviewer 1', userName: 'reviewer1' },
    { userId: 'reviewer_test_2', role: 'REVIEWER', email: 'reviewer2@slr.local', fullName: 'Test Reviewer 2', userName: 'reviewer2' },
  ];

  for (const m of p1Members) {
    await p1Ref.collection('members').doc(m.userId).set({
      ...m,
      joinedAt: pastDays(40),
      updatedAt: now,
    });
  }

  // Project 1 Protocol
  const p1SearchStrategies = [
    {
      sourceId: 'source_ieee',
      sourceName: 'IEEE Xplore',
      query: '("Large Language Model" OR "LLM" OR "Generative AI" OR "Copilot") AND ("Code Generation" OR "Program Synthesis" OR "Software Engineering")',
      executedAt: pastDays(30),
      resultsCount: 65,
    },
    {
      sourceId: 'source_acm',
      sourceName: 'ACM Digital Library',
      query: '("LLM" OR "Codex" OR "Copilot") AND ("developer productivity" OR "code completion" OR "benchmark")',
      executedAt: pastDays(29),
      resultsCount: 48,
    },
    {
      sourceId: 'source_arxiv',
      sourceName: 'arXiv',
      query: 'all:"LLMs for Software Engineering" AND all:"empirical evaluation"',
      executedAt: pastDays(28),
      resultsCount: 82,
    },
  ];

  await p1Ref.collection('protocol').doc('main').set({
    researchQuestions: [
      {
        id: 'rq1',
        code: 'RQ1',
        question: 'What AI techniques, LLM architectures, and prompt strategies are most commonly evaluated for automated code generation and repair?',
        rationale: 'To map out the technological landscape and model families (GPT, Claude, LLaMA, StarCoder) in literature.',
      },
      {
        id: 'rq2',
        code: 'RQ2',
        question: 'What empirical benchmarks and evaluation metrics are used to measure the correctness, security, and maintainability of AI-generated code?',
        rationale: 'To understand evaluation rigor, benchmark limits (HumanEval, SWE-bench), and security analysis.',
      },
      {
        id: 'rq3',
        code: 'RQ3',
        question: 'What is the measured impact of AI pair-programmers on developer productivity, cognitive workload, and code quality in industry settings?',
        rationale: 'To synthesize empirical evidence from controlled human experiments and enterprise telemetry.',
      },
    ],
    pico: {
      population: ['Software Engineers', 'Developers', 'Open-source software projects', 'Enterprise code repositories'],
      intervention: ['Generative AI models', 'GitHub Copilot', 'OpenAI Codex', 'Claude 3.5 Sonnet', 'Code Llama', 'StarCoder'],
      comparison: ['Manual human coding', 'Traditional static analysis & IDE autocomplete', 'Rule-based program repair'],
      outcome: ['Code correctness / pass@k', 'Security vulnerabilities (CWEs)', 'Task completion time', 'Developer cognitive load', 'Bug repair success rate'],
      context: ['Empirical laboratory benchmarks and industrial software development environments (2021-2026)'],
    },
    inclusionCriteria: [
      { id: 'ic1', code: 'IC1', description: 'Peer-reviewed conference, journal papers, or high-impact technical preprints published between 2021 and 2026.' },
      { id: 'ic2', code: 'IC2', description: 'Empirically evaluates automated code generation, program repair, or developer productivity using generative AI/LLMs.' },
      { id: 'ic3', code: 'IC3', description: 'Reports quantitative performance metrics, standardized benchmark results, or rigorous human subject studies.' },
    ],
    exclusionCriteria: [
      { id: 'ec1', code: 'EC1', description: 'Short position papers, extended abstracts, keynotes, or posters under 4 pages without empirical experiments.' },
      { id: 'ec2', code: 'EC2', description: 'Non-English language publications.' },
      { id: 'ec3', code: 'EC3', description: 'Studies focusing exclusively on non-code generation tasks (e.g., natural language translation, speech) without software engineering context.' },
      { id: 'ec4', code: 'EC4', description: 'Duplicate publications or earlier workshop versions superseded by an included full conference or journal publication.' },
    ],
    searchStrategies: p1SearchStrategies,
    updatedAt: now,
  });

  // Search sources and executions are separate from the protocol document and
  // are queried directly by the identification workspace.
  const p1SearchSourceDetails = [
    {
      sourceId: 'source_ieee',
      masterSourceId: 'ieee-xplore',
      name: 'IEEE Xplore',
      url: 'https://ieeexplore.ieee.org',
    },
    {
      sourceId: 'source_acm',
      masterSourceId: 'acm-digital-library',
      name: 'ACM Digital Library',
      url: 'https://dl.acm.org',
    },
    {
      sourceId: 'source_arxiv',
      masterSourceId: 'arxiv',
      name: 'arXiv',
      url: 'https://arxiv.org',
    },
  ];

  for (const [index, source] of p1SearchSourceDetails.entries()) {
    const strategy = p1SearchStrategies[index];
    await p1Ref.collection('searchSources').doc(source.sourceId).set({
      sourceId: source.sourceId,
      masterSourceId: source.masterSourceId,
      projectId: p1Id,
      name: source.name,
      url: source.url,
      strategies: [strategy],
      createdAt: pastDays(31),
      updatedAt: now,
    });

    await p1Ref.collection('searchExecutions').doc(`exec_${source.sourceId}`).set({
      id: `exec_${source.sourceId}`,
      projectId: p1Id,
      identificationProcessId: `ip_${p1Id}`,
      searchSourceId: source.sourceId,
      searchSource: source.name,
      searchQuery: strategy.query,
      executedAt: strategy.executedAt,
      resultCount: strategy.resultsCount,
      type: 0,
      status: 'COMPLETED',
      createdAt: strategy.executedAt,
      updatedAt: strategy.executedAt,
    });
  }

  // Quality Assessment strategy for Project 1: one strategy per project, ids are prefixed with the project id.
  const qaStrategyId = `${p1Id}__strategy`;
  const qaChecklistId = `${qaStrategyId}__default`;
  await p1Ref.collection('qualityTemplates').doc(qaStrategyId).set({
    id: qaStrategyId,
    projectId: p1Id,
    description: 'Empirical SE Quality Assessment Checklist (Kitchenham & Dyba Standard)',
    checklists: [
      {
        id: qaChecklistId,
        name: 'Default Quality Checklist',
        criteria: [
          { id: 'qc1', question: 'Are the study aims, research questions, and scope clearly formulated?', description: 'Clear statement of objectives and RQs', weight: 1 },
          { id: 'qc2', question: 'Is the evaluation benchmark or dataset thoroughly described and publicly available?', description: 'Dataset provenance, size, language distribution', weight: 1 },
          { id: 'qc3', question: 'Are the evaluation metrics, baseline comparison models, and execution settings explicitly defined?', description: 'Hyperparameters, temperature, prompts, pass@k metrics', weight: 1 },
          { id: 'qc4', question: 'Are threats to construct, internal, and external validity identified and mitigated?', description: 'Data leakage / contamination discussion included', weight: 1 },
        ],
      },
    ],
    createdAt: pastDays(20),
    updatedAt: pastDays(20),
    createdBy: 'leader_user',
  });

  // Synthesis Strategy & Themes for Project 1
  const synStrategyId = 'syn_strat_p1';
  await p1Ref.collection('synthesisStrategies').doc(synStrategyId).set({
    synthesisStrategyId: synStrategyId,
    synthesisProcessId: `sy_${p1Id}`,
    synthesisType: 'NarrativeThematic',
    description: 'Thematic synthesis mapping LLM capabilities, security trade-offs, and empirical developer productivity impact.',
    targetResearchQuestionIds: ['rq1', 'rq2', 'rq3'],
    dataGroupingPlan: 'Grouped by model architecture family and evaluation benchmark type.',
    sensitivityAnalysisPlan: 'Comparing results between public synthetic benchmarks (HumanEval) and industrial closed repositories.',
    createdAt: pastDays(15),
    updatedAt: now,
  });

  const synthesisThemes = [
    {
      id: 'thm_prompt_vs_finetune',
      themeId: 'thm_prompt_vs_finetune',
      name: 'Prompt Engineering vs Fine-Tuning for Code Synthesis',
      title: 'Prompt Engineering vs Fine-Tuning for Code Synthesis',
      description: 'Analysis of zero-shot, few-shot, and chain-of-thought prompting vs PEFT/LoRA fine-tuning for domain-specific coding.',
      colorCode: '#2563eb',
      evidences: [],
      createdAt: pastDays(10),
      updatedAt: now,
    },
    {
      id: 'thm_security_vulnerabilities',
      themeId: 'thm_security_vulnerabilities',
      name: 'Security Vulnerabilities & CWE Introductions in AI Code',
      title: 'Security Vulnerabilities & CWE Introductions in AI Code',
      description: 'Prevalence of buffer overflows, SQL injections, and hardcoded secrets in generated suggestions.',
      colorCode: '#dc2626',
      evidences: [],
      createdAt: pastDays(10),
      updatedAt: now,
    },
    {
      id: 'thm_developer_productivity',
      themeId: 'thm_developer_productivity',
      name: 'Developer Productivity and Cognitive Ergonomics',
      title: 'Developer Productivity and Cognitive Ergonomics',
      description: 'Quantifying task completion acceleration vs code review cognitive burden and code quality drift.',
      colorCode: '#16a34a',
      evidences: [],
      createdAt: pastDays(10),
      updatedAt: now,
    },
  ];

  for (const thm of synthesisThemes) {
    await p1Ref.collection('synthesisThemes').doc(thm.id).set(thm);
  }

  // Study Selection Checklist Template for Project 1
  const studySelectionTplId = 'stuse_tpl_p1';
  await p1Ref.collection('studySelectionChecklistTemplates').doc(studySelectionTplId).set({
    id: studySelectionTplId,
    projectId: p1Id,
    name: 'Standard Title & Abstract Screening Checklist',
    description: 'Checklist to guide reviewers during primary screening against IC1-IC3 and EC1-EC4.',
    version: 1,
    isActive: true,
    sections: [
      {
        id: `${studySelectionTplId}_s1`,
        templateId: studySelectionTplId,
        title: 'Eligibility Criteria Verification',
        description: 'Verify mandatory paper attributes',
        order: 1,
        items: [
          { id: `${studySelectionTplId}_s1_i1`, sectionId: `${studySelectionTplId}_s1`, text: 'Does the study directly evaluate code generation, repair, or developer productivity?', order: 1 },
          { id: `${studySelectionTplId}_s1_i2`, sectionId: `${studySelectionTplId}_s1`, text: 'Is the paper written in English with at least 4 pages?', order: 2 },
          { id: `${studySelectionTplId}_s1_i3`, sectionId: `${studySelectionTplId}_s1`, text: 'Does it present reproducible experiments or empirical findings?', order: 3 },
        ],
      },
    ],
    createdAt: pastDays(24),
    updatedAt: now,
  });

  // -------------------------------------------------------------------------
  // Papers for Project 1 (16 rich papers covering every state)
  // -------------------------------------------------------------------------
  logger.info('📄 Seeding Papers with Full Screening & Review Lifecycle...');

  const papersP1 = [
    {
      id: 'paper_codex_2021',
      projectId: p1Id,
      title: 'Evaluating Large Language Models Trained on Code',
      normalizedTitle: 'evaluating large language models trained on code',
      abstract: 'We introduce Codex, a GPT language model fine-tuned on publicly available code from GitHub, and study its Python code-writing capabilities. A distinct fine-tuned version solves 28.8% of problems on HumanEval, whereas GPT-3 solves 0%. We also find that repeated sampling from the model is a surprisingly effective strategy.',
      authors: ['Mark Chen', 'Jerry Tworek', 'Heewoo Jun', 'Qiming Yuan', 'Henrique Ponde'],
      doi: '10.48550/arXiv.2107.03374',
      normalizedDoi: '10.48550/arxiv.2107.03374',
      year: 2021,
      journal: 'arXiv preprint',
      source: 'arXiv',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://arxiv.org/pdf/2107.03374.pdf',
      pdfFileName: 'chen_2021_codex.pdf',
      url: 'https://arxiv.org/abs/2107.03374',
      citationCount: 4520,
      createdAt: pastDays(28),
      updatedAt: now,
    },
    {
      id: 'paper_copilot_icse_2022',
      projectId: p1Id,
      title: 'An Empirical Evaluation of GitHub Copilot on Code Completion Tasks',
      normalizedTitle: 'an empirical evaluation of github copilot on code completion tasks',
      abstract: 'GitHub Copilot is an AI pair programmer powered by OpenAI Codex. In this paper, we evaluate its accuracy on standard programming benchmarks across Python, Java, and C++, measuring functional correctness and syntactical validity of synthesized code blocks.',
      authors: ['Alice Johnson', 'Bob Miller', 'Carol Danvers'],
      doi: '10.1145/3510003.3510050',
      normalizedDoi: '10.1145/3510003.3510050',
      year: 2022,
      journal: 'ICSE 2022 - Proceedings of the 44th International Conference on Software Engineering',
      source: 'ACM Digital Library',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://dl.acm.org/doi/pdf/10.1145/3510003.3510050',
      pdfFileName: 'johnson_2022_copilot_eval.pdf',
      url: 'https://doi.org/10.1145/3510003.3510050',
      citationCount: 890,
      createdAt: pastDays(28),
      updatedAt: now,
    },
    {
      id: 'paper_repair_tse_2023',
      projectId: p1Id,
      title: 'A Systematic Survey on Automated Program Repair in the Era of LLMs',
      normalizedTitle: 'a systematic survey on automated program repair in the era of llms',
      abstract: 'This survey investigates over 120 papers applying generative transformers for automated software bug localization and patch generation. We classify repair strategies, prompt paradigms, and benchmark datasets, identifying key open challenges in regression avoidance.',
      authors: ['Charlie Davis', 'David Wilson', 'Elena Rostova'],
      doi: '10.1109/TSE.2023.3289012',
      normalizedDoi: '10.1109/tse.2023.3289012',
      year: 2023,
      journal: 'IEEE Transactions on Software Engineering',
      source: 'IEEE Xplore',
      status: 'SCREENING_FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://ieeexplore.ieee.org/document/3289012',
      pdfFileName: 'davis_2023_program_repair.pdf',
      citationCount: 310,
      createdAt: pastDays(27),
      updatedAt: now,
    },
    {
      id: 'paper_security_sp_2022',
      projectId: p1Id,
      title: 'Asleep at the Keyboard? Assessing the Security of GitHub Copilot Code Contributions',
      normalizedTitle: 'asleep at the keyboard assessing the security of github copilot code contributions',
      abstract: 'We systematically investigate the security of code synthesized by GitHub Copilot across 89 common cybersecurity weakness enumeration (CWE) scenarios. We find that approximately 40% of generated programs contain critical vulnerabilities such as buffer overflows and injection flaws.',
      authors: ['Hammond Pearce', 'Baleegh Ahmad', 'Benjamin Tan', 'Brendan Dolan-Gavitt', 'Ramesh Karri'],
      doi: '10.1109/SP46214.2022.9833571',
      normalizedDoi: '10.1109/sp46214.2022.9833571',
      year: 2022,
      journal: 'IEEE Symposium on Security and Privacy (S&P 2022)',
      source: 'IEEE Xplore',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://arxiv.org/pdf/2108.09293.pdf',
      pdfFileName: 'pearce_2022_copilot_security.pdf',
      citationCount: 1250,
      createdAt: pastDays(27),
      updatedAt: now,
    },
    {
      id: 'paper_conflict_prompt_2024',
      projectId: p1Id,
      title: 'Systematic Evaluation of Chain-of-Thought Prompting for Unit Test Generation',
      normalizedTitle: 'systematic evaluation of chain of thought prompting for unit test generation',
      abstract: 'We present a comparative study evaluating zero-shot vs multi-step chain-of-thought prompting for automatic unit test synthesis using Claude 3.5 Sonnet and GPT-4. While branch coverage improved by 14%, flakiness increased on asynchronous test suites.',
      authors: ['Sophia Martinez', 'Hiroshi Tanaka', 'Lucas Meyer'],
      doi: '10.1145/3643991.3644023',
      normalizedDoi: '10.1145/3643991.3644023',
      year: 2024,
      journal: 'FSE 2024 Research Track',
      source: 'ACM Digital Library',
      status: 'SCREENING_TITLE_ABSTRACT',
      isConflict: true, // Reviewer 1 voted INCLUDE, Reviewer 2 voted EXCLUDE -> Test Conflict Resolution
      isDuplicate: false,
      pdfUrl: 'https://dl.acm.org/doi/3643991.3644023',
      citationCount: 45,
      createdAt: pastDays(26),
      updatedAt: now,
    },
    {
      id: 'paper_developer_telemetry_2023',
      projectId: p1Id,
      title: 'The Grounded Truth: An Empirical Study of Developer Productivity with AI Pair Programmers',
      normalizedTitle: 'the grounded truth an empirical study of developer productivity with ai pair programmers',
      abstract: 'We examine telemetry and diary data from 2,000 professional engineers at three enterprise technology companies. Developers equipped with AI assistants finished coding tasks 55.8% faster, reporting higher job satisfaction and lower cognitive fatigue.',
      authors: ['Sida Peng', 'Eirini Kalliamvakou', 'Peter Cihon', 'Mert Demirer'],
      doi: '10.48550/arXiv.2302.06590',
      normalizedDoi: '10.48550/arxiv.2302.06590',
      year: 2023,
      journal: 'arXiv preprint',
      source: 'arXiv',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://arxiv.org/pdf/2302.06590.pdf',
      citationCount: 940,
      createdAt: pastDays(26),
      updatedAt: now,
    },
    {
      id: 'paper_swe_bench_2024',
      projectId: p1Id,
      title: 'SWE-bench: Can Language Models Resolve Real-World GitHub Issues?',
      normalizedTitle: 'swe bench can language models resolve real world github issues',
      abstract: 'SWE-bench introduces a rigorous benchmark of 2,294 software engineering problems drawn from real GitHub issues and pull requests across 12 popular Python repositories. State-of-the-art models resolve only 1.96% of instances, showing a vast gap between synthetic tests and real software maintenance.',
      authors: ['Carlos E. Jimenez', 'John Yang', 'Alexander Wettig', 'Shunyu Yao', 'Karthik Narasimhan', 'Ofir Press'],
      doi: '10.48550/arXiv.2310.06770',
      normalizedDoi: '10.48550/arxiv.2310.06770',
      year: 2024,
      journal: 'ICLR 2024',
      source: 'OpenAlex',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://arxiv.org/pdf/2310.06770.pdf',
      citationCount: 1680,
      createdAt: pastDays(25),
      updatedAt: now,
    },
    {
      id: 'paper_screening_ft_fuzzing_2024',
      projectId: p1Id,
      title: 'Fuzzing Large Language Models for Software Vulnerability Discovery',
      normalizedTitle: 'fuzzing large language models for software vulnerability discovery',
      abstract: 'We apply grammar-based mutation fuzzing guided by LLMs to uncover memory corruption bugs in open-source C/C++ libraries. The hybrid approach uncovered 27 zero-day vulnerabilities in FFmpeg and OpenSSL.',
      authors: ['Guangke Zhang', 'Xuan Chen', 'Yong Wang'],
      doi: '10.1109/ASE56229.2024.00045',
      normalizedDoi: '10.1109/ase56229.2024.00045',
      year: 2024,
      journal: 'ASE 2024 IEEE/ACM International Conference on Automated Software Engineering',
      source: 'IEEE Xplore',
      status: 'SCREENING_FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://ieeexplore.ieee.org/document/56229',
      citationCount: 38,
      createdAt: pastDays(25),
      updatedAt: now,
    },
    {
      id: 'paper_screening_ta_refactoring_2024',
      projectId: p1Id,
      title: 'Can LLMs Safely Refactor Legacy Codebases? A Multi-Language Assessment',
      normalizedTitle: 'can llms safely refactor legacy codebases a multi language assessment',
      abstract: 'Refactoring legacy code requires strict preservation of behavioral semantics. We evaluate 5 LLMs across 300 refactoring tasks in Java, C#, and Go, analyzing compilation success and regression test pass rates.',
      authors: ['Marco Rossi', 'Claire Dubois'],
      doi: '10.1109/SANER60148.2024.00031',
      normalizedDoi: '10.1109/saner60148.2024.00031',
      year: 2024,
      journal: 'IEEE SANER 2024',
      source: 'IEEE Xplore',
      status: 'SCREENING_TITLE_ABSTRACT',
      isDuplicate: false,
      citationCount: 12,
      createdAt: pastDays(24),
      updatedAt: now,
    },
    {
      id: 'paper_ethics_workshop_2022',
      projectId: p1Id,
      title: 'Position Paper: The Ethical Implications of AI Generated Code and Copyright Infringement',
      normalizedTitle: 'position paper the ethical implications of ai generated code and copyright infringement',
      abstract: 'A short philosophical discussion of open-source licensing, fair use doctrine, and legal liability when AI models emit copyrighted code verbatim.',
      authors: ['Eve Adams'],
      year: 2022,
      journal: 'ICSE Workshop on Ethics in Software Engineering',
      source: 'Manual Import',
      status: 'EXCLUDED',
      isDuplicate: false,
      exclusionReasonId: 'ec1',
      exclusionReasonText: 'Short workshop position paper without empirical experiments (< 4 pages)',
      createdAt: pastDays(24),
      updatedAt: now,
    },
    {
      id: 'paper_non_english_2023',
      projectId: p1Id,
      title: 'Estudio sobre la Generación Automática de Código mediante Modelos de Lenguaje',
      normalizedTitle: 'estudio sobre la generacion automatica de codigo mediante modelos de lenguaje',
      abstract: 'Investigación preliminar sobre el uso de transformadores para síntesis de código en proyectos universitarios.',
      authors: ['Carlos Gomez', 'Lucia Fernandez'],
      year: 2023,
      journal: 'Revista Iberoamericana de Software',
      source: 'Crossref',
      status: 'EXCLUDED',
      isDuplicate: false,
      exclusionReasonId: 'ec2',
      exclusionReasonText: 'Non-English language publication',
      createdAt: pastDays(23),
      updatedAt: now,
    },
    {
      id: 'paper_no_benchmark_2023',
      projectId: p1Id,
      title: 'Why Developers Love Chatbots: Anecdotal Observations from a Software Startup',
      normalizedTitle: 'why developers love chatbots anecdotal observations from a software startup',
      abstract: 'Informal essays and interview transcripts with five colleagues describing how ChatGPT helps them brainstorm API designs.',
      authors: ['Derek Green'],
      year: 2023,
      journal: 'Tech Industry Quarterly',
      source: 'Manual Import',
      status: 'EXCLUDED',
      isDuplicate: false,
      exclusionReasonId: 'ec3',
      exclusionReasonText: 'Lack of empirical evaluation, benchmark or structured validation',
      createdAt: pastDays(23),
      updatedAt: now,
    },
    {
      id: 'paper_duplicate_original_2023',
      projectId: p1Id,
      title: 'Large Language Models for Software Engineering: A Systematic Literature Review',
      normalizedTitle: 'large language models for software engineering a systematic literature review',
      abstract: 'We synthesize 398 primary studies on the application of LLMs across software engineering tasks, including requirements, design, code generation, testing, and maintenance. We report synthesis taxonomies and future research roadmap.',
      authors: ['Xinyi Hou', 'Yanjie Zhao', 'Yue Liu', 'Zhengzi Xu', 'David Lo'],
      doi: '10.1145/3641541',
      normalizedDoi: '10.1145/3641541',
      year: 2023,
      journal: 'ACM Transactions on Software Engineering and Methodology (TOSEM)',
      source: 'ACM Digital Library',
      status: 'INCLUDED',
      screeningStage: 'FULL_TEXT',
      isDuplicate: false,
      pdfUrl: 'https://dl.acm.org/doi/pdf/10.1145/3641541',
      citationCount: 620,
      createdAt: pastDays(22),
      updatedAt: now,
    },
    {
      id: 'paper_duplicate_arxiv_2023',
      projectId: p1Id,
      title: 'Large Language Models for Software Engineering: A Systematic Literature Review (Preprint)',
      normalizedTitle: 'large language models for software engineering a systematic literature review preprint',
      abstract: 'Preprint version of the comprehensive survey exploring LLMs for software engineering tasks from requirements to maintenance.',
      authors: ['Xinyi Hou', 'Yanjie Zhao', 'Yue Liu', 'David Lo'],
      doi: '10.48550/arXiv.2308.10620',
      normalizedDoi: '10.48550/arxiv.2308.10620',
      year: 2023,
      journal: 'arXiv preprint',
      source: 'arXiv',
      status: 'DUPLICATE',
      isDuplicate: true,
      duplicateOfPaperId: 'paper_duplicate_original_2023',
      createdAt: pastDays(22),
      updatedAt: now,
    },
    {
      id: 'paper_imported_ui_test_2025',
      projectId: p1Id,
      title: 'Generative AI for Mobile UI Test Generation: Opportunities and Flakiness Pitfalls',
      normalizedTitle: 'generative ai for mobile ui test generation opportunities and flakiness pitfalls',
      abstract: 'We explore vision-language models for autonomous exploratory testing of Android applications. While reachability increased by 35%, locator flakiness remains high.',
      authors: ['Ting Wang', 'Bin Li'],
      year: 2025,
      journal: 'ICSE 2025 Submission',
      source: 'Crossref',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: pastDays(5),
      updatedAt: now,
    },
    {
      id: 'paper_imported_security_audit_2025',
      projectId: p1Id,
      title: 'Auditing LLM-generated Infrastructure-as-Code for Security Misconfigurations',
      normalizedTitle: 'auditing llm generated infrastructure as code for security misconfigurations',
      abstract: 'Analyzing Terraform and Kubernetes manifests synthesized by LLMs. Over 62% exhibited dangerous default privileges or open security group rules.',
      authors: ['Fiona Gallagher', 'Liam O Connor'],
      year: 2025,
      journal: 'IEEE Security & Privacy Workshops',
      source: 'IEEE Xplore',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: pastDays(3),
      updatedAt: now,
    },
  ];

  for (const p of papersP1) {
    await papersForProject(p1Ref).doc(p.id).set(p);
  }

  // Keep the completed process summary consistent with the paper-pool states.
  // Any unresolved status or screening conflict makes the overview reopen Study Selection.
  const completedExclusions = [
    { paperId: 'paper_repair_tse_2023', reasonId: 'ec4', reason: 'Secondary survey rather than a primary empirical study.' },
    { paperId: 'paper_conflict_prompt_2024', reasonId: 'ec3', reason: 'Unit-test generation is outside this review protocol scope.' },
    { paperId: 'paper_screening_ft_fuzzing_2024', reasonId: 'ec3', reason: 'Focuses on vulnerability discovery, outside the protocol intervention scope.' },
    { paperId: 'paper_screening_ta_refactoring_2024', reasonId: 'ec3', reason: 'Refactoring-only evaluation is outside the protocol intervention scope.' },
    { paperId: 'paper_ethics_workshop_2022', reasonId: 'ec1', reason: 'Short workshop position paper without empirical experiments.' },
    { paperId: 'paper_non_english_2023', reasonId: 'ec2', reason: 'Non-English language publication.' },
    { paperId: 'paper_no_benchmark_2023', reasonId: 'ec3', reason: 'No empirical evaluation or structured validation.' },
    { paperId: 'paper_imported_ui_test_2025', reasonId: 'ec3', reason: 'Mobile UI testing is outside the protocol scope.' },
    { paperId: 'paper_imported_security_audit_2025', reasonId: 'ec3', reason: 'Infrastructure-as-code auditing is outside the protocol scope.' },
  ];
  for (const exclusion of completedExclusions) {
    await papersForProject(p1Ref).doc(exclusion.paperId).set({
      status: 'EXCLUDED',
      isConflict: false,
      exclusionReasonId: exclusion.reasonId,
      exclusionReasonText: exclusion.reason,
      exclusionStage: 'TITLE_ABSTRACT',
      updatedAt: now,
    }, { merge: true });
  }

  // -------------------------------------------------------------------------
  // Deduplication Duplicate Pairs (Subcollection on Project 1)
  // -------------------------------------------------------------------------
  logger.info('🔗 Seeding Deduplication Pairs for Review...');

  const pair1Id = 'paper_duplicate_original_2023__paper_duplicate_arxiv_2023';
  await p1Ref.collection('duplicatePairs').doc(pair1Id).set({
    id: pair1Id,
    originalPaperId: 'paper_duplicate_original_2023',
    duplicatePaperId: 'paper_duplicate_arxiv_2023',
    confidenceScore: 0.98,
    method: 1,
    methodText: 'TITLE_FUZZY',
    reviewStatus: 1,
    reviewStatusText: 'Confirmed',
    resolvedDecision: 1,
    resolvedBy: 'leader_user',
    resolvedAt: pastDays(20),
    deduplicationNotes: 'ArXiv preprint superseded by ACM TOSEM peer-reviewed journal version.',
    detectedAt: pastDays(21),
  });

  // -------------------------------------------------------------------------
  // Review Process Paper Assignments (Subcollection reviewProcessPapers)
  // -------------------------------------------------------------------------
  logger.info('👥 Seeding Review Process Paper Assignments...');

  const reviewProcessId = `rp_${p1Id}`;
  for (const p of papersP1) {
    if (p.isDuplicate) continue;

    const assignedReviewers = ['reviewer_user', 'reviewer_test_1'];
    if (p.id === 'paper_conflict_prompt_2024') {
      assignedReviewers.push('reviewer_test_2');
    }

    await p1Ref.collection('reviewProcessPapers').doc(p.id).set({
      id: p.id,
      paperId: p.id,
      reviewProcessId,
      reviewerIds: assignedReviewers,
      memberIds: assignedReviewers,
      status: 1,
      createdAt: pastDays(20),
      updatedAt: now,
    });
  }

  // -------------------------------------------------------------------------
  // Screening Decisions (Subcollection on Papers)
  // -------------------------------------------------------------------------
  logger.info('🗳️ Seeding Reviewer Screening Decisions & Votes...');

  // 1. Seed the conflict paper with its resolved exclusion decision.
  const conflictPaperRef = papersForProject(p1Ref).doc('paper_conflict_prompt_2024');
  await conflictPaperRef.collection('screeningDecisions').doc('reviewer_user_TITLE_ABSTRACT').set({
    id: 'reviewer_user_TITLE_ABSTRACT',
    projectId: p1Id,
    paperId: 'paper_conflict_prompt_2024',
    reviewerId: 'reviewer_user',
    stage: 'TITLE_ABSTRACT',
    decision: 'EXCLUDE',
    exclusionReasonId: 'ec3',
    comment: 'Leader confirmed exclusion because unit-test generation is outside the protocol scope.',
    createdAt: pastDays(15),
    updatedAt: pastDays(15),
  });

  await conflictPaperRef.collection('screeningDecisions').doc('reviewer_test_1_TITLE_ABSTRACT').set({
    id: 'reviewer_test_1_TITLE_ABSTRACT',
    projectId: p1Id,
    paperId: 'paper_conflict_prompt_2024',
    reviewerId: 'reviewer_test_1',
    stage: 'TITLE_ABSTRACT',
    decision: 'EXCLUDE',
    exclusionReasonId: 'ec3',
    comment: 'Agrees with the resolved exclusion: unit-test synthesis is outside the protocol scope.',
    createdAt: pastDays(14),
    updatedAt: pastDays(14),
  });

  // 2. Included Papers: Unanimous INCLUDE decisions
  const includedPaperIds = [
    'paper_codex_2021',
    'paper_copilot_icse_2022',
    'paper_security_sp_2022',
    'paper_developer_telemetry_2023',
    'paper_swe_bench_2024',
    'paper_duplicate_original_2023',
  ];

  for (const paperId of includedPaperIds) {
    const paperRef = papersForProject(p1Ref).doc(paperId);
    await paperRef.collection('screeningDecisions').doc('reviewer_user_TITLE_ABSTRACT').set({
      id: 'reviewer_user_TITLE_ABSTRACT',
      projectId: p1Id,
      paperId,
      reviewerId: 'reviewer_user',
      stage: 'TITLE_ABSTRACT',
      decision: 'INCLUDE',
      comment: 'Core study meeting all inclusion criteria (IC1-IC3).',
      createdAt: pastDays(18),
      updatedAt: pastDays(18),
    });
    await paperRef.collection('screeningDecisions').doc('reviewer_test_1_TITLE_ABSTRACT').set({
      id: 'reviewer_test_1_TITLE_ABSTRACT',
      projectId: p1Id,
      paperId,
      reviewerId: 'reviewer_test_1',
      stage: 'TITLE_ABSTRACT',
      decision: 'INCLUDE',
      comment: 'High rigor and well-established benchmark results.',
      createdAt: pastDays(18),
      updatedAt: pastDays(18),
    });
    await paperRef.collection('screeningDecisions').doc('reviewer_user_FULL_TEXT').set({
      id: 'reviewer_user_FULL_TEXT',
      projectId: p1Id,
      paperId,
      reviewerId: 'reviewer_user',
      stage: 'FULL_TEXT',
      decision: 'INCLUDE',
      comment: 'Full text thoroughly examined. Excellent methodology and data availability.',
      createdAt: pastDays(12),
      updatedAt: pastDays(12),
    });
    await paperRef.collection('screeningDecisions').doc('reviewer_test_1_FULL_TEXT').set({
      id: 'reviewer_test_1_FULL_TEXT',
      projectId: p1Id,
      paperId,
      reviewerId: 'reviewer_test_1',
      stage: 'FULL_TEXT',
      decision: 'INCLUDE',
      comment: 'Full-text eligibility confirmed against the protocol.',
      createdAt: pastDays(12),
      updatedAt: pastDays(12),
    });
  }

  for (const exclusion of completedExclusions) {
    const paperRef = papersForProject(p1Ref).doc(exclusion.paperId);
    for (const reviewerId of ['reviewer_user', 'reviewer_test_1']) {
      await paperRef.collection('screeningDecisions').doc(`${reviewerId}_TITLE_ABSTRACT`).set({
        id: `${reviewerId}_TITLE_ABSTRACT`,
        projectId: p1Id,
        paperId: exclusion.paperId,
        reviewerId,
        stage: 'TITLE_ABSTRACT',
        decision: 'EXCLUDE',
        exclusionReasonId: exclusion.reasonId,
        comment: exclusion.reason,
        createdAt: pastDays(13),
        updatedAt: pastDays(13),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Quality Assessments for Included Papers (Subcollection on Papers)
  // -------------------------------------------------------------------------
  logger.info('⭐ Seeding Quality Assessment Scores & Criteria Evaluations...');

  const qaReviewers = [
    {
      uid: 'reviewer_user',
      name: 'Jane Doe (Senior Reviewer)',
      scores: {
        qc1: { score: 1, comment: 'Research questions are explicitly listed in section 1.' },
        qc2: { score: 1, comment: 'HumanEval / benchmark code is public and open-source.' },
        qc3: { score: 1, comment: 'Pass@k metrics clearly defined with temperature variation.' },
        qc4: { score: 0.5, comment: 'Discusses GitHub data leakage contamination risk, but only briefly.' },
      },
      createdAt: pastDays(8),
    },
    {
      uid: 'reviewer_test_1',
      name: 'Test Reviewer 1',
      scores: {
        qc1: { score: 1, comment: 'Clear objectives.' },
        qc2: { score: 1, comment: 'Dataset fully reproducible.' },
        qc3: { score: 0.5, comment: 'Baselines appropriate, settings partly described.' },
        qc4: { score: 1, comment: 'Threats to validity properly mitigated.' },
      },
      createdAt: pastDays(7),
    },
  ];

  for (const paperId of includedPaperIds) {
    const paperRef = papersForProject(p1Ref).doc(paperId);
    for (const reviewer of qaReviewers) {
      const totalScore = Object.values(reviewer.scores).reduce((sum, item) => sum + item.score, 0);
      await p1Ref.collection('qualityAssignments').doc(`${paperId}__${reviewer.uid}`).set({
        id: `${paperId}__${reviewer.uid}`,
        projectId: p1Id,
        paperId,
        userId: reviewer.uid,
        assignedBy: 'leader_user',
        assignedAt: pastDays(10),
      });
      await paperRef.collection('qualityAssessments').doc(reviewer.uid).set({
        id: reviewer.uid,
        projectId: p1Id,
        paperId,
        reviewerId: reviewer.uid,
        reviewerName: reviewer.name,
        scores: reviewer.scores,
        totalScore,
        maxScore: 4,
        createdAt: reviewer.createdAt,
        updatedAt: reviewer.createdAt,
      });
    }
    await paperRef.set({
      qualityResolution: {
        id: `${p1Id}__${paperId}`,
        qualityAssessmentProcessId: `qa_${p1Id}`,
        paperId,
        finalDecision: 1,
        finalScore: 3.75,
        resolutionNotes: 'Seeded final quality verdict for the completed demo review.',
        resolvedBy: 'leader_user',
        resolvedByName: 'Dr. Alex Morgan (Project Leader)',
        resolvedAt: pastDays(6),
        method: 'AUTO',
      },
      updatedAt: pastDays(6),
    }, { merge: true });
  }

  // -------------------------------------------------------------------------
  // Data Extraction Template & Sample Submissions for Project 1
  // -------------------------------------------------------------------------
  logger.info('📝 Seeding Data Extraction Template...');

  const extractionTemplateId = `tpl_${p1Id}`;
  await db.collection('dataExtractionTemplates').doc(extractionTemplateId).set({
    templateId: extractionTemplateId,
    projectId: p1Id,
    name: 'AI Code Generation Empirical Data Extraction Form',
    description: 'Structured extraction fields for model parameters, benchmark pass rates, security flaws, and productivity gains.',
    sections: [
      {
        sectionId: `sec_general_${p1Id}`,
        name: 'General Information',
        orderIndex: 1,
        fields: [
          { fieldId: `fld_model_${p1Id}`, name: 'Model Evaluated', instruction: 'e.g. Codex, GPT-4, Claude 3.5, StarCoder', fieldType: 0, isRequired: true, orderIndex: 1 },
          { fieldId: `fld_lang_${p1Id}`, name: 'Target Programming Language', instruction: 'Python, Java, C++, TypeScript', fieldType: 0, isRequired: true, orderIndex: 2 },
          { fieldId: `fld_benchmark_${p1Id}`, name: 'Benchmark Used', instruction: 'HumanEval, MBPP, SWE-bench, Defects4J', fieldType: 0, isRequired: true, orderIndex: 3 },
        ],
      },
      {
        sectionId: `sec_results_${p1Id}`,
        name: 'Quantitative Outcomes',
        orderIndex: 2,
        fields: [
          { fieldId: `fld_pass1_${p1Id}`, name: 'Pass@1 Accuracy (%)', instruction: 'Percentage of unit tests passed on first attempt', fieldType: 1, isRequired: true, orderIndex: 1 },
          { fieldId: `fld_vuln_rate_${p1Id}`, name: 'Vulnerability Rate (%)', instruction: 'Proportion of synthesized programs with CWE vulnerabilities', fieldType: 1, isRequired: false, orderIndex: 2 },
          { fieldId: `fld_time_saved_${p1Id}`, name: 'Developer Time Saved (%)', instruction: 'Productivity acceleration reported in human studies', fieldType: 1, isRequired: false, orderIndex: 3 },
        ],
      },
    ],
    createdAt: pastDays(14),
    updatedAt: now,
  });

  // -------------------------------------------------------------------------
  // PRISMA Flow Diagram & Saved Report for Project 1
  // -------------------------------------------------------------------------
  logger.info('📊 Seeding PRISMA Flow Report...');

  const prismaReportId = 'prisma_report_001';
  await p1Ref.collection('prismaReports').doc(prismaReportId).set({
    id: prismaReportId,
    projectId: p1Id,
    version: '2026.1',
    generatedAt: pastDays(2),
    generatedBy: 'Dr. Alex Morgan (Project Leader)',
    notes: 'Official PRISMA 2020 Flow Report for AI-assisted Software Engineering Review.',
    statistics: {
      recordsIdentified: 16,
      duplicatesRemoved: 1,
      recordsScreenedTitleAbstract: 15,
      recordsExcludedTitleAbstract: 9,
      reportsSoughtForRetrieval: 6,
      reportsNotRetrieved: 0,
      reportsAssessedForEligibility: 6,
      reportsExcludedFullText: 0,
      studiesIncluded: 6,
    },
    nodes: [
      {
        stage: 'RecordsIdentified',
        total: 16,
        sideBox: { stage: 'DuplicateRecordsRemoved', total: 1 },
      },
      {
        stage: 'RecordsScreened',
        total: 15,
        sideBox: { stage: 'RecordsExcluded', total: 9 },
      },
      {
        stage: 'ReportsSoughtForRetrieval',
        total: 6,
        sideBox: { stage: 'ReportsNotRetrieved', total: 0 },
      },
      {
        stage: 'ReportsAssessed',
        total: 6,
        sideBox: { stage: 'ReportsExcluded', total: 0 },
      },
    ],
    included: {
      stage: 'StudiesIncludedInReview',
      total: 6,
    },
  });

  // -------------------------------------------------------------------------
  // Project 2: Microservices Architecture Patterns
  // -------------------------------------------------------------------------
  const p2Id = 'proj_microservices_2026';
  logger.info(`🚀 Seeding Second Project: ${p2Id}...`);

  const p2Ref = db.collection('projects').doc(p2Id);
  await p2Ref.set({
    id: p2Id,
    code: 'MSARCH26',
    name: 'Microservices Architecture Patterns: A Multivocal Literature Review',
    title: 'Microservices Architecture Patterns: A Multivocal Literature Review',
    description: 'Investigating trade-offs in cloud-native microservices decomposition, distributed transaction patterns (Saga vs 2PC), and observability architectures.',
    domain: 'Software Architecture & Cloud Computing',
    status: 'IDENTIFICATION',
    statusText: 'Active',
    ownerId: 'admin_user',
    memberUserIds: ['admin_user', 'leader_user', 'reviewer_user'],
    startDate: pastDays(15),
    endDate: pastDays(-90),
    createdAt: pastDays(15),
    updatedAt: now,
    identification: { status: 1, statusText: 'InProgress', startedAt: pastDays(14) },
    studySelection: { status: 0, statusText: 'NotStarted' },
    qualityAssessment: { status: 0, statusText: 'NotStarted' },
    dataExtraction: { status: 0, statusText: 'NotStarted' },
    synthesis: { status: 0, statusText: 'NotStarted' },
  });

  await p2Ref.collection('members').doc('admin_user').set({
    userId: 'admin_user',
    role: 'OWNER',
    email: 'admin@slr.local',
    fullName: 'Admin Reviewer',
    userName: 'admin',
    joinedAt: pastDays(15),
  });

  await p2Ref.collection('members').doc('leader_user').set({
    userId: 'leader_user',
    role: 'REVIEWER',
    email: 'leader@slr.local',
    fullName: 'Dr. Alex Morgan',
    userName: 'leader',
    joinedAt: pastDays(14),
  });

  await p2Ref.collection('members').doc('reviewer_user').set({
    userId: 'reviewer_user',
    role: 'REVIEWER',
    email: 'reviewer@slr.local',
    fullName: 'Jane Doe',
    userName: 'janedoe',
    joinedAt: pastDays(12),
  });

  // Project 2 Protocol
  await p2Ref.collection('protocol').doc('main').set({
    researchQuestions: [
      { id: 'rq1', code: 'RQ1', question: 'What architectural patterns are predominant for distributed transaction consistency in microservices?', rationale: 'To categorize Saga, Outbox, and event sourcing patterns.' },
      { id: 'rq2', code: 'RQ2', question: 'How do practitioners balance service granularity against network latency and operational overhead?', rationale: 'To derive guidelines for service decomposition.' },
    ],
    pico: {
      population: ['Cloud-native systems', 'Distributed backend services', 'Microservices applications'],
      intervention: ['Saga orchestration', 'Choreography', 'Transactional Outbox pattern', 'CQRS'],
      comparison: ['Monolithic architectures', 'Two-phase commit (2PC) distributed locks'],
      outcome: ['System latency', 'Data consistency recovery time', 'Failure blast radius'],
      context: ['Enterprise distributed cloud deployments on Kubernetes/AWS/Azure'],
    },
    updatedAt: now,
  });

  // Sample papers for Project 2
  const p2Papers = [
    {
      id: 'p2_paper_1',
      projectId: p2Id,
      title: 'Microservices Anti-patterns: A Survey of Industry Practitioners',
      normalizedTitle: 'microservices anti patterns a survey of industry practitioners',
      abstract: 'We survey 150 software architects on common anti-patterns in microservices adoption, identifying shared databases and cyclic dependencies as top root causes for deployment deadlock.',
      authors: ['Nuno Santos', 'Antonio Silva'],
      year: 2023,
      journal: 'IEEE Software',
      source: 'IEEE Xplore',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: pastDays(10),
      updatedAt: now,
    },
    {
      id: 'p2_paper_2',
      projectId: p2Id,
      title: 'Evaluating Saga Execution Coordinators for High-Throughput Fintech Pipelines',
      normalizedTitle: 'evaluating saga execution coordinators for high throughput fintech pipelines',
      abstract: 'Comparing temporal orchestration against Kafka-based choreographic Sagas under peak traffic of 50,000 transactions per second.',
      authors: ['Robert Clark', 'Maya Patel'],
      year: 2024,
      journal: 'ACM SIGMOD',
      source: 'ACM Digital Library',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: pastDays(8),
      updatedAt: now,
    },
  ];

  for (const paper of p2Papers) {
    await papersForProject(p2Ref).doc(paper.id).set(paper);
  }

  // -------------------------------------------------------------------------
  // Project 3: Completed SLR (Blockchain & IoT)
  // -------------------------------------------------------------------------
  const p3Id = 'proj_blockchain_iot_2026';
  logger.info(`🚀 Seeding Third Completed Project: ${p3Id}...`);

  const p3Ref = db.collection('projects').doc(p3Id);
  await p3Ref.set({
    id: p3Id,
    code: 'BCIOT26',
    name: 'Security and Privacy in Blockchain-enabled IoT: A Systematic Mapping Study',
    title: 'Security and Privacy in Blockchain-enabled IoT: A Systematic Mapping Study',
    description: 'Systematic mapping study reviewing consensus efficiency, lightweight cryptographic primitives, and smart contract verification in resource-constrained IoT devices.',
    domain: 'Cybersecurity & Internet of Things',
    status: 'COMPLETED',
    statusText: 'Completed',
    ownerId: 'reviewer_user',
    memberUserIds: ['reviewer_user', 'leader_user', 'admin_user'],
    startDate: pastDays(120),
    endDate: pastDays(10),
    createdAt: pastDays(120),
    updatedAt: pastDays(10),
    identification: { status: 2, statusText: 'Completed' },
    studySelection: { status: 2, statusText: 'Completed' },
    qualityAssessment: { status: 2, statusText: 'Completed' },
    dataExtraction: { status: 2, statusText: 'Completed' },
    synthesis: { status: 2, statusText: 'Completed' },
  });

  await p3Ref.collection('members').doc('reviewer_user').set({
    userId: 'reviewer_user',
    role: 'OWNER',
    email: 'reviewer@slr.local',
    fullName: 'Jane Doe',
    userName: 'janedoe',
    joinedAt: pastDays(120),
  });

  await p3Ref.collection('members').doc('leader_user').set({
    userId: 'leader_user',
    role: 'REVIEWER',
    email: 'leader@slr.local',
    fullName: 'Dr. Alex Morgan',
    userName: 'leader',
    joinedAt: pastDays(120),
  });

  // =========================================================================
  // 6. PROJECT INVITATIONS
  // =========================================================================
  logger.info('💌 Seeding Project Invitations...');

  const invitations = [
    {
      id: 'inv_001',
      projectId: p1Id,
      projectTitle: 'Systematic Literature Review on AI-assisted Software Engineering',
      invitedUserId: 'reviewer_test_1',
      invitedUserFullName: 'Test Reviewer 1',
      invitedUserEmail: 'reviewer1@slr.local',
      invitedByUserId: 'leader_user',
      invitedByUserFullName: 'Dr. Alex Morgan (Project Leader)',
      status: 2, // Accepted
      role: 'REVIEWER',
      expiredAt: pastDays(-14),
      createdAt: pastDays(25),
    },
    {
      id: 'inv_002',
      projectId: p2Id,
      projectTitle: 'Microservices Architecture Patterns: A Multivocal Literature Review',
      invitedUserId: 'student_user',
      invitedUserFullName: 'John Smith (Student Researcher)',
      invitedUserEmail: 'student@slr.local',
      invitedByUserId: 'admin_user',
      invitedByUserFullName: 'Admin Reviewer',
      status: 1, // Pending (Shows up in user invitations page!)
      role: 'REVIEWER',
      expiredAt: pastDays(-7),
      createdAt: pastDays(2),
    },
    {
      id: 'inv_003',
      projectId: p1Id,
      projectTitle: 'Systematic Literature Review on AI-assisted Software Engineering',
      invitedUserId: 'reviewer_test_3',
      invitedUserFullName: 'Test Reviewer 3',
      invitedUserEmail: 'reviewer3@slr.local',
      invitedByUserId: 'leader_user',
      invitedByUserFullName: 'Dr. Alex Morgan (Project Leader)',
      status: 1, // Pending
      role: 'REVIEWER',
      expiredAt: pastDays(-5),
      createdAt: pastDays(1),
    },
  ];

  for (const inv of invitations) {
    await db.collection('invitations').doc(inv.id).set(inv);
  }

  // =========================================================================
  // 7. USER NOTIFICATIONS
  // =========================================================================
  logger.info('🔔 Seeding User Notifications...');

  const notificationsByUserId: Record<string, Array<{ type: string; title: string; message: string; projectId?: string; read: boolean; daysAgo: number }>> = {
    leader_user: [
      {
        type: 'SCREENING_CONFLICT',
        title: '⚠️ Screening Conflict Needs Resolution',
        message: 'Reviewers disagree on paper "Systematic Evaluation of Chain-of-Thought Prompting for Unit Test Generation". As Project Leader, please review and resolve the conflict.',
        projectId: p1Id,
        read: false,
        daysAgo: 1,
      },
      {
        type: 'DEDUPLICATION_ALERT',
        title: 'New Duplicate Pair Detected',
        message: '1 duplicate candidate pair was automatically flagged with 98% confidence score in project AI-assisted Software Engineering.',
        projectId: p1Id,
        read: false,
        daysAgo: 2,
      },
      {
        type: 'MEMBER_JOINED',
        title: 'New Member Joined Project',
        message: 'Jane Doe accepted the invitation to join "AI-assisted Software Engineering" as Senior Reviewer.',
        projectId: p1Id,
        read: true,
        daysAgo: 15,
      },
    ],
    reviewer_user: [
      {
        type: 'PAPER_ASSIGNMENT',
        title: 'Papers Assigned for Title & Abstract Screening',
        message: 'You have been assigned 10 papers to screen in project "AI-assisted Software Engineering".',
        projectId: p1Id,
        read: false,
        daysAgo: 3,
      },
      {
        type: 'PROJECT_INVITATION',
        title: 'Project Invitation: Microservices Architecture Patterns',
        message: 'Admin Reviewer invited you to join "Microservices Architecture Patterns: A Multivocal Literature Review".',
        projectId: p2Id,
        read: true,
        daysAgo: 5,
      },
    ],
    admin_user: [
      {
        type: 'SYSTEM_AUDIT',
        title: 'System Database Seeding Finished',
        message: 'Database was successfully seeded with comprehensive test projects, papers, and checklists.',
        read: false,
        daysAgo: 0,
      },
      {
        type: 'PROJECT_CREATED',
        title: 'New Project Created',
        message: 'Project "AI-assisted Software Engineering" was created by Dr. Alex Morgan.',
        projectId: p1Id,
        read: true,
        daysAgo: 45,
      },
    ],
    student_user: [
      {
        type: 'PROJECT_INVITATION',
        title: 'Invitation: Microservices Architecture Patterns',
        message: 'You have a pending invitation to participate as Reviewer in "Microservices Architecture Patterns".',
        projectId: p2Id,
        read: false,
        daysAgo: 2,
      },
    ],
  };

  for (const [userId, notifs] of Object.entries(notificationsByUserId)) {
    for (let i = 0; i < notifs.length; i++) {
      const notif = notifs[i];
      const notifId = `notif_${userId}_${i + 1}`;
      await db.collection('users').doc(userId).collection('notifications').doc(notifId).set({
        id: notifId,
        userId,
        projectId: notif.projectId || null,
        type: notif.type,
        title: notif.title,
        message: notif.message,
        read: notif.read,
        createdAt: pastHours(notif.daysAgo * 24 + i * 2),
      });
    }
  }

  // =========================================================================
  // 8. AUDIT LOGS (Global & Project-level)
  // =========================================================================
  logger.info('📜 Seeding Comprehensive Audit Logs...');

  const auditLogs = [
    {
      id: 'audit_log_001',
      timestamp: pastHours(1),
      user: 'leader@slr.local',
      action: 'Flagged screening conflict for resolution on paper: "Systematic Evaluation of Chain-of-Thought Prompting"',
      actionType: 'conflict',
      resourceType: 'StudySelection',
      resourceId: 'paper_conflict_prompt_2024',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
      importance: 'high',
      oldValue: { isConflict: false },
      newValue: { isConflict: true, stage: 'TITLE_ABSTRACT' },
      projectId: p1Id,
    },
    {
      id: 'audit_log_002',
      timestamp: pastHours(3),
      user: 'reviewer@slr.local',
      action: 'Submitted Full-text Screening decision: INCLUDE for "Evaluating Large Language Models Trained on Code"',
      actionType: 'review',
      resourceType: 'PaperScreening',
      resourceId: 'paper_codex_2021',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
      importance: 'normal',
      oldValue: { stage: 'TITLE_ABSTRACT', status: 'SCREENING_FULL_TEXT' },
      newValue: { stage: 'FULL_TEXT', status: 'INCLUDED' },
      projectId: p1Id,
    },
    {
      id: 'audit_log_003',
      timestamp: pastHours(6),
      user: 'reviewer@slr.local',
      action: 'Submitted Quality Assessment Score (7.5/8) for paper: "SWE-bench"',
      actionType: 'update',
      resourceType: 'QualityAssessment',
      resourceId: 'paper_swe_bench_2024',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
      importance: 'normal',
      oldValue: null,
      newValue: { totalScore: 7.5, reviewerId: 'reviewer_user' },
      projectId: p1Id,
    },
    {
      id: 'audit_log_004',
      timestamp: pastHours(12),
      user: 'admin@slr.local',
      action: 'Executed automated deduplication job. 1 candidate duplicate pair detected.',
      actionType: 'deduplicate',
      resourceType: 'Deduplication',
      resourceId: pair1Id,
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'normal',
      oldValue: null,
      newValue: { confidenceScore: 0.98, pairId: pair1Id },
      projectId: p1Id,
    },
    {
      id: 'audit_log_005',
      timestamp: pastHours(24),
      user: 'leader@slr.local',
      action: 'Generated and published PRISMA 2020 Flow Diagram Report v2026.1',
      actionType: 'export',
      resourceType: 'PrismaReport',
      resourceId: prismaReportId,
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0',
      importance: 'high',
      oldValue: null,
      newValue: { totalIncluded: 6, totalScreened: 15 },
      projectId: p1Id,
    },
    {
      id: 'audit_log_006',
      timestamp: pastHours(48),
      user: 'admin@slr.local',
      action: 'Added Master Search Source: "ACM Digital Library"',
      actionType: 'create',
      resourceType: 'MasterSource',
      resourceId: 'source_acm',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'normal',
      oldValue: null,
      newValue: { sourceName: 'ACM Digital Library', baseUrl: 'https://dl.acm.org' },
    },
    {
      id: 'audit_log_007',
      timestamp: pastHours(72),
      user: 'leader@slr.local',
      action: 'Updated SLR Protocol: Added Research Question RQ3 and refined PICO context',
      actionType: 'update',
      resourceType: 'Protocol',
      resourceId: 'main',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'high',
      oldValue: { questionsCount: 2 },
      newValue: { questionsCount: 3 },
      projectId: p1Id,
    },
    {
      id: 'audit_log_008',
      timestamp: pastHours(96),
      user: 'admin@slr.local',
      action: 'Created new project: "Systematic Literature Review on AI-assisted Software Engineering"',
      actionType: 'create',
      resourceType: 'Project',
      resourceId: p1Id,
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'high',
      oldValue: null,
      newValue: { id: p1Id, code: 'AISE26', ownerId: 'leader_user' },
      projectId: p1Id,
    },
  ];

  for (const log of auditLogs) {
    await db.collection('auditLogs').doc(log.id).set(log);
    if (log.projectId) {
      await db.collection('projects').doc(log.projectId).collection('auditLogs').doc(log.id).set(log);
    }
  }

  logger.info('🎉 =========================================================================');
  logger.info('✅ DATABASE SEEDED SUCCESSFULLY WITH COMPREHENSIVE DATA:');
  logger.info(`   - Users: 9 accounts (Admin, Leader, Senior Reviewer, Test Reviewers 1-5, Student)`);
  logger.info(`   - Projects: 3 projects (Screening Active, Identification In-Progress, Completed)`);
  logger.info(`   - Papers: 16+ primary studies covering all states (INCLUDED, SCREENING, CONFLICT, EXCLUDED, DUPLICATE, IMPORTED)`);
  logger.info(`   - Screening Decisions: Votes, conflict pair, comments, exclusion reasons`);
  logger.info(`   - Quality Assessments: Kitchenham evaluation criteria & scores`);
  logger.info(`   - Synthesis: Thematic analysis strategies & themes with color codes`);
  logger.info(`   - PRISMA 2020: Flow diagram data & official report`);
  logger.info(`   - Deduplication: Pending duplicate pair with 98% match`);
  logger.info(`   - Master Sources: 12 academic databases with logos and links`);
  logger.info(`   - Exclusion Reason Library: 8 standard reasons`);
  logger.info(`   - Checklist Templates: PRISMA 2020 & Kitchenham Guidelines`);
  logger.info(`   - Notifications & Invitations: Unread alerts and pending invites`);
  logger.info(`   - Audit Trail: Realistic activity logs across roles and resources`);
  logger.info('🎉 =========================================================================');
}

// Allow direct CLI execution: `tsx src/scripts/seed.ts`
if (process.argv[1]?.includes('seed')) {
  seedDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

import { db, auth } from '../config/firebase.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

export async function seedDatabase() {
  logger.info('🌱 Starting database seeding...');

  if (!env.SEED_ADMIN_PASSWORD || !env.SEED_REVIEWER_PASSWORD) {
    throw new Error('SEED_ADMIN_PASSWORD and SEED_REVIEWER_PASSWORD must be set before seeding');
  }

  const now = new Date().toISOString();

  // 1. Seed Users
  const adminUser = {
    uid: 'admin_user',
    email: 'admin@slr.local',
    displayName: 'Admin Reviewer',
    username: 'admin',
    globalRole: 'ADMIN',
    createdAt: now,
    updatedAt: now,
  };

  const reviewerUser = {
    uid: 'reviewer_user',
    email: 'reviewer@slr.local',
    displayName: 'Jane Doe (Reviewer)',
    username: 'janedoe',
    globalRole: 'USER',
    createdAt: now,
    updatedAt: now,
  };

  const leaderUser = {
    uid: 'leader_user',
    email: 'leader@slr.local',
    displayName: 'Project Leader',
    username: 'leader',
    globalRole: 'USER',
    createdAt: now,
    updatedAt: now,
  };

  await db.collection('users').doc(adminUser.uid).set(adminUser);
  await db.collection('users').doc(reviewerUser.uid).set(reviewerUser);
  await db.collection('users').doc(leaderUser.uid).set(leaderUser);

  // Try creating in Firebase Auth if supported (ignoring error if already exists or in emulator)
  try {
    await auth.createUser({
      uid: adminUser.uid,
      email: adminUser.email,
      displayName: adminUser.displayName,
      password: env.SEED_ADMIN_PASSWORD,
    });
  } catch (e) {
    // Ignore if exists
  }

  try {
    await auth.createUser({
      uid: reviewerUser.uid,
      email: reviewerUser.email,
      displayName: reviewerUser.displayName,
      password: env.SEED_REVIEWER_PASSWORD,
    });
  } catch (e) {
    // Ignore if exists
  }

  try {
    await auth.createUser({
      uid: leaderUser.uid,
      email: leaderUser.email,
      displayName: leaderUser.displayName,
      password: env.SEED_REVIEWER_PASSWORD,
    });
  } catch (e) {
    // Ignore if exists
  }

  // 2. Seed Projects
  const project1Id = 'proj_ai_se_2026';
  const project1Ref = db.collection('projects').doc(project1Id);

  await project1Ref.set({
    id: project1Id,
    name: 'Systematic Literature Review on AI-assisted Software Engineering',
    description: 'A comprehensive review examining the adoption, efficacy, and challenges of LLMs in software development workflows.',
    domain: 'Computer Science / Software Engineering',
    status: 'SCREENING',
    ownerId: leaderUser.uid,
    memberUserIds: [adminUser.uid, leaderUser.uid, reviewerUser.uid],
    createdAt: now,
    updatedAt: now,
  });

  // Project Members
  await project1Ref.collection('members').doc(adminUser.uid).set({
    userId: adminUser.uid,
    role: 'OWNER',
    email: adminUser.email,
    joinedAt: now,
  });

  await project1Ref.collection('members').doc(reviewerUser.uid).set({
    userId: reviewerUser.uid,
    role: 'REVIEWER',
    email: reviewerUser.email,
    joinedAt: now,
  });

  await project1Ref.collection('members').doc(leaderUser.uid).set({
    userId: leaderUser.uid,
    role: 'OWNER',
    email: leaderUser.email,
    fullName: leaderUser.displayName,
    joinedAt: now,
  });

  // Protocol
  await project1Ref.collection('protocol').doc('main').set({
    researchQuestions: [
      {
        id: 'rq1',
        code: 'RQ1',
        question: 'What AI techniques and LLM models are most commonly evaluated for automated code generation?',
        rationale: 'To map out the technological landscape used in recent empirical studies.',
      },
      {
        id: 'rq2',
        code: 'RQ2',
        question: 'What metrics and benchmarks are used to measure the correctness and security of AI-generated code?',
        rationale: 'To understand evaluation rigor and standard practices in literature.',
      },
    ],
    pico: {
      population: ['Software Engineers', 'Developers', 'Open-source codebases'],
      intervention: ['Large Language Models', 'GitHub Copilot', 'Code Llama', 'Claude'],
      comparison: ['Manual programming', 'Rule-based code synthesis', 'Traditional IDE autocomplete'],
      outcome: ['Code correctness', 'Developer productivity', 'Security vulnerabilities', 'Test pass rate'],
      context: ['Industry software projects and empirical academic benchmarks'],
    },
    inclusionCriteria: [
      { id: 'ic1', code: 'IC1', description: 'Peer-reviewed studies or high-impact preprints published from 2021 to 2026.' },
      { id: 'ic2', code: 'IC2', description: 'Empirically evaluates code synthesis or repair using generative models.' },
    ],
    exclusionCriteria: [
      { id: 'ec1', code: 'EC1', description: 'Non-English language publications.' },
      { id: 'ec2', code: 'EC2', description: 'Short position papers or editorials under 4 pages without empirical experiments.' },
    ],
    updatedAt: now,
  });

  // Sample Papers
  const papers = [
    {
      id: 'paper_1',
      projectId: project1Id,
      title: 'Evaluating Large Language Models Trained on Code',
      normalizedTitle: 'evaluating large language models trained on code',
      abstract: 'We introduce Codex, a GPT language model fine-tuned on publicly available code from GitHub, and study its Python code-writing capabilities.',
      authors: ['Mark Chen', 'Jerry Tworek', 'Heewoo Jun'],
      doi: '10.48550/arXiv.2107.03374',
      normalizedDoi: '10.48550/arxiv.2107.03374',
      year: 2021,
      journal: 'arXiv preprint',
      source: 'SEMANTIC_SCHOLAR',
      status: 'INCLUDED',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'paper_2',
      projectId: project1Id,
      title: 'An Empirical Evaluation of GitHub Copilot on Code Completion Tasks',
      normalizedTitle: 'an empirical evaluation of github copilot on code completion tasks',
      abstract: 'GitHub Copilot is an AI pair programmer that helps developers write code faster. In this paper we evaluate its accuracy on HumanEval.',
      authors: ['Alice Johnson', 'Bob Miller'],
      doi: '10.1145/3510003.3510050',
      normalizedDoi: '10.1145/3510003.3510050',
      year: 2022,
      journal: 'ICSE 2022',
      source: 'SEMANTIC_SCHOLAR',
      status: 'SCREENING_FULL_TEXT',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'paper_3',
      projectId: project1Id,
      title: 'A Systematic Survey on Automated Program Repair in the Era of LLMs',
      normalizedTitle: 'a systematic survey on automated program repair in the era of llms',
      abstract: 'This survey investigates over 120 papers applying generative transformers for automated software bug localization and repair.',
      authors: ['Charlie Davis', 'David Wilson'],
      doi: '10.1109/TSE.2023.3289012',
      normalizedDoi: '10.1109/tse.2023.3289012',
      year: 2023,
      journal: 'IEEE Transactions on Software Engineering',
      source: 'CROSSREF',
      status: 'SCREENING_TITLE_ABSTRACT',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'paper_4',
      projectId: project1Id,
      title: 'Position Paper: The Ethical Implications of AI Generated Code',
      normalizedTitle: 'position paper the ethical implications of ai generated code',
      abstract: 'Short philosophical essay discussing copyright and liability in automated programming.',
      authors: ['Eve Adams'],
      year: 2022,
      journal: 'Tech Ethics Workshop',
      source: 'MANUAL',
      status: 'EXCLUDED',
      isDuplicate: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const paper of papers) {
    await project1Ref.collection('papers').doc(paper.id).set(paper);
  }

  // Project 2
  const project2Id = 'proj_microservices_2026';
  const project2Ref = db.collection('projects').doc(project2Id);

  await project2Ref.set({
    id: project2Id,
    name: 'Microservices Architecture Patterns: A Multivocal Literature Review',
    description: 'Investigating trade-offs in cloud-native microservices decomposition and distributed transaction management.',
    domain: 'Software Architecture & Cloud Computing',
    status: 'IDENTIFICATION',
    ownerId: adminUser.uid,
    memberUserIds: [adminUser.uid],
    createdAt: now,
    updatedAt: now,
  });

  await project2Ref.collection('members').doc(adminUser.uid).set({
    userId: adminUser.uid,
    role: 'OWNER',
    email: adminUser.email,
    joinedAt: now,
  });

  // 4. Seed Audit Logs
  const auditLogs = [
    {
      id: 'audit_log_001',
      timestamp: new Date(Date.now() - 1000 * 60 * 10).toISOString(),
      user: adminUser.email,
      action: 'Created Project: AI-assisted Software Engineering',
      actionType: 'create',
      resourceType: 'Project',
      resourceId: project1Id,
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'high',
      oldValue: null,
      newValue: { id: project1Id, name: 'AI-assisted Software Engineering' },
      projectId: project1Id,
    },
    {
      id: 'audit_log_002',
      timestamp: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
      user: reviewerUser.email,
      action: 'Screened Paper: Prompt Engineering for Code Synthesis',
      actionType: 'review',
      resourceType: 'PaperScreening',
      resourceId: 'paper_001',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'normal',
      oldValue: { status: 'UNSCREENED' },
      newValue: { status: 'INCLUDED', rationale: 'Direct empirical relevance to RQ1' },
      projectId: project1Id,
    },
    {
      id: 'audit_log_003',
      timestamp: new Date(Date.now() - 1000 * 60 * 40).toISOString(),
      user: adminUser.email,
      action: 'Updated Protocol Research Questions',
      actionType: 'update',
      resourceType: 'Protocol',
      resourceId: 'main',
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'normal',
      oldValue: null,
      newValue: { questionsCount: 2 },
      projectId: project1Id,
    },
    {
      id: 'audit_log_004',
      timestamp: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
      user: 'admin@slr.local',
      action: 'Exported PRISMA Flow Diagram Data',
      actionType: 'export',
      resourceType: 'PrismaFlow',
      resourceId: project1Id,
      status: 'Success',
      ipAddress: '127.0.0.1',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      importance: 'normal',
      oldValue: null,
      newValue: { format: 'csv', totalRecords: 2 },
      projectId: project1Id,
    },
  ];

  for (const log of auditLogs) {
    await db.collection('auditLogs').doc(log.id).set(log);
    if (log.projectId) {
      await db.collection('projects').doc(log.projectId).collection('auditLogs').doc(log.id).set(log);
    }
  }

  logger.info('✅ Database seeded successfully with test users, projects, protocols, sample literature papers, and audit logs!');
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

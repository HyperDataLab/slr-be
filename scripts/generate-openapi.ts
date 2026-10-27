import fs from 'node:fs';
import path from 'node:path';

const projectRoot = process.cwd();
const sourceRoot = path.join(projectRoot, 'src');
const routesFile = path.join(sourceRoot, 'routes.ts');
const outputFile = path.join(sourceRoot, 'config', 'generated-openapi.json');

const routeFiles = new Map<string, string>();
const routeSourceFiles = fs.readdirSync(path.join(sourceRoot, 'modules'), { recursive: true })
  .filter((file): file is string => file.endsWith('.routes.ts'))
  .map((file) => path.join(sourceRoot, 'modules', file));

for (const file of routeSourceFiles) {
  routeFiles.set(`./${path.relative(sourceRoot, file).replace(/\\/g, '/').replace(/\.ts$/, '')}`, file);
}

const rootSource = fs.readFileSync(routesFile, 'utf8');
const imports = new Map<string, string>();
for (const match of rootSource.matchAll(/import\s+([\s\S]*?)\s+from\s+['"](\.[^'"]+)\.js['"]/g)) {
  const identifiers = [...match[1].matchAll(/\b([A-Za-z][A-Za-z0-9]*)\b/g)]
    .map((item) => item[1])
    .filter((name) => !['as', 'from', 'type'].includes(name));
  const file = routeFiles.get(match[2]);
  if (file) for (const identifier of identifiers) imports.set(identifier, file);
}

const paths = new Map<string, Record<string, unknown>>();
const tagForPath = (routePath: string) => {
  const under = (prefix: string) => routePath === prefix || routePath.startsWith(`${prefix}/`);
  if (under('/agent/v1') || under('/admin/agents') || /^\/projects\/\{[^/]+\}\/(?:agents|ai-review)(?:\/|$)/.test(routePath)) return 'AI Agents';
  if (under('/admin/repository-api-clients') || under('/public/v1/repository')) return 'Research Repository';
  if (/^\/\{id\}(?:\/|$)/.test(routePath)) return 'Projects & Members';
  if (under('/auth') || under('/users') || under('/invitations') || under('/notifications')) return 'Accounts & Access';
  const projectResource = routePath.match(/^\/projects?\/\{[^/]+\}\/([^/]+)/)?.[1];
  if (projectResource === 'papers') return 'Papers & Full Text';
  if (projectResource === 'data-extraction' || projectResource === 'extraction') return 'Data Extraction';
  if (projectResource === 'quality') return 'Quality Assessment';
  if (['study-selection-checklist-template', 'study-selection-checklist-templates', 'screening', 'review-processes'].includes(projectResource || '')) return 'Study Selection';
  if (['search', 'search-sources', 'sources', 'master-sources', 'filter-settings', 'filter-metadata'].includes(projectResource || '')) return 'Literature Search';
  if (['protocol', 'research-questions', 'picos', 'picocs', 'ai', 'ai-setup', 'dates'].includes(projectResource || '')) return 'Protocol & Criteria';
  if (projectResource === 'deduplication' || projectResource === 'duplicate-pairs') return 'Papers & Full Text';
  if (projectResource === 'synthesis' || projectResource === 'prisma') return 'Synthesis';
  if (under('/projects') || under('/project')) return 'Projects & Members';
  if (under('/core-govern') || under('/research-questions') || under('/selection-criteria')) return 'Protocol & Criteria';
  if (under('/study-selection') || under('/identification-processes') || under('/checklist') || under('/checklist-templates') || under('/study-selection-checklist-templates')) return 'Study Selection';
  if (under('/data-extraction')) return 'Data Extraction';
  if (under('/quality-assessment')) return 'Quality Assessment';
  if (under('/synthesis')) return 'Synthesis';
  if (under('/papers') || under('/paper-fulltext') || under('/candidate-papers') || under('/public/papers') || under('/upload')) return 'Papers & Full Text';
  if (under('/public')) return 'Paper Analysis';
  if (under('/works') || under('/search-sources') || under('/master-sources') || under('/admin/master-sources') || under('/sources') || under('/filter-settings') || under('/filter-metadata')) return 'Literature Search';
  if (under('/reviews') || under('/exclusion-reason-libraries')) return 'Screening & Review';
  if (under('/audit-logs') || under('/auditlog')) return 'Audit Logs';
  return 'System';
};

const addRoutes = (source: string, prefix: string, onlyRouter?: string) => {
  const routePattern = /\b(router|[A-Za-z][A-Za-z0-9]*Router|adminAgentRoutes|projectAgentRoutes|reviewerAgentRoutes|externalAgentRoutes)\.(get|post|put|patch|delete|options|head)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of source.matchAll(routePattern)) {
    if (onlyRouter && match[1] !== onlyRouter) continue;
    const method = match[2];
    const routePath = `${prefix}/${match[3]}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    const openApiPath = routePath.replace(/:([A-Za-z0-9_]+)(?:\([^)]*\))?/g, '{$1}');
    const operations = paths.get(openApiPath) || {};
    const currentMarkdown = method === 'get' && openApiPath.endsWith('/papers/{paperId}/fulltext-markdown');
    const agentTaskList = method === 'get' && openApiPath === '/agent/v1/tasks';
    const agentTaskDetail = method === 'get' && openApiPath === '/agent/v1/tasks/{taskId}';
    const agentTaskMarkdown = method === 'get' && openApiPath === '/agent/v1/tasks/{taskId}/markdown';
    const agentTaskResult = method === 'post' && openApiPath === '/agent/v1/tasks/{taskId}/result';
    const reviewerTaskCreate = method === 'post' && /\/ai-review\/agents\/\{agentId\}\/tasks$/.test(openApiPath);
    const ownerScreeningAccess = method === 'post' && /\/agents\/\{agentId\}\/screening-access$/.test(openApiPath);
    const ownerScreeningTask = method === 'post' && /\/agents\/\{agentId\}\/screening-tasks$/.test(openApiPath);
    const ownerScreeningTaskDelete = method === 'delete' && openApiPath === '/projects/{projectId}/agents/{agentId}/tasks/{taskId}';
    const reviewerTaskDelete = method === 'delete' && openApiPath === '/projects/{projectId}/ai-review/agents/{agentId}/tasks/{taskId}';
    const ownerScreeningToken = method === 'get' && openApiPath === '/projects/{projectId}/agents/{agentId}/token';
    operations[method] = {
      tags: [tagForPath(openApiPath)],
      summary: currentMarkdown ? 'Get the current GROBID full-text Markdown'
        : agentTaskList ? 'List project-scoped agent screening tasks by review stage'
          : agentTaskDetail ? 'Get a stage-specific screening task and review context'
            : agentTaskMarkdown ? 'Get full-text Markdown for a Full Text screening task'
              : agentTaskResult ? 'Submit an advisory screening recommendation'
                : reviewerTaskCreate ? 'Create a stage-specific AI screening task for an assigned paper'
                  : ownerScreeningAccess ? 'Connect an AI agent for project-scoped advisory screening'
                    : ownerScreeningTask ? 'Create a project leader AI screening task'
                    : ownerScreeningTaskDelete ? 'Remove a pending project leader AI screening task'
                      : reviewerTaskDelete ? 'Remove a pending reviewer-owned AI task'
                        : ownerScreeningToken ? 'Get the active project screening agent token'
          : `${method.toUpperCase()} ${openApiPath}`,
      ...(agentTaskList ? {
        description: 'Returns paginated tasks scoped to the agent token, including paper title, abstract, and keywords (string array or null when unavailable). Optional stage=TITLE_ABSTRACT|FULL_TEXT filters tasks by round. Round 1 treats insufficient summary evidence as unclear; Round 2 requires completed full-text evidence. AI recommendations are advisory and never count as human votes.',
        parameters: [
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
          { name: 'cursor', in: 'query', required: false, schema: { type: 'string', description: 'Cursor returned for this project/reviewer scope and stage filter.' } },
          { name: 'stage', in: 'query', required: false, schema: { type: 'string', enum: ['TITLE_ABSTRACT', 'FULL_TEXT'] } },
        ],
      } : {}),
      ...(agentTaskDetail ? { description: 'Returns protocol snapshot, paper title, abstract, keywords (string array or null), and reviewPolicy. At TITLE_ABSTRACT, use only title/abstract/known keywords and treat insufficient evidence as unclear. Fetch Markdown only for FULL_TEXT. Returns 409 TASK_STAGE_INACTIVE for a pending task after the paper moves to another stage.' } : {}),
      ...(agentTaskMarkdown ? { description: 'Returns Markdown only for a FULL_TEXT screening task with a COMPLETED source revision. PENDING/PROCESSING returns 202 with Retry-After; PARTIAL or unavailable content returns 409 FULLTEXT_UNAVAILABLE. TITLE_ABSTRACT tasks receive 409 FULLTEXT_STAGE_REQUIRED.' } : {}),
      ...(agentTaskResult ? { description: 'Accepts only canonical stage-specific recommendations and stores them as ADVISORY_RECOMMENDATION with consensusEligible=false. Round 1 rejects INCLUDE. Round 2 waits during PENDING/PROCESSING, rejects conclusions for PARTIAL content, and permits only UNCERTAIN when full text is failed or unavailable. Does not create or change a human screening vote.' } : {}),
      ...(reviewerTaskCreate ? { description: 'Create a screening recommendation task for a paper assigned to the authenticated reviewer. The paper must still be in the requested stage. FULL_TEXT tasks require Title & Abstract eligibility and an attached PDF; completed extraction must have a COMPLETED full-text source.' } : {}),
      ...(ownerScreeningAccess ? { description: 'Connect an agent to the project-owner screening workspace and issue a project-scoped token with screening:leader capability. This capability is separate from extraction:leader and cannot access reviewer-owned tasks.' } : {}),
      ...(ownerScreeningTask ? { description: 'Create an advisory screening task for a project paper at the requested active stage. The task has no reviewerId and its result is never a human vote or quorum input. FULL_TEXT requires an attached PDF and a COMPLETED Markdown source if extraction has completed.' } : {}),
      ...(ownerScreeningTaskDelete ? { description: 'Delete only a project-scoped screening task with ASSIGNED status and no submitted result. Reviewer-owned and completed tasks cannot be deleted through this endpoint.' } : {}),
      ...(reviewerTaskDelete ? { description: 'Delete a task owned by the authenticated reviewer. Completed tasks cannot be removed.' } : {}),
      ...(ownerScreeningToken ? { description: 'Return the active project-scoped agent token only when the authenticated project owner has screening:leader capability. Round 1 and Round 2 share this token; task stage determines the round.' } : {}),
      ...(reviewerTaskCreate ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['paperId'],
                properties: {
                  paperId: { type: 'string', minLength: 1, maxLength: 160 },
                  stage: { type: 'string', enum: ['TITLE_ABSTRACT', 'FULL_TEXT'], default: 'TITLE_ABSTRACT' },
                  taskKind: { type: 'string', enum: ['screening', 'extraction'], default: 'screening' },
                  instructions: { type: 'string', maxLength: 5000 },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
      ...(ownerScreeningTask ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['paperId'],
                properties: {
                  paperId: { type: 'string', minLength: 1, maxLength: 160 },
                  stage: { type: 'string', enum: ['TITLE_ABSTRACT', 'FULL_TEXT'], default: 'TITLE_ABSTRACT' },
                  taskKind: { type: 'string', enum: ['screening'], default: 'screening' },
                  instructions: { type: 'string', maxLength: 5000 },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
      ...(agentTaskResult ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['decision', 'reasoning'],
                properties: {
                  decision: { type: 'string', minLength: 1, maxLength: 100, description: 'Stage-specific canonical recommendations only. TITLE_ABSTRACT: ADVANCE_TO_FULL_TEXT, EXCLUDE, UNCERTAIN. FULL_TEXT: INCLUDE, EXCLUDE, UNCERTAIN. INCLUDE is not a TITLE_ABSTRACT alias.' },
                  reasoning: { type: 'string', minLength: 1, maxLength: 16000 },
                  data: { type: 'object', additionalProperties: true },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
      security: openApiPath.startsWith('/public/') ? [{ publicApiKey: [] }] : openApiPath.startsWith('/agent/v1/') ? [{ agentToken: [] }] : [{ bearerAuth: [] }],
      responses: currentMarkdown ? {
        '202': { description: 'Extraction is pending; retry after the indicated delay' },
        '303': { description: 'Redirect to the latest Cloudinary Markdown asset' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden' },
        '404': { description: 'Paper or PDF not found' },
        '409': { description: 'Extraction failed or full-text Markdown is unavailable' },
      } : reviewerTaskCreate ? {
        '201': { description: 'Stage-specific advisory task created' },
        '400': { description: 'Invalid task input or review stage' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Paper is not assigned to this reviewer' },
        '404': { description: 'Paper or project not found' },
        '409': { description: 'TASK_STAGE_INACTIVE, FULLTEXT_STAGE_NOT_READY, FULLTEXT_NOT_AVAILABLE, FULLTEXT_UNAVAILABLE, or agent access disabled' },
      } : agentTaskDetail ? {
        '200': { description: 'Stage-specific task context' },
        '401': { description: 'Unauthorized' },
        '404': { description: 'Task is outside this agent token scope' },
        '409': { description: 'TASK_STAGE_INACTIVE' },
      } : agentTaskResult ? {
        '200': { description: 'Advisory recommendation saved; no human vote is created' },
        '400': { description: 'Invalid stage-specific decision or result body' },
        '401': { description: 'Unauthorized' },
        '404': { description: 'Task is outside this agent token scope' },
        '409': { description: 'Task already completed, TASK_STAGE_INACTIVE, FULLTEXT_PROCESSING, FULLTEXT_UNAVAILABLE, or wrong task kind' },
      } : agentTaskMarkdown ? {
        '200': { description: 'Full-text Markdown body' },
        '202': { description: 'Extraction is pending; retry after Retry-After' },
        '401': { description: 'Unauthorized' },
        '404': { description: 'Task, paper, or PDF not found' },
        '409': { description: 'FULLTEXT_STAGE_REQUIRED or PARTIAL/failed/unavailable full-text content (FULLTEXT_UNAVAILABLE)' },
        '502': { description: 'Markdown asset could not be retrieved' },
      } : ownerScreeningTaskDelete || reviewerTaskDelete ? {
        '204': { description: 'Pending AI screening task removed' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'No access to this project or agent task scope' },
        '404': { description: 'Task not found in this project scope' },
        '409': { description: 'Only pending tasks without a submitted result can be removed' },
      } : {
        '200': { description: 'Successful response' },
        '400': { description: 'Bad request' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden' },
        '404': { description: 'Not found' },
      },
    };
    paths.set(openApiPath, operations);
  }
};

for (const match of rootSource.matchAll(/router\.use\(\s*(?:['"]([^'"]+)['"]\s*,\s*)?([A-Za-z][A-Za-z0-9]*)/g)) {
  const prefix = match[1] || '';
  const file = imports.get(match[2]);
  if (file) addRoutes(fs.readFileSync(file, 'utf8'), prefix, ['adminAgentRoutes', 'projectAgentRoutes', 'reviewerAgentRoutes', 'externalAgentRoutes'].includes(match[2]) ? match[2] : undefined);
}

addRoutes(rootSource, '');
addRoutes(fs.readFileSync(path.join(sourceRoot, 'modules', 'paper-import', 'public-paper-import.routes.ts'), 'utf8'), '/public/papers');

const document = {
  openapi: '3.0.3',
  info: {
    title: 'Systematic Literature Review API',
    version: '1.0.0',
    description: 'Automatically generated inventory of all Express API routes.',
  },
  tags: [
    { name: 'Accounts & Access', description: 'Authentication, users, invitations, notifications, and account access.' },
    { name: 'Projects & Members', description: 'Project lifecycle, membership, and project-level administration.' },
    { name: 'Literature Search', description: 'Search providers, source configuration, and search metadata.' },
    { name: 'Papers & Full Text', description: 'Paper import, PDFs, full-text processing, and paper discovery.' },
    { name: 'Paper Analysis', description: 'Public analysis-run submission and retrieval endpoints.' },
    { name: 'Research Repository', description: 'Canonical repository, partner API clients, taxonomy, metadata, and artifacts.' },
    { name: 'AI Agents', description: 'Agent catalog, credentials, tasks, and project-scoped agent APIs.' },
    { name: 'Study Selection', description: 'Checklists, study selection setup, and review workflow.' },
    { name: 'Screening & Review', description: 'Screening decisions, reviewer assignments, and review records.' },
    { name: 'Protocol & Criteria', description: 'Protocol, research questions, PICOC, and selection criteria.' },
    { name: 'Data Extraction', description: 'Extraction forms, tasks, results, and consensus.' },
    { name: 'Quality Assessment', description: 'Quality criteria, assessment runs, and resolutions.' },
    { name: 'Synthesis', description: 'Synthesis, PRISMA, and reporting operations.' },
    { name: 'Audit Logs', description: 'System audit event queries.' },
    { name: 'System', description: 'Health checks and routes without a more specific feature group.' },
  ],
  paths: Object.fromEntries([...paths.entries()].sort(([left], [right]) => left.localeCompare(right))),
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Firebase user access token' },
      agentToken: { type: 'http', scheme: 'bearer', description: 'Per-agent, per-project, per-reviewer token from the reviewer AI workspace; leader extraction credentials use a separate capability' },
      publicApiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
  },
};

fs.writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`);
console.log(`Generated ${paths.size} OpenAPI paths at ${path.relative(projectRoot, outputFile)}`);

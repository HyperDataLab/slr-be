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
const repositoryPathDescriptions: Record<string, string> = {
  '/public/v1/repository/capabilities': 'Return the authenticated Repository API client scopes and allowed project IDs. Requires a valid X-API-Key.',
  '/public/v1/repository/taxonomy': 'List the cached OpenAlex taxonomy. Requires repository:read.',
  '/public/v1/repository/journals': 'List or search OpenAlex journal sources, enrich metadata from Crossref by ISSN, persist the records, and cache first-page results. Omit search to browse journals. Requires repository:read.',
  '/public/v1/repository/taxonomy/sync': 'Start or inspect a full OpenAlex taxonomy sync for the shared repository. Requires repository:write.',
  '/public/v1/repository/taxonomy/{level}/{taxonId}': 'Get one cached taxonomy node. Requires repository:read.',
  '/public/v1/repository/taxonomy/{level}/{taxonId}/children': 'List direct children of a cached taxonomy node. Requires repository:read.',
  '/public/v1/repository/works': 'Search Works already stored in the repository. This endpoint does not search the public Internet. Requires repository:read.',
  '/public/v1/repository/works/batch': 'Return metadata, rights, classification, availability, and optionally artifact manifests for up to 100 Works in one request. Optional provider enrichment is capped at 10 Works. Requires repository:read.',
  '/public/v1/repository/works/facets': 'Return distinct values and counts for requested metadata and taxonomy facet fields over accessible Works, using the same filters as Work search. Results are capped at the scan budget and report truncation. Requires repository:read.',
  '/public/v1/repository/changes': 'List accessible Works whose updatedAt is on or after since. Deletions are not tracked. Requires repository:read.',
  '/public/v1/repository/works/{workId}/classification': 'Update the canonical OpenAlex Topic hierarchy for an existing Work. IDs are validated by taxonomy level. Requires repository:write and resource access.',
  '/public/v1/repository/works/import': 'Import PDF or existing Work PDF/Markdown analysis into the shared SYSTEM_WIDE repository. A target workId permits DOI-free imports that reference an existing sourceArtifactId. Requires repository:write.',
  '/public/v1/repository/works/{workId}': 'Get canonical metadata, identifiers, classification, availability, and metadata provenance. Requires repository:read and resource access.',
  '/public/v1/repository/works/{workId}/metadata': 'Export canonical metadata as JSON, RIS, or BibTeX. Requires repository:read and resource access.',
  '/public/v1/repository/works/{workId}/artifacts': 'List READY artifacts available to this client. Requires repository:read and resource access.',
  '/public/v1/repository/works/{workId}/artifacts/{artifactId}': 'Get an artifact manifest including version and checksum information. Requires repository:read and resource access.',
  '/public/v1/repository/works/{workId}/artifacts/{artifactId}/download': 'Download an authorized artifact through the SLR API. Requires repository:read, artifacts:download, and resource access.',
  '/public/v1/repository/works/{workId}/analysis-runs': 'List recent READY analysis runs that have at least one readable artifact. Requires analysis:read and resource access.',
  '/public/v1/repository/works/{workId}/analysis': 'Return the newest analysis JSON directly for this Work, without the standard response envelope. Requires analysis:read, artifacts:download, and resource access.',
  '/public/v1/repository/works/{workId}/analysis-runs/{runId}': 'Get one READY analysis run, review status, schema version, provenance, and readable artifact links. Requires analysis:read and resource access.',
  '/public/v1/repository/works/{workId}/analysis-runs/{runId}/artifacts/{artifactType}': 'Download analysis JSON, full-text Markdown, full-text mapping JSON, or source PDF attached to a readable run. Requires analysis:read, artifacts:download, and resource access.',
  '/public/v1/repository/analysis-schemas': 'List analysis payload schema versions supported by the repository API. Requires analysis:read.',
  '/public/v1/repository/analysis-schemas/{schemaVersion}': 'Get the JSON Schema for one supported analysis version. Requires analysis:read.',
  '/public/v1/repository/analysis-schemas/{schemaVersion}/example': 'Get a synthetic, non-sensitive example payload for one supported analysis version. Requires analysis:read.',
};
const repositoryQueryParameters: Record<string, Array<Record<string, unknown>>> = {
  '/public/v1/repository/journals': [
    { name: 'search', in: 'query', required: false, schema: { type: 'string', minLength: 2, maxLength: 200, description: 'Optional search term. Omit to browse OpenAlex sources filtered to type=journal.' } },
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 50, default: 25 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string', description: 'Opaque nextCursor from this endpoint; reuse with the same search and limit.' } },
  ],
  '/public/v1/repository/taxonomy': [
    { name: 'level', in: 'query', required: true, schema: { type: 'string', enum: ['domain', 'field', 'subfield', 'topic'] } },
    { name: 'parentId', in: 'query', required: false, schema: { type: 'string', description: 'Optional OpenAlex parent ID or URL.' } },
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string', description: 'ID cursor returned as nextCursor; reuse with the same level and parent.' } },
  ],
  '/public/v1/repository/taxonomy/{level}/{taxonId}/children': [
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string', description: 'ID cursor returned as nextCursor.' } },
  ],
  '/public/v1/repository/works': [
    ...['domainId', 'fieldId', 'subfieldId', 'topicId'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'string', description: 'OpenAlex taxonomy ID or URL.' } })),
    { name: 'q', in: 'query', required: false, schema: { type: 'string', maxLength: 200, description: 'Bibliographic substring search; not full-text search or ranked search.' } },
    { name: 'doi', in: 'query', required: false, schema: { type: 'string' } },
    { name: 'openAlexId', in: 'query', required: false, schema: { type: 'string', description: 'OpenAlex Work ID or URL.' } },
    { name: 'journal', in: 'query', required: false, schema: { type: 'string', description: 'Case-insensitive substring match against journal/venue name.' } },
    { name: 'journalIssn', in: 'query', required: false, schema: { type: 'string', description: 'Exact ISSN match after removing hyphens and whitespace; accepts 7 digits followed by a digit or X.' } },
    ...['language', 'publicationType', 'articleGenre', 'license'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
    { name: 'textMiningAllowed', in: 'query', required: false, schema: { type: 'boolean', description: 'Exact match. Unknown permission values do not match true or false.' } },
    { name: 'updatedSince', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
    ...['yearFrom', 'yearTo'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'integer', minimum: 1000, maximum: 3000 } })),
    ...['hasPdf', 'hasFullText', 'hasAnalysis', 'openAccessOnly'].map((name) => ({
      name,
      in: 'query',
      required: false,
      schema: {
        type: 'boolean',
        ...(name === 'openAccessOnly' ? { description: 'Only include works OpenAlex confirms as open access; records with unknown status are checked from DOI or an exact title match.' } : {}),
      },
    })),
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string', description: 'Opaque nextCursor from the previous page; tied to filters. Cursors do not expire and do not provide snapshot consistency.' } },
  ],
  '/public/v1/repository/works/facets': [
    ...['domainId', 'fieldId', 'subfieldId', 'topicId'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'string', description: 'OpenAlex taxonomy ID or URL.' } })),
    ...['q', 'doi', 'openAlexId', 'journal', 'journalIssn', 'language', 'publicationType', 'articleGenre', 'license', 'updatedSince'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
    ...['yearFrom', 'yearTo'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'integer', minimum: 1000, maximum: 3000 } })),
    ...['hasPdf', 'hasFullText', 'hasAnalysis', 'hasClassification', 'openAccessOnly', 'needsFetcherProcessing', 'textMiningAllowed'].map((name) => ({ name, in: 'query', required: false, schema: { type: 'boolean' } })),
    { name: 'fields', in: 'query', required: false, schema: { type: 'string', description: 'Comma-separated facets: language,publicationType,articleGenre,fieldId,subfieldId,domainId,license,oaStatus,textMiningAllowed.' } },
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 100 } },
  ],
  '/public/v1/repository/changes': [
    { name: 'since', in: 'query', required: true, schema: { type: 'string', format: 'date-time' } },
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
  ],
  '/public/v1/repository/works/{workId}/metadata': [
    { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'ris', 'bibtex'], default: 'json' } },
  ],
  '/public/v1/repository/works/{workId}/artifacts': [
    { name: 'kind', in: 'query', required: false, schema: { type: 'string', enum: ['SOURCE_PDF', 'METADATA_SNAPSHOT', 'GROBID_TEI', 'FULLTEXT_MARKDOWN', 'STRUCTURED_SECTIONS', 'REFERENCES', 'TABLES', 'FIGURES', 'PAPER_ANALYSIS_JSON', 'FETCHER_FULLTEXT_MARKDOWN', 'FETCHER_FULLTEXT_MAPPING'] } },
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50, description: 'The service considers at most the 500 most recent artifact records before filtering.' } },
  ],
  '/public/v1/repository/works/{workId}/analysis-runs': [
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 50, description: 'Recent READY runs only; there is no cursor.' } },
  ],
};
const tagForPath = (routePath: string) => {
  const under = (prefix: string) => routePath === prefix || routePath.startsWith(`${prefix}/`);
  if (under('/agent/v1') || under('/admin/agents') || /^\/projects\/\{[^/]+\}\/(?:agents|ai-review)(?:\/|$)/.test(routePath)) return 'AI Agents';
  if (under('/admin/repository-api-clients') || under('/me/repository-api-keys') || under('/public/v1/repository')) return 'Research Repository';
  if (/^\/\{id\}(?:\/|$)/.test(routePath)) return 'Projects & Members';
  if (under('/auth') || under('/users') || under('/invitations') || under('/notifications')) return 'Accounts & Access';
  if (under('/issue-reports') || under('/admin/issue-reports')) return 'Accounts & Access';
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
    const preauthorizedPaperImport = method === 'post' && [
      '/papers/import/ris',
      '/papers/import/bibtex',
      '/papers/import/pdf',
      '/papers/import/pdf/batch',
    ].includes(openApiPath);
    const projectOwnerUserSearch = method === 'get' && openApiPath === '/users/search';
    const issueReportCreate = method === 'post' && openApiPath === '/issue-reports';
    const issueReportAdminUpdate = method === 'patch' && openApiPath === '/admin/issue-reports/{reportId}';
    const selfServiceApiKey = openApiPath === '/me/repository-api-keys' || openApiPath.startsWith('/me/repository-api-keys/');
    const selfServiceApiKeyCreate = method === 'post' && openApiPath === '/me/repository-api-keys';
    const selfServiceApiKeyUpdate = method === 'patch' && openApiPath === '/me/repository-api-keys/{keyId}';
    const agentTaskList = method === 'get' && openApiPath === '/agent/v1/tasks';
    const agentTaskDetail = method === 'get' && openApiPath === '/agent/v1/tasks/{taskId}';
    const agentTaskMarkdown = method === 'get' && openApiPath === '/agent/v1/tasks/{taskId}/markdown';
    const agentTaskResult = method === 'post' && openApiPath === '/agent/v1/tasks/{taskId}/result';
    const reviewerTaskCreate = method === 'post' && /\/ai-review\/agents\/\{agentId\}\/tasks$/.test(openApiPath);
    const ownerScreeningAccess = method === 'post' && /\/agents\/\{agentId\}\/screening-access$/.test(openApiPath);
    const ownerScreeningTask = method === 'post' && /\/agents\/\{agentId\}\/screening-tasks$/.test(openApiPath);
    const ownerScreeningTaskDelete = method === 'delete' && openApiPath === '/projects/{projectId}/agents/{agentId}/tasks/{taskId}';
    const reviewerTaskDelete = method === 'delete' && openApiPath === '/projects/{projectId}/ai-review/agents/{agentId}/tasks/{taskId}';
    const repositoryImport = method === 'post' && openApiPath === '/public/v1/repository/works/import';
    const repositoryBatch = method === 'post' && openApiPath === '/public/v1/repository/works/batch';
    const repositoryClassification = method === 'patch' && openApiPath === '/public/v1/repository/works/{workId}/classification';
    const publicProjectList = method === 'get' && openApiPath === '/public/papers/projects';
    const publicProjectUpload = openApiPath === '/public/papers/upload-signature' || openApiPath === '/public/papers/finalize-upload' || openApiPath === '/public/papers/upload-pdf';
    const projectAnalysisRun = openApiPath.startsWith('/public/projects/') && openApiPath.includes('/analysis-runs');
    const projectAnalysisRunCreate = method === 'post' && projectAnalysisRun;
    const publicKeyPermissionDescription = publicProjectList
      ? 'Repository API client keys require project:read and return only allowedProjectIds. Legacy PUBLIC_UPLOAD_API_KEY remains supported.'
      : publicProjectUpload
        ? 'Repository API client keys require project:write and the requested projectId must be in allowedProjectIds. Legacy PUBLIC_UPLOAD_API_KEY remains supported.'
        : projectAnalysisRun && method === 'post'
          ? 'Repository API client keys require analysis:write and the projectId must be in allowedProjectIds. Legacy public keys use PUBLIC_ANALYSIS_PROJECT_IDS.'
          : projectAnalysisRun
            ? 'Repository API client keys require analysis:read and the projectId must be in allowedProjectIds. Legacy public keys use PUBLIC_ANALYSIS_PROJECT_IDS.'
            : undefined;
    const ownerScreeningToken = method === 'get' && openApiPath === '/projects/{projectId}/agents/{agentId}/token';
    const repositoryApiPath = openApiPath.startsWith('/public/v1/repository');
    const repositoryParameters = repositoryApiPath ? [
      ...[...openApiPath.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      ...(method === 'get' ? repositoryQueryParameters[openApiPath] || [] : []),
      ...(repositoryImport ? [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', maxLength: 200 }, description: 'Stable key for deduplicating an identical import from this API client.' }] : []),
    ] : [];
    const analysisRunParameters = projectAnalysisRunCreate
      ? [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 1, maxLength: 200 }, description: 'Stable key for retrying an identical analysis upload.' }]
      : [];
    const repositorySummary = repositoryApiPath
      ? `${method.toUpperCase()} ${openApiPath.split('/public/v1/repository')[1] || '/'}`
      : undefined;
    operations[method] = {
      tags: [tagForPath(openApiPath)],
      summary: repositorySummary || (issueReportCreate ? 'Submit an issue report'
        : issueReportAdminUpdate ? 'Update an issue report status and user-visible response'
          : currentMarkdown ? 'Get the current GROBID full-text Markdown'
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
          : `${method.toUpperCase()} ${openApiPath}`),
      ...(repositoryApiPath ? {
        description: repositoryPathDescriptions[openApiPath] || 'Read-only Research Repository API endpoint. Requires X-API-Key and the scope indicated for the operation.',
        ...(repositoryParameters.length ? { parameters: repositoryParameters } : {}),
      } : {}),
      ...(preauthorizedPaperImport || projectOwnerUserSearch ? {
        description: preauthorizedPaperImport
          ? 'Requires project OWNER authorization before multipart parsing. Send projectId as a query parameter (or x-project-id header); the multipart body projectId must match.'
          : 'Searches user contact details for project membership. Requires projectId and project OWNER/global ADMIN authorization.',
        parameters: [{
          name: 'projectId',
          in: 'query',
          required: true,
          schema: { type: 'string' },
          description: preauthorizedPaperImport ? 'Target project; x-project-id header is also accepted.' : 'Project whose owner may search member candidates.',
        }],
      } : {}),
      ...(selfServiceApiKey ? {
        description: 'Manage only API keys owned by the authenticated Firebase user. These routes require a Firebase ID token, never an X-API-Key. Self-service keys are read-only, limited to SYSTEM_WIDE data, and capped at 10 active keys per user. Secrets are returned only on create or rotate.',
      } : {}),
      ...(selfServiceApiKeyCreate || selfServiceApiKeyUpdate ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  displayName: { type: 'string', minLength: 1, maxLength: 120 },
                  scopes: { type: 'array', minItems: 1, items: { type: 'string', enum: ['repository:read', 'project:read', 'analysis:read', 'artifacts:download'] }, description: 'Read-only scopes. Omit on create to use repository:read, project:read, and analysis:read.' },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
      ...(analysisRunParameters.length ? { parameters: analysisRunParameters } : {}),
      ...(publicKeyPermissionDescription ? { description: publicKeyPermissionDescription } : {}),
      ...(repositoryImport ? {
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['metadata'],
                anyOf: [{ required: ['pdf'] }, { required: ['workId', 'sourceArtifactId'] }],
                properties: {
                  doi: { type: 'string', description: 'DOI identifier; it may also be supplied in metadata or the analysis payload.' },
                  workId: { type: 'string', description: 'Existing repository Work ID for a DOI-free import.' },
                  sourceArtifactId: { type: 'string', description: 'READY PDF or Markdown source artifact on workId; provide it with workId instead of pdf.' },
                  metadata: { type: 'string', description: 'JSON string containing title, abstract, authors, publication fields, canonical OpenAlex classification IDs (topic, subfield, field, domain), isOpenAccess/openAccessUrl, sourceUrl, sourceProvider, and external identifiers.' },
                  pdf: { type: 'string', format: 'binary', description: 'Source PDF for a new Work or a PDF replacement.' },
                  analysis: { type: 'string', format: 'binary', description: 'Optional Paper Fetcher response envelope as JSON. Supply with fullTextMapping.' },
                  fullTextMapping: { type: 'string', format: 'binary', description: 'Optional sibling .fulltext.json mapping. Requires analysis.' },
                },
              },
            },
          },
        },
      } : {}),
      ...(repositoryBatch ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['workIds'], additionalProperties: false,
                properties: {
                  workIds: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'string', minLength: 1 }, description: 'Duplicate IDs are collapsed in the response.' },
                  includeArtifacts: { type: 'boolean', default: false, description: 'Include up to 100 READY readable artifact manifests per Work.' },
                  enrichMetadata: { type: 'boolean', default: false, description: 'Fill missing metadata from Crossref/OpenAlex using the existing enrichment cooldown; limited to 10 Works per request.' },
                },
              },
              example: { workIds: ['work_abc123', 'work_def456'], includeArtifacts: true },
            },
          },
        },
      } : {}),
      ...(repositoryClassification ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                anyOf: [{ required: ['primaryTopicId'] }, { required: ['topicIds'] }],
                additionalProperties: false,
                properties: {
                  primaryTopicId: { type: 'string', pattern: '^https://openalex\\.org/T[0-9]+$' },
                  topicIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/T[0-9]+$' } },
                  subfieldIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/subfields/[0-9]+$' } },
                  fieldIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/fields/[0-9]+$' } },
                  domainIds: { type: 'array', maxItems: 10, items: { type: 'string', pattern: '^https://openalex\\.org/domains/[1-4]$' } },
                },
              },
              example: { primaryTopicId: 'https://openalex.org/T123', topicIds: ['https://openalex.org/T123'], subfieldIds: ['https://openalex.org/subfields/12'], fieldIds: ['https://openalex.org/fields/17'], domainIds: ['https://openalex.org/domains/2'] },
            },
          },
        },
      } : {}),
      ...(projectAnalysisRunCreate ? {
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['analysis'],
                anyOf: [{ required: ['fullTextMarkdown'] }, { required: ['fullTextMapping'] }],
                properties: {
                  paperId: { type: 'string', description: 'Existing project paper ID; otherwise supply doi and metadata.' },
                  doi: { type: 'string', description: 'DOI from the analysis payload; required when paperId is absent.' },
                  metadata: { type: 'string', description: 'JSON with bibliographic fields and optional classification { primaryTopicId, topicIds, subfieldIds, fieldIds, domainIds, taxonomyVersion } for the canonical Research Repository filters.' },
                  analysis: { type: 'string', format: 'binary', description: 'Paper Fetcher response envelope JSON (maximum 10 MiB).' },
                  fullTextMarkdown: { type: 'string', format: 'binary', description: 'Extracted Markdown, maximum 15 MiB; provide this or fullTextMapping.' },
                  fullTextMapping: { type: 'string', format: 'binary', description: 'Validated Fetcher full-text mapping JSON, maximum 25 MiB; provide this or fullTextMarkdown.' },
                  pdf: { type: 'string', format: 'binary', description: 'Source PDF when the project paper does not already have one; maximum 50 MiB.' },
                },
              },
            },
          },
        },
      } : {}),
      ...(issueReportCreate ? { description: 'Submit a report visible only to its authenticated sender and global admins. The server records the sender identity and creation time.' } : {}),
      ...(issueReportAdminUpdate ? { description: 'Only global admins can change the report status and the latest response shown to its sender.' } : {}),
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
      ...(issueReportCreate ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['title', 'category', 'description', 'pageUrl'],
                properties: {
                  title: { type: 'string', minLength: 3, maxLength: 160 },
                  category: { type: 'string', enum: ['BUG', 'ACCESS', 'DATA', 'OTHER'] },
                  description: { type: 'string', minLength: 10, maxLength: 5000 },
                  pageUrl: { type: 'string', format: 'uri', maxLength: 2048, description: 'Absolute HTTP(S) page URL whose origin must match a configured FRONTEND_URL.' },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
      ...(issueReportAdminUpdate ? {
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: { type: 'string', enum: ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED'] },
                  adminNote: { type: 'string', maxLength: 5000, description: 'Latest note visible to the report sender.' },
                },
                additionalProperties: false,
              },
            },
          },
        },
      } : {}),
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
      responses: selfServiceApiKeyCreate ? {
        '201': { description: 'API key created. Response includes safe metadata and the one-time secret; secret is never returned again.' },
        '400': { description: 'Invalid name or unsupported scope.' },
        '401': { description: 'Firebase authentication required.' },
        '403': { description: 'The user already has 10 active API keys.' },
      } : selfServiceApiKey ? {
        '200': { description: 'API key metadata updated, rotated, or revoked.' },
        '400': { description: 'Invalid update.' },
        '401': { description: 'Firebase authentication required.' },
        '403': { description: 'Key is inactive or the requested action is not allowed.' },
        '404': { description: 'Key was not found for the current user.' },
      } : issueReportCreate ? {
        '201': { description: 'Issue report submitted' },
        '400': { description: 'Invalid title, category, description, or page URL' },
        '401': { description: 'Authentication required' },
        '429': { description: 'Submission limit reached; try again after the Retry-After duration', headers: { 'Retry-After': { description: 'Seconds until another report can be submitted', schema: { type: 'integer' } } } },
      } : issueReportAdminUpdate ? {
        '200': { description: 'Issue report updated' },
        '400': { description: 'Invalid status or response note' },
        '401': { description: 'Authentication required' },
        '403': { description: 'Global admin role required' },
        '404': { description: 'Issue report not found' },
      } : repositoryApiPath ? {
        '200': { description: 'Successful response. JSON endpoints use the { isSuccess, data, errors } envelope; downloads return a private, no-store byte stream.' },
        '400': { description: 'Invalid query, identifier, cursor, or format.' },
        '401': { description: 'Missing, invalid, inactive, or rotated API key.' },
        '403': { description: 'Required API scope is not granted.' },
        '404': { description: 'Resource is absent, not READY, or not visible to this client.' },
        '429': { description: 'Client rate limit exceeded.', headers: { 'Retry-After': { description: 'Seconds to wait before retrying.', schema: { type: 'integer' } } } },
        '500': { description: 'Unexpected server error.' },
      } : currentMarkdown ? {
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
  if (file) addRoutes(fs.readFileSync(file, 'utf8'), prefix, ['adminAgentRoutes', 'projectAgentRoutes', 'reviewerAgentRoutes', 'externalAgentRoutes', 'issueReportAdminRouter', 'issueReportUserRouter'].includes(match[2]) ? match[2] : undefined);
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

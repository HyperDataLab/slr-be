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
  if (under('/agent/v1') || under('/admin/agents') || /^\/projects\/\{[^/]+\}\/agents(?:\/|$)/.test(routePath)) return 'AI Agents';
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
  if (under('/works') || under('/search-sources') || under('/master-sources') || under('/admin/master-sources') || under('/sources') || under('/filter-settings') || under('/filter-metadata')) return 'Literature Search';
  if (under('/reviews') || under('/exclusion-reason-libraries')) return 'Screening & Review';
  if (under('/audit-logs') || under('/auditlog')) return 'Audit Logs';
  return 'System';
};

const addRoutes = (source: string, prefix: string, onlyRouter?: string) => {
  const routePattern = /\b(router|[A-Za-z][A-Za-z0-9]*Router|adminAgentRoutes|projectAgentRoutes|externalAgentRoutes)\.(get|post|put|patch|delete|options|head)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of source.matchAll(routePattern)) {
    if (onlyRouter && match[1] !== onlyRouter) continue;
    const method = match[2];
    const routePath = `${prefix}/${match[3]}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    const openApiPath = routePath.replace(/:([A-Za-z0-9_]+)(?:\([^)]*\))?/g, '{$1}');
    const operations = paths.get(openApiPath) || {};
    const currentMarkdown = method === 'get' && openApiPath.endsWith('/papers/{paperId}/fulltext-markdown');
    const agentTaskList = method === 'get' && openApiPath === '/agent/v1/tasks';
    operations[method] = {
      tags: [tagForPath(openApiPath)],
      summary: currentMarkdown ? 'Get the current GROBID full-text Markdown'
        : agentTaskList ? 'List project-scoped agent tasks with paper metadata'
          : `${method.toUpperCase()} ${openApiPath}`,
      ...(agentTaskList ? { description: 'Returns paginated assigned tasks, paper bibliographic summaries, and shared project review criteria. Fetch full-text Markdown separately only when needed.' } : {}),
      security: openApiPath.startsWith('/public/') ? [{ publicApiKey: [] }] : openApiPath.startsWith('/agent/v1/') ? [{ agentToken: [] }] : [{ bearerAuth: [] }],
      responses: currentMarkdown ? {
        '202': { description: 'Extraction is pending; retry after the indicated delay' },
        '303': { description: 'Redirect to the latest Cloudinary Markdown asset' },
        '401': { description: 'Unauthorized' },
        '403': { description: 'Forbidden' },
        '404': { description: 'Paper or PDF not found' },
        '409': { description: 'Extraction failed or full-text Markdown is unavailable' },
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
  if (file) addRoutes(fs.readFileSync(file, 'utf8'), prefix, ['adminAgentRoutes', 'projectAgentRoutes', 'externalAgentRoutes'].includes(match[2]) ? match[2] : undefined);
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
  paths: Object.fromEntries([...paths.entries()].sort(([left], [right]) => left.localeCompare(right))),
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Firebase user access token' },
      agentToken: { type: 'http', scheme: 'bearer', description: 'Per-agent, per-project token generated when a project leader connects an agent' },
      publicApiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
    },
  },
};

fs.writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`);
console.log(`Generated ${paths.size} OpenAPI paths at ${path.relative(projectRoot, outputFile)}`);

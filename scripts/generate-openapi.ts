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
const addRoutes = (source: string, prefix: string) => {
  const routePattern = /\b(?:router|[A-Za-z][A-Za-z0-9]*Router)\.(get|post|put|patch|delete|options|head)\s*\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of source.matchAll(routePattern)) {
    const method = match[1];
    const routePath = `${prefix}/${match[2]}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    const openApiPath = routePath.replace(/:([A-Za-z0-9_]+)(?:\([^)]*\))?/g, '{$1}');
    const operations = paths.get(openApiPath) || {};
    const currentMarkdown = method === 'get' && openApiPath.endsWith('/papers/{paperId}/fulltext-markdown');
    operations[method] = {
      tags: ['API'],
      summary: currentMarkdown ? 'Get the current GROBID full-text Markdown' : `${method.toUpperCase()} ${openApiPath}`,
      security: openApiPath.startsWith('/public/') ? [{ publicApiKey: [] }] : [{ bearerAuth: [] }],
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
  if (file) addRoutes(fs.readFileSync(file, 'utf8'), prefix);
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
};

fs.writeFileSync(outputFile, `${JSON.stringify(document, null, 2)}\n`);
console.log(`Generated ${paths.size} OpenAPI paths at ${path.relative(projectRoot, outputFile)}`);

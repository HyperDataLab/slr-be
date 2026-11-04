import type { OpenAPIV3 } from 'openapi-types';
import { openApiDocument } from './openapi.js';
import { getAnalysisSchema } from '../modules/paper-analysis/analysis-schema-registry.js';
import { structuredSectionsExample } from '../modules/structured-sections/structured-sections.registry.js';

const repositoryApiPrefix = '/public/v1/repository';
const repositoryFeatureTags: OpenAPIV3.TagObject[] = [
  { name: 'Works & metadata', description: 'Search repository works and read bibliographic metadata and identifiers.' },
  { name: 'Journals', description: 'Search and cache OpenAlex journal sources with optional Crossref metadata enrichment.' },
  { name: 'Analysis', description: 'Read analysis runs, compact analysis summaries, and complete analysis JSON.' },
  { name: 'Artifacts', description: 'List and download PDFs, analysis files, full-text mappings, and other work artifacts.' },
  { name: 'Taxonomy', description: 'Browse the cached OpenAlex domain, field, subfield, and topic hierarchy.' },
  { name: 'Import', description: 'Import a PDF and optional analysis into the shared repository without attaching it to a project.' },
  { name: 'Schemas', description: 'Inspect supported analysis and artifact schemas and their examples.' },
];
const nullableString: OpenAPIV3.SchemaObject = { type: 'string', nullable: true };
const anyObject: OpenAPIV3.SchemaObject = { type: 'object', additionalProperties: true };
const envelope = (data: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject, description: string): OpenAPIV3.SchemaObject => ({
  type: 'object',
  required: ['isSuccess', 'data', 'errors'],
  properties: {
    isSuccess: { type: 'boolean', enum: [true], description: 'True when the request succeeded.' },
    data: '$ref' in data
      ? { allOf: [data], description }
      : { ...data, description: data.description || description },
    errors: { type: 'object', nullable: true, description: 'Always null on a successful response.' },
  },
});

const metadataSchema: OpenAPIV3.SchemaObject = {
  type: 'object',
  description: 'Canonical bibliographic metadata. Optional fields may be absent when the source did not provide them.',
  required: ['title', 'normalizedTitle', 'authors', 'externalIdentifiers', 'keywords'],
  properties: {
    title: { type: 'string', example: 'A reproducible example study' },
    normalizedTitle: { type: 'string', example: 'a reproducible example study' },
    abstract: { type: 'string' },
    authors: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'object', required: ['name'], properties: { name: { type: 'string' }, affiliation: { type: 'string' }, orcid: { type: 'string' } } }] } },
    doi: { type: 'string' }, normalizedDoi: { type: 'string' }, openAlexId: { type: 'string' },
    isOpenAccess: { type: 'boolean', description: 'OpenAlex open_access.is_oa value. Missing when OpenAlex could not confirm the status.' },
    openAccessUrl: { type: 'string', description: 'Preferred OpenAlex open-access landing page or PDF URL.' },
    externalIdentifiers: { type: 'object', additionalProperties: { type: 'string' } },
    publicationYear: { type: 'integer' }, publicationDate: { type: 'string' }, venue: { type: 'string' }, journal: { type: 'string' },
    journalIssn: { type: 'string' }, volume: { type: 'string' }, issue: { type: 'string' }, pages: { type: 'string' },
    publisher: { type: 'string' }, language: { type: 'string' }, publicationType: { type: 'string' },
    keywords: { type: 'array', items: { type: 'string' } },
  },
};

const identifiersSchema: OpenAPIV3.SchemaObject = {
  type: 'object', properties: {
    doi: { type: 'string' }, openAlexId: { type: 'string' },
    external: { type: 'object', additionalProperties: { type: 'string' } },
    aliases: { type: 'array', items: { type: 'string' } },
  },
};

const classificationSchema: OpenAPIV3.SchemaObject = {
  type: 'object', properties: {
    primaryTopicId: { type: 'string' }, topicIds: { type: 'array', items: { type: 'string' } },
    subfieldIds: { type: 'array', items: { type: 'string' } }, fieldIds: { type: 'array', items: { type: 'string' } },
    domainIds: { type: 'array', items: { type: 'string' } }, taxonomyVersion: { type: 'string' },
  },
};

const artifactManifestSchema: OpenAPIV3.SchemaObject = {
  type: 'object',
  required: ['artifactId', 'workId', 'kind', 'version', 'checksum', 'checksumAlgorithm', 'contentType', 'sizeBytes', 'status', 'sourceArtifactId', 'processingRunId', 'provenance', 'createdAt', 'updatedAt', 'downloadUrl'],
  properties: {
    artifactId: { type: 'string' }, workId: { type: 'string' },
    kind: { type: 'string', enum: ['SOURCE_PDF', 'METADATA_SNAPSHOT', 'GROBID_TEI', 'FULLTEXT_MARKDOWN', 'STRUCTURED_SECTIONS', 'REFERENCES', 'TABLES', 'FIGURES', 'PAPER_ANALYSIS_JSON', 'FETCHER_FULLTEXT_MARKDOWN', 'FETCHER_FULLTEXT_MAPPING'] },
    version: { type: 'integer' }, checksum: nullableString, checksumAlgorithm: { type: 'string', nullable: true, enum: ['SHA-256', null] },
    contentType: { type: 'string' }, sizeBytes: { type: 'integer', nullable: true }, status: { type: 'string', enum: ['READY'] },
    sourceArtifactId: nullableString, processingRunId: nullableString,
    provenance: { type: 'object', properties: {
      source: { type: 'string', enum: ['RECORDED', 'INFERRED'] },
      producer: { type: 'object', properties: { type: { type: 'string' }, name: nullableString, version: nullableString, model: nullableString, provider: nullableString, promptVersions: { type: 'object', nullable: true, additionalProperties: true } } },
      parserVersion: nullableString,
    } },
    createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' }, downloadUrl: { type: 'string' },
  },
};

const taxonomyNodeSchema: OpenAPIV3.SchemaObject = {
  type: 'object', required: ['id', 'openAlexId', 'label', 'level', 'taxonomyVersion', 'synchronizedAt'],
  properties: {
    id: { type: 'string', example: 'D3' }, openAlexId: { type: 'string', example: 'https://openalex.org/D3' },
    label: { type: 'string', example: 'Physical Sciences' }, level: { type: 'string', enum: ['domain', 'field', 'subfield', 'topic'] },
    parentId: { type: 'string' }, parentOpenAlexId: { type: 'string' }, taxonomyVersion: { type: 'string' },
    synchronizedAt: { type: 'string', format: 'date-time' },
  },
};

const structuredSectionsSchema: OpenAPIV3.SchemaObject = {
  type: 'object',
  description: 'Structured full text aligned to the FULLTEXT_MARKDOWN artifact. Ranges are half-open UTF-16 code-unit offsets; PDF page coordinates are not included.',
  required: ['schemaVersion', 'parserVersion', 'source', 'offsets', 'alignment', 'sections'],
  properties: {
    schemaVersion: { type: 'string', enum: ['structured-sections.v1'] }, parserVersion: { type: 'string' },
    source: { type: 'object', required: ['workId', 'teiArtifactId', 'markdownArtifactId'], properties: { workId: { type: 'string' }, teiArtifactId: nullableString, markdownArtifactId: nullableString } },
    offsets: { type: 'object', required: ['base', 'unit'], properties: { base: { type: 'string', enum: ['FULLTEXT_MARKDOWN'] }, unit: { type: 'string', enum: ['UTF16_CODE_UNIT'] } } },
    alignment: { type: 'object', required: ['status', 'unaligned'], properties: { status: { type: 'string', enum: ['COMPLETE', 'PARTIAL'] }, unaligned: { type: 'integer', minimum: 0 } } },
    sections: { type: 'array', items: { type: 'object', required: ['sectionId', 'part', 'order', 'number', 'heading', 'level', 'headingRange', 'teiPath', 'paragraphs'], properties: {
      sectionId: { type: 'string' }, part: { type: 'string', enum: ['body', 'back'] }, order: { type: 'integer', minimum: 0 },
      number: nullableString, heading: nullableString, level: { type: 'integer', minimum: 1, maximum: 4 },
      headingRange: { type: 'object', nullable: true, properties: { start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 0, description: 'Exclusive end offset.' } } },
      teiPath: nullableString,
      paragraphs: { type: 'array', items: { type: 'object', required: ['paragraphId', 'text', 'markdownRange', 'teiPath'], properties: {
        paragraphId: { type: 'string' }, text: { type: 'string' },
        markdownRange: { type: 'object', nullable: true, properties: { start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 0, description: 'Exclusive end offset.' } } },
        teiPath: nullableString,
      } } },
    } } },
  },
};
const structuredSectionsArray = structuredSectionsSchema.properties!.sections as OpenAPIV3.SchemaObject;
const structuredSectionSchema = (structuredSectionsArray as OpenAPIV3.ArraySchemaObject).items as OpenAPIV3.SchemaObject;

const analysisExampleSchema: OpenAPIV3.SchemaObject = {
  type: 'object', required: ['analysis'], additionalProperties: true, properties: {
    analysis: { type: 'object', required: ['doi', 'draft', 'argumentation'], additionalProperties: true, properties: {
      doi: { type: 'string' }, status: { type: 'string' }, provider: nullableString, model: nullableString,
      draft: { type: 'object', required: ['summary', 'objective', 'methodology', 'population_or_data', 'intervention_or_topic', 'outcomes', 'key_findings', 'limitations', 'conclusion', 'review_relevance'], properties: {
        summary: { type: 'string' }, objective: { type: 'string' }, methodology: { type: 'string' }, population_or_data: { type: 'string' }, intervention_or_topic: { type: 'string' }, outcomes: { type: 'string' }, key_findings: { type: 'string' }, limitations: { type: 'string' }, conclusion: { type: 'string' }, review_relevance: { type: 'string' },
      } },
      argumentation: { type: 'object', required: ['analysis_payload', 'graph', 'propositions', 'relations', 'sections'], additionalProperties: true, properties: {
        id: { type: 'string' }, prompt_versions: { type: 'object', additionalProperties: true },
        analysis_payload: { type: 'object', required: ['schema_version'], additionalProperties: true, properties: { schema_version: { oneOf: [{ type: 'string' }, { type: 'number' }] }, argument_card_schema_version: { oneOf: [{ type: 'string' }, { type: 'number' }] }, evidence_ledger: { type: 'array', items: anyObject }, claim_register: { type: 'array', items: anyObject }, arguments: { type: 'array', items: anyObject }, quality_assessments: { type: 'array', items: anyObject }, reviewer_questions: { type: 'array', items: anyObject } } },
        graph: { type: 'object', required: ['nodes', 'edges'], properties: { nodes: { type: 'array', items: anyObject }, edges: { type: 'array', items: anyObject }, version: { oneOf: [{ type: 'string' }, { type: 'number' }] } } },
        propositions: { type: 'array', items: anyObject }, relations: { type: 'array', items: anyObject }, sections: { type: 'array', items: anyObject },
      } },
    } },
  },
};

const workSummarySchema: OpenAPIV3.SchemaObject = {
  type: 'object', required: ['workId', 'doi', 'title'],
  properties: {
    workId: { type: 'string', description: 'Use this ID with GET /works/{workId} to retrieve the full Work details.' },
    doi: nullableString,
    title: { type: 'string' },
  },
};

const workSchema: OpenAPIV3.SchemaObject = {
  type: 'object', required: ['workId', 'metadata', 'identifiers', 'classification', 'availability', 'metadataProvenance', 'metadataSources', 'createdAt', 'updatedAt', 'links'],
  properties: {
    workId: { type: 'string' }, metadata: { $ref: '#/components/schemas/RepositoryMetadata' },
    identifiers: { $ref: '#/components/schemas/RepositoryIdentifiers' }, classification: { $ref: '#/components/schemas/RepositoryClassification' },
    availability: { type: 'object', properties: {
      hasPdf: { type: 'boolean' }, hasFullText: { type: 'boolean' }, hasAnalysis: { type: 'boolean' },
      currentPdfArtifactId: { type: 'string' }, currentFullTextArtifactId: { type: 'string' },
      processingStatus: { type: 'string', enum: ['NOT_STARTED', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] },
    } },
    updatedAt: { type: 'string', format: 'date-time' },
    links: { type: 'object', properties: { metadata: { type: 'string' }, artifacts: { type: 'string' }, analyses: { type: 'string' } } },
    metadataProvenance: { type: 'object', properties: { source: { type: 'string' }, sourcePriority: { type: 'integer' }, retrievedAt: { type: 'string', format: 'date-time' }, schemaVersion: { type: 'integer' } } },
    metadataSources: { type: 'array', description: 'Source-specific metadata records, including the Fetcher source URL and original metadata.', items: { type: 'object', properties: { provider: nullableString, externalId: nullableString, sourceUrl: nullableString, retrievedAt: { type: 'string', format: 'date-time', nullable: true }, originalMetadata: { type: 'object', nullable: true, additionalProperties: true } } } },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

const analysisRunSchema: OpenAPIV3.SchemaObject = {
  type: 'object', required: ['runId', 'workId', 'status', 'reviewStatus', 'schemaVersion', 'schemaSupport', 'source', 'sourceRunId', 'provenance', 'sourcePdfArtifactId', 'artifacts', 'createdAt', 'completedAt'],
  properties: {
    runId: { type: 'string' }, workId: { type: 'string' }, status: { type: 'string', enum: ['READY'] },
    reviewStatus: { type: 'string', enum: ['DRAFT', 'NEEDS_HUMAN_REVIEW'] }, schemaVersion: { type: 'string' },
    schemaSupport: { type: 'string', enum: ['SUPPORTED', 'UNKNOWN'] }, source: { type: 'string', enum: ['SLR_PAPER_FETCHER'] },
    sourceRunId: nullableString, provenance: { type: 'object', nullable: true, additionalProperties: true }, sourcePdfArtifactId: nullableString,
    artifacts: { type: 'object', required: ['analysisJson', 'fullTextMarkdown', 'fullTextMapping', 'sourcePdf'], properties: {
      analysisJson: { allOf: [{ $ref: '#/components/schemas/RepositoryArtifactManifest' }], nullable: true },
      fullTextMarkdown: { allOf: [{ $ref: '#/components/schemas/RepositoryArtifactManifest' }], nullable: true },
      fullTextMapping: { allOf: [{ $ref: '#/components/schemas/RepositoryArtifactManifest' }], nullable: true },
      sourcePdf: { allOf: [{ $ref: '#/components/schemas/RepositoryArtifactManifest' }], nullable: true },
    } },
    createdAt: { type: 'string', format: 'date-time' }, completedAt: nullableString,
  },
};

const components: NonNullable<OpenAPIV3.Document['components']> = {
  ...openApiDocument.components,
  securitySchemes: {
    ...openApiDocument.components?.securitySchemes,
    publicApiKey: {
      type: 'apiKey', in: 'header', name: 'X-API-Key',
      description: 'API client key. A global administrator provisions the key with repository, project, and analysis scopes plus the allowed project IDs.',
    },
  },
  schemas: {
    ...openApiDocument.components?.schemas,
    RepositoryMetadata: metadataSchema,
    RepositoryIdentifiers: identifiersSchema,
    RepositoryClassification: classificationSchema,
    RepositoryArtifactManifest: artifactManifestSchema,
    RepositoryTaxonomyNode: taxonomyNodeSchema,
    RepositoryStructuredSection: structuredSectionSchema,
    RepositoryStructuredSections: structuredSectionsSchema,
    RepositoryAnalysisExample: analysisExampleSchema,
    RepositoryWorkSummary: workSummarySchema,
    RepositoryWork: workSchema,
    RepositoryAnalysisRun: analysisRunSchema,
    RepositoryErrorResponse: {
      type: 'object', required: ['success', 'error'], properties: {
        success: { type: 'boolean', enum: [false] },
        error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, stack: { type: 'string', description: 'Included only when NODE_ENV=development and the error is unexpected.' } } },
      },
    },
  },
};

function successResponse(dataSchema: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject, dataExample: unknown, description: string, extra?: { meta?: unknown; raw?: boolean; contentType?: string; rawExample?: unknown; content?: Record<string, OpenAPIV3.MediaTypeObject> }): OpenAPIV3.ResponseObject {
  if (extra?.raw) {
    return {
      description,
      content: extra.content || { [extra.contentType || 'application/json']: { schema: dataSchema, example: extra.rawExample ?? dataExample } },
      headers: { 'Content-Disposition': { description: 'Attachment filename, when returned.', schema: { type: 'string' } }, 'Cache-Control': { description: 'Private response; not cached.', schema: { type: 'string', example: 'private, no-store' } } },
    };
  }
  const example: Record<string, unknown> = { isSuccess: true, data: dataExample, errors: null };
  if (extra?.meta !== undefined) example.meta = extra.meta;
  const schema = envelope(dataSchema, description);
  if (extra?.meta !== undefined) schema.properties!.meta = { type: 'object', additionalProperties: true };
  return { description, content: { 'application/json': { schema, example } } };
}

interface ErrorCase { code: string; message: string; summary?: string }
function errorResponse(description: string, input: ErrorCase | ErrorCase[], status: number): OpenAPIV3.ResponseObject {
  const cases = Array.isArray(input) ? input : [input];
  const media: OpenAPIV3.MediaTypeObject = {
    schema: { $ref: '#/components/schemas/RepositoryErrorResponse' },
    ...(cases.length === 1
      ? { example: { success: false, error: { code: cases[0].code, message: cases[0].message } } }
      : { examples: Object.fromEntries(cases.map((item) => [item.code, { summary: item.summary || item.code, value: { success: false, error: { code: item.code, message: item.message } } }])) }),
  };
  const response: OpenAPIV3.ResponseObject = {
    description,
    content: { 'application/json': media },
  };
  if (status === 429) response.headers = { 'Retry-After': { description: 'Seconds until the per-client rate window resets.', schema: { type: 'integer', example: 60 } } };
  return response;
}

interface RouteErrors { badRequest?: { description: string; code: string; message: string } | Array<{ code: string; message: string; summary?: string }>; badRequestDescription?: string; conflict?: Array<{ code: string; message: string; summary?: string }>; conflictDescription?: string; notFound?: { description: string; code: string; message: string } | Array<{ code: string; message: string; summary?: string }>; notFoundDescription?: string; extra403?: string; extra413?: string; extra429?: { description: string; errors: Array<{ code: string; message: string; summary?: string }> }; extra500?: string; extra502?: { description: string; code: string; message: string }; extra503?: { description: string; errors: Array<{ code: string; message: string; summary?: string }> } }
function responses(success: OpenAPIV3.ResponseObject, errors: RouteErrors = {}, successStatus = 200): OpenAPIV3.ResponsesObject {
  return {
    [String(successStatus)]: success,
    ...(errors.badRequest ? { '400': errorResponse(typeof errors.badRequest === 'object' && !Array.isArray(errors.badRequest) ? errors.badRequest.description : errors.badRequestDescription || 'Request parameters are invalid. See each example for the returned error code and message.', errors.badRequest, 400) } : {}),
    '401': errorResponse('API key is missing, invalid, inactive, or rotated. The response uses the error envelope shown here.', { code: 'UNAUTHORIZED', message: 'Invalid repository API key' }, 401),
    '403': errorResponse(errors.extra403 || 'The API key is valid but does not include the required scope.', { code: 'REPOSITORY_SCOPE_DENIED', message: 'API key lacks the required scope' }, 403),
    ...(errors.conflict ? { '409': errorResponse(errors.conflictDescription || 'The request conflicts with an existing Work or idempotency record. See each example for the returned error code and message.', errors.conflict, 409) } : {}),
    ...(errors.notFound ? { '404': errorResponse(typeof errors.notFound === 'object' && !Array.isArray(errors.notFound) ? errors.notFound.description : errors.notFoundDescription || 'The requested or visible resource was not found. See each example for the returned error code and message.', errors.notFound, 404) } : {}),
    ...(errors.extra413 ? { '413': errorResponse(errors.extra413, { code: 'ANALYSIS_SUMMARY_SOURCE_TOO_LARGE', message: 'Analysis JSON is too large to summarize' }, 413) } : {}),
    '429': errors.extra429
      ? errorResponse(errors.extra429.description, errors.extra429.errors, 429)
      : errorResponse('The client exceeded 120 requests per minute for this client and IP. Retry after the Retry-After interval.', { code: 'RATE_LIMITED', message: 'Repository API rate limit exceeded; retry after one minute' }, 429),
    '500': errorResponse(errors.extra500 || 'Unexpected server or upstream storage error. In development, the error may also include a stack field.', { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred. Please try again later.' }, 500),
    ...(errors.extra502 ? { '502': errorResponse(errors.extra502.description, errors.extra502, 502) } : {}),
    ...(errors.extra503 ? { '503': errorResponse(errors.extra503.description, errors.extra503.errors, 503) } : {}),
  };
}

const responseDefinitions: Record<string, { success: OpenAPIV3.ResponseObject; errors?: RouteErrors; successStatus?: number }> = {
  'GET /public/v1/repository/artifact-schemas': {
    success: successResponse(
      {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                schemaVersion: { type: 'string' },
                artifactKind: { type: 'string', enum: ['STRUCTURED_SECTIONS'] },
                description: { type: 'string' },
                exampleKind: { type: 'string', enum: ['GENERATED'] },
                schemaUrl: { type: 'string' },
                exampleUrl: { type: 'string' },
              },
            },
          },
        },
      },
      { items: [{ schemaVersion: 'structured-sections.v1', artifactKind: 'STRUCTURED_SECTIONS', description: 'Full-text sections with Markdown offsets and TEI paths.', exampleKind: 'GENERATED', schemaUrl: '/api/public/v1/repository/artifact-schemas/structured-sections.v1', exampleUrl: '/api/public/v1/repository/artifact-schemas/structured-sections.v1/example' }] },
      'Returns the registered artifact schemas the repository can describe.',
    ),
  },
  'GET /public/v1/repository/artifact-schemas/{schemaVersion}': {
    success: successResponse(anyObject, { $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'Structured Sections', type: 'object', properties: { sections: { type: 'array' } } }, 'Returns the raw JSON Schema document in data.'),
    errors: { badRequest: { description: 'schemaVersion is empty or does not match the allowed 1–64 character format.', code: 'INVALID_SCHEMA_VERSION', message: 'schemaVersion is invalid' }, notFound: { description: 'The version is valid but is not registered.', code: 'ARTIFACT_SCHEMA_NOT_FOUND', message: 'Artifact schema version not found' } },
  },
  'GET /public/v1/repository/artifact-schemas/{schemaVersion}/example': {
    success: successResponse({ type: 'array', items: { $ref: '#/components/schemas/RepositoryStructuredSection' } }, structuredSectionsExample().sections, 'Returns generated sample structured section objects and offset metadata. The offsetsBase Markdown in meta is the string against which paragraph/heading ranges are measured.' , { meta: { schemaVersion: 'structured-sections.v1', exampleKind: 'GENERATED', offsetsBase: { artifactKind: 'FULLTEXT_MARKDOWN', content: structuredSectionsExample().markdown } } }),
    errors: { badRequest: { description: 'schemaVersion format is invalid.', code: 'INVALID_SCHEMA_VERSION', message: 'schemaVersion is invalid' }, notFound: { description: 'The valid schema version is not registered.', code: 'ARTIFACT_SCHEMA_NOT_FOUND', message: 'Artifact schema version not found' } },
  },
  'GET /public/v1/repository/analysis-schemas': {
    success: successResponse({ type: 'object', required: ['items', 'defaultSchemaVersion'], properties: { items: { type: 'array', items: { type: 'object', properties: { schemaVersion: { type: 'string' }, source: { type: 'string' }, payloadSchemaVersions: { type: 'array', items: { type: 'string' } }, description: { type: 'string' }, sampleKind: { type: 'string', enum: ['SIMULATED', 'REAL'] }, schemaUrl: { type: 'string' }, exampleUrl: { type: 'string' } } } }, defaultSchemaVersion: nullableString } }, { items: [{ schemaVersion: 'paper-fetcher-analysis.v1', source: 'SLR_PAPER_FETCHER', payloadSchemaVersions: ['1'], description: 'Paper Fetcher analysis response schema.', sampleKind: 'SIMULATED', schemaUrl: '/api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1', exampleUrl: '/api/public/v1/repository/analysis-schemas/paper-fetcher-analysis.v1/example' }], defaultSchemaVersion: 'paper-fetcher-analysis.v1' }, 'Lists supported analysis payload versions. sampleKind identifies simulated or real samples.'),
  },
  'GET /public/v1/repository/analysis-schemas/{schemaVersion}': {
    success: successResponse(anyObject, { $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'Paper Fetcher Analysis', type: 'object', properties: { analysis: { type: 'object' }, analysis_payload: { type: 'object' } } }, 'Returns the raw JSON Schema document in data.'),
    errors: { badRequest: { description: 'schemaVersion format is invalid.', code: 'INVALID_SCHEMA_VERSION', message: 'schemaVersion is invalid' }, notFound: { description: 'The valid schema version is not registered.', code: 'ANALYSIS_SCHEMA_NOT_FOUND', message: 'Analysis schema version not found' } },
  },
  'GET /public/v1/repository/analysis-schemas/{schemaVersion}/example': {
    success: successResponse({ $ref: '#/components/schemas/RepositoryAnalysisExample' }, getAnalysisSchema('paper-fetcher-analysis.v1')?.sample || {}, 'Returns the registered sample payload. Check sampleKind in the schema list before treating it as real data.', { meta: { schemaVersion: 'paper-fetcher-analysis.v1', sampleKind: 'SIMULATED' } }),
    errors: { badRequest: { description: 'schemaVersion format is invalid.', code: 'INVALID_SCHEMA_VERSION', message: 'schemaVersion is invalid' }, notFound: { description: 'The valid schema version is not registered.', code: 'ANALYSIS_SCHEMA_NOT_FOUND', message: 'Analysis schema version not found' } },
  },
  'GET /public/v1/repository/taxonomy': {
    success: successResponse({ type: 'object', required: ['items', 'nextCursor', 'taxonomyVersion', 'synchronizedAt'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/RepositoryTaxonomyNode' } }, nextCursor: nullableString, taxonomyVersion: nullableString, synchronizedAt: nullableString } }, { items: [{ id: 'D3', openAlexId: 'https://openalex.org/D3', label: 'Physical Sciences', level: 'domain', taxonomyVersion: '2025-01', synchronizedAt: '2025-01-10T12:00:00.000Z' }], nextCursor: null, taxonomyVersion: '2025-01', synchronizedAt: '2025-01-10T12:00:00.000Z' }, 'Returns a page of cached taxonomy nodes and synchronization metadata. Empty results use items: [].'),
    errors: { badRequestDescription: 'Returned when query parameters are invalid. parentId must be an OpenAlex taxonomy ID/URL; the level, limit, and cursor must also be valid.', badRequest: [
      { code: 'INVALID_TAXONOMY_QUERY', message: 'Invalid taxonomy query', summary: 'Invalid level, limit, or cursor' },
      { code: 'INVALID_TAXONOMY_ID', message: 'Taxonomy ID must be an OpenAlex Domain, Field, Subfield, or Topic ID', summary: 'Invalid parentId' },
    ] },
  },
  'GET /public/v1/repository/journals': {
    success: successResponse({
      type: 'object', required: ['items', 'page'], properties: {
        items: { type: 'array', items: { type: 'object', required: ['journalId', 'openAlexId', 'displayName', 'type', 'issns', 'metadataSources'], properties: {
          journalId: { type: 'string' }, openAlexId: { type: 'string', format: 'uri' }, displayName: { type: 'string' }, type: { type: 'string', enum: ['journal'] },
          issnL: nullableString, issns: { type: 'array', items: { type: 'string' } }, publisher: nullableString, countryCode: nullableString,
          isOpenAccess: { type: 'boolean', nullable: true }, isInDoaj: { type: 'boolean', nullable: true }, worksCount: { type: 'integer', nullable: true },
          citedByCount: { type: 'integer', nullable: true }, homepageUrl: nullableString, crossrefTitle: nullableString,
          metadataSources: { type: 'array', items: { type: 'string', enum: ['OPENALEX', 'CROSSREF'] } }, openAlexUpdatedAt: nullableString,
        } } },
        page: { type: 'object', required: ['limit', 'nextCursor'], properties: { limit: { type: 'integer' }, nextCursor: nullableString } },
      },
    }, {
      items: [{ journalId: 'S4306400194', openAlexId: 'https://openalex.org/S4306400194', displayName: 'Example Journal', type: 'journal', issnL: '1234-567X', issns: ['1234-567X'], publisher: 'Example Press', countryCode: 'US', isOpenAccess: true, isInDoaj: true, worksCount: 1200, citedByCount: 3500, homepageUrl: 'https://example.org/journal', crossrefTitle: 'Example Journal', metadataSources: ['OPENALEX', 'CROSSREF'], openAlexUpdatedAt: '2026-01-01T00:00:00.000Z' }],
      page: { limit: 25, nextCursor: null },
    }, 'Lists or searches OpenAlex sources filtered to journals, enriches missing publisher/ISSN metadata from Crossref when an ISSN is available, and upserts returned records in Firestore. Omit search to browse journal sources. Crossref is best-effort; OpenAlex results are still returned when Crossref is unavailable. First-page results are cached for 24 hours.'),
    errors: {
      badRequestDescription: 'When provided, search must contain 2–200 characters; limit must be 1–50; cursor must belong to the same search and limit.',
      badRequest: [
        { code: 'INVALID_JOURNAL_QUERY', message: 'Invalid journal search query' },
        { code: 'INVALID_JOURNAL_CURSOR', message: 'cursor is invalid or belongs to a different journal search' },
      ],
      extra429: { description: 'Either this API client exceeded its request limit or OpenAlex rate-limited the upstream journal search.', errors: [
        { code: 'RATE_LIMITED', message: 'Repository API rate limit exceeded; retry after one minute' },
        { code: 'OPENALEX_RATE_LIMITED', message: 'OpenAlex journal search is rate limited' },
      ] },
      extra502: { description: 'OpenAlex rejected the request or returned an upstream error.', code: 'OPENALEX_JOURNAL_SEARCH_FAILED', message: 'OpenAlex journal search is unavailable' },
      extra503: { description: 'OpenAlex network service or Firestore journal storage is unavailable.', errors: [
        { code: 'OPENALEX_JOURNAL_SEARCH_FAILED', message: 'OpenAlex journal search is unavailable' },
        { code: 'JOURNAL_STORE_UNAVAILABLE', message: 'Journal catalog is unavailable' },
      ] },
    },
  },
  'POST /public/v1/repository/taxonomy/sync': {
    success: successResponse(anyObject, { state: { status: 'running', phase: 'Fetching domains', counts: { domains: 0, fields: 0, subfields: 0, topics: 0 }, taxonomyVersion: null, synchronizedAt: null, error: null } }, 'Starts the full OpenAlex taxonomy synchronization, or returns the current running job. Poll the GET operation until status is completed or failed.'),
  },
  'GET /public/v1/repository/taxonomy/sync': {
    success: successResponse(anyObject, { state: { status: 'running', phase: 'Fetching topics', counts: { domains: 4, fields: 26, subfields: 12, topics: 0 }, taxonomyVersion: null, synchronizedAt: null, error: null } }, 'Returns the current process-local taxonomy sync status and hierarchy counts.'),
  },
  'GET /public/v1/repository/taxonomy/{level}/{taxonId}': {
    success: successResponse({ $ref: '#/components/schemas/RepositoryTaxonomyNode' }, { id: 'F17', openAlexId: 'https://openalex.org/F17', label: 'Computer science', level: 'field', parentId: 'D2', parentOpenAlexId: 'https://openalex.org/D2', taxonomyVersion: '2025-01', synchronizedAt: '2025-01-10T12:00:00.000Z' }, 'Returns one cached taxonomy node.'),
    errors: { badRequestDescription: 'Returned for an unsupported level or invalid derived query. Note that level=topic returns an empty successful response before validating limit/cursor.', badRequest: [
      { code: 'INVALID_TAXONOMY_LEVEL', message: 'Unsupported taxonomy level', summary: 'Unsupported level' },
      { code: 'INVALID_TAXONOMY_ID', message: 'Taxonomy ID must be an OpenAlex Domain, Field, Subfield, or Topic ID', summary: 'Malformed taxonId' },
    ], notFound: { description: 'No node exists for this level and taxonId.', code: 'TAXONOMY_NODE_NOT_FOUND', message: 'Taxonomy node not found' } },
  },
  'GET /public/v1/repository/taxonomy/{level}/{taxonId}/children': {
    success: successResponse({ type: 'object', required: ['items', 'nextCursor', 'taxonomyVersion', 'synchronizedAt'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/RepositoryTaxonomyNode' } }, nextCursor: nullableString, taxonomyVersion: nullableString, synchronizedAt: nullableString } }, { items: [], nextCursor: null, taxonomyVersion: null, synchronizedAt: null }, 'Returns direct children of the requested node. For level=topic, which has no child level, returns this empty result with HTTP 200.'),
    errors: { badRequest: [
      { code: 'INVALID_TAXONOMY_LEVEL', message: 'Unsupported taxonomy level' },
      { code: 'INVALID_TAXONOMY_QUERY', message: 'Invalid taxonomy query' },
      { code: 'INVALID_TAXONOMY_ID', message: 'Taxonomy ID must be an OpenAlex Domain, Field, Subfield, or Topic ID' },
    ] },
  },
  'GET /public/v1/repository/works': {
    success: successResponse({ type: 'object', required: ['items', 'page'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/RepositoryWorkSummary' } }, page: { type: 'object', required: ['limit', 'nextCursor', 'scanLimitReached'], properties: { limit: { type: 'integer' }, nextCursor: nullableString, scanLimitReached: { type: 'boolean', description: 'True when the server stopped after scanning the maximum candidate budget; a cursor may still be returned.' } } } } }, { items: [{ workId: 'work_abc123', doi: '10.1234/example', title: 'A reproducible example study' }], page: { limit: 25, nextCursor: null, scanLimitReached: false } }, 'Returns only the Work ID, DOI, and title for Works visible to the API client. Use workId with GET /works/{workId} to retrieve full details. No matches is HTTP 200 with items: []. nextCursor is opaque and is bound to the search filters.'),
    errors: {
      badRequest: [
        { code: 'INVALID_REPOSITORY_QUERY', message: 'Invalid Work search query', summary: 'Invalid search parameters' },
        { code: 'INVALID_OPENALEX_ID', message: 'openAlexId must be a valid OpenAlex Work ID', summary: 'Invalid OpenAlex Work ID' },
      ],
      badRequestDescription: 'Returned for query validation or an OpenAlex Work ID that fails normalization. A malformed cursor that passes the query length check currently becomes HTTP 500; see the 500 response notes.',
      extra500: 'Unexpected server or storage error. Note: a cursor that is malformed or bound to different filters currently throws a plain Error in the service, so the error middleware returns HTTP 500 (sanitized in production), not HTTP 400.',
    },
  },
  'PATCH /public/v1/repository/works/{workId}/classification': {
    success: successResponse({ type: 'object', required: ['workId', 'classification'], properties: { workId: { type: 'string' }, classification: { $ref: '#/components/schemas/RepositoryClassification' } } }, { workId: 'work_abc123', classification: { primaryTopicId: 'https://openalex.org/T123', topicIds: ['https://openalex.org/T123'], subfieldIds: ['https://openalex.org/subfields/12'], fieldIds: ['https://openalex.org/fields/17'], domainIds: ['https://openalex.org/domains/2'], taxonomyVersion: 'openalex-2026-10' } }, 'Updates canonical OpenAlex IDs on an existing Work. Requires repository:write.'),
    errors: { badRequest: { description: 'IDs must be canonical OpenAlex IDs at their matching taxonomy levels.', code: 'INVALID_CLASSIFICATION', message: 'Classification must use canonical OpenAlex IDs' }, notFound: { description: 'The Work does not exist or is not visible to this API client.', code: 'WORK_NOT_FOUND', message: 'Research Work not found' } },
  },
  'POST /public/v1/repository/works/import': {
    successStatus: 201,
    success: successResponse(
      { type: 'object', required: ['workId', 'doi', 'sourcePdfArtifactId', 'sourceArtifactId', 'analysisStatus', 'analysisRunId', 'artifactIds', 'links'], properties: {
        workId: { type: 'string' }, doi: { type: 'string' }, sourcePdfArtifactId: nullableString, sourceArtifactId: { type: 'string' },
        analysisStatus: { type: 'string', enum: ['READY', 'NOT_AVAILABLE'] }, analysisRunId: nullableString,
        artifactIds: { type: 'object', required: ['sourcePdf', 'source', 'analysisJson', 'fullTextMapping'], properties: { sourcePdf: nullableString, source: { type: 'string' }, analysisJson: nullableString, fullTextMapping: nullableString } },
        links: { type: 'object', properties: { work: { type: 'string' }, analysis: nullableString } }, idempotentReplay: { type: 'boolean' },
      } },
      { workId: 'work_example', doi: '', sourcePdfArtifactId: null, sourceArtifactId: 'artifact_markdown_example', analysisStatus: 'READY', analysisRunId: 'analysis_example', artifactIds: { sourcePdf: null, source: 'artifact_markdown_example', analysisJson: 'artifact_analysis_example', fullTextMapping: 'artifact_mapping_example' }, links: { work: '/api/public/v1/repository/works/work_example', analysis: '/api/public/v1/repository/works/work_example/analysis-runs/analysis_example' } },
      'Creates or resolves a system-wide Research Work without project membership. Import accepts a PDF, or a ready sourceArtifactId on the target workId (PDF or Markdown); DOI is optional when workId is provided. Analysis and fullTextMapping are optional as a pair. When present, analysis is saved as a READY run with checksummed artifacts.',
    ),
    errors: {
      badRequestDescription: 'Metadata must be valid JSON with a title. Provide a valid PDF or workId plus a ready sourceArtifactId. DOI is optional for an existing Work. Analysis/fullTextMapping must be supplied together and pass validation.',
      badRequest: [
        { code: 'INVALID_PAPER_METADATA', message: 'Metadata is invalid', summary: 'Invalid metadata' },
        { code: 'DOI_REQUIRED', message: 'A valid DOI or target Work ID is required for a repository import', summary: 'Missing DOI or Work ID' },
        { code: 'SOURCE_ARTIFACT_REQUIRED', message: 'A PDF or source artifact on a target Work is required', summary: 'Source artifact is missing' },
        { code: 'SOURCE_ARTIFACT_NOT_FOUND', message: 'Ready PDF or Markdown source artifact was not found on the target Work', summary: 'Source artifact not found' },
        { code: 'INVALID_PDF_FILE_TYPE', message: 'Source file must be a .pdf with a supported MIME type', summary: 'Unsupported PDF' },
        { code: 'INVALID_ANALYSIS_SCHEMA', message: 'Analysis JSON does not match the Paper Fetcher response envelope', summary: 'Analysis payload invalid' },
        { code: 'INVALID_MAPPING_SCHEMA', message: 'Full-text mapping is invalid', summary: 'Mapping payload invalid' },
        { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required and must be at most 200 characters', summary: 'Idempotency key missing' },
      ],
      conflictDescription: 'The idempotency key was reused for different content or the identifiers conflict with the canonical Work.',
      conflict: [
        { code: 'IDEMPOTENCY_KEY_REUSED', message: 'Idempotency-Key was already used for a different repository import', summary: 'Key reused for different content' },
        { code: 'REPOSITORY_IMPORT_IN_PROGRESS', message: 'This repository import is already being received', summary: 'An identical import is still in progress' },
        { code: 'DOI_MISMATCH', message: 'Request DOI does not match the DOI in the analysis payload', summary: 'DOI mismatch' },
      ],
      extra403: 'The key must have repository:write. Existing restricted Works remain restricted and cannot be imported through the shared repository endpoint.',
    },
  },
  'GET /public/v1/repository/works/{workId}': {
    success: successResponse({ $ref: '#/components/schemas/RepositoryWork' }, { workId: 'work_abc123', metadata: { title: 'A reproducible example study', normalizedTitle: 'a reproducible example study', abstract: 'Example abstract.', authors: [{ name: 'A. Example', affiliation: 'Example University' }], doi: '10.1234/example', normalizedDoi: '10.1234/example', openAlexId: 'https://openalex.org/W123', externalIdentifiers: {}, publicationYear: 2024, publicationDate: '2024-03-01', journal: 'Example Journal', journalIssn: '1234567X', publisher: 'Example Press', language: 'en', publicationType: 'journal-article', keywords: ['example'], venue: 'Example Journal' }, identifiers: { doi: '10.1234/example', openAlexId: 'https://openalex.org/W123', external: {}, aliases: [] }, classification: { primaryTopicId: 'T123', topicIds: ['T123'], subfieldIds: ['S12'], fieldIds: ['F17'], domainIds: ['D2'], taxonomyVersion: '2025-01' }, availability: { hasPdf: true, hasFullText: true, hasAnalysis: true, currentPdfArtifactId: 'artifact_pdf_1', currentFullTextArtifactId: 'artifact_md_1', processingStatus: 'COMPLETED' }, metadataProvenance: { source: 'Crossref', sourcePriority: 2, retrievedAt: '2025-01-10T12:00:00.000Z', schemaVersion: 2 }, metadataSources: [{ provider: 'SLR_PAPER_FETCHER', externalId: 'fetcher-run-123', sourceUrl: 'https://publisher.example/paper', retrievedAt: '2025-01-10T12:00:00.000Z', originalMetadata: { title: 'A reproducible example study', doi: '10.1234/example' } }], createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-10T12:00:00.000Z', links: { metadata: '/api/public/v1/repository/works/work_abc123/metadata', artifacts: '/api/public/v1/repository/works/work_abc123/artifacts', analyses: '/api/public/v1/repository/works/work_abc123/analysis-runs' } }, 'Returns canonical metadata, identifiers, classification, availability, provenance, source-specific metadata records, timestamps, and relative endpoint links.'),
    errors: { notFound: { description: 'The Work does not exist or is not visible to this API client; both cases intentionally return the same response.', code: 'WORK_NOT_FOUND', message: 'Research Work not found' } },
  },
  'GET /public/v1/repository/works/{workId}/metadata': {
    success: successResponse({ type: 'object', properties: { workId: { type: 'string' }, schemaVersion: { type: 'integer' }, metadata: { $ref: '#/components/schemas/RepositoryMetadata' }, identifiers: { $ref: '#/components/schemas/RepositoryIdentifiers' }, classification: { $ref: '#/components/schemas/RepositoryClassification' }, provenance: anyObject } }, { workId: 'work_abc123', schemaVersion: 2, metadata: { title: 'A reproducible example study', normalizedTitle: 'a reproducible example study', authors: [{ name: 'A. Example' }], doi: '10.1234/example', publicationYear: 2024, externalIdentifiers: {}, keywords: [] }, identifiers: { doi: '10.1234/example', external: {}, aliases: [] }, classification: { topicIds: [], subfieldIds: [], fieldIds: [], domainIds: [] }, provenance: { source: 'Crossref', sourcePriority: 2, retrievedAt: '2025-01-10T12:00:00.000Z', schemaVersion: 2 } }, 'For format=json, returns a downloadable JSON object without the standard isSuccess/data/errors envelope. format=ris returns RIS text; format=bibtex returns BibTeX text.', { raw: true, content: {
      'application/json': { schema: { type: 'object', properties: { workId: { type: 'string' }, schemaVersion: { type: 'integer' }, metadata: { $ref: '#/components/schemas/RepositoryMetadata' }, identifiers: { $ref: '#/components/schemas/RepositoryIdentifiers' }, classification: { $ref: '#/components/schemas/RepositoryClassification' }, provenance: anyObject } }, example: { workId: 'work_abc123', schemaVersion: 2, metadata: { title: 'A reproducible example study', normalizedTitle: 'a reproducible example study', authors: [{ name: 'A. Example' }], doi: '10.1234/example', publicationYear: 2024, externalIdentifiers: {}, keywords: [] }, identifiers: { doi: '10.1234/example', external: {}, aliases: [] }, classification: { topicIds: [], subfieldIds: [], fieldIds: [], domainIds: [] }, provenance: { source: 'Crossref', sourcePriority: 2, retrievedAt: '2025-01-10T12:00:00.000Z', schemaVersion: 2 } } },
      'application/x-research-info-systems': { schema: { type: 'string' }, example: 'TY  - JOUR\r\nTI  - A reproducible example study\r\nAU  - A. Example\r\nPY  - 2024\r\nDO  - 10.1234/example\r\nID  - work_abc123\r\nER  -\r\n' },
      'application/x-bibtex': { schema: { type: 'string' }, example: '@article{101234example,\n  title = {A reproducible example study},\n  author = {A. Example},\n  year = {2024},\n  doi = {10.1234/example}\n}\n' },
    } }),
    errors: { badRequest: { description: 'format is not json, ris, or bibtex.', code: 'INVALID_METADATA_FORMAT', message: 'Metadata format must be json, ris, or bibtex' }, notFound: { description: 'The Work does not exist or is not visible to this API client.', code: 'WORK_NOT_FOUND', message: 'Research Work not found' } },
  },
  'GET /public/v1/repository/works/{workId}/artifacts': {
    success: successResponse({ type: 'array', items: { $ref: '#/components/schemas/RepositoryArtifactManifest' } }, [{ artifactId: 'artifact_pdf_1', workId: 'work_abc123', kind: 'SOURCE_PDF', version: 1, checksum: 'a'.repeat(64), checksumAlgorithm: 'SHA-256', contentType: 'application/pdf', sizeBytes: 245760, status: 'READY', sourceArtifactId: null, processingRunId: null, provenance: { source: 'RECORDED', producer: { type: 'USER_UPLOAD', name: null, version: null, model: null, promptVersions: null }, parserVersion: null }, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', downloadUrl: '/api/public/v1/repository/works/work_abc123/artifacts/artifact_pdf_1/download' }], 'Returns only READY artifacts that this API client may read. No visible artifacts is HTTP 200 with data: [].'),
    errors: { badRequest: { description: 'kind is unsupported or limit is outside 1–100.', code: 'INVALID_ARTIFACT_QUERY', message: 'Invalid artifact query' }, notFound: { description: 'The Work does not exist or is not visible to this client.', code: 'WORK_NOT_FOUND', message: 'Research Work not found' } },
  },
  'GET /public/v1/repository/works/{workId}/artifacts/{artifactId}': {
    success: successResponse({ $ref: '#/components/schemas/RepositoryArtifactManifest' }, { artifactId: 'artifact_pdf_1', workId: 'work_abc123', kind: 'SOURCE_PDF', version: 1, checksum: 'a'.repeat(64), checksumAlgorithm: 'SHA-256', contentType: 'application/pdf', sizeBytes: 245760, status: 'READY', sourceArtifactId: null, processingRunId: null, provenance: { source: 'RECORDED', producer: { type: 'USER_UPLOAD', name: null, version: null, model: null, promptVersions: null }, parserVersion: null }, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', downloadUrl: '/api/public/v1/repository/works/work_abc123/artifacts/artifact_pdf_1/download' }, 'Returns the manifest for one READY artifact visible to this client.'),
    errors: { notFoundDescription: 'The Work is absent or not visible, or the artifact is absent, not READY, or outside the client’s resource access.', notFound: [
      { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
      { code: 'ARTIFACT_NOT_FOUND', message: 'Artifact not found', summary: 'Artifact missing, not READY, or not visible' },
    ] },
  },
  'GET /public/v1/repository/works/{workId}/artifacts/{artifactId}/download': {
    success: successResponse({ type: 'string', format: 'binary', description: 'Artifact bytes; the actual media type is the artifact manifest contentType.' }, undefined, 'Streams the artifact bytes. Content-Type matches the artifact; Content-Disposition contains a safe filename; Cache-Control is private, no-store.', { raw: true, contentType: 'application/octet-stream', rawExample: 'Binary file content (not JSON).' }),
    errors: { notFoundDescription: 'The Work is absent or not visible, or the artifact is absent, not READY, or outside the client’s resource access.', notFound: [
      { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
      { code: 'ARTIFACT_NOT_FOUND', message: 'Artifact not found', summary: 'Artifact missing, not READY, or not visible' },
    ], extra403: 'The key must have both repository:read and artifacts:download scopes.' },
  },
  'GET /public/v1/repository/works/{workId}/analysis-runs': {
    success: successResponse({ type: 'array', items: { allOf: [{ $ref: '#/components/schemas/RepositoryAnalysisRun' }], properties: { recommended: { type: 'boolean', description: 'True for the newest run whose schema is supported by this API.' } } } }, [{ runId: 'run_123', workId: 'work_abc123', status: 'READY', reviewStatus: 'NEEDS_HUMAN_REVIEW', schemaVersion: 'paper-fetcher-analysis.v1', schemaSupport: 'SUPPORTED', source: 'SLR_PAPER_FETCHER', sourceRunId: null, provenance: { provider: 'example-provider', model: 'example-model', promptVersions: {}, receivedAt: '2025-01-10T12:00:00.000Z', sourceSchemaVersion: '1' }, sourcePdfArtifactId: null, artifacts: { analysisJson: null, fullTextMarkdown: null, fullTextMapping: null, sourcePdf: null }, createdAt: '2025-01-10T12:00:00.000Z', completedAt: '2025-01-10T12:01:00.000Z', recommended: true }], 'Returns recent READY runs that contain at least one artifact readable by this client. The array can be empty; there is no cursor.'),
    errors: {
      badRequest: [
        { code: 'INVALID_LIMIT', message: 'limit must be between 1 and 100', summary: 'Invalid limit' },
        { code: 'INVALID_SCHEMA_VERSION', message: 'schemaVersion is invalid', summary: 'Invalid schemaVersion' },
      ],
      badRequestDescription: 'Returned when limit is not an integer from 1–100 or schemaVersion does not match the allowed format.',
      notFound: { description: 'The Work does not exist or is not visible to this client.', code: 'WORK_NOT_FOUND', message: 'Research Work not found' },
    },
  },
  'GET /public/v1/repository/works/{workId}/analysis': {
    success: successResponse(
      { $ref: '#/components/schemas/RepositoryAnalysisExample' },
      getAnalysisSchema('paper-fetcher-analysis.v1')?.sample || {},
      'Returns the newest READY analysis JSON artifact directly as the response body. There is no isSuccess/data envelope; the JSON includes draft, model/provider provenance, analysis_payload (including keywords, outline, style, Toulmin/argument cards and evidence ledger), propositions, relations, AIF graph, source sections, validation and review records.',
      { raw: true, contentType: 'application/json' },
    ),
    errors: {
      notFoundDescription: 'The Work is absent/not visible, or it has no READY analysis JSON artifact available to this client.',
      notFound: [
        { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
        { code: 'ANALYSIS_NOT_FOUND', message: 'Analysis JSON is not available for this Work', summary: 'No readable analysis JSON exists' },
      ],
      extra403: 'The key must have both analysis:read and artifacts:download scopes.',
    },
  },
  'GET /public/v1/repository/works/{workId}/analysis-summary': {
    success: successResponse(
      { type: 'object', required: ['workId', 'runId', 'schemaVersion', 'reviewStatus', 'provenance', 'includeEvidence', 'maxItemsPerSection', 'sections'], properties: {
        workId: { type: 'string' }, runId: { type: 'string' }, schemaVersion: { type: 'string' }, reviewStatus: { type: 'string' },
        provenance: { type: 'object', nullable: true, additionalProperties: true }, includeEvidence: { type: 'boolean' },
        maxItemsPerSection: { type: 'integer', minimum: 1, maximum: 100 }, sections: { type: 'object', additionalProperties: true },
      } },
      { workId: 'work_abc123', runId: 'analysis_123', schemaVersion: 'paper-fetcher-analysis.v1', reviewStatus: 'NEEDS_HUMAN_REVIEW', provenance: { provider: 'ollama', model: 'example-model' }, includeEvidence: false, maxItemsPerSection: 20, sections: {
        keywords: { items: [{ term: 'microgrid energy management', source_type: 'text_extracted', confidence: 0.94 }], totalCount: 1, returnedCount: 1, truncated: false, available: true },
        outline: { sections: { items: [{ section_id: 'sec_1', order: 1, heading: 'Introduction', role: 'background', purpose: 'Introduce the research problem.', key_points: [] }], totalCount: 1, returnedCount: 1, truncated: false, available: true }, groups: { items: [], totalCount: 0, returnedCount: 0, truncated: false, available: true } },
        writingStyle: { metrics: { mean_words_per_sentence: 18.4 }, observations: { items: [], totalCount: 0, returnedCount: 0, truncated: false, available: true }, available: true },
        toulmin: { schemaVersion: 3, arguments: { items: [{ id: 'arg_1', claim: 'Example conclusion' }], totalCount: 1, returnedCount: 1, truncated: false, available: true }, claims: { items: [], totalCount: 0, returnedCount: 0, truncated: false, available: false }, qualityAssessments: { items: [], totalCount: 0, returnedCount: 0, truncated: false, available: false }, reviewerQuestions: { items: [], totalCount: 0, returnedCount: 0, truncated: false, available: false } },
        craftOfResearch: { schemaVersion: 6, arguments: { items: [{ id: 'cr:rel_1', claim: { status: 'identified', itemCount: 1, items: [{ text: 'Example claim' }] }, reasons: { status: 'identified', itemCount: 1, items: [{ text: 'Example reason' }] }, evidence: { status: 'identified', itemCount: 1, items: [{ text: 'Example evidence' }] }, warrant: { status: 'identified', itemCount: 1, items: [{ text: 'Example warrant' }] }, acknowledgment_and_response: { status: 'not_identified', acknowledgment: { status: 'not_identified', itemCount: 0, items: [] }, related_objections: { status: 'not_identified', itemCount: 0, items: [] }, response: { status: 'not_identified', itemCount: 0, items: [] } } }], totalCount: 1, returnedCount: 1, truncated: false, available: true }, available: true }, aif: { graph: { version: 1, nodes: [{ id: 'i:1', node_type: 'I', text: 'Example claim' }, { id: 'ra:1', node_type: 'RA', text: 'Inference' }], edges: [{ id: 'e:1', source_node_id: 'i:1', target_node_id: 'ra:1' }] }, counts: { nodes: 2, edges: 1, nodesByType: { I: 1, RA: 1 }, edgesByType: { unknown: 1 }, returnedNodes: 2, returnedEdges: 1, truncatedNodes: false, truncatedEdges: false }, validation: null, available: true },
      } },
      'Returns only requested analysis sections from the newest recommended READY run (or newest run with an analysis JSON). Evidence fields and paragraph text are omitted by default. Each top-level list is capped by maxItemsPerSection. AIF graph nodes and edges are capped; returned edges connect only returned nodes.',
    ),
    errors: {
      badRequest: { description: 'include contains an unsupported section, includeEvidence is not true/false, maxItemsPerSection is not an integer from 1 to 100, or an unknown query parameter was supplied.', code: 'INVALID_ANALYSIS_SUMMARY_QUERY', message: 'Invalid analysis summary query' },
      notFoundDescription: 'The Work is absent/not visible, or no readable READY analysis JSON artifact exists.',
      notFound: [
        { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
        { code: 'ANALYSIS_NOT_FOUND', message: 'Analysis JSON is not available for this Work', summary: 'No readable analysis JSON exists' },
      ],
      extra403: 'The key must have both analysis:read and artifacts:download scopes.',
      extra413: 'The source analysis JSON exceeds the 50 MiB limit for summary generation.',
    },
  },
  'GET /public/v1/repository/works/{workId}/analysis-runs/{runId}': {
    success: successResponse({ $ref: '#/components/schemas/RepositoryAnalysisRun' }, { runId: 'run_123', workId: 'work_abc123', status: 'READY', reviewStatus: 'NEEDS_HUMAN_REVIEW', schemaVersion: 'paper-fetcher-analysis.v1', schemaSupport: 'SUPPORTED', source: 'SLR_PAPER_FETCHER', sourceRunId: null, provenance: null, sourcePdfArtifactId: null, artifacts: { analysisJson: null, fullTextMarkdown: null, fullTextMapping: null, sourcePdf: null }, createdAt: '2025-01-10T12:00:00.000Z', completedAt: null }, 'Returns one READY run when at least one run artifact is readable by the client.'),
    errors: { notFoundDescription: 'The Work is absent/not visible, or the requested run is not READY, has no readable artifacts, or is absent.', notFound: [
      { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
      { code: 'ANALYSIS_RUN_NOT_FOUND', message: 'Analysis run not found', summary: 'Run missing, not READY, or not visible' },
    ] },
  },
  'GET /public/v1/repository/works/{workId}/analysis-runs/{runId}/artifacts/{artifactType}': {
    success: successResponse({ type: 'string', format: 'binary', description: 'Artifact bytes; the actual media type depends on artifactType.' }, undefined, 'Streams analysis JSON, full-text Markdown, full-text mapping JSON, or source PDF bytes. Content-Type matches the artifact; Content-Disposition contains a safe filename; Cache-Control is private, no-store.', { raw: true, contentType: 'application/octet-stream', rawExample: 'Binary file content (not JSON).' }),
    errors: { badRequest: { description: 'artifactType must be analysis-json, fulltext-markdown, fulltext-mapping, or source-pdf.', code: 'INVALID_ARTIFACT_TYPE', message: 'Unsupported analysis artifact type' }, notFoundDescription: 'The Work/run is absent or not visible, or the selected artifact is not available to this client.', notFound: [
      { code: 'WORK_NOT_FOUND', message: 'Research Work not found', summary: 'Work missing or not visible' },
      { code: 'ANALYSIS_RUN_NOT_FOUND', message: 'Analysis run not found', summary: 'Run missing, not READY, or not visible' },
      { code: 'ARTIFACT_NOT_FOUND', message: 'Analysis artifact not found', summary: 'Artifact unavailable or not visible' },
    ], extra403: 'The key must have both analysis:read and artifacts:download scopes.' },
  },
};

function updateRepositoryOperation(path: string, operation: OpenAPIV3.OperationObject, method: string): OpenAPIV3.OperationObject {
  const relativePath = path.startsWith(`${repositoryApiPrefix}/`) ? path.slice(repositoryApiPrefix.length) : path;
  const tag = relativePath.startsWith('/taxonomy')
    ? 'Taxonomy'
    : relativePath === '/works/import'
      ? 'Import'
      : relativePath.startsWith('/artifact-schemas') || relativePath.startsWith('/analysis-schemas')
        ? 'Schemas'
        : relativePath.includes('/artifacts')
          ? 'Artifacts'
          : relativePath.includes('/analysis')
            ? 'Analysis'
            : 'Works & metadata';
  operation.tags = [tag];
  const definition = responseDefinitions[`${method.toUpperCase()} ${path}`];
  if (!definition) return operation;
  operation.responses = responses(definition.success, definition.errors, definition.successStatus);
  if (method === 'patch' && path === `${repositoryApiPrefix}/works/{workId}/classification`) {
    operation.requestBody = { required: true, content: { 'application/json': { schema: {
      type: 'object', anyOf: [{ required: ['primaryTopicId'] }, { required: ['topicIds'] }], additionalProperties: false,
      properties: {
        primaryTopicId: { type: 'string', pattern: '^https://openalex\\.org/T[0-9]+$' },
        topicIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/T[0-9]+$' } },
        subfieldIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/subfields/[0-9]+$' } },
        fieldIds: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^https://openalex\\.org/fields/[0-9]+$' } },
        domainIds: { type: 'array', maxItems: 10, items: { type: 'string', pattern: '^https://openalex\\.org/domains/[1-4]$' } },
      },
    }, example: { primaryTopicId: 'https://openalex.org/T123', topicIds: ['https://openalex.org/T123'], subfieldIds: ['https://openalex.org/subfields/12'], fieldIds: ['https://openalex.org/fields/17'], domainIds: ['https://openalex.org/domains/2'] } } } };
  }
  const details = [
    operation.description,
    'Responses below show the exact success envelope and the JSON error envelope returned by this backend. Empty lists are successful responses with an empty data array; missing or inaccessible resources return 404.',
  ].filter(Boolean).join('\n\n');
  operation.description = details;
  if (path === `${repositoryApiPrefix}/works/{workId}/analysis-runs`) {
    const parameters = (operation.parameters || []) as OpenAPIV3.ParameterObject[];
    if (!parameters.some((parameter) => parameter.in === 'query' && parameter.name === 'schemaVersion')) {
      parameters.push({ name: 'schemaVersion', in: 'query', required: false, schema: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,64}$' }, description: 'Only return runs whose resolved schemaVersion matches this value.' });
    }
    operation.parameters = parameters;
  }
  if (path === `${repositoryApiPrefix}/works/{workId}/analysis-summary`) {
    const parameters = (operation.parameters || []) as OpenAPIV3.ParameterObject[];
    const summaryParameters: OpenAPIV3.ParameterObject[] = [
      { name: 'include', in: 'query', required: false, schema: { type: 'string', example: 'terms' }, description: 'Comma-separated sections: terms (alias of keywords), keywords, outline, writingStyle, toulmin, aif, craftOfResearch. Defaults to all sections when omitted.' },
      { name: 'includeEvidence', in: 'query', required: false, schema: { type: 'boolean', default: false }, description: 'When false, source quotes, source anchors, evidence objects, evidence IDs, and paragraph text are omitted.' },
      { name: 'maxItemsPerSection', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }, description: 'Maximum number of items in each returned list, including AIF nodes and edges.' },
    ];
    for (const parameter of summaryParameters) {
      if (!parameters.some((current) => current.in === 'query' && current.name === parameter.name)) parameters.push(parameter);
    }
    operation.parameters = parameters;
  }
  return operation;
}

const repositoryPaths: OpenAPIV3.PathsObject = Object.fromEntries(
  Object.entries(openApiDocument.paths || {})
    .filter(([routePath]) => routePath === repositoryApiPrefix || routePath.startsWith(`${repositoryApiPrefix}/`))
    .map(([routePath, pathItem]) => {
      const detailedItem: OpenAPIV3.PathItemObject = { ...(pathItem as OpenAPIV3.PathItemObject) };
      for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
        if (detailedItem[method]) detailedItem[method] = updateRepositoryOperation(routePath, detailedItem[method] as OpenAPIV3.OperationObject, method);
      }
      return [routePath, detailedItem];
    }),
);

export const repositoryOpenApiDocument: OpenAPIV3.Document = {
  ...openApiDocument,
  info: {
    title: 'Research Repository API',
    version: '1.0.0',
  description: 'Partner API for reading repository Works, journals, taxonomy, metadata, artifacts, and analysis runs, and importing papers into the shared repository. Journal search caches public OpenAlex/Crossref metadata in the shared catalog. The same API client key can authorize project uploads and shared repository imports by scope and allowed project IDs. Import requires repository:write; read operations require their documented scopes. Each operation documents its success body, status codes, and error JSON. Existing restricted Works remain restricted.',
  },
  tags: repositoryFeatureTags,
  components,
  paths: repositoryPaths,
};

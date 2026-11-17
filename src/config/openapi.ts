import type { OpenAPIV3 } from 'openapi-types';
import generatedRoutes from './generated-openapi.json' with { type: 'json' };

const generatedDocument = generatedRoutes as unknown as OpenAPIV3.Document;

const authenticatedPdfUpload = (
  fileField: string,
  fields: Record<string, OpenAPIV3.SchemaObject>,
): OpenAPIV3.OperationObject => ({
  tags: ['Papers & Full Text'],
  summary: 'Upload a PDF file',
  description: 'Uploads a PDF and matching Markdown metadata file to Cloudinary, then updates the paper asset references. GROBID full-text extraction runs afterwards as a background job; the paper pdf.processingStatus moves from PENDING to COMPLETED or FAILED and the Markdown file is replaced with the structured full text. Use Authorize to provide a Firebase bearer token before trying the request.',
  security: [{ bearerAuth: [] }],
  requestBody: {
    required: true,
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          required: [fileField, ...Object.keys(fields)],
          properties: {
            [fileField]: {
              type: 'string',
              format: 'binary',
              description: 'PDF file',
            },
            ...fields,
          },
        },
      },
    },
  },
  responses: {
    '200': { description: 'PDF uploaded successfully; full-text extraction queued (response includes processing.jobId)' },
    '400': { description: 'Missing PDF file or required form fields' },
    '401': { description: 'Missing or invalid Firebase bearer token' },
    '404': { description: 'Paper not found' },
  },
});

export const openApiDocument: OpenAPIV3.Document = {
  ...generatedDocument,
  info: {
    title: 'Systematic Literature Review API',
    version: '1.0.0',
    description: 'Backend API for the Systematic Literature Review system.',
  },
  servers: [
    { url: '/api', description: 'Current server' },
  ],
  tags: [
    { name: 'Accounts & Access', description: 'Authentication, users, invitations, and notifications' },
    { name: 'Projects & Members', description: 'Projects, memberships, project settings, and exports' },
    { name: 'Protocol & Criteria', description: 'Research questions, protocol, and review criteria' },
    { name: 'Literature Search', description: 'Search providers, search sources, and search filters' },
    { name: 'Papers & Full Text', description: 'Paper records, imports, PDFs, and GROBID full-text processing' },
    { name: 'AI Agents', description: 'Reviewer-scoped screening recommendations, stage-specific task retrieval, and isolated agent results' },
    { name: 'Study Selection', description: 'Title/abstract and full-text screening workflows' },
    { name: 'Screening & Review', description: 'Review decisions, exclusions, and screening operations' },
    { name: 'Data Extraction', description: 'Data-extraction setup, assignments, and results' },
    { name: 'Quality Assessment', description: 'Quality-assessment workflows and results' },
    { name: 'Synthesis', description: 'Synthesis plans, themes, and execution' },
    { name: 'Audit Logs', description: 'Project and administrative audit history' },
    { name: 'System', description: 'Health checks and other utility endpoints' },
  ],
  components: {
    securitySchemes: {
      publicApiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'Use a Repository API client key; permissions and allowed project IDs are enforced per key. The legacy PUBLIC_UPLOAD_API_KEY remains supported for existing integrations.',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'Firebase ID token',
      },
      agentToken: {
        type: 'http',
        scheme: 'bearer',
        description: 'Per-agent, per-project, per-reviewer token from the reviewer AI workspace; leader extraction credentials use a separate capability.',
      },
    },
    schemas: {
      PaperImportResult: {
        type: 'object',
        required: ['totalRecords', 'importedRecords', 'importedPaperIds'],
        properties: {
          importBatchId: { type: 'string', nullable: true },
          totalRecords: { type: 'integer', example: 1 },
          importedRecords: { type: 'integer', example: 1 },
          duplicateRecords: { type: 'integer', example: 0 },
          skippedRecords: { type: 'integer', example: 0 },
          updatedRecords: { type: 'integer', example: 0 },
          errors: { type: 'array', items: { type: 'string' } },
          importedPaperIds: { type: 'array', items: { type: 'string' } },
          processing: { $ref: '#/components/schemas/PdfProcessingTicket' },
        },
      },
      PdfProcessingTicket: {
        type: 'object',
        description: 'Background GROBID full-text job queued for an uploaded PDF',
        properties: {
          jobId: { type: 'string', example: 'projectId__paperId' },
          status: { type: 'string', enum: ['PENDING'] },
        },
      },
      ExtractionStatus: {
        type: 'object',
        nullable: true,
        properties: {
          requested: { type: 'boolean' },
          provider: { type: 'string', enum: ['GROBID'] },
          status: { type: 'string', enum: ['not_requested', 'pending', 'succeeded', 'failed', 'partial'] },
          message: { type: 'string', nullable: true },
          retryToken: { type: 'string', nullable: true },
        },
      },
      PaperReferenceExtractionJob: {
        type: 'object',
        required: ['jobId', 'paperId', 'projectId', 'status', 'createdAt', 'updatedAt'],
        properties: {
          jobId: { type: 'string' },
          paperId: { type: 'string' },
          projectId: { type: 'string' },
          status: { type: 'string', enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
          found: { type: 'integer', nullable: true },
          added: { type: 'integer', nullable: true },
          error: {
            type: 'object',
            nullable: true,
            properties: { code: { type: 'string' }, message: { type: 'string' } },
          },
        },
      },
    },
  },
  paths: {
    ...generatedDocument.paths,
    '/auth/sso/login': {
      post: {
        tags: ['Accounts & Access'],
        summary: 'Verify a HyperDataLab SSO session',
        description: 'Validates the supplied SSO bearer token against the ResearchPulse Worker userinfo endpoint, links the verified profile to an existing SLR account when possible, and returns a Firebase custom token for the SLR project. SSO role claims do not grant SLR privileges.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['accessToken'],
                properties: { accessToken: { type: 'string', description: 'Short-lived SSO bearer token; do not log or persist it' } },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Verified profile linked; use the custom token with Firebase signInWithCustomToken',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['isSuccess', 'data'],
                  properties: {
                    isSuccess: { type: 'boolean', example: true },
                    data: {
                      type: 'object',
                      required: ['customToken'],
                      properties: { customToken: { type: 'string', description: 'Short-lived Firebase custom token for the SLR project' } },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'The SSO token cannot be verified, is expired, or has no verified Workspace email' },
        },
      },
    },
    '/papers/{paperId}/abstract': {
      get: {
        tags: ['Papers & Full Text'],
        summary: 'Get a paper abstract from OpenAlex or Crossref',
        description: 'Fetches an abstract on demand for an external OpenAlex work. OpenAlex is tried first; Crossref is used as a fallback when a DOI is available. Abstract availability depends on provider metadata.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'paperId', in: 'path', required: true, description: 'OpenAlex work ID, optionally prefixed with openalex:', schema: { type: 'string', example: 'openalex:W2741809807' } },
          { name: 'doi', in: 'query', required: false, description: 'DOI hint used for the Crossref fallback', schema: { type: 'string', example: '10.1234/example' } },
        ],
        responses: {
          '200': {
            description: 'Abstract lookup result; abstract and source are null when neither provider supplies an abstract',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    isSuccess: { type: 'boolean' },
                    data: {
                      type: 'object',
                      required: ['abstract', 'source'],
                      properties: {
                        abstract: { type: 'string', nullable: true },
                        source: { type: 'string', enum: ['OPENALEX', 'CROSSREF'], nullable: true },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': { description: 'Invalid OpenAlex work ID' },
          '401': { description: 'Missing or invalid Firebase bearer token' },
        },
      },
    },
    '/papers/{paperId}/graph': {
      get: {
        tags: ['Papers & Full Text'],
        summary: 'Get a two-level citation network',
        description: 'Builds a directed graph from the root paper to its references and citing papers, then expands each first-level paper by one more level. The response includes first-level overlap sets for each expanded paper and each first-level node\'s common-neighbor count. The default depth is 2; depth 0 returns only the root.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'paperId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'depth', in: 'query', required: false, description: 'Traversal depth (0–3); defaults to 2.', schema: { type: 'integer', minimum: 0, maximum: 3, default: 2 } },
        ],
        responses: {
          '200': {
            description: 'Citation graph with up to two-level expansion by default',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    isSuccess: { type: 'boolean' },
                    data: {
                      type: 'object',
                      required: ['nodes', 'edges', 'intersections'],
                      properties: {
                        nodes: {
                          type: 'array',
                          items: {
                            type: 'object',
                            required: ['id', 'title', 'year', 'authors', 'doi', 'citationCount', 'depth', 'commonNeighborCount'],
                            properties: {
                              id: { type: 'string' }, title: { type: 'string' }, year: { type: 'integer', nullable: true },
                              authors: { type: 'string', nullable: true }, doi: { type: 'string', nullable: true },
                              citationCount: { type: 'integer' }, depth: { type: 'integer', minimum: 0 }, commonNeighborCount: { type: 'integer', minimum: 0 },
                            },
                          },
                        },
                        edges: {
                          type: 'array',
                          items: {
                            type: 'object',
                            required: ['sourcePaperId', 'targetPaperId', 'confidenceScore', 'relationType'],
                            properties: {
                              sourcePaperId: { type: 'string' }, targetPaperId: { type: 'string' }, confidenceScore: { type: 'number' },
                              relationType: { type: 'string', enum: ['REFERENCE', 'CITATION'] },
                            },
                          },
                        },
                        intersections: {
                          type: 'array',
                          description: 'For each expanded first-level paper, IDs in A ∩ Bₐ.',
                          items: {
                            type: 'object', required: ['paperId', 'commonNeighborIds'],
                            properties: { paperId: { type: 'string' }, commonNeighborIds: { type: 'array', items: { type: 'string' } } },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '502': { description: 'OpenAlex paper discovery is temporarily unavailable' },
          '503': { description: 'OpenAlex paper discovery is temporarily unavailable' },
        },
      },
    },
    '/papers/{paperId}/extract-references': {
      post: {
        tags: ['Papers & Full Text'],
        summary: 'Queue snowballing reference extraction',
        description: 'Queues GROBID reference extraction and returns immediately. Open the authenticated eventsUrl with fetch streaming to receive QUEUED, PROCESSING, COMPLETED, or FAILED status events.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'paperId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '202': {
            description: 'Reference extraction queued or an existing active job returned',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    isSuccess: { type: 'boolean' },
                    message: { type: 'string' },
                    data: {
                      type: 'object',
                      properties: {
                        jobId: { type: 'string' },
                        status: { type: 'string', enum: ['QUEUED', 'PROCESSING'] },
                        eventsUrl: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'User cannot extract references in this project' },
          '404': { description: 'Paper not found' },
          '409': { description: 'Paper has no uploaded PDF' },
        },
      },
    },
    '/papers/{paperId}/extract-references/{jobId}': {
      get: {
        tags: ['Papers & Full Text'],
        summary: 'Get snowballing reference extraction status',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'paperId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Current extraction job status',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    isSuccess: { type: 'boolean' },
                    data: { $ref: '#/components/schemas/PaperReferenceExtractionJob' },
                  },
                },
              },
            },
          },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'User is not a member of this project' },
          '404': { description: 'Paper or job not found' },
        },
      },
    },
    '/papers/{paperId}/extract-references/{jobId}/events': {
      get: {
        tags: ['Papers & Full Text'],
        summary: 'Stream snowballing reference extraction status',
        description: 'Authenticated Server-Sent Events stream. Each status event carries the latest job state; the stream closes after COMPLETED or FAILED. Send the Firebase ID token in the Authorization header using fetch streaming.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'paperId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Status event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'User is not a member of this project' },
          '404': { description: 'Paper or job not found' },
        },
      },
    },
    '/projects/{projectId}/synthesis/artifacts/runs': {
      post: {
        tags: ['Synthesis'],
        summary: 'Queue asynchronous A1–A10 generation',
        description: 'Queues synthesis generation in a durable Firestore worker and returns immediately. Follow eventsUrl using authenticated fetch streaming; generation can take longer than a normal HTTP request.',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
        responses: {
          '202': {
            description: 'Generation queued or an existing active job returned',
            content: { 'application/json': { schema: { type: 'object', properties: {
              isSuccess: { type: 'boolean' }, success: { type: 'boolean' }, message: { type: 'string' },
              data: { type: 'object', properties: {
                job: { type: 'object', properties: {
                  jobId: { type: 'string' }, status: { type: 'string', enum: ['QUEUED', 'PROCESSING'] },
                  projectId: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' },
                } },
                eventsUrl: { type: 'string' },
              } },
            } } } },
          },
          '400': { description: 'Invalid generation options' },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'Only a project owner can generate artifacts' },
        },
      },
    },
    '/projects/{projectId}/synthesis/artifacts/runs/jobs/{jobId}': {
      get: {
        tags: ['Synthesis'],
        summary: 'Get A1–A10 generation job status',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Current job state, including runId on completion' },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'User is not a member of this project' },
          '404': { description: 'Job not found' },
        },
      },
    },
    '/projects/{projectId}/synthesis/artifacts/runs/jobs/{jobId}/events': {
      get: {
        tags: ['Synthesis'],
        summary: 'Stream A1–A10 generation status',
        description: 'Authenticated Server-Sent Events stream. Status events carry QUEUED, PROCESSING, COMPLETED, or FAILED; heartbeat comments keep intermediary connections alive. The stream closes after a terminal status.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'projectId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'jobId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Generation status event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '403': { description: 'User is not a member of this project' },
          '404': { description: 'Job not found' },
        },
      },
    },
    '/projects/from-osf-file': {
      post: {
        tags: ['Projects & Members'],
        summary: 'Create a project from an OSF registration file',
        description: 'Reads GSRRF-1 Title, GSRRF-3 Subjects, and GSRRF-10 Background from a Markdown or text OSF registration file and creates a project.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: {
                    type: 'string',
                    format: 'binary',
                    description: 'OSF registration file (.md, .markdown, or .txt)',
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Project created from OSF file' },
          '400': { description: 'Invalid file or missing GSRRF-1 Title' },
          '401': { description: 'Missing or invalid Firebase bearer token' },
        },
      },
    },
    '/paper-fulltext/upload-pdf': {
      post: authenticatedPdfUpload('file', {
        ProjectId: { type: 'string', description: 'Target project ID' },
        PaperId: { type: 'string', description: 'Target paper ID' },
        ExtractWithGrobid: {
          type: 'string',
          enum: ['true', 'false'],
          default: 'false',
          description: 'Whether to extract metadata with GROBID',
        },
      }),
    },
    '/paper-fulltext/upload': {
      post: authenticatedPdfUpload('File', {
        ProjectId: { type: 'string', description: 'Target project ID' },
        PaperId: { type: 'string', description: 'Target paper ID' },
        ExtractWithGrobid: {
          type: 'string',
          enum: ['true', 'false'],
          default: 'false',
          description: 'Whether to extract metadata with GROBID',
        },
      }),
    },
    '/paper-fulltext/{paperId}/extract-metadata': {
      post: {
        tags: ['Papers & Full Text'],
        summary: 'Retry full-text extraction for an uploaded PDF',
        description: 'Queues GROBID full-text extraction again for the current PDF of the paper. The work runs in a background job; poll the paper to see pdf.processingStatus and the extraction object.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'paperId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectId'],
                properties: {
                  projectId: { type: 'string', description: 'Project that owns the paper (may also be sent as a query parameter)' },
                  provider: { type: 'string', enum: ['GROBID'], default: 'GROBID' },
                },
              },
            },
          },
        },
        responses: {
          '202': {
            description: 'Extraction queued',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    isSuccess: { type: 'boolean', example: true },
                    data: {
                      type: 'object',
                      properties: {
                        paperId: { type: 'string' },
                        extraction: { $ref: '#/components/schemas/ExtractionStatus' },
                        processing: { $ref: '#/components/schemas/PdfProcessingTicket' },
                      },
                    },
                    message: { type: 'string', example: 'Full-text extraction queued' },
                  },
                },
              },
            },
          },
          '400': { description: 'Missing projectId or the paper has no PDF' },
          '401': { description: 'Missing or invalid Firebase bearer token' },
          '404': { description: 'Paper not found' },
          '409': { description: 'Extraction is already in progress' },
        },
      },
    },
    '/projects/{projectId}/papers/{paperId}/pdf': {
      post: {
        ...authenticatedPdfUpload('file', {}),
        parameters: [
          {
            name: 'projectId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
          {
            name: 'paperId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
      },
    },
    '/project/{projectId}/papers/{paperId}/pdf': {
      post: {
        ...authenticatedPdfUpload('file', {}),
        parameters: [
          {
            name: 'projectId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
          {
            name: 'paperId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
      },
    },
    '/public/papers/upload-pdf': {
      post: {
        tags: ['Papers & Full Text'],
        summary: 'Upload and import a PDF paper',
        description: 'Creates a paper in an authorized project and stores paired PDF and Markdown files on Cloudinary. Repository API clients need project:write and an allowed project ID. GROBID full-text extraction then runs as a background job (see data.processing).',
        security: [{ publicApiKey: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['projectId', 'file'],
                properties: {
                  projectId: { type: 'string', description: 'Target project ID' },
                  file: { type: 'string', format: 'binary', description: 'PDF file, maximum 10 MB' },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'PDF uploaded and imported',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    isSuccess: { type: 'boolean', example: true },
                    data: { $ref: '#/components/schemas/PaperImportResult' },
                    message: { type: 'string', example: 'PDF uploaded and imported successfully' },
                  },
                },
              },
            },
          },
          '400': { description: 'Missing projectId, file, or invalid file type' },
          '401': { description: 'Missing or invalid X-API-Key' },
          '413': { description: 'File exceeds the 10 MB limit' },
        },
      },
    },
  },
};

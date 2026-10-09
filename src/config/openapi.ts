import type { OpenAPIV3 } from 'openapi-types';
import generatedRoutes from './generated-openapi.json' with { type: 'json' };

const authenticatedPdfUpload = (
  fileField: string,
  fields: Record<string, OpenAPIV3.SchemaObject>,
): OpenAPIV3.OperationObject => ({
  tags: ['API'],
  summary: 'Upload a PDF file',
  description: 'Uploads a PDF and matching Markdown metadata file to Cloudinary, then updates the paper asset references. Use Authorize to provide a Firebase bearer token before trying the request.',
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
    '200': { description: 'PDF uploaded successfully' },
    '400': { description: 'Missing PDF file or required form fields' },
    '401': { description: 'Missing or invalid Firebase bearer token' },
    '404': { description: 'Paper not found' },
  },
});

export const openApiDocument: OpenAPIV3.Document = {
  ...generatedRoutes,
  info: {
    title: 'Systematic Literature Review API',
    version: '1.0.0',
    description: 'Backend API for the Systematic Literature Review system.',
  },
  servers: [
    { url: '/api', description: 'Current server' },
  ],
  tags: [
    { name: 'Public Paper Import', description: 'Integrations for third-party systems' },
    { name: 'API', description: 'Application API endpoints' },
  ],
  components: {
    securitySchemes: {
      publicApiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'Configured by the PUBLIC_UPLOAD_API_KEY environment variable.',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'Firebase ID token',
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
        },
      },
    },
  },
  paths: {
    ...generatedRoutes.paths,
    '/projects/from-osf-file': {
      post: {
        tags: ['API'],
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
        tags: ['Public Paper Import'],
        summary: 'Upload and import a PDF paper',
        description: 'Creates a paper in the requested project, extracts metadata with GROBID when available, and stores paired PDF and Markdown files on Cloudinary.',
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

import type { OpenAPIV3 } from 'openapi-types';
import generatedRoutes from './generated-openapi.json' with { type: 'json' };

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
    '/public/papers/upload-pdf': {
      post: {
        tags: ['Public Paper Import'],
        summary: 'Upload and import a PDF paper',
        description: 'Creates a paper in the requested project, extracts metadata with GROBID when available, and stores the PDF.',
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

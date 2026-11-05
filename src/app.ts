import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import routes from './routes.js';
import { errorHandler } from './middleware/error.middleware.js';
import { NotFoundError } from './shared/errors/app-error.js';
import { env } from './config/env.js';
import swaggerUi from 'swagger-ui-express';
import { openApiDocument } from './config/openapi.js';
import { repositoryOpenApiDocument } from './config/repository-openapi.js';
import { repositoryApiDocsCss, repositoryApiDocsHtml, repositoryApiDocsJs } from './config/repository-api-docs-portal.js';
import { requestLogger } from './middleware/request-logger.middleware.js';

export const createApp = () => {
  const app = express();

  // Global Middlewares. This is a JSON API consumed from another origin: no CSP (the Swagger UI needs inline
  // scripts) and resources stay readable cross-origin, such as the PDF and DOCX downloads.
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(requestLogger);
  const origins = env.FRONTEND_URL.split(',').map(url => url.trim());
  app.use(cors({
    origin: origins,
    credentials: true,
    exposedHeaders: ['X-Request-Id'],
  }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.get('/api-docs.json', (_req, res) => res.json(openApiDocument));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));
  app.get('/repository-api-docs.json', (_req, res) => res.json(repositoryOpenApiDocument));
  app.get('/repository-api-docs-ui.css', (_req, res) => res.type('text/css').send(repositoryApiDocsCss));
  const frontendOrigin = env.FRONTEND_URL.split(',')[0]?.trim().replace(/\/+$/, '') || '';
  app.get('/repository-api-docs-ui.js', (_req, res) => res.type('application/javascript').send(repositoryApiDocsJs.replaceAll('__FRONTEND_URL__', frontendOrigin)));
  app.get('/repository-api-docs', (_req, res) => res.type('html').send(repositoryApiDocsHtml.replaceAll('__FRONTEND_URL__', frontendOrigin)));


  // API Routes
  app.use('/api', routes);

  // 404 Handler
  app.use((_req, _res, next) => {
    next(new NotFoundError('The requested endpoint does not exist'));
  });

  // Central Error Handler
  app.use(errorHandler);

  return app;
};

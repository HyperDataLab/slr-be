import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import routes from './routes.js';
import compatibilityRoutes from './modules/compatibility/compatibility.routes.js';
import { errorHandler } from './middleware/error.middleware.js';
import { NotFoundError } from './shared/errors/app-error.js';

export const createApp = () => {
  const app = express();

  // Global Middlewares
  app.use(cors({
    origin: ['http://localhost:5173', 'http://localhost:3000'],
    credentials: true,
  }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // FE Legacy Compatibility Routes (mapped from old C# backend)
  app.use(compatibilityRoutes);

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

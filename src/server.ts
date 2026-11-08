import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import { createApp } from './app.js';
import { env } from './config/env.js';
import { createLogger } from './config/logger.js';
import { pdfProcessingWorker } from './modules/pdf-processing/index.js';
import { paperAiAnalysisWorker } from './modules/paper-ai-analysis/index.js';
import { paperReferenceExtractionWorker } from './modules/papers/paper-reference-extraction.worker.js';
import { slrArtifactGenerationWorker } from './modules/slr-artifacts/slr-artifact-generation.worker.js';
import { cacheService } from './shared/cache/cache.service.js';
// Reloaded with local Firebase Emulator

const logger = createLogger('SERVER');

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, nodeEnv: env.NODE_ENV }, 'Server listening');
  cacheService.start();
  pdfProcessingWorker.start();
  paperAiAnalysisWorker.start();
  paperReferenceExtractionWorker.start();
  slrArtifactGenerationWorker.start();
});

// Graceful shutdown handling
const gracefulShutdown = () => {
  logger.info('Received kill signal, shutting down gracefully...');
  // Let in-flight PDF jobs finish (bounded wait); unfinished jobs are recovered after restart.
  const workerStopped = Promise.all([
    pdfProcessingWorker.stop(),
    paperAiAnalysisWorker.stop(),
    paperReferenceExtractionWorker.stop(),
    slrArtifactGenerationWorker.stop(),
  ]).catch((error) => logger.error({ err: error }, 'Worker stop failed'));
  server.close(() => {
    logger.info('Closed out remaining connections');
    void Promise.all([workerStopped, cacheService.close()]).finally(() => logger.flush(() => process.exit(0)));
  });
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

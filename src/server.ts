import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { pdfProcessingWorker } from './modules/pdf-processing/index.js';
// Reloaded with local Firebase Emulator

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`🚀 Systematic Literature Review Backend running on port ${env.PORT} in ${env.NODE_ENV} mode`);
  pdfProcessingWorker.start();
});

// Graceful shutdown handling
const gracefulShutdown = () => {
  logger.info('Received kill signal, shutting down gracefully...');
  // Let in-flight PDF jobs finish (bounded wait); unfinished jobs are recovered after restart.
  const workerStopped = pdfProcessingWorker.stop().catch((error) => logger.error({ err: error }, 'Worker stop failed'));
  server.close(() => {
    logger.info('Closed out remaining connections');
    void workerStopped.finally(() => process.exit(0));
  });
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
// Reloaded with local Firebase Emulator

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`🚀 Systematic Literature Review Backend running on port ${env.PORT} in ${env.NODE_ENV} mode`);
});

// Graceful shutdown handling
const gracefulShutdown = () => {
  logger.info('Received kill signal, shutting down gracefully...');
  server.close(() => {
    logger.info('Closed out remaining connections');
    process.exit(0);
  });
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

import { pino, type Logger } from 'pino';
import { env } from './env.js';

const isTest = env.NODE_ENV === 'test';
const pretty = !isTest && (env.LOG_PRETTY ?? env.NODE_ENV === 'development');
const sensitiveFields = [
  'password', 'currentPassword', 'newPassword', 'token', 'accessToken',
  'refreshToken', 'idToken', 'authorization', 'apiKey', 'api_key', 'secret',
  'clientSecret', 'privateKey', 'signature',
];
const commonSensitivePaths = sensitiveFields.flatMap((field) => [
  field,
  `*.${field}`,
  `*.*.${field}`,
]);

export const logger = pino({
  level: env.LOG_LEVEL ?? (isTest ? 'silent' : env.NODE_ENV === 'development' ? 'debug' : 'info'),
  redact: {
    paths: [
      ...commonSensitivePaths,
      'headers.Authorization', 'headers.authorization',
      'headers.cookie', 'headers.Cookie', 'headers["set-cookie"]',
      'req.headers.authorization', 'req.headers.cookie',
      'req.headers["x-api-key"]', 'req.headers["set-cookie"]',
      'err.config.headers.Authorization', 'err.config.headers.authorization',
      'err.config.headers["x-api-key"]', 'err.config.url',
    ],
    censor: '[Redacted]',
  },
  ...(pretty
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: Boolean(process.stdout.isTTY),
            levelFirst: true,
            messageFormat: '[{context}] {msg}',
            errorLikeObjectKeys: ['err', 'error'],
            ignore: 'pid,hostname,context,requestId,method,path,statusCode,responseTimeMs',
            translateTime: 'SYS:standard',
          },
        },
      }
    : {}),
});

/** Create a child logger that tags every record with its owning module. */
export const createLogger = (context: string): Logger =>
  logger.child({ context: context.trim().toUpperCase() || 'APP' });

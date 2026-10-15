import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { createLogger } from '../config/logger.js';

declare global {
  namespace Express {
    interface Request {
      id?: string;
      log?: Logger;
    }
  }
}

const httpLogger = createLogger('HTTP');
const requestIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function getRequestId(req: Request): string {
  const incomingId = req.get('x-request-id')?.trim();
  return incomingId && requestIdPattern.test(incomingId) ? incomingId : randomUUID();
}

/** Log each completed Express request once, without headers, body, or query values. */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const requestId = getRequestId(req);
  const startedAt = process.hrtime.bigint();
  const requestLog = httpLogger.child({ requestId });
  let logged = false;

  req.id = requestId;
  req.log = requestLog;
  res.setHeader('X-Request-Id', requestId);

  const logCompletion = (clientDisconnected = false) => {
    if (logged) return;
    logged = true;

    const responseTimeMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const statusCode = clientDisconnected ? 499 : res.statusCode;
    const path = req.path.slice(0, 512) || '/';
    const fields = {
      method: req.method,
      path,
      statusCode,
      responseTimeMs: Math.round(responseTimeMs * 100) / 100,
      ...(clientDisconnected ? { clientDisconnected: true } : {}),
    };
    const message = `${req.method} ${path} ${statusCode} ${fields.responseTimeMs}ms [${requestId}]${clientDisconnected ? ' (client disconnected)' : ''}`;

    if (statusCode >= 500 || clientDisconnected) {
      requestLog.error(fields, message);
    } else if (statusCode >= 400) {
      requestLog.warn(fields, message);
    } else {
      requestLog.info(fields, message);
    }
  };

  res.once('finish', () => logCompletion());
  res.once('close', () => {
    if (!res.writableFinished) logCompletion(true);
  });

  next();
}

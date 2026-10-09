import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../shared/errors/app-error.js';

export const requirePublicApiKey = (req: Request, _res: Response, next: NextFunction) => {
  const configuredKey = process.env.PUBLIC_UPLOAD_API_KEY || env.PUBLIC_UPLOAD_API_KEY;
  const suppliedKey = req.header('X-API-Key');

  if (!configuredKey || !suppliedKey) {
    return next(new UnauthorizedError('A valid X-API-Key header is required'));
  }

  const expected = Buffer.from(configuredKey, 'utf8');
  const actual = Buffer.from(suppliedKey, 'utf8');
  const isValid = expected.length === actual.length && timingSafeEqual(expected, actual);

  if (!isValid) {
    return next(new UnauthorizedError('Invalid public API key'));
  }

  return next();
};

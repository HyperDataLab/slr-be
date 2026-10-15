import { AppError } from '../../shared/errors/app-error.js';
import { OpenAlexTextError, type OpenAlexTextErrorCode } from './openalex-text.service.js';

const statusByOpenAlexCode: Record<OpenAlexTextErrorCode, number> = {
  OPENALEX_INVALID_INPUT: 400,
  OPENALEX_CONFIGURATION: 503,
  OPENALEX_RATE_LIMITED: 429,
  OPENALEX_RATE_LIMITER_UNAVAILABLE: 503,
  OPENALEX_TIMEOUT: 504,
  OPENALEX_UNAVAILABLE: 503,
  OPENALEX_REJECTED: 502,
  OPENALEX_MALFORMED_RESPONSE: 502,
};

/**
 * Maps T-03 client errors to stable public statuses. The message is the client's own safe text;
 * provider bodies, keys, and submitted text are never included.
 */
export function toPicocWizardHttpError(error: unknown): unknown {
  if (error instanceof OpenAlexTextError) {
    return new AppError(error.message, statusByOpenAlexCode[error.code], error.code);
  }
  return error;
}

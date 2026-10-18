import { createHash } from 'node:crypto';
import { BadRequestError } from '../../shared/errors/app-error.js';
import type { QualityEvidence } from './quality.types.js';

export interface QualitySource {
  markdown: string;
  sourceAssetId: string;
  sourceRevision: string;
  sourceHash: string;
}

export const qualityQuoteHash = (quote: string): string =>
  createHash('sha256').update(quote, 'utf8').digest('hex');

const SHA256_PATTERN = /^[a-f0-9]{64}$/;

/**
 * Validates the source-bound portion of QA evidence. Passing a source also validates exact offsets;
 * omitting it still protects the stored record from a forged quote hash and malformed offsets.
 */
export function validateQualityEvidence(
  evidence: QualityEvidence,
  criterionId: string,
  source?: QualitySource,
): void {
  if (evidence.criterionId !== criterionId) {
    throw new BadRequestError(`Evidence criterion ${evidence.criterionId} does not match ${criterionId}`, 'INVALID_QA_EVIDENCE');
  }
  if (!evidence.sourceAssetId.trim() || !evidence.sourceRevision.trim() || !SHA256_PATTERN.test(evidence.sourceHash)) {
    throw new BadRequestError(`Evidence source metadata is invalid for criterion ${criterionId}`, 'INVALID_QA_EVIDENCE');
  }
  if (qualityQuoteHash(evidence.quote) !== evidence.quoteHash) {
    throw new BadRequestError(`Evidence quote hash does not match criterion ${criterionId}`, 'QA_EVIDENCE_HASH_MISMATCH');
  }

  const hasStart = evidence.startOffset !== undefined;
  const hasEnd = evidence.endOffset !== undefined;
  if (hasStart !== hasEnd || (hasStart && hasEnd && evidence.endOffset! <= evidence.startOffset!)) {
    throw new BadRequestError(`Evidence offsets are invalid for criterion ${criterionId}`, 'INVALID_QA_EVIDENCE');
  }

  if (!source) return;
  if (evidence.sourceAssetId !== source.sourceAssetId
    || evidence.sourceRevision !== source.sourceRevision
    || evidence.sourceHash !== source.sourceHash) {
    throw new BadRequestError(`Evidence source is stale for criterion ${criterionId}`, 'QA_EVIDENCE_SOURCE_MISMATCH');
  }
  if (qualityQuoteHash(source.markdown) !== source.sourceHash) {
    throw new BadRequestError('The supplied QA source does not match its sourceHash', 'QA_SOURCE_HASH_MISMATCH');
  }
  if (evidence.startOffset === undefined || evidence.endOffset === undefined
    || source.markdown.slice(evidence.startOffset, evidence.endOffset) !== evidence.quote) {
    throw new BadRequestError(`Evidence quote does not match the source for criterion ${criterionId}`, 'QA_EVIDENCE_NOT_FOUND');
  }
}

import { createHash } from 'node:crypto';
import type { CanonicalMetadata, ResearchWorkRecord } from './repository.types.js';

type Classification = ResearchWorkRecord['classification'];

function slug(value: string | undefined, fallback = 'unclassified'): string {
  if (!value?.trim()) return fallback;
  const normalized = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const result = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  return result || fallback;
}

function stableJournalSegment(metadata: CanonicalMetadata): string {
  const issn = metadata.journalIssn?.replace(/[^0-9x]/gi, '').toLowerCase();
  if (issn) return `i-${issn}`;
  const name = metadata.journal || metadata.venue;
  if (!name) return 'unclassified';
  const fingerprint = createHash('sha256').update(name.trim().toLowerCase()).digest('hex').slice(0, 8);
  return `${slug(name).slice(0, 16)}-${fingerprint}`;
}

function openAlexSegment(id: string | undefined): string {
  if (!id) return 'unclassified';
  const shortId = id.replace(/^https?:\/\/openalex\.org\//i, '').toLowerCase();
  return /^[dfst]\d+$/.test(shortId) ? shortId : slug(shortId).slice(0, 16);
}

/**
 * Produces a readable, immutable placement snapshot. OpenAlex IDs, not PICOC
 * suggestions, are expected in the canonical classification fields.
 */
export function buildRepositoryStorageLocation(
  workId: string,
  metadata: CanonicalMetadata,
  classification: Classification,
): string {
  const primaryTopicId = classification.primaryTopicId || classification.topicIds[0];
  const domainId = classification.domainIds[0];
  const fieldId = classification.fieldIds[0];
  const subfieldId = classification.subfieldIds[0];
  const volume = metadata.volume ? slug(metadata.volume).slice(0, 10) : 'unclassified';
  const compactWorkId = createHash('sha256').update(workId).digest('hex').slice(0, 12);
  return [
    'j', stableJournalSegment(metadata),
    'v', volume,
    'd', openAlexSegment(domainId),
    'f', openAlexSegment(fieldId),
    's', openAlexSegment(subfieldId),
    't', openAlexSegment(primaryTopicId),
    'w', compactWorkId,
  ].join('/');
}

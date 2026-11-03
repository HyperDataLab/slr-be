export interface TaxonomyLabels {
  domain?: string;
  field?: string;
  subfield?: string;
  topic?: string;
}

/** Extract the primary OpenAlex hierarchy labels preserved in Paper Fetcher provenance. */
export function taxonomyLabelsFromProvenance(value: unknown, primaryTopicId?: string): TaxonomyLabels | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const provenance = value as { topics?: unknown; provenance?: { topics?: unknown } };
  const topics = Array.isArray(provenance.topics)
    ? provenance.topics
    : Array.isArray(provenance.provenance?.topics) ? provenance.provenance.topics : [];
  const topic = (topics.find((item) => item && typeof item === 'object'
    && primaryTopicId && (item as { id?: unknown }).id === primaryTopicId) || topics[0]) as Record<string, unknown> | undefined;
  if (!topic) return undefined;
  const labels: TaxonomyLabels = {
    ...(typeof topic.domain === 'string' && topic.domain.trim() ? { domain: topic.domain.trim() } : {}),
    ...(typeof topic.field === 'string' && topic.field.trim() ? { field: topic.field.trim() } : {}),
    ...(typeof topic.subfield === 'string' && topic.subfield.trim() ? { subfield: topic.subfield.trim() } : {}),
    ...(typeof topic.label === 'string' && topic.label.trim() ? { topic: topic.label.trim() } : {}),
  };
  return Object.keys(labels).length ? labels : undefined;
}

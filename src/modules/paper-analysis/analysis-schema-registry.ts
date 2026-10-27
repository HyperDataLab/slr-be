import analysisV1Schema from './paper-fetcher-analysis.schema.json' with { type: 'json' };
import analysisV1Sample from './paper-fetcher-analysis.v1.sample.json' with { type: 'json' };

export type AnalysisSchemaSupport = 'SUPPORTED' | 'UNKNOWN';

export interface AnalysisSchemaEntry {
  /** Public identifier, stored on runs as `schemaVersion`. */
  schemaVersion: string;
  /** Values of `analysis_payload.schema_version` that this entry describes. */
  payloadSchemaVersions: string[];
  description: string;
  /** SIMULATED until a real Paper Fetcher payload is available to publish. */
  sampleKind: 'SIMULATED' | 'REAL';
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
}

const SCHEMA_ID_PREFIX = 'paper-fetcher-analysis';
const VERSION_TOKEN = /^[A-Za-z0-9._-]{1,32}$/;

const entries: AnalysisSchemaEntry[] = [{
  schemaVersion: `${SCHEMA_ID_PREFIX}.v1`,
  payloadSchemaVersions: ['1'],
  description: 'Paper Fetcher analysis response: ten-field draft plus open argumentation (AIF/Toulmin) payload.',
  sampleKind: 'SIMULATED',
  schema: analysisV1Schema as Record<string, unknown>,
  sample: analysisV1Sample as Record<string, unknown>,
}];

export function listAnalysisSchemas(): AnalysisSchemaEntry[] {
  return entries;
}

export function getAnalysisSchema(schemaVersion: string): AnalysisSchemaEntry | undefined {
  return entries.find((entry) => entry.schemaVersion === schemaVersion);
}

/**
 * Maps a payload's `analysis_payload.schema_version` to the public schema identifier.
 * Versions without a registered schema are not rejected; they get a derived identifier and `UNKNOWN`
 * support so run retrieval never depends on which versions the registry knows.
 */
export function resolveAnalysisSchemaVersion(payloadVersion: unknown, fallback?: string): { schemaVersion: string; support: AnalysisSchemaSupport } {
  const token = typeof payloadVersion === 'string' || typeof payloadVersion === 'number' ? String(payloadVersion).trim() : '';
  if (VERSION_TOKEN.test(token)) {
    const entry = entries.find((candidate) => candidate.payloadSchemaVersions.includes(token));
    if (entry) return { schemaVersion: entry.schemaVersion, support: 'SUPPORTED' };
    return { schemaVersion: `${SCHEMA_ID_PREFIX}.v${token}`, support: 'UNKNOWN' };
  }
  if (fallback) return { schemaVersion: fallback, support: getAnalysisSchema(fallback) ? 'SUPPORTED' : 'UNKNOWN' };
  return { schemaVersion: `${SCHEMA_ID_PREFIX}.unknown`, support: 'UNKNOWN' };
}

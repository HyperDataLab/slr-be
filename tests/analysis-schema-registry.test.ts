import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { getAnalysisSchema, listAnalysisSchemas, resolveAnalysisSchemaVersion } from '../src/modules/paper-analysis/analysis-schema-registry.js';
import { paperFetcherAnalysisSchema } from '../src/modules/paper-analysis/paper-analysis.schemas.js';

describe('analysis schema registry', () => {
  it('lists v1 with its payload version mapping', () => {
    const [v1] = listAnalysisSchemas();
    expect(v1.schemaVersion).toBe('paper-fetcher-analysis.v1');
    expect(v1.payloadSchemaVersions).toEqual(['1']);
    expect(v1.sampleKind).toBe('SIMULATED');
    expect(getAnalysisSchema('paper-fetcher-analysis.v1')).toBe(v1);
    expect(getAnalysisSchema('paper-fetcher-analysis.v9')).toBeUndefined();
  });

  it('publishes a sample that satisfies both the JSON Schema and the runtime validator', () => {
    const entry = getAnalysisSchema('paper-fetcher-analysis.v1')!;
    const validate = new Ajv2020({ strict: false }).compile(entry.schema);
    expect(validate(entry.sample)).toBe(true);
    expect(paperFetcherAnalysisSchema.safeParse(entry.sample).success).toBe(true);
  });

  it('rejects a payload missing a required argumentation field in both validators', () => {
    const entry = getAnalysisSchema('paper-fetcher-analysis.v1')!;
    const broken = structuredClone(entry.sample) as any;
    delete broken.analysis.argumentation.graph;
    const validate = new Ajv2020({ strict: false }).compile(entry.schema);
    expect(validate(broken)).toBe(false);
    expect(paperFetcherAnalysisSchema.safeParse(broken).success).toBe(false);
  });

  it('resolves known payload versions as SUPPORTED, numeric or string', () => {
    expect(resolveAnalysisSchemaVersion(1)).toEqual({ schemaVersion: 'paper-fetcher-analysis.v1', support: 'SUPPORTED' });
    expect(resolveAnalysisSchemaVersion(' 1 ')).toEqual({ schemaVersion: 'paper-fetcher-analysis.v1', support: 'SUPPORTED' });
  });

  it('accepts unknown payload versions and flags them instead of rejecting', () => {
    expect(resolveAnalysisSchemaVersion(2)).toEqual({ schemaVersion: 'paper-fetcher-analysis.v2', support: 'UNKNOWN' });
    expect(resolveAnalysisSchemaVersion('1.2.0')).toEqual({ schemaVersion: 'paper-fetcher-analysis.v1.2.0', support: 'UNKNOWN' });
  });

  it('falls back to the stored version, or a placeholder, when the payload version is unusable', () => {
    expect(resolveAnalysisSchemaVersion(null, 'paper-fetcher-analysis.v1')).toEqual({ schemaVersion: 'paper-fetcher-analysis.v1', support: 'SUPPORTED' });
    expect(resolveAnalysisSchemaVersion(undefined, 'something.else')).toEqual({ schemaVersion: 'something.else', support: 'UNKNOWN' });
    expect(resolveAnalysisSchemaVersion('bad value!')).toEqual({ schemaVersion: 'paper-fetcher-analysis.unknown', support: 'UNKNOWN' });
    expect(resolveAnalysisSchemaVersion({})).toEqual({ schemaVersion: 'paper-fetcher-analysis.unknown', support: 'UNKNOWN' });
  });
});

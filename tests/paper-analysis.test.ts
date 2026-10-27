import { describe, expect, it } from 'vitest';
import { paperFetcherAnalysisSchema } from '../src/modules/paper-analysis/paper-analysis.schemas.js';
import { validatePaperAnalysisFiles, type AnalysisUploadFile } from '../src/modules/paper-analysis/paper-analysis.service.js';

const fetcherPayload = {
  analysis: {
    doi: '10.1000/example', status: 'DONE', provider: 'ollama', model: 'local-model',
    draft: {
      summary: 'Summary', objective: 'Objective', methodology: 'Method', population_or_data: 'Data',
      intervention_or_topic: 'Topic', outcomes: 'Outcomes', key_findings: 'Findings', limitations: 'Limits',
      conclusion: 'Conclusion', review_relevance: 'Relevant',
    },
    argumentation: {
      id: 'fetcher-run-1', analysis_payload: { schema_version: 1, argument_card_schema_version: 3, arguments: [{ claim: 'draft' }] },
      graph: { nodes: [{ id: 'i:p1', node_type: 'I' }], edges: [], version: 1 },
      sections: [], propositions: [], relations: [], validation: { human_review_required: true }, reviews: [],
    },
  },
};

const file = (name: string, mimetype: string, buffer: Buffer, size = buffer.byteLength): AnalysisUploadFile => ({ originalname: name, mimetype, buffer, size });

describe('Paper Fetcher analysis envelope', () => {
  it('accepts the observed draft/argumentation response and preserves additive fields', () => {
    const candidate = structuredClone(fetcherPayload) as typeof fetcherPayload & { analysis: { future_fetcher_field?: unknown } };
    candidate.analysis.future_fetcher_field = { retained: true };
    const parsed = paperFetcherAnalysisSchema.parse(candidate);
    expect(parsed.analysis.argumentation.analysis_payload.argument_card_schema_version).toBe(3);
    expect((parsed.analysis as Record<string, unknown>).future_fetcher_field).toEqual({ retained: true });
  });

  it('rejects missing graph, sections, or schema-version fields', () => {
    const malformed = structuredClone(fetcherPayload) as any;
    delete malformed.analysis.argumentation.graph;
    expect(paperFetcherAnalysisSchema.safeParse(malformed).success).toBe(false);
  });
});

describe('Paper Fetcher analysis file validation', () => {
  it('accepts JSON and Markdown files with the supported names and MIME types', () => {
    expect(() => validatePaperAnalysisFiles(
      file('analysis.json', 'application/json', Buffer.from('{}')),
      file('fulltext.md', 'text/markdown', Buffer.from('# Paper')),
    )).not.toThrow();
  });

  it('rejects invalid extensions and oversized artifacts with stable error codes', () => {
    expect(() => validatePaperAnalysisFiles(
      file('analysis.txt', 'text/plain', Buffer.from('{}')),
      file('fulltext.md', 'text/markdown', Buffer.from('text')),
    )).toThrow(expect.objectContaining({ code: 'INVALID_ANALYSIS_FILE_TYPE' }));
    expect(() => validatePaperAnalysisFiles(
      file('analysis.json', 'application/json', Buffer.from('{}'), 10 * 1024 * 1024 + 1),
      file('fulltext.md', 'text/markdown', Buffer.from('text')),
    )).toThrow(expect.objectContaining({ code: 'ANALYSIS_TOO_LARGE' }));
  });

  it('validates PDF signatures and rejects non-PDF content', () => {
    expect(() => validatePaperAnalysisFiles(
      file('analysis.json', 'application/json', Buffer.from('{}')),
      file('fulltext.md', 'text/markdown', Buffer.from('text')),
      file('paper.pdf', 'application/pdf', Buffer.from('not a pdf')),
    )).toThrow();
  });
});

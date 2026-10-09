import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../src/config/cloudinary.js', () => ({
  cloudinary: { url: (publicId: string) => `https://res.cloudinary.com/test/raw/upload/${publicId}` },
  uploadToCloudinary: vi.fn(),
  deleteFromCloudinary: vi.fn(),
}));

import { parsePaperMetadata } from '../src/modules/papers/paper-assets.js';
import {
  buildFullTextInfo, parsePaperFullTextInfo, renderPaperMarkdown,
} from '../src/modules/papers/paper-markdown.js';
import { parseTei, type TeiDocument } from '../src/modules/grobid/tei-parser.js';

const fixture = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'),
  'utf8',
);

const metadata = {
  title: 'A title',
  normalizedTitle: 'a title',
  abstract: 'Abstract text',
  authors: [{ name: 'Alice Nguyen' }],
  doi: '10.1234/example',
  normalizedDoi: '10.1234/example',
  year: 2026,
  journal: 'Journal',
  source: 'PDF',
};

const emptyDoc: TeiDocument = {
  authors: [], keywords: [], sections: [], backSections: [], figures: [], references: [],
};

describe('renderPaperMarkdown', () => {
  it('without a TEI document matches the legacy metadata-only layout', () => {
    expect(renderPaperMarkdown(metadata)).toBe([
      '```json',
      JSON.stringify({ schema: 'slr-paper-metadata-v1', ...metadata }, null, 2),
      '```',
      '',
      '# A title',
      '',
      'Authors: Alice Nguyen',
      'DOI: 10.1234/example',
      'Year: 2026',
      'Journal: Journal',
      '',
      '## Abstract',
      '',
      'Abstract text',
      '',
    ].join('\n'));
  });

  it('renders the full text in order and still round-trips bibliography', () => {
    const doc = parseTei(fixture);
    const info = buildFullTextInfo(doc, '2026-10-09T00:00:00.000Z');
    const markdown = renderPaperMarkdown(metadata, doc, info);

    expect(markdown.startsWith('```json\n')).toBe(true);
    expect(parsePaperMetadata(markdown)).toEqual(metadata);
    expect(parsePaperFullTextInfo(markdown)).toEqual(info);
    expect(info).toMatchObject({
      status: 'COMPLETED', provider: 'GROBID', endpoint: 'processFulltextDocument',
      sectionCount: 4, referenceCount: 3, figureCount: 2,
    });

    const order = [
      '# A title', 'Keywords: systematic review; machine learning; screening', '## Abstract',
      '## Full Text', '### 1 Introduction', '### 2 Methods', '#### 2.1 Data collection',
      '##### 2.1.1. Annotation', '### Figures and Tables', '**Figure 1.** Overview',
      '**Table 1.** Model accuracy', '| Dataset | Accuracy \\| F1 |', '|---|---|', '| A | 0.91 |',
      '## Back Matter', '### Acknowledgements', '## References',
    ].map((needle) => markdown.indexOf(needle));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(markdown).toContain('1. D. Sackett, Evidence-based medicine: how to practice, BMJ 312 (1996) 71-72. https://doi.org/10.1136/bmj.312.7023.71');
    expect(markdown).toContain('2. Eve Smith, Frank Lee (2019). Time to review. Research Synthesis Methods.');
    expect(markdown).toContain('3. G. Hopper, The Systematic Review Handbook, 2011.');
  });

  it('sanitises body text so it cannot break structure or the JSON fence', () => {
    const doc: TeiDocument = {
      ...emptyDoc,
      sections: [{ heading: '# Evil', level: 1, paragraphs: ['# not a heading ``` fence', 'line one\n# line two'] }],
    };
    const markdown = renderPaperMarkdown(metadata, doc, buildFullTextInfo(doc));
    expect(markdown).toContain('\\# not a heading \'\'\' fence');
    expect(markdown).toContain('line one\n\\# line two');
    expect(markdown).toContain('## \\# Evil');
    expect(markdown.match(/```/g)).toHaveLength(2);
    expect(parsePaperMetadata(markdown)).toEqual(metadata);
  });

  it('flags a body-less document as PARTIAL with an explanatory note', () => {
    const doc: TeiDocument = { ...emptyDoc, references: [{ text: 'Ref one', authors: [] }] };
    const info = buildFullTextInfo(doc);
    const markdown = renderPaperMarkdown(metadata, doc, info);
    expect(info.status).toBe('PARTIAL');
    expect(markdown).toContain('> Full-text body could not be extracted');
    expect(markdown).toContain('1. Ref one');
    expect(parsePaperFullTextInfo(markdown)?.status).toBe('PARTIAL');
  });

  it('parsePaperFullTextInfo is undefined for metadata-only markdown', () => {
    expect(parsePaperFullTextInfo(renderPaperMarkdown(metadata))).toBeUndefined();
    expect(parsePaperFullTextInfo('no json here')).toBeUndefined();
  });
});

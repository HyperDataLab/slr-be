import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTei } from '../src/modules/grobid/tei-parser.js';
import { PdfProcessingError } from '../src/modules/grobid/grobid.errors.js';

const fixture = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'),
  'utf8',
);

describe('parseTei', () => {
  const doc = parseTei(fixture);

  it('extracts header metadata', () => {
    expect(doc.title).toBe('Automating Systematic Literature Reviews with Machine Learning');
    expect(doc.doi).toBe('10.1234/jes.2023.001');
    expect(doc.year).toBe(2023);
    expect(doc.journal).toBe('Journal of Evidence Synthesis');
    expect(doc.keywords).toEqual(['systematic review', 'machine learning', 'screening']);
    expect(doc.authors).toEqual([
      {
        name: 'Alice B Nguyen',
        affiliation: 'Department of Computer Science, Example University',
        email: 'alice@example.edu',
      },
      { name: 'Bob Tran', affiliation: 'Another Institute' },
    ]);
  });

  it('joins abstract paragraphs and keeps inline markup text', () => {
    expect(doc.abstract).toBe(
      'Systematic literature reviews are labour intensive. We study # automation with transformer models.\n\nResults show a 40% reduction in screening time.',
    );
  });

  it('builds nested numbered sections with inline refs and formulas', () => {
    expect(doc.sections.map((s) => [s.number, s.heading, s.level])).toEqual([
      ['1', 'Introduction', 1],
      ['2', 'Methods', 1],
      ['2.1', 'Data collection', 2],
      ['2.1.1.', 'Annotation', 3],
    ]);
    expect(doc.sections[0].paragraphs[0]).toBe(
      'Reviews are central to evidence-based practice [1], yet they are slow [2]. See Figure 1 and Table 1.',
    );
    expect(doc.sections[0].paragraphs[1]).toBe('We propose a pipeline. It has three stages.');
    expect(doc.sections[2].paragraphs).toEqual([
      'We collected 1,200 abstracts. Triple ``` backticks must not break the document.',
      'score = a + b(1)',
    ]);
  });

  it('extracts figures and tables with rows', () => {
    expect(doc.figures).toEqual([
      { kind: 'figure', label: 'Figure 1', caption: 'Overview of the screening pipeline.' },
      {
        kind: 'table',
        label: 'Table 1',
        caption: 'Model accuracy by dataset.',
        rows: [['Dataset', 'Accuracy | F1'], ['A', '0.91'], ['B', '0.87']],
      },
    ]);
  });

  it('extracts back matter without the bibliography and parses references', () => {
    expect(doc.backSections.map((s) => s.heading)).toEqual(['Acknowledgements', 'Appendix A']);
    expect(doc.references).toHaveLength(3);
    expect(doc.references[0]).toMatchObject({
      id: 'b0',
      text: 'D. Sackett, Evidence-based medicine: how to practice, BMJ 312 (1996) 71-72.',
      year: 1996,
      doi: '10.1136/bmj.312.7023.71',
      authors: ['David Sackett'],
    });
    expect(doc.references[1].text).toBe('Eve Smith, Frank Lee (2019). Time to review. Research Synthesis Methods.');
  });

  it('rejects malformed XML', () => {
    expect(() => parseTei('<TEI><teiHeader></TEI>')).toThrow(PdfProcessingError);
    try {
      parseTei('<TEI><teiHeader>');
      throw new Error('expected parseTei to throw');
    } catch (error) {
      expect((error as PdfProcessingError).code).toBe('MALFORMED_TEI');
      expect((error as PdfProcessingError).retryable).toBe(false);
    }
  });

  it('rejects documents without a TEI root', () => {
    expect(() => parseTei('<html><body>hi</body></html>')).toThrow(/no <TEI> root/);
    expect(() => parseTei('')).toThrow(PdfProcessingError);
  });

  it('rejects entity declarations', () => {
    expect(() => parseTei('<!DOCTYPE TEI [<!ENTITY x "y">]><TEI>&x;</TEI>')).toThrow(PdfProcessingError);
  });

  it('tolerates a TEI without a body', () => {
    const empty = parseTei('<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader/><text/></TEI>');
    expect(empty.sections).toEqual([]);
    expect(empty.references).toEqual([]);
    expect(empty.authors).toEqual([]);
    expect(empty.title).toBeUndefined();
  });

  it('keeps body paragraphs, lists and back matter around a bibliography in document order', () => {
    const parsed = parseTei(`<TEI><text><body>
      <p>Opening outside a section.</p>
      <div><head>Methods</head><p>Before list.</p><list><item>First item</item><item>Second item</item></list>
      <div><head>Details</head><p>Nested paragraph.</p></div><p>After nested section.</p></div>
      </body><back><div><head>Appendix</head><p>Before references.</p>
      <listBibl><biblStruct><note type="raw_reference">A reference.</note></biblStruct></listBibl>
      <p>After references.</p></div></back></text></TEI>`);

    expect(parsed.sections.map((section) => section.paragraphs)).toEqual([
      ['Opening outside a section.'],
      ['Before list.', '- First item', '- Second item'],
      ['Nested paragraph.'],
      ['After nested section.'],
    ]);
    expect(parsed.backSections[0].paragraphs).toEqual(['Before references.', 'After references.']);
    expect(parsed.references.map((reference) => reference.text)).toEqual(['A reference.']);
  });

  it('keeps all rows of a large extracted table', () => {
    const rows = Array.from({ length: 205 }, (_, index) => `<row><cell>Row ${index}</cell></row>`).join('');
    const parsed = parseTei(`<TEI><text><body><div><figure type="table"><table>${rows}</table></figure></div></body></text></TEI>`);
    expect(parsed.figures[0].rows).toHaveLength(205);
    expect(parsed.figures[0].rows?.[204]).toEqual(['Row 204']);
  });
});

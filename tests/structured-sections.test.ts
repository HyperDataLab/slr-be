import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import { parseTei, TEI_PARSER_VERSION } from '../src/modules/grobid/tei-parser.js';
import { buildFullTextInfo, renderPaperMarkdown } from '../src/modules/papers/paper-markdown.js';
import { buildStructuredSections, type StructuredSectionsDocument } from '../src/modules/structured-sections/structured-sections.builder.js';
import { getArtifactSchema, listArtifactSchemas, structuredSectionsExample } from '../src/modules/structured-sections/structured-sections.registry.js';

const fixture = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'grobid-fulltext.tei.xml'), 'utf8');
const bibliography = { title: 'Fixture', normalizedTitle: 'fixture', abstract: 'Abstract.', authors: [], doi: undefined, normalizedDoi: undefined, year: undefined, journal: '', source: 'PDF' } as const;

function render(xml: string) {
  const doc = parseTei(xml);
  const markdown = renderPaperMarkdown({ ...bibliography }, doc, buildFullTextInfo(doc));
  return { doc, markdown, sections: buildStructuredSections(doc, markdown, { workId: 'work-1', teiArtifactId: 'tei-1', markdownArtifactId: 'md-1' }) };
}

function everyRange(sections: StructuredSectionsDocument) {
  return sections.sections.flatMap((section) => [
    ...(section.headingRange ? [{ range: section.headingRange, text: undefined as string | undefined }] : []),
    ...section.paragraphs.filter((paragraph) => paragraph.markdownRange).map((paragraph) => ({ range: paragraph.markdownRange!, text: paragraph.text as string | undefined })),
  ]);
}

describe('structured sections builder', () => {
  it('aligns every heading and paragraph of the real fixture, and each range slices back to its text', () => {
    const { doc, markdown, sections } = render(fixture);
    expect(sections.alignment).toEqual({ status: 'COMPLETE', unaligned: 0 });
    expect(sections.sections).toHaveLength(doc.sections.length + doc.backSections.length);
    for (const section of sections.sections) {
      for (const paragraph of section.paragraphs) {
        expect(markdown.slice(paragraph.markdownRange!.start, paragraph.markdownRange!.end)).toBe(paragraph.text);
      }
      if (section.headingRange) {
        const heading = markdown.slice(section.headingRange.start, section.headingRange.end);
        expect(heading).toMatch(/^#{3,6} /);
        expect(heading).toContain(section.heading ?? section.number ?? '');
      }
    }
  });

  it('keeps ranges ordered, non-overlapping and inside the document', () => {
    const { markdown, sections } = render(fixture);
    const ranges = everyRange(sections).map((item) => item.range);
    ranges.forEach((range, index) => {
      expect(range.end).toBeGreaterThan(range.start);
      expect(range.end).toBeLessThanOrEqual(markdown.length);
      if (index > 0) expect(range.start).toBeGreaterThanOrEqual(ranges[index - 1].end);
    });
  });

  it('records stable ids, parser version, source artifacts and TEI paths', () => {
    const { sections } = render(fixture);
    expect(sections.schemaVersion).toBe('structured-sections.v1');
    expect(sections.parserVersion).toBe(TEI_PARSER_VERSION);
    expect(sections.source).toEqual({ workId: 'work-1', teiArtifactId: 'tei-1', markdownArtifactId: 'md-1' });
    expect(sections.offsets).toEqual({ base: 'FULLTEXT_MARKDOWN', unit: 'UTF16_CODE_UNIT' });
    expect(sections.sections[0].sectionId).toBe('sec-body-1');
    expect(sections.sections[0].paragraphs[0].paragraphId).toBe('sec-body-1-p1');
    expect(sections.sections.filter((section) => section.part === 'back')[0].sectionId).toBe('sec-back-1');
    const paths = sections.sections.flatMap((section) => section.paragraphs.map((paragraph) => paragraph.teiPath));
    expect(paths.every((value) => typeof value === 'string' && value.startsWith('/TEI/text/'))).toBe(true);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('gives XPath-style 1-based paths, counting skipped sibling elements', () => {
    const { sections } = structuredSectionsExample();
    const byId = Object.fromEntries(sections.sections.map((section) => [section.sectionId, section]));
    expect(byId['sec-body-1'].teiPath).toBe('/TEI/text/body/div[1]');
    expect(byId['sec-body-1'].paragraphs.map((p) => p.teiPath)).toEqual(['/TEI/text/body/div[1]/p[1]', '/TEI/text/body/div[1]/p[2]']);
    expect(byId['sec-body-3'].teiPath).toBe('/TEI/text/body/div[2]/div[1]');
    expect(byId['sec-body-3'].paragraphs.map((p) => p.teiPath)).toEqual([
      '/TEI/text/body/div[2]/div[1]/p[1]', '/TEI/text/body/div[2]/div[1]/list[1]/item[1]', '/TEI/text/body/div[2]/div[1]/list[1]/item[2]',
    ]);
    expect(byId['sec-back-1'].teiPath).toBe('/TEI/text/back/div[1]');
  });

  it('maps repeated identical paragraphs to successive occurrences', () => {
    const xml = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div><head>Same</head><p>Repeated.</p><p>Repeated.</p></div></body></text></TEI>`;
    const { sections } = render(xml);
    const [first, second] = sections.sections[0].paragraphs;
    expect(first.markdownRange!.end).toBeLessThan(second.markdownRange!.start);
    expect(sections.alignment.status).toBe('COMPLETE');
  });

  it('aligns text that needed Markdown escaping, and offsets stay correct after non-ASCII characters', () => {
    const xml = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body><div><head>Ünïcode 😀 title</head><p>#hash at line start and \`\`\` fence 😀</p><p>After.</p></div></body></text></TEI>`;
    const { markdown, sections } = render(xml);
    const [escaped, after] = sections.sections[0].paragraphs;
    expect(escaped.text).toContain('\\#hash');
    expect(markdown.slice(escaped.markdownRange!.start, escaped.markdownRange!.end)).toBe(escaped.text);
    expect(markdown.slice(after.markdownRange!.start, after.markdownRange!.end)).toBe('After.');
  });

  it('reports PARTIAL with null ranges, but keeps the text, when the Markdown does not match', () => {
    const doc = parseTei(fixture);
    const sections = buildStructuredSections(doc, '# unrelated markdown\n', { workId: 'work-1' });
    expect(sections.alignment.status).toBe('PARTIAL');
    expect(sections.alignment.unaligned).toBeGreaterThan(0);
    expect(sections.source.teiArtifactId).toBeNull();
    const paragraph = sections.sections.flatMap((section) => section.paragraphs)[0];
    expect(paragraph.markdownRange).toBeNull();
    expect(paragraph.text.length).toBeGreaterThan(0);
  });

  it('produces an empty COMPLETE document for a TEI without body text', () => {
    const { sections } = render('<TEI xmlns="http://www.tei-c.org/ns/1.0"><text><body/></text></TEI>');
    expect(sections.sections).toEqual([]);
    expect(sections.alignment).toEqual({ status: 'COMPLETE', unaligned: 0 });
  });
});

describe('structured sections schema', () => {
  const entry = getArtifactSchema('structured-sections.v1')!;
  const validate = new Ajv2020({ strict: false }).compile(entry.schema);

  it('is registered for the STRUCTURED_SECTIONS kind', () => {
    expect(listArtifactSchemas().map((item) => [item.schemaVersion, item.artifactKind])).toEqual([['structured-sections.v1', 'STRUCTURED_SECTIONS']]);
    expect(getArtifactSchema('structured-sections.v9')).toBeUndefined();
  });

  it('accepts builder output for the example and for the real fixture', () => {
    expect(validate(structuredSectionsExample().sections)).toBe(true);
    expect(validate(render(fixture).sections)).toBe(true);
  });

  it('example offsets verify against the Markdown that ships with it', () => {
    const { markdown, sections } = structuredSectionsExample();
    expect(sections.alignment.status).toBe('COMPLETE');
    for (const section of sections.sections) {
      for (const paragraph of section.paragraphs) expect(markdown.slice(paragraph.markdownRange!.start, paragraph.markdownRange!.end)).toBe(paragraph.text);
    }
  });

  it('rejects a document missing required parts or with a negative offset', () => {
    const broken = structuredClone(structuredSectionsExample().sections) as any;
    delete broken.alignment;
    expect(validate(broken)).toBe(false);
    const negative = structuredClone(structuredSectionsExample().sections) as any;
    negative.sections[0].paragraphs[0].markdownRange.start = -1;
    expect(validate(negative)).toBe(false);
  });
});

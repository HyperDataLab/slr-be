import { TEI_PARSER_VERSION, type TeiDocument, type TeiSection } from '../grobid/tei-parser.js';
import { paragraphMarkdownLine, sectionHeadingLine } from '../papers/paper-markdown.js';

export const STRUCTURED_SECTIONS_SCHEMA_VERSION = 'structured-sections.v1';

/** Half-open range `[start, end)` into the FULLTEXT_MARKDOWN string, counted in UTF-16 code units. */
export interface MarkdownRange { start: number; end: number }

export interface StructuredParagraph {
  paragraphId: string;
  /** Exactly `markdown.slice(markdownRange.start, markdownRange.end)` when markdownRange is set. */
  text: string;
  markdownRange: MarkdownRange | null;
  teiPath: string | null;
  sentences: Array<{ sentenceId: string; text: string; start: number; end: number }>;
  citations: Array<{ start: number; end: number; text: string; referenceIds: string[] }>;
}

export interface StructuredSection {
  sectionId: string;
  part: 'body' | 'back';
  order: number;
  number: string | null;
  heading: string | null;
  level: number;
  parentSectionId: string | null;
  sectionType: 'abstract' | 'introduction' | 'literature-review' | 'methods' | 'results' | 'discussion' | 'conclusion' | 'limitations' | 'acknowledgements' | 'references' | 'appendix' | 'other';
  sectionTypeConfidence: number;
  /** The Markdown heading line, including its leading `#` marks. Null when the section has no title. */
  headingRange: MarkdownRange | null;
  teiPath: string | null;
  paragraphs: StructuredParagraph[];
}

export interface StructuredSectionsDocument {
  schemaVersion: typeof STRUCTURED_SECTIONS_SCHEMA_VERSION;
  parserVersion: string;
  source: { workId: string; teiArtifactId: string | null; markdownArtifactId: string | null };
  offsets: { base: 'FULLTEXT_MARKDOWN'; unit: 'UTF16_CODE_UNIT' };
  alignment: { status: 'COMPLETE' | 'PARTIAL'; unaligned: number };
  extraction: { tool: 'GROBID'; toolVersion: string | null; parserVersion: string; qualityScore: number | null; pageCount: number | null };
  abstractSections: Array<{ label: 'background' | 'objective' | 'methods' | 'results' | 'conclusions' | 'other'; text: string }>;
  nonBodyContent: {
    figures: Array<{ kind: 'figure' | 'table'; label?: string; caption: string; rows?: string[][] }>;
    footnotes: Array<{ id?: string; text: string }>;
  };
  sections: StructuredSection[];
}

export interface StructuredSectionsContext {
  workId: string;
  teiArtifactId?: string | null;
  markdownArtifactId?: string | null;
}

/**
 * Locates text in the rendered Markdown, moving forward only so repeated text maps to the right occurrence.
 * Matches whole lines: renderSection emits every heading and paragraph on a line of its own.
 */
class MarkdownCursor {
  private position: number;

  constructor(private readonly markdown: string, start: number) {
    this.position = start;
  }

  skipTo(marker: string): void {
    const index = this.markdown.indexOf(marker, this.position);
    if (index >= 0) this.position = index;
  }

  find(line: string): MarkdownRange | null {
    const index = this.markdown.indexOf(`\n${line}\n`, this.position);
    if (index < 0) return null;
    const start = index + 1;
    const end = start + line.length;
    this.position = end;
    return { start, end };
  }
}

function classifySection(heading: string | undefined, part: 'body' | 'back'): { type: StructuredSection['sectionType']; confidence: number } {
  const value = (heading || '').toLowerCase().replace(/^\s*\d+(?:\.\d+)*\s*/, '').replace(/[^a-z]+/g, ' ').trim();
  if (!value) return { type: part === 'back' ? 'other' : 'other', confidence: 0.35 };
  const rules: Array<[RegExp, StructuredSection['sectionType']]> = [
    [/^(abstract|summary)$/, 'abstract'],
    [/^(introduction|background|overview)$/, 'introduction'],
    [/(literature review|related work|previous work|state of the art)/, 'literature-review'],
    [/(method|methodology|materials|experimental setup|study design|data and methods|research design)/, 'methods'],
    [/(result|finding|evaluation|experiment)/, 'results'],
    [/^(discussion|interpretation)$/, 'discussion'],
    [/(conclusion|future work|closing remarks|summary and outlook)/, 'conclusion'],
    [/(limitation|threats to validity)/, 'limitations'],
    [/(acknowledg|funding|author contributions)/, 'acknowledgements'],
    [/^(references|bibliography|works cited)$/, 'references'],
    [/^(appendix|appendices|supplementary material)/, 'appendix'],
  ];
  const match = rules.find(([pattern]) => pattern.test(value));
  return match ? { type: match[1], confidence: match[0].source.startsWith('^') && match[0].source.endsWith('$') ? 0.96 : 0.82 } : { type: 'other', confidence: 0.45 };
}

function sentenceRanges(text: string, start: number): Array<{ text: string; start: number; end: number }> {
  const ranges: Array<{ text: string; start: number; end: number }> = [];
  const pattern = /[^.!?]+(?:[.!?]+(?=\s|$)|$)/g;
  for (const match of text.matchAll(pattern)) {
    const value = match[0].trim();
    if (!value) continue;
    const leading = match[0].indexOf(value);
    const localStart = (match.index || 0) + leading;
    ranges.push({ text: value, start: start + localStart, end: start + localStart + value.length });
  }
  if (!ranges.length && text.trim()) {
    const value = text.trim();
    const localStart = text.indexOf(value);
    ranges.push({ text: value, start: start + localStart, end: start + localStart + value.length });
  }
  return ranges;
}

function referenceIdsForMarker(marker: string, references: TeiDocument['references']): string[] {
  const numbers = marker.match(/\d+/g) || [];
  return numbers.flatMap((raw) => {
    const reference = references[Number(raw) - 1];
    return reference?.id ? [reference.id] : [];
  });
}

function buildSection(section: TeiSection, part: 'body' | 'back', order: number, cursor: MarkdownCursor, counter: { unaligned: number }, parentSectionId: string | null, references: TeiDocument['references']): StructuredSection {
  const sectionId = `sec-${part}-${order + 1}`;
  const headingLine = sectionHeadingLine(section);
  const headingRange = headingLine ? cursor.find(headingLine) : null;
  if (headingLine && !headingRange) counter.unaligned += 1;

  const paragraphs = section.paragraphs.map((paragraph, index): StructuredParagraph => {
    const line = paragraphMarkdownLine(paragraph);
    const markdownRange = cursor.find(line);
    if (!markdownRange) counter.unaligned += 1;
    const paragraphId = `${sectionId}-p${index + 1}`;
    const sentences = markdownRange ? sentenceRanges(line, markdownRange.start).map((sentence, sentenceIndex) => ({ sentenceId: `${paragraphId}-s${sentenceIndex + 1}`, ...sentence })) : [];
    const citations = markdownRange ? [...line.matchAll(/\[(\d+(?:\s*[-,;]\s*\d+)*)\]/g)].map((match) => ({
      start: markdownRange.start + (match.index || 0),
      end: markdownRange.start + (match.index || 0) + match[0].length,
      text: match[0],
      referenceIds: referenceIdsForMarker(match[1], references),
    })) : [];
    return {
      paragraphId,
      text: line,
      markdownRange,
      teiPath: section.paragraphPaths?.[index] ?? null,
      sentences,
      citations,
    };
  });
  const normalized = classifySection(section.heading, part);

  return {
    sectionId, part, order,
    number: section.number ?? null,
    heading: section.heading ?? null,
    level: section.level,
    parentSectionId,
    sectionType: normalized.type,
    sectionTypeConfidence: normalized.confidence,
    headingRange,
    teiPath: section.path ?? null,
    paragraphs,
  };
}

/**
 * Builds the structured-sections artifact from parsed TEI and the Markdown rendered from the same TEI.
 * Anything that cannot be located in `markdown` keeps its text but gets a null range, and is counted in
 * `alignment.unaligned`, so a mismatch is visible instead of silently producing wrong offsets.
 */
export function buildStructuredSections(doc: TeiDocument, markdown: string, context: StructuredSectionsContext): StructuredSectionsDocument {
  const counter = { unaligned: 0 };
  const cursor = new MarkdownCursor(markdown, Math.max(0, markdown.indexOf('\n## Full Text\n')));
  const buildPart = (input: TeiSection[], part: 'body' | 'back') => {
    const built: StructuredSection[] = [];
    for (const [index, section] of input.entries()) {
      const parent = section.path
        ? built.filter((candidate) => candidate.teiPath && section.path!.startsWith(`${candidate.teiPath}/`) && candidate.level < section.level)
          .sort((left, right) => (right.teiPath || '').length - (left.teiPath || '').length)[0]
        : undefined;
      built.push(buildSection(section, part, index, cursor, counter, parent?.sectionId || null, doc.references));
    }
    return built;
  };
  const sections = buildPart(doc.sections, 'body');
  cursor.skipTo('\n## Back Matter\n');
  sections.push(...buildPart(doc.backSections, 'back'));
  const itemCount = sections.reduce((total, section) => total + (section.heading ? 1 : 0) + section.paragraphs.length, 0);

  return {
    schemaVersion: STRUCTURED_SECTIONS_SCHEMA_VERSION,
    parserVersion: TEI_PARSER_VERSION,
    source: { workId: context.workId, teiArtifactId: context.teiArtifactId ?? null, markdownArtifactId: context.markdownArtifactId ?? null },
    offsets: { base: 'FULLTEXT_MARKDOWN', unit: 'UTF16_CODE_UNIT' },
    alignment: { status: counter.unaligned === 0 ? 'COMPLETE' : 'PARTIAL', unaligned: counter.unaligned },
    extraction: {
      tool: 'GROBID', toolVersion: null, parserVersion: TEI_PARSER_VERSION,
      qualityScore: itemCount ? Math.max(0, (itemCount - counter.unaligned) / itemCount) : null,
      pageCount: doc.pageCount ?? null,
    },
    abstractSections: doc.abstractSections || [],
    nonBodyContent: { figures: doc.figures || [], footnotes: doc.footnotes || [] },
    sections,
  };
}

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
}

export interface StructuredSection {
  sectionId: string;
  part: 'body' | 'back';
  order: number;
  number: string | null;
  heading: string | null;
  level: number;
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

function buildSection(section: TeiSection, part: 'body' | 'back', order: number, cursor: MarkdownCursor, counter: { unaligned: number }): StructuredSection {
  const sectionId = `sec-${part}-${order + 1}`;
  const headingLine = sectionHeadingLine(section);
  const headingRange = headingLine ? cursor.find(headingLine) : null;
  if (headingLine && !headingRange) counter.unaligned += 1;

  const paragraphs = section.paragraphs.map((paragraph, index): StructuredParagraph => {
    const line = paragraphMarkdownLine(paragraph);
    const markdownRange = cursor.find(line);
    if (!markdownRange) counter.unaligned += 1;
    return {
      paragraphId: `${sectionId}-p${index + 1}`,
      text: line,
      markdownRange,
      teiPath: section.paragraphPaths?.[index] ?? null,
    };
  });

  return {
    sectionId, part, order,
    number: section.number ?? null,
    heading: section.heading ?? null,
    level: section.level,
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
  const sections = doc.sections.map((section, index) => buildSection(section, 'body', index, cursor, counter));
  cursor.skipTo('\n## Back Matter\n');
  sections.push(...doc.backSections.map((section, index) => buildSection(section, 'back', index, cursor, counter)));

  return {
    schemaVersion: STRUCTURED_SECTIONS_SCHEMA_VERSION,
    parserVersion: TEI_PARSER_VERSION,
    source: { workId: context.workId, teiArtifactId: context.teiArtifactId ?? null, markdownArtifactId: context.markdownArtifactId ?? null },
    offsets: { base: 'FULLTEXT_MARKDOWN', unit: 'UTF16_CODE_UNIT' },
    alignment: { status: counter.unaligned === 0 ? 'COMPLETE' : 'PARTIAL', unaligned: counter.unaligned },
    sections,
  };
}

import type { TeiDocument, TeiFigure, TeiSection } from '../grobid/tei-parser.js';
import type { PaperBibliography } from './paper-assets.js';

export const PAPER_METADATA_SCHEMA = 'slr-paper-metadata-v1';

export interface FullTextInfo {
  status: 'COMPLETED' | 'PARTIAL';
  provider: 'GROBID';
  endpoint: 'processFulltextDocument';
  extractedAt: string;
  sectionCount: number;
  referenceCount: number;
  figureCount: number;
}

const PARTIAL_NOTE =
  '> Full-text body could not be extracted (the PDF may be scanned or image-only). Only metadata and references are available.';

function paragraphCount(doc: TeiDocument): number {
  return doc.sections.reduce((total, section) => total + section.paragraphs.length, 0);
}

export function buildFullTextInfo(doc: TeiDocument, extractedAt = new Date().toISOString()): FullTextInfo {
  return {
    status: paragraphCount(doc) === 0 ? 'PARTIAL' : 'COMPLETED',
    provider: 'GROBID',
    endpoint: 'processFulltextDocument',
    extractedAt,
    sectionCount: doc.sections.length,
    referenceCount: doc.references.length,
    figureCount: doc.figures.length,
  };
}

/** Keeps body text from breaking the document structure or the leading JSON fence. */
function sanitize(value: string): string {
  return value
    .replace(/```/g, "'''")
    .split(/\r?\n/)
    .map((line) => line.replace(/^(\s*)#/, '$1\\#'))
    .join('\n');
}

const singleLine = (value: string): string => sanitize(value.replace(/[\r\n]+/g, ' ').trim());

/** The exact Markdown heading line renderSection emits, or undefined when the section has no title. */
export function sectionHeadingLine(section: TeiSection): string | undefined {
  const title = [section.number, section.heading].filter(Boolean).join(' ');
  return title ? `${'#'.repeat(Math.min(6, 2 + section.level))} ${singleLine(title)}` : undefined;
}

/** The exact Markdown line renderSection emits for one paragraph. */
export const paragraphMarkdownLine = (paragraph: string): string => sanitize(paragraph);

function renderSection(section: TeiSection, lines: string[]): void {
  const heading = sectionHeadingLine(section);
  if (heading) lines.push(heading, '');
  for (const paragraph of section.paragraphs) lines.push(paragraphMarkdownLine(paragraph), '');
}

function figureLabel(figure: TeiFigure, index: number): string {
  const noun = figure.kind === 'table' ? 'Table' : 'Figure';
  const label = figure.label?.trim();
  if (!label) return `${noun} ${index}`;
  return /^(fig|table|tab)/i.test(label) ? label : `${noun} ${label}`;
}

function escapeCell(value: string): string {
  return sanitize(value.replace(/[\r\n]+/g, ' ')).replace(/\|/g, '\\|');
}

function renderFigures(figures: TeiFigure[], lines: string[]): void {
  lines.push('### Figures and Tables', '');
  const counters = { figure: 0, table: 0 };
  for (const figure of figures) {
    counters[figure.kind] += 1;
    const label = figureLabel(figure, counters[figure.kind]).replace(/[.\s]+$/, '');
    lines.push(`**${singleLine(label)}.** ${singleLine(figure.caption)}`.trimEnd(), '');
    if (figure.rows?.length) {
      const columns = Math.max(...figure.rows.map((row) => row.length), 1);
      const pad = (row: string[]) => Array.from({ length: columns }, (_, i) => escapeCell(row[i] ?? ''));
      const [header, ...rest] = figure.rows;
      lines.push(`| ${pad(header).join(' | ')} |`);
      lines.push(`|${Array.from({ length: columns }, () => '---').join('|')}|`);
      for (const row of rest) lines.push(`| ${pad(row).join(' | ')} |`);
      lines.push('');
    }
  }
}

export function renderPaperMarkdown(
  metadata: PaperBibliography,
  doc?: TeiDocument | null,
  info?: FullTextInfo,
): string {
  const title = singleLine(metadata.title);
  const authors = metadata.authors.map((author) => singleLine(typeof author === 'string' ? author : author.name)).join(', ');
  const json = doc && info
    ? { schema: PAPER_METADATA_SCHEMA, ...metadata, fullText: info }
    : { schema: PAPER_METADATA_SCHEMA, ...metadata };
  const lines = [
    '```json',
    JSON.stringify(json, null, 2),
    '```',
    '',
    `# ${title}`,
    '',
    `Authors: ${authors}`,
    `DOI: ${singleLine(metadata.doi || '')}`,
    `Year: ${metadata.year || ''}`,
    `Journal: ${singleLine(metadata.journal || '')}`,
  ];
  if (doc?.keywords.length) lines.push(`Keywords: ${doc.keywords.map(singleLine).join('; ')}`);
  lines.push('', '## Abstract', '', sanitize(metadata.abstract || ''), '');
  if (!doc) return lines.join('\n');

  lines.push('## Full Text', '');
  if (paragraphCount(doc) === 0) lines.push(PARTIAL_NOTE, '');
  for (const section of doc.sections) renderSection(section, lines);
  if (doc.figures.length) renderFigures(doc.figures, lines);

  if (doc.backSections.length) {
    lines.push('## Back Matter', '');
    for (const section of doc.backSections) renderSection(section, lines);
  }

  if (doc.references.length) {
    lines.push('## References', '');
    doc.references.forEach((reference, index) => {
      const text = singleLine(reference.text);
      const doiUrl = reference.doi ? `https://doi.org/${reference.doi}` : '';
      const hasDoi = reference.doi && text.toLowerCase().includes(reference.doi.toLowerCase());
      lines.push(`${index + 1}. ${text}${doiUrl && !hasDoi ? ` ${doiUrl}` : ''}`);
    });
    lines.push('');
  }
  return lines.join('\n');
}

/** Reads the fullText summary stored in the leading JSON block, if any. */
export function parsePaperFullTextInfo(markdown: string): FullTextInfo | undefined {
  const match = /^```json\r?\n([\s\S]*?)\r?\n```(?:\r?\n|$)/.exec(markdown.replace(/^﻿/, ''));
  if (!match) return undefined;
  try {
    const parsed = JSON.parse(match[1]) as { fullText?: FullTextInfo };
    const info = parsed?.fullText;
    return info && typeof info === 'object' && (info.status === 'COMPLETED' || info.status === 'PARTIAL')
      ? info
      : undefined;
  } catch {
    return undefined;
  }
}

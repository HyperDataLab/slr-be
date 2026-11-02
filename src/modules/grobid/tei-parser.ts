import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { PdfProcessingError } from './grobid.errors.js';

export interface TeiAuthor { name: string; affiliation?: string; email?: string }
/** Bump when parseTei output changes in a way that invalidates stored structured sections. */
export const TEI_PARSER_VERSION = 'slr-tei-parser/1';

/**
 * `path` and `paragraphPaths` are XPath-like (1-based, namespace prefixes omitted) locations in the TEI,
 * e.g. `/TEI/text/body/div[2]/p[3]`. `paragraphPaths[i]` locates `paragraphs[i]`.
 */
export interface TeiSection { heading?: string; number?: string; level: number; paragraphs: string[]; path?: string; paragraphPaths?: string[] }
export interface TeiFigure { kind: 'figure' | 'table'; label?: string; caption: string; rows?: string[][] }
export interface TeiReference {
  id?: string;
  text: string;
  title?: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
}
export interface TeiDocument {
  title?: string;
  authors: TeiAuthor[];
  abstract?: string;
  abstractSections: Array<{ label: 'background' | 'objective' | 'methods' | 'results' | 'conclusions' | 'other'; text: string }>;
  keywords: string[];
  doi?: string;
  year?: number;
  journal?: string;
  sections: TeiSection[];
  backSections: TeiSection[];
  figures: TeiFigure[];
  references: TeiReference[];
  footnotes: Array<{ id?: string; text: string }>;
  pageCount?: number;
}

interface XNode {
  name: string;
  attrs: Record<string, string>;
  children: Array<XNode | string>;
}

const MAX_LEVEL = 4;

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  processEntities: true,
  htmlEntities: false,
  removeNSPrefix: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  parseAttributeValue: false,
});

function toNodes(items: unknown): Array<XNode | string> {
  if (!Array.isArray(items)) return [];
  const result: Array<XNode | string> = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const key = Object.keys(record).find((candidate) => candidate !== ':@');
    if (!key) continue;
    if (key === '#text') {
      result.push(String(record[key] ?? ''));
      continue;
    }
    const rawAttrs = (record[':@'] as Record<string, unknown> | undefined) || {};
    const attrs: Record<string, string> = {};
    for (const [attr, value] of Object.entries(rawAttrs)) {
      attrs[attr.replace(/^@_/, '').replace(/^xml:/, '')] = String(value);
    }
    result.push({ name: key, attrs, children: toNodes(record[key]) });
  }
  return result;
}

const elements = (node: XNode | undefined): XNode[] =>
  node ? node.children.filter((c): c is XNode => typeof c !== 'string') : [];

const childrenNamed = (node: XNode | undefined, name: string): XNode[] =>
  elements(node).filter((c) => c.name === name);

const childNamed = (node: XNode | undefined, name: string): XNode | undefined =>
  childrenNamed(node, name)[0];

function pathTo(node: XNode | undefined, ...names: string[]): XNode | undefined {
  let current = node;
  for (const name of names) {
    current = childNamed(current, name);
    if (!current) return undefined;
  }
  return current;
}

function descendantsNamed(node: XNode | undefined, name: string): XNode[] {
  const found: XNode[] = [];
  const walk = (current: XNode) => {
    for (const child of elements(current)) {
      if (child.name === name) found.push(child);
      walk(child);
    }
  };
  if (node) walk(node);
  return found;
}

function rawText(node: XNode | string): string {
  if (typeof node === 'string') return node;
  if (node.name === 'lb') return ' ';
  if (node.name === 'pb') return '';
  return node.children.map(rawText).join('');
}

/** Concatenated descendant text in document order with whitespace collapsed. */
export function textOf(node: XNode | undefined): string {
  return node ? rawText(node).replace(/\s+/g, ' ').trim() : '';
}

const attrIs = (node: XNode, attr: string, value: string): boolean =>
  (node.attrs[attr] || '').toLowerCase() === value.toLowerCase();

function personName(person: XNode | undefined): string {
  if (!person) return '';
  const persName = person.name === 'persName' ? person : childNamed(person, 'persName');
  if (!persName) return textOf(person);
  const parts = [
    ...childrenNamed(persName, 'forename').map(textOf),
    ...childrenNamed(persName, 'surname').map(textOf),
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : textOf(persName);
}

function firstYear(value: string | undefined): number | undefined {
  const match = /(\d{4})/.exec(value || '');
  return match ? Number(match[1]) : undefined;
}

function dateYear(imprint: XNode | undefined): number | undefined {
  const dates = childrenNamed(imprint, 'date');
  const published = dates.find((date) => attrIs(date, 'type', 'published')) || dates[0];
  return firstYear(published?.attrs.when) ?? firstYear(textOf(published));
}

function doiOf(scope: XNode | undefined): string | undefined {
  const idno = descendantsNamed(scope, 'idno').find((node) => attrIs(node, 'type', 'doi'));
  const value = textOf(idno);
  return value || undefined;
}

function parseAuthors(biblStruct: XNode | undefined): TeiAuthor[] {
  const authors: TeiAuthor[] = [];
  for (const author of childrenNamed(pathTo(biblStruct, 'analytic'), 'author')) {
    const name = personName(author);
    if (!name) continue;
    const affiliation = childrenNamed(author, 'affiliation')[0];
    const orgNames = affiliation ? descendantsNamed(affiliation, 'orgName').map(textOf).filter(Boolean) : [];
    const email = textOf(childNamed(author, 'email'));
    authors.push({
      name,
      ...(orgNames.length ? { affiliation: orgNames.join(', ') } : {}),
      ...(email ? { email } : {}),
    });
  }
  return authors;
}

function levelFor(number: string | undefined, depth: number): number {
  if (number) {
    const trimmed = number.trim().replace(/\.+$/, '');
    if (trimmed) return Math.min(MAX_LEVEL, 1 + (trimmed.match(/\./g)?.length ?? 0));
  }
  return Math.max(1, Math.min(MAX_LEVEL, depth));
}

function collectSections(container: XNode, depth: number, out: TeiSection[], path: string): void {
  const head = childNamed(container, 'head');
  const heading = textOf(head) || undefined;
  const number = head?.attrs.n?.trim() || undefined;
  let section: TeiSection | undefined = heading || number
    ? { heading, number, level: levelFor(number, depth), paragraphs: [], path, paragraphPaths: [] }
    : undefined;
  if (section) out.push(section);
  const append = (value: string, valuePath: string) => {
    if (!value) return;
    if (!section) {
      section = { level: levelFor(undefined, depth), paragraphs: [], path, paragraphPaths: [] };
      out.push(section);
    }
    section.paragraphs.push(value);
    section.paragraphPaths!.push(valuePath);
  };

  // XPath position counts every same-named element sibling, including the ones skipped below.
  const seen = new Map<string, number>();
  for (const child of elements(container)) {
    const position = (seen.get(child.name) ?? 0) + 1;
    seen.set(child.name, position);
    const childPath = `${path}/${child.name}[${position}]`;
    if (child.name === 'head' || child.name === 'listBibl' || child.name === 'figure' || child.name === 'table'
      || child.name === 'pb' || child.name === 'fw' || child.name === 'pageNum'
      || (child.name === 'note' && (child.attrs.place || '').toLowerCase() === 'foot')) continue;
    if (child.name === 'div') {
      collectSections(child, depth + 1, out, childPath);
      // Text following a nested section stays in document order.
      section = undefined;
    } else if (child.name === 'list') {
      childrenNamed(child, 'item').forEach((item, index) => append(`- ${textOf(item)}`, `${childPath}/item[${index + 1}]`));
    } else if (child.name === 'p' || child.name === 'formula' || child.name === 'ab') {
      append(textOf(child), childPath);
    } else if (child.name !== 'head') {
      // Keep text in other TEI containers such as quote or floatingText.
      collectSections(child, depth, out, childPath);
    }
  }
}

function parseAbstractSections(abstractNode: XNode | undefined): TeiDocument['abstractSections'] {
  if (!abstractNode) return [];
  const labels: Record<string, TeiDocument['abstractSections'][number]['label']> = {
    background: 'background', context: 'background', objective: 'objective', aims: 'objective', purpose: 'objective',
    methods: 'methods', method: 'methods', design: 'methods', results: 'results', findings: 'results',
    conclusions: 'conclusions', conclusion: 'conclusions', implications: 'conclusions',
  };
  return descendantsNamed(abstractNode, 'p').flatMap((paragraph) => {
    const text = textOf(paragraph);
    if (!text) return [];
    const label = text.match(/^([A-Za-z][A-Za-z -]{1,24}):\s*/);
    const normalized = label?.[1].trim().toLowerCase();
    const value = label ? text.slice(label[0].length).trim() : text;
    return [{ label: labels[normalized || ''] || (label ? 'other' : 'other'), text: value || text }];
  });
}

function parseFootnotes(root: XNode): TeiDocument['footnotes'] {
  return descendantsNamed(root, 'note')
    .filter((note) => (note.attrs.place || '').toLowerCase() === 'foot')
    .map((note) => ({ ...(note.attrs.id ? { id: note.attrs.id } : {}), text: textOf(note) }))
    .filter((note) => note.text.length > 0);
}

function parseFigures(body: XNode | undefined): TeiFigure[] {
  const figures: TeiFigure[] = [];
  for (const figure of descendantsNamed(body, 'figure')) {
    const kind: TeiFigure['kind'] = attrIs(figure, 'type', 'table') ? 'table' : 'figure';
    const label = textOf(childNamed(figure, 'head')) || textOf(childNamed(figure, 'label')) || undefined;
    const caption = textOf(childNamed(figure, 'figDesc'));
    const entry: TeiFigure = { kind, label, caption };
    if (kind === 'table') {
      const rows = descendantsNamed(childNamed(figure, 'table'), 'row')
        .map((row) => childrenNamed(row, 'cell').map(textOf));
      if (rows.length) entry.rows = rows;
    }
    figures.push(entry);
  }
  return figures;
}

function parseReference(bibl: XNode): TeiReference {
  const analytic = childNamed(bibl, 'analytic');
  const monogr = childNamed(bibl, 'monogr');
  const authorNodes = analytic ? childrenNamed(analytic, 'author') : childrenNamed(monogr, 'author');
  const authors = authorNodes.map(personName).filter(Boolean);
  const venue = textOf(childNamed(monogr, 'title')) || undefined;
  const title = textOf(childNamed(analytic, 'title')) || venue;
  const year = dateYear(pathTo(monogr, 'imprint'));
  const doi = doiOf(bibl);
  const raw = textOf(childrenNamed(bibl, 'note').find((note) => attrIs(note, 'type', 'raw_reference')));

  let text = raw;
  if (!text) {
    const authorText = authors.join(', ');
    text = [
      authorText ? `${authorText}${year ? ` (${year}).` : '.'}` : year ? `(${year}).` : '',
      title ? `${title}.` : '',
      venue && venue !== title ? `${venue}.` : '',
    ].filter(Boolean).join(' ').trim();
  }
  return { id: bibl.attrs.id, text, title, authors, year, venue, doi };
}

export function parseTei(xml: string): TeiDocument {
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new PdfProcessingError('MALFORMED_TEI', 'TEI document is empty', false);
  }
  if (/<!ENTITY/i.test(xml)) {
    throw new PdfProcessingError('MALFORMED_TEI', 'TEI document declares XML entities', false);
  }
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    throw new PdfProcessingError('MALFORMED_TEI', `TEI document is not well-formed XML: ${validation.err.msg}`, false);
  }

  let tree: Array<XNode | string>;
  try {
    tree = toNodes(parser.parse(xml));
  } catch (error) {
    throw new PdfProcessingError('MALFORMED_TEI', 'TEI document could not be parsed', false, { cause: error });
  }
  const root = tree.find((node): node is XNode => typeof node !== 'string' && node.name === 'TEI');
  if (!root) throw new PdfProcessingError('MALFORMED_TEI', 'TEI document has no <TEI> root element', false);

  const header = childNamed(root, 'teiHeader');
  const text = childNamed(root, 'text');
  const body = childNamed(text, 'body');
  const back = childNamed(text, 'back');
  const sourceDesc = pathTo(header, 'fileDesc', 'sourceDesc');
  const sourceBibl = childNamed(sourceDesc, 'biblStruct');

  const titleStmtTitles = childrenNamed(pathTo(header, 'fileDesc', 'titleStmt'), 'title');
  const title = textOf(titleStmtTitles.find((t) => attrIs(t, 'type', 'main')) || titleStmtTitles[0])
    || textOf(childNamed(childNamed(sourceBibl, 'analytic'), 'title'))
    || undefined;

  const monogr = childNamed(sourceBibl, 'monogr');
  const journal = textOf(childrenNamed(monogr, 'title').find((t) => attrIs(t, 'level', 'j'))) || undefined;

  const profileDesc = childNamed(header, 'profileDesc');
  const abstractNode = childNamed(profileDesc, 'abstract');
  const abstractParagraphs = descendantsNamed(abstractNode, 'p').map(textOf).filter(Boolean);
  const abstract = (abstractParagraphs.length ? abstractParagraphs.join('\n\n') : textOf(abstractNode)) || undefined;
  const keywords = descendantsNamed(childNamed(profileDesc, 'textClass'), 'term').map(textOf).filter(Boolean);

  const sections: TeiSection[] = [];
  if (body) collectSections(body, 0, sections, '/TEI/text/body');

  const backSections: TeiSection[] = [];
  if (back) collectSections(back, 0, backSections, '/TEI/text/back');

  const references = descendantsNamed(back, 'listBibl')
    .flatMap((list) => childrenNamed(list, 'biblStruct'))
    .map(parseReference)
    .filter((reference) => reference.text);

  return {
    title,
    authors: parseAuthors(sourceBibl),
    abstract,
    abstractSections: parseAbstractSections(abstractNode),
    keywords,
    doi: doiOf(sourceDesc),
    year: dateYear(childNamed(monogr, 'imprint')),
    journal,
    sections,
    backSections,
    figures: [...parseFigures(body), ...parseFigures(back)],
    references,
    footnotes: parseFootnotes(root),
    ...(descendantsNamed(root, 'pb').length ? { pageCount: descendantsNamed(root, 'pb').length } : {}),
  };
}

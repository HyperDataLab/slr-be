import { readFile } from 'node:fs/promises';
import { GrobidService } from '../src/modules/grobid/grobid.service.ts';
import { parseTei } from '../src/modules/grobid/tei-parser.ts';
import { buildFullTextInfo, renderPaperMarkdown, parsePaperFullTextInfo } from '../src/modules/papers/paper-markdown.ts';

if (!process.argv[2]) throw new Error('Usage: node --import tsx scripts/smoke-grobid-fulltext.mjs <path-to-pdf>');
const pdf = await readFile(process.argv[2]);
const started = Date.now();
const tei = await new GrobidService().processFulltext(pdf);
const doc = parseTei(tei);
const info = buildFullTextInfo(doc);
const metadata = {
  title: doc.title || 'Untitled paper',
  normalizedTitle: (doc.title || 'Untitled paper').toLowerCase(),
  abstract: doc.abstract || '',
  authors: doc.authors.map((author) => ({ name: author.name, affiliation: author.affiliation })),
  doi: doc.doi,
  normalizedDoi: doc.doi,
  year: doc.year,
  journal: doc.journal || '',
  source: 'PDF',
};
const markdown = renderPaperMarkdown(metadata, doc, info);
const paragraphs = doc.sections.reduce((sum, section) => sum + section.paragraphs.length, 0);
const bodyXml = tei.match(/<body(?:\s[^>]*)?>([\s\S]*?)<\/body>/)?.[1] || '';
const backXml = tei.match(/<back(?:\s[^>]*)?>([\s\S]*?)<\/back>/)?.[1] || '';
const bodyParagraphTags = (bodyXml.match(/<p(?:\s|>)/g) || []).length;
const bodyListItemTags = (bodyXml.match(/<item(?:\s|>)/g) || []).length;
const referenceTags = (backXml.match(/<biblStruct(?:\s|>)/g) || []).length;
console.log(JSON.stringify({
  durationMs: Date.now() - started,
  pdfBytes: pdf.length,
  teiBytes: Buffer.byteLength(tei),
  markdownBytes: Buffer.byteLength(markdown),
  title: doc.title,
  abstractChars: doc.abstract?.length || 0,
  sections: doc.sections.length,
  bodyParagraphs: paragraphs,
  teiBodyParagraphTags: bodyParagraphTags,
  teiBodyListItemTags: bodyListItemTags,
  backSections: doc.backSections.length,
  figuresAndTables: doc.figures.length,
  references: doc.references.length,
  teiReferenceTags: referenceTags,
  fullTextStatus: info.status,
  markdownSummaryMatches: parsePaperFullTextInfo(markdown)?.status === info.status,
  firstSection: doc.sections[0]?.heading || null,
  lastSection: doc.sections.at(-1)?.heading || null,
  firstParagraph: doc.sections.find((section) => section.paragraphs.length)?.paragraphs[0]?.slice(0, 180) || null,
}, null, 2));
if (info.status !== 'COMPLETED' || paragraphs === 0 || bodyParagraphTags > paragraphs
  || referenceTags !== doc.references.length
  || parsePaperFullTextInfo(markdown)?.status !== info.status) process.exitCode = 2;

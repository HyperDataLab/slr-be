import structuredSectionsV1Schema from './structured-sections.v1.schema.json' with { type: 'json' };
import { parseTei } from '../grobid/tei-parser.js';
import { buildFullTextInfo, renderPaperMarkdown } from '../papers/paper-markdown.js';
import { STRUCTURED_SECTIONS_SCHEMA_VERSION, buildStructuredSections, type StructuredSectionsDocument } from './structured-sections.builder.js';

export interface ArtifactSchemaEntry {
  schemaVersion: string;
  artifactKind: 'STRUCTURED_SECTIONS';
  description: string;
  /** GENERATED: built by the real builder from a small synthetic TEI, not from a real paper. */
  exampleKind: 'GENERATED';
  schema: Record<string, unknown>;
}

const SAMPLE_TEI = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader><fileDesc><titleStmt><title level="a" type="main">Example paper</title></titleStmt></fileDesc></teiHeader>
  <text>
    <body>
      <div><head n="1">Introduction</head><p>First paragraph of the introduction.</p><p>Second paragraph.</p></div>
      <div><head n="2">Methods</head>
        <div><head n="2.1">Data</head><p>We used an example dataset.</p><list><item>first item</item><item>second item</item></list></div>
      </div>
    </body>
    <back><div><head>Acknowledgements</head><p>Thanks to the example reviewers.</p></div></back>
  </text>
</TEI>`;

const entries: ArtifactSchemaEntry[] = [{
  schemaVersion: STRUCTURED_SECTIONS_SCHEMA_VERSION,
  artifactKind: 'STRUCTURED_SECTIONS',
  description: 'Sections and paragraphs of the full text with Markdown offsets and TEI paths. No PDF page or bounding-box mapping.',
  exampleKind: 'GENERATED',
  schema: structuredSectionsV1Schema as Record<string, unknown>,
}];

export const listArtifactSchemas = (): ArtifactSchemaEntry[] => entries;
export const getArtifactSchema = (schemaVersion: string): ArtifactSchemaEntry | undefined => entries.find((entry) => entry.schemaVersion === schemaVersion);

let example: { markdown: string; sections: StructuredSectionsDocument } | undefined;

/** The example document together with the Markdown its offsets point into, so a reader can verify them. */
export function structuredSectionsExample(): { markdown: string; sections: StructuredSectionsDocument } {
  if (!example) {
    const doc = parseTei(SAMPLE_TEI);
    const markdown = renderPaperMarkdown(
      { title: 'Example paper', normalizedTitle: 'example paper', abstract: 'Example abstract.', authors: [], doi: undefined, normalizedDoi: undefined, year: undefined, journal: '', source: 'PDF' },
      doc,
      buildFullTextInfo(doc, '2026-01-01T00:00:00.000Z'),
    );
    example = { markdown, sections: buildStructuredSections(doc, markdown, { workId: 'work_example', teiArtifactId: 'artifact_tei_example', markdownArtifactId: 'artifact_markdown_example' }) };
  }
  return example;
}

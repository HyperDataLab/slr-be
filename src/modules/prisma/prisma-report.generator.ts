import {
  Document,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  AlignmentType,
  BorderStyle,
  Packer,
  VerticalAlign,
  HeadingLevel,
} from 'docx';
import type { PrismaFormattedReport } from './prisma.types.js';

const BORDER_STYLE = {
  style: BorderStyle.SINGLE,
  size: 4,
  color: 'CBD5E1',
};

const CELL_BORDERS = {
  top: BORDER_STYLE,
  bottom: BORDER_STYLE,
  left: BORDER_STYLE,
  right: BORDER_STYLE,
};

interface ProjectInfo {
  id?: string;
  name?: string;
  title?: string;
  description?: string;
  domain?: string;
}

export async function generatePrismaDocxReport(
  report: PrismaFormattedReport,
  project?: ProjectInfo,
): Promise<Buffer> {
  const stats = report.statistics;
  const projectTitle = project?.title || project?.name || report.projectId || 'Systematic Literature Review';
  const generatedDate = report.generatedAt
    ? new Date(report.generatedAt).toLocaleString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : new Date().toLocaleDateString();

  const totalIdentified = Math.max(1, stats.recordsIdentified);

  // Table rows for Statistics Overview
  const statRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 35, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: 'PRISMA 2020 Phase / Stage',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 45, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: 'Description',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          alignment: AlignmentType.RIGHT,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: 'Count (n)',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];

  const stageDefinitions = [
    {
      phase: 'Identification',
      desc: 'Records identified from databases, registers, and imported sources',
      count: stats.recordsIdentified,
      highlight: false,
    },
    {
      phase: 'Identification (Duplicates)',
      desc: 'Duplicate records identified and removed before screening',
      count: stats.duplicatesRemoved,
      highlight: false,
    },
    {
      phase: 'Screening (Title/Abstract)',
      desc: 'Records screened based on title and abstract',
      count: stats.recordsScreenedTitleAbstract,
      highlight: false,
    },
    {
      phase: 'Screening Exclusions',
      desc: 'Records excluded during title/abstract screening',
      count: stats.recordsExcludedTitleAbstract,
      highlight: false,
    },
    {
      phase: 'Eligibility (Retrieval)',
      desc: 'Reports sought for full-text retrieval',
      count: stats.reportsSoughtForRetrieval,
      highlight: false,
    },
    {
      phase: 'Eligibility (Not Retrieved)',
      desc: 'Reports not retrieved / full-text unavailable',
      count: stats.reportsNotRetrieved,
      highlight: false,
    },
    {
      phase: 'Eligibility (Full-Text)',
      desc: 'Reports assessed for eligibility against inclusion/exclusion criteria',
      count: stats.reportsAssessedForEligibility,
      highlight: false,
    },
    {
      phase: 'Eligibility Exclusions',
      desc: 'Full-text reports excluded with documented reasons',
      count: stats.reportsExcludedFullText,
      highlight: false,
    },
    {
      phase: 'Included Studies',
      desc: 'Studies included in review and quantitative/qualitative synthesis',
      count: stats.studiesIncluded,
      highlight: true,
    },
  ];

  stageDefinitions.forEach((def, index) => {
    const isEven = index % 2 === 0;
    const bgFill = def.highlight ? 'DCFCE7' : isEven ? 'F8FAFC' : 'FFFFFF';
    const textColor = def.highlight ? '166534' : '1E293B';

    statRows.push(
      new TableRow({
        children: [
          new TableCell({
            width: { size: 35, type: WidthType.PERCENTAGE },
            shading: { fill: bgFill },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: def.phase,
                    bold: def.highlight,
                    size: 19,
                    color: textColor,
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 45, type: WidthType.PERCENTAGE },
            shading: { fill: bgFill },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: def.desc,
                    size: 18,
                    color: def.highlight ? '166534' : '475569',
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 20, type: WidthType.PERCENTAGE },
            shading: { fill: bgFill },
            verticalAlign: VerticalAlign.CENTER,
            alignment: AlignmentType.RIGHT,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: def.count.toLocaleString(),
                    bold: true,
                    size: 20,
                    color: def.highlight ? '15803D' : '0F172A',
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
  });

  // Table rows for Exclusions Summary
  const exclusionStages = [
    {
      label: 'Duplicate records removed prior to screening',
      count: stats.duplicatesRemoved,
    },
    {
      label: 'Records excluded during title/abstract screening',
      count: stats.recordsExcludedTitleAbstract,
    },
    {
      label: 'Reports not retrieved (full-text unavailable)',
      count: stats.reportsNotRetrieved,
    },
    {
      label: 'Reports excluded after full-text eligibility assessment',
      count: stats.reportsExcludedFullText,
    },
  ];

  const totalExcluded = exclusionStages.reduce((sum, item) => sum + item.count, 0);

  const exclusionRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 60, type: WidthType.PERCENTAGE },
          shading: { fill: '991B1B' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: 'Exclusion Category / Stage',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { fill: '991B1B' },
          verticalAlign: VerticalAlign.CENTER,
          alignment: AlignmentType.RIGHT,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: 'Excluded (n)',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { fill: '991B1B' },
          verticalAlign: VerticalAlign.CENTER,
          alignment: AlignmentType.RIGHT,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: '% of Total',
                  bold: true,
                  size: 20,
                  color: 'FFFFFF',
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];

  exclusionStages.forEach((item, index) => {
    const isEven = index % 2 === 0;
    const pct = ((item.count / totalIdentified) * 100).toFixed(1);

    exclusionRows.push(
      new TableRow({
        children: [
          new TableCell({
            width: { size: 60, type: WidthType.PERCENTAGE },
            shading: { fill: isEven ? 'FEF2F2' : 'FFFFFF' },
            verticalAlign: VerticalAlign.CENTER,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: item.label,
                    size: 18,
                    color: '991B1B',
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 20, type: WidthType.PERCENTAGE },
            shading: { fill: isEven ? 'FEF2F2' : 'FFFFFF' },
            verticalAlign: VerticalAlign.CENTER,
            alignment: AlignmentType.RIGHT,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: item.count.toLocaleString(),
                    bold: true,
                    size: 19,
                    color: '991B1B',
                  }),
                ],
              }),
            ],
          }),
          new TableCell({
            width: { size: 20, type: WidthType.PERCENTAGE },
            shading: { fill: isEven ? 'FEF2F2' : 'FFFFFF' },
            verticalAlign: VerticalAlign.CENTER,
            alignment: AlignmentType.RIGHT,
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${pct}%`,
                    size: 18,
                    color: '7F1D1D',
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
  });

  // Total exclusion summary row
  exclusionRows.push(
    new TableRow({
      children: [
        new TableCell({
          width: { size: 60, type: WidthType.PERCENTAGE },
          shading: { fill: 'FEE2E2' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: 'Total Excluded Records',
                  bold: true,
                  size: 20,
                  color: '7F1D1D',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { fill: 'FEE2E2' },
          verticalAlign: VerticalAlign.CENTER,
          alignment: AlignmentType.RIGHT,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: totalExcluded.toLocaleString(),
                  bold: true,
                  size: 20,
                  color: '7F1D1D',
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 20, type: WidthType.PERCENTAGE },
          shading: { fill: 'FEE2E2' },
          verticalAlign: VerticalAlign.CENTER,
          alignment: AlignmentType.RIGHT,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.RIGHT,
              children: [
                new TextRun({
                  text: `${((totalExcluded / totalIdentified) * 100).toFixed(1)}%`,
                  bold: true,
                  size: 20,
                  color: '7F1D1D',
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              bottom: 1440,
              left: 1440,
              right: 1440,
            },
          },
        },
        children: [
          // Header / Title
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: 'PRISMA 2020 Flow Diagram Report',
                bold: true,
                size: 32,
                color: '1E40AF',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: 'Preferred Reporting Items for Systematic Reviews and Meta-Analyses',
                italics: true,
                size: 20,
                color: '64748B',
              }),
            ],
          }),

          // Metadata block
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({ text: 'Project: ', bold: true, size: 20, color: '334155' }),
              new TextRun({ text: projectTitle, size: 20, color: '0F172A' }),
            ],
          }),
          ...(project?.domain
            ? [
                new Paragraph({
                  spacing: { after: 60 },
                  children: [
                    new TextRun({ text: 'Research Domain: ', bold: true, size: 20, color: '334155' }),
                    new TextRun({ text: project.domain, size: 20, color: '0F172A' }),
                  ],
                }),
              ]
            : []),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({ text: 'Report Version: ', bold: true, size: 20, color: '334155' }),
              new TextRun({ text: `v${report.version}`, size: 20, color: '2563EB', bold: true }),
              new TextRun({ text: '   |   Generated By: ', bold: true, size: 20, color: '334155' }),
              new TextRun({ text: report.generatedBy || 'System User', size: 20, color: '0F172A' }),
            ],
          }),
          new Paragraph({
            spacing: { after: 280 },
            children: [
              new TextRun({ text: 'Generated Date: ', bold: true, size: 20, color: '334155' }),
              new TextRun({ text: generatedDate, size: 20, color: '64748B' }),
            ],
          }),

          // Section 1: Summary Table
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 140 },
            children: [
              new TextRun({
                text: '1. PRISMA Pipeline Flow Statistics',
                bold: true,
                size: 24,
                color: '1E3A8A',
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: statRows,
          }),

          // Section 2: Exclusions Breakdown
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 360, after: 140 },
            children: [
              new TextRun({
                text: '2. Exclusion Summary Across Review Stages',
                bold: true,
                size: 24,
                color: '991B1B',
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: exclusionRows,
          }),

          // Section 3: Studies Included Callout
          new Paragraph({
            spacing: { before: 300, after: 120 },
            children: [
              new TextRun({
                text: 'Final Included Studies Count: ',
                bold: true,
                size: 22,
                color: '166534',
              }),
              new TextRun({
                text: `${stats.studiesIncluded} Studies Included for Final Synthesis`,
                bold: true,
                size: 22,
                color: '15803D',
              }),
            ],
          }),

          // Section 4: PRISMA Citation / Statement
          new Paragraph({
            spacing: { before: 360, after: 80 },
            children: [
              new TextRun({
                text: 'Citation Reference:',
                bold: true,
                size: 16,
                color: '64748B',
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: 'Page MJ, McKenzie JE, Bossuyt PM, Boutron I, Hoffmann TC, Mulrow CD, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ 2021;372:n71. doi: 10.1136/bmj.n71',
                italics: true,
                size: 16,
                color: '94A3B8',
              }),
            ],
          }),
        ],
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

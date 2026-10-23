import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import type { PrismaWritingExport } from './prisma.types.js';

const border = { style: BorderStyle.SINGLE, size: 8, color: '475569' };
const borders = { top: border, bottom: border, left: border, right: border };

const flowCell = (label: string, count: string | number, fill = 'FFFFFF') => new TableCell({
  width: { size: 70, type: WidthType.PERCENTAGE },
  shading: { fill },
  verticalAlign: VerticalAlign.CENTER,
  margins: { top: 120, bottom: 120, left: 160, right: 160 },
  borders,
  children: [new Paragraph({ children: [new TextRun({ text: label, bold: true })] })],
});

const countCell = (count: string | number, fill = 'FFFFFF') => new TableCell({
  width: { size: 30, type: WidthType.PERCENTAGE },
  shading: { fill },
  verticalAlign: VerticalAlign.CENTER,
  margins: { top: 120, bottom: 120, left: 160, right: 160 },
  borders,
  children: [new Paragraph({ alignment: 'right' as any, children: [new TextRun({ text: String(count), bold: true })] })],
});

const flowRow = (label: string, count: string | number, fill?: string) =>
  new TableRow({ children: [flowCell(label, count, fill), countCell(count, fill)] });

const arrowRow = () => new TableRow({ children: [
  new TableCell({
    columnSpan: 2,
    borders: { top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }, right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } },
    children: [new Paragraph({ alignment: 'center' as any, children: [new TextRun({ text: '↓', size: 28, color: '475569' })] })],
  }),
] });

export async function generatePrismaFlowDiagramDocx(data: PrismaWritingExport): Promise<Buffer> {
  const { flow } = data;
  const reasonText = flow.reportsExcluded.length
    ? flow.reportsExcluded.map(({ reason, count }) => `${reason} (n=${count})`).join('; ')
    : 'No full-text exclusion reasons recorded';
  const diagramRows = [
    new TableRow({ tableHeader: true, children: [
      new TableCell({ columnSpan: 2, shading: { fill: '1D4ED8' }, borders, children: [new Paragraph({ alignment: 'center' as any, children: [new TextRun({ text: 'Identification', bold: true, color: 'FFFFFF' })] })] }),
    ] }),
    flowRow('Records identified from databases and registers', flow.recordsIdentified.databasesAndRegisters, 'EFF6FF'),
    flowRow('Records identified from other methods', flow.recordsIdentified.otherMethods, 'EFF6FF'),
    flowRow('Records with unclassified source', flow.recordsIdentified.unclassified, 'FEF3C7'),
    flowRow('Duplicate records removed before screening', flow.recordsRemovedBeforeScreening.duplicates),
    flowRow('Records removed by automation tools', 'Not recorded'),
    flowRow('Records removed for other reasons', 'Not recorded'),
    arrowRow(),
    new TableRow({ tableHeader: true, children: [
      new TableCell({ columnSpan: 2, shading: { fill: '1D4ED8' }, borders, children: [new Paragraph({ alignment: 'center' as any, children: [new TextRun({ text: 'Screening', bold: true, color: 'FFFFFF' })] })] }),
    ] }),
    flowRow('Records screened', flow.recordsScreened),
    flowRow('Records excluded', flow.recordsExcluded),
    arrowRow(),
    new TableRow({ tableHeader: true, children: [
      new TableCell({ columnSpan: 2, shading: { fill: '1D4ED8' }, borders, children: [new Paragraph({ alignment: 'center' as any, children: [new TextRun({ text: 'Eligibility', bold: true, color: 'FFFFFF' })] })] }),
    ] }),
    flowRow('Reports sought for retrieval', flow.reportsSoughtForRetrieval),
    flowRow('Reports not retrieved', flow.reportsNotRetrieved),
    flowRow('Reports assessed for eligibility', flow.reportsAssessedForEligibility),
    flowRow(`Reports excluded: ${reasonText}`, flow.reportsExcluded.reduce((sum, item) => sum + item.count, 0)),
    arrowRow(),
    new TableRow({ tableHeader: true, children: [
      new TableCell({ columnSpan: 2, shading: { fill: '15803D' }, borders, children: [new Paragraph({ alignment: 'center' as any, children: [new TextRun({ text: 'Included', bold: true, color: 'FFFFFF' })] })] }),
    ] }),
    flowRow('Studies included in review', flow.studiesIncluded, 'DCFCE7'),
    flowRow('Reports of included studies', 'Not recorded', 'DCFCE7'),
  ];

  const doc = new Document({ sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 720, bottom: 720, left: 900, right: 900 } } },
    children: [
      new Paragraph({ heading: HeadingLevel.HEADING_1, text: 'PRISMA 2020 Flow Diagram' }),
      new Paragraph({ text: `Review: ${data.project.title}` }),
      new Paragraph({ text: `Review type: new systematic review | Generated: ${data.generatedAt}` }),
      new Paragraph({ text: 'Counts are based on the project records available at export time.' }),
      new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: diagramRows }),
      new Paragraph({ heading: HeadingLevel.HEADING_2, text: 'Items to complete before publication' }),
      ...data.limitations.map((item) => new Paragraph({ text: `• ${item}` })),
      new Paragraph({ text: 'PRISMA 2020 statement: Page MJ, McKenzie JE, Bossuyt PM, et al. BMJ 2021;372:n71. doi:10.1136/bmj.n71.' }),
    ],
  }] });
  return Packer.toBuffer(doc);
}

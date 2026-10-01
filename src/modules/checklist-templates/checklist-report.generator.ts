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
} from 'docx';
import type { ReviewChecklistDto, ChecklistItemResponseDto } from './review-checklists.service.js';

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

const flattenChecklistItems = (
  items: ChecklistItemResponseDto[],
): ChecklistItemResponseDto[] => {
  return (items || []).flatMap((item) => [
    item,
    ...flattenChecklistItems(item.children || []),
  ]);
};

export async function generateChecklistDocxReport(
  checklist: ReviewChecklistDto,
  options?: { includeOnlyCompletedItems?: boolean },
): Promise<Buffer> {
  const includeOnlyCompleted = Boolean(options?.includeOnlyCompletedItems);
  const rawSections = checklist.sections || [];
  const allItems = flattenChecklistItems(checklist.items || []);

  const tableRows: TableRow[] = [];

  // Header Row
  tableRows.push(
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 22, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [
                new TextRun({
                  text: 'Topic',
                  bold: true,
                  color: 'FFFFFF',
                  size: 20,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 10, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: 'Item #',
                  bold: true,
                  color: 'FFFFFF',
                  size: 20,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 44, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.LEFT,
              children: [
                new TextRun({
                  text: 'PRISMA 2020 Checklist Item',
                  bold: true,
                  color: 'FFFFFF',
                  size: 20,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 14, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: 'Location',
                  bold: true,
                  color: 'FFFFFF',
                  size: 20,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 10, type: WidthType.PERCENTAGE },
          shading: { fill: '1E40AF' },
          verticalAlign: VerticalAlign.CENTER,
          margins: { top: 120, bottom: 120, left: 140, right: 140 },
          borders: CELL_BORDERS,
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: 'Reported',
                  bold: true,
                  color: 'FFFFFF',
                  size: 20,
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  );

  const processedItemIds = new Set<string>();

  const renderItemRows = (itemsToRender: ChecklistItemResponseDto[]) => {
    itemsToRender.forEach((item, index) => {
      processedItemIds.add(item.itemTemplateId || item.responseId || '');

      if (includeOnlyCompleted && !item.isCompleted && !item.isReported) {
        return;
      }

      const isSubItem = Boolean(item.parentId);
      const isHeaderOnly = Boolean(item.isSectionHeaderOnly);
      const isCompleted = Boolean(item.isCompleted || item.isReported);
      const location = (item.location || item.reportLocation || '').trim();

      const bgFill = index % 2 === 0 ? 'FFFFFF' : 'F8FAFC';

      tableRows.push(
        new TableRow({
          children: [
            new TableCell({
              width: { size: 22, type: WidthType.PERCENTAGE },
              shading: { fill: bgFill },
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: CELL_BORDERS,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: (isSubItem ? '   • ' : '') + (item.topic || '—'),
                      bold: !isSubItem,
                      size: 19,
                      color: '1E293B',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 10, type: WidthType.PERCENTAGE },
              shading: { fill: bgFill },
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: CELL_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: item.itemNumber || '—',
                      bold: true,
                      size: 19,
                      color: '334155',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 44, type: WidthType.PERCENTAGE },
              shading: { fill: bgFill },
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: CELL_BORDERS,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: item.description || '',
                      size: 19,
                      color: '475569',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 14, type: WidthType.PERCENTAGE },
              shading: { fill: bgFill },
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: CELL_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: isHeaderOnly ? '—' : location || 'Not reported',
                      italics: !location && !isHeaderOnly,
                      size: 18,
                      color: location ? '0F172A' : '94A3B8',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 10, type: WidthType.PERCENTAGE },
              shading: { fill: bgFill },
              verticalAlign: VerticalAlign.TOP,
              margins: { top: 100, bottom: 100, left: 120, right: 120 },
              borders: CELL_BORDERS,
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: isHeaderOnly ? '—' : isCompleted ? 'Yes' : 'No',
                      bold: true,
                      size: 19,
                      color: isHeaderOnly
                        ? '94A3B8'
                        : isCompleted
                          ? '16A34A'
                          : 'DC2626',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      );

      // Render nested children recursively if any
      if (item.children && item.children.length > 0) {
        renderItemRows(item.children);
      }
    });
  };

  // Group items by section
  rawSections.forEach((sec) => {
    const secName = (sec.name || '').trim();
    const normalizedSec = secName.toUpperCase().replace(/\s+/g, '_');

    // Filter items matching section
    const secItems = allItems.filter(
      (i) =>
        (i.section || '').toUpperCase().replace(/\s+/g, '_') === normalizedSec,
    );

    if (includeOnlyCompleted && secItems.every((i) => !i.isCompleted && !i.isReported)) {
      return;
    }

    // Add Section Divider Row (Spans 5 Columns)
    tableRows.push(
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 5,
            shading: { fill: 'F1F5F9' },
            margins: { top: 140, bottom: 140, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: `${sec.sectionNumber ? sec.sectionNumber + '. ' : ''}${secName.toUpperCase()}`,
                    bold: true,
                    size: 21,
                    color: '1E3A8A',
                  }),
                  sec.description
                    ? new TextRun({
                        text: ` — ${sec.description}`,
                        italics: true,
                        size: 18,
                        color: '64748B',
                      })
                    : new TextRun(''),
                ],
              }),
            ],
          }),
        ],
      }),
    );

    renderItemRows(secItems);
  });

  // Any remaining unmapped items
  const unmapped = allItems.filter(
    (i) => !processedItemIds.has(i.itemTemplateId || i.responseId || ''),
  );
  if (unmapped.length > 0) {
    tableRows.push(
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 5,
            shading: { fill: 'F1F5F9' },
            margins: { top: 140, bottom: 140, left: 140, right: 140 },
            borders: CELL_BORDERS,
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: 'OTHER INFORMATION',
                    bold: true,
                    size: 21,
                    color: '1E3A8A',
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
    renderItemRows(unmapped);
  }

  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1000,
              bottom: 1000,
              left: 1000,
              right: 1000,
            },
          },
        },
        children: [
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: 'PRISMA 2020 Checklist Report',
                bold: true,
                size: 36,
                color: '1E3A8A',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: 'Systematic Review: ',
                bold: true,
                size: 22,
                color: '334155',
              }),
              new TextRun({
                text: checklist.reviewTitle || 'Untitled Review',
                size: 22,
                color: '0F172A',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: 'Template: ',
                bold: true,
                size: 20,
                color: '475569',
              }),
              new TextRun({
                text: `${checklist.templateName || 'PRISMA 2020'} (${checklist.typeName || 'Full Review'})`,
                size: 20,
                color: '334155',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: 'Completion Status: ',
                bold: true,
                size: 20,
                color: '475569',
              }),
              new TextRun({
                text: `${checklist.completionPercentage ?? 0}% Completed`,
                bold: true,
                size: 20,
                color:
                  (checklist.completionPercentage ?? 0) === 100
                    ? '16A34A'
                    : '2563EB',
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 280 },
            children: [
              new TextRun({
                text: `Generated on: ${generatedDate}`,
                italics: true,
                size: 18,
                color: '64748B',
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          }),
          new Paragraph({
            spacing: { before: 240 },
            children: [
              new TextRun({
                text: 'From: Page MJ, McKenzie JE, Bossuyt PM, Boutron I, Hoffmann TC, Mulrow CD, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ 2021;372:n71. doi: 10.1136/bmj.n71',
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

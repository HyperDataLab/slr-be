import type { DocumentReference } from 'firebase-admin/firestore';
import {
  extractionTemplateVersionRef,
  isExtractionDocumentData,
  readExtractionTemplate,
} from '../data-extraction/extraction.persistence.js';
import type { ExtractionField, ExtractionTemplate } from '../data-extraction/extraction.types.js';
import { extractionData, indexExtractionFields } from '../data-extraction/extraction.workflow.shared.js';
import { hydratePapers } from '../papers/paper-assets.js';
import { HIGH_QUALITY } from '../quality-assessment/quality-resolution.js';
import { projectRefOf } from './synthesis-phase.service.js';
import { buildSourceValueId } from './synthesis-ids.js';
import type { SourceDataGroup, SourceDataValue } from './synthesis.types.js';

import { papersForProject } from '../papers/paper-collection.js';
const FIELD_TYPE = { text: 0, integer: 1, decimal: 2, boolean: 3, singleOption: 4, multiOption: 5 } as const;
const MATRIX_SECTION = 1;
const CONSENSUS_RECORD_ID = 'consensus';
const CONSENSUS_COMPLETED = 'COMPLETED';

/** What a reader sees for each kind of value. Display strings are the only wording Synthesis adds. */
const DISPLAY = { notReported: 'Not reported', yes: 'Yes', no: 'No', listSeparator: ', ' } as const;

export interface SourceDataEntry extends SourceDataValue {
  fieldId: string;
  fieldName: string;
}

export interface SourceData {
  groups: SourceDataGroup[];
  byId: Map<string, SourceDataEntry>;
  /** Papers whose consensus extraction is completed. */
  paperCount: number;
}

type TypedValue = Pick<SourceDataValue, 'stringValue' | 'numericValue' | 'booleanValue' | 'optionId' | 'displayValue'>;

const typed = (overrides: Partial<TypedValue> & Pick<TypedValue, 'displayValue'>): TypedValue => ({
  stringValue: null,
  numericValue: null,
  booleanValue: null,
  optionId: null,
  ...overrides,
});

/** Values are stored as typed objects (`{ stringValue }`) or, from older clients, as bare primitives. */
const readTypedValue = (field: ExtractionField, raw: unknown): TypedValue | null => {
  const object = isExtractionDocumentData(raw) ? raw : null;
  if (object?.isNotReported === true) return typed({ displayValue: DISPLAY.notReported });

  const optionValue = (optionId: string): string | undefined =>
    field.options.find((option) => option.optionId === optionId)?.value;

  switch (field.fieldType) {
    case FIELD_TYPE.text: {
      const text = object ? object.stringValue : raw;
      return typeof text === 'string' && text.trim() ? typed({ stringValue: text, displayValue: text }) : null;
    }
    case FIELD_TYPE.integer:
    case FIELD_TYPE.decimal: {
      const number = object ? object.numericValue : raw;
      return typeof number === 'number' && Number.isFinite(number)
        ? typed({ numericValue: number, displayValue: String(number) })
        : null;
    }
    case FIELD_TYPE.boolean: {
      const flag = object ? object.booleanValue : raw;
      return typeof flag === 'boolean'
        ? typed({ booleanValue: flag, displayValue: flag ? DISPLAY.yes : DISPLAY.no })
        : null;
    }
    case FIELD_TYPE.singleOption: {
      const optionId = object ? object.optionId : raw;
      const label = typeof optionId === 'string' ? optionValue(optionId) : undefined;
      return typeof optionId === 'string' && label !== undefined ? typed({ optionId, displayValue: label }) : null;
    }
    case FIELD_TYPE.multiOption: {
      const ids = Array.isArray(raw) ? raw : object && Array.isArray(object.optionIds) ? object.optionIds : [];
      const labels = ids
        .filter((id): id is string => typeof id === 'string')
        .map(optionValue)
        .filter((label): label is string => label !== undefined);
      return labels.length ? typed({ displayValue: labels.join(DISPLAY.listSeparator) }) : null;
    }
    default:
      return null;
  }
};

/**
 * Reads the citable data of Synthesis: the consensus extraction of every INCLUDED paper whose extraction
 * is completed, grouped by field. Quality comes from the Quality Assessment verdict of each paper.
 * Matrix sections are not citable yet: their values are keyed by row and column rather than by field.
 */
export class SynthesisSourceDataService {
  async collect(projectId: string): Promise<SourceData> {
    const projectRef = projectRefOf(projectId);
    const snapshot = await papersForProject(projectRef).where('status', '==', 'INCLUDED').get();
    const papers = await hydratePapers(
      snapshot.docs
        .filter((document) => document.data().isDuplicate !== true)
        .map((document) => ({ ...document.data(), id: document.id })),
    );

    const templates = new Map<string, Promise<ExtractionTemplate | null>>();
    const groups = new Map<string, { group: SourceDataGroup; order: [number, number] }>();
    const byId = new Map<string, SourceDataEntry>();
    let paperCount = 0;

    await Promise.all(papers.map(async (paper) => {
      const paperRef = papersForProject(projectRef).doc(paper.id);
      const consensus = extractionData((await paperRef.collection('extractionRecords').doc(CONSENSUS_RECORD_ID).get()).data());
      if (consensus.status !== CONSENSUS_COMPLETED || !isExtractionDocumentData(consensus.values)) return;
      const template = await this.loadTemplate(templates, projectRef, projectId, consensus);
      if (!template) return;
      paperCount += 1;

      const resolution = extractionData(extractionData(paper).qualityResolution);
      const hasVerdict = typeof resolution.finalScore === 'number';
      const fields = indexExtractionFields(template);

      for (const [fieldId, raw] of Object.entries(consensus.values)) {
        const context = fields.get(fieldId);
        if (!context || context.section.sectionType === MATRIX_SECTION) continue;
        const value = readTypedValue(context.field, raw);
        if (!value) continue;

        const entry: SourceDataEntry = {
          ...value,
          extractedDataValueId: buildSourceValueId(paper.id, fieldId),
          paperId: paper.id,
          paperTitle: paper.title,
          fieldId,
          fieldName: context.field.name,
          qaScore: hasVerdict ? Number(resolution.finalScore) : null,
          isHighQuality: Number(resolution.finalDecision) === HIGH_QUALITY,
        };
        byId.set(entry.extractedDataValueId, entry);

        const existing = groups.get(fieldId)
          ?? { group: { fieldId, fieldName: entry.fieldName, values: [] }, order: [context.section.orderIndex, context.field.orderIndex] as [number, number] };
        existing.group.values.push(entry);
        groups.set(fieldId, existing);
      }
    }));

    const ordered = [...groups.values()]
      .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.group.fieldName.localeCompare(b.group.fieldName))
      .map(({ group }) => ({ ...group, values: group.values.sort((a, b) => a.paperTitle.localeCompare(b.paperTitle)) }));

    return { groups: ordered, byId, paperCount };
  }

  /** The template version the consensus was written against, so field names and options match the values. */
  private loadTemplate(
    cache: Map<string, Promise<ExtractionTemplate | null>>,
    projectRef: DocumentReference,
    projectId: string,
    consensus: Record<string, unknown>,
  ): Promise<ExtractionTemplate | null> {
    const { templateId, templateVersion } = consensus;
    if (typeof templateId !== 'string' || typeof templateVersion !== 'number') return Promise.resolve(null);

    const key = `${templateId}:${templateVersion}`;
    if (!cache.has(key)) {
      cache.set(key, extractionTemplateVersionRef(projectRef.collection('extractionTemplates').doc(templateId), templateVersion)
        .get()
        .then((snapshot) => (snapshot.exists ? readExtractionTemplate(projectId, templateId, snapshot.data()) : null)));
    }
    return cache.get(key) as Promise<ExtractionTemplate | null>;
  }
}

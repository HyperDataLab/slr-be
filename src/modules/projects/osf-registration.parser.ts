export interface OsfRegistrationSection {
  id: string;
  title: string;
  content: string;
  lines: string[];
}

export interface ParsedOsfRegistration {
  format: 'OSF_GSRRF_MARKDOWN';
  rawText: string;
  sections: OsfRegistrationSection[];
  sectionsById: Record<string, OsfRegistrationSection>;
  title: string;
  subjects: string;
  background: string;
  primaryResearchQuestions: string[];
  secondaryResearchQuestions: string[];
  inclusionCriteria: Array<{ id: string; description: string }>;
  exclusionCriteria: Array<{ id: string; description: string }>;
  extractedEntities: string[];
  searchDatabases: string;
  reviewStages: string[];
  qualityAssessmentCriteria: string[];
  pico: {
    population: string[];
    intervention: string[];
    comparison: string[];
    outcome: string[];
    context: string[];
  };
  missingSectionIds: string[];
  authorCompletionSectionIds: string[];
}

const SECTION_HEADER = /^\s*\*\*\[(GSRRF-\d+)\]\s*([^\n]*?)\*\*(?:\s*.*)?$/i;

function cleanInline(value: string): string {
  return value
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSections(rawText: string): OsfRegistrationSection[] {
  const lines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const sections: OsfRegistrationSection[] = [];
  let current: OsfRegistrationSection | null = null;

  for (const line of lines) {
    const match = line.match(SECTION_HEADER);
    if (match) {
      if (current) {
        current.content = current.lines.join('\n').trim();
        sections.push(current);
      }
      current = { id: match[1].toUpperCase(), title: cleanInline(match[2]), content: '', lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) {
    current.content = current.lines.join('\n').trim();
    sections.push(current);
  }
  return sections;
}

function sectionText(sectionsById: Record<string, OsfRegistrationSection>, id: string): string {
  return sectionsById[id]?.content || '';
}

function extractBullets(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.match(/^\s*(?:[-*]|\d+\.)\s+(.+?)\s*$/)?.[1])
    .filter((value): value is string => Boolean(value))
    .map(cleanInline);
}

function extractLabelledBullets(text: string, pattern: RegExp): Array<{ id: string; description: string }> {
  return extractBullets(text)
    .map((bullet) => {
      const match = bullet.match(pattern);
      return match ? { id: match[1], description: cleanInline(match[2]) } : null;
    })
    .filter((value): value is { id: string; description: string } => Boolean(value));
}

function firstParagraph(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map(cleanInline)
    .find(Boolean) || '';
}

function extractSectionValues(text: string): string[] {
  const bullets = extractBullets(text);
  if (bullets.length) return bullets;
  const paragraph = firstParagraph(text);
  return /^(not applicable|none)\b/i.test(paragraph) ? [] : (paragraph ? [paragraph] : []);
}

export function parseOsfRegistration(rawText: string): ParsedOsfRegistration {
  const sections = parseSections(rawText);
  const sectionsById = Object.fromEntries(sections.map((section) => [section.id, section]));
  const questions = extractBullets(sectionText(sectionsById, 'GSRRF-11'));
  const secondaryQuestions = extractBullets(sectionText(sectionsById, 'GSRRF-12'));
  const criteria = sectionText(sectionsById, 'GSRRF-24');
  const expectedSectionIds = Array.from({ length: 65 }, (_, index) => `GSRRF-${index + 1}`);
  const authorCompletionSectionIds = sections
    .filter((section) => /AUTHOR TO COMPLETE|AUTHOR TO CONFIRM/i.test(section.content))
    .map((section) => section.id);
  const dependentVariables = extractSectionValues(sectionText(sectionsById, 'GSRRF-14'));
  const independentVariables = extractSectionValues(sectionText(sectionsById, 'GSRRF-15'));
  const additionalVariables = extractSectionValues(sectionText(sectionsById, 'GSRRF-16'));

  return {
    format: 'OSF_GSRRF_MARKDOWN',
    rawText,
    sections,
    sectionsById,
    title: firstParagraph(sectionText(sectionsById, 'GSRRF-1')),
    subjects: firstParagraph(sectionText(sectionsById, 'GSRRF-3')),
    background: firstParagraph(sectionText(sectionsById, 'GSRRF-10')),
    primaryResearchQuestions: questions,
    secondaryResearchQuestions: secondaryQuestions,
    inclusionCriteria: extractLabelledBullets(criteria, /^(I\d+)\s+(.+)$/i),
    exclusionCriteria: extractLabelledBullets(criteria, /^(E\d+)\s+(.+)$/i),
    extractedEntities: extractBullets(sectionText(sectionsById, 'GSRRF-43')),
    searchDatabases: firstParagraph(sectionText(sectionsById, 'GSRRF-21')),
    reviewStages: extractBullets(sectionText(sectionsById, 'GSRRF-6')),
    qualityAssessmentCriteria: extractBullets(sectionText(sectionsById, 'GSRRF-55')),
    // OSF does not require PICO labels. These mappings preserve the
    // descriptive review variables without inventing a population/comparator.
    pico: {
      population: [],
      intervention: independentVariables,
      comparison: [],
      outcome: dependentVariables,
      context: additionalVariables,
    },
    missingSectionIds: expectedSectionIds.filter((id) => !sectionsById[id]),
    authorCompletionSectionIds,
  };
}

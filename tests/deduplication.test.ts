import { describe, it, expect } from 'vitest';
import { DeduplicationService } from '../src/modules/deduplication/deduplication.service.js';
import { Paper } from '../src/modules/papers/papers.types.js';

describe('DeduplicationService', () => {
  const deduplicationService = new DeduplicationService();

  describe('normalizeDoi', () => {
    it('should strip https://doi.org/ prefix and lowercase', () => {
      expect(deduplicationService.normalizeDoi('https://doi.org/10.1016/J.JSS.2020.110584')).toBe(
        '10.1016/j.jss.2020.110584'
      );
      expect(deduplicationService.normalizeDoi('http://dx.doi.org/10.1145/3377811.3380364')).toBe(
        '10.1145/3377811.3380364'
      );
      expect(deduplicationService.normalizeDoi('doi:10.1109/TSE.2019.2941681')).toBe(
        '10.1109/tse.2019.2941681'
      );
    });

    it('should return undefined if empty', () => {
      expect(deduplicationService.normalizeDoi(undefined)).toBeUndefined();
    });
  });

  describe('normalizeTitle', () => {
    it('should lowercase, strip special characters, and trim whitespace', () => {
      const title = 'A Systematic Review on Automated Software Testing: Trends and Techniques (2024)!';
      expect(deduplicationService.normalizeTitle(title)).toBe(
        'a systematic review on automated software testing trends and techniques 2024'
      );
    });
  });

  describe('findDuplicateInList', () => {
    const existingPapers: Paper[] = [
      {
        id: 'paper-1',
        projectId: 'proj-1',
        title: 'Deep Learning in Software Engineering',
        normalizedTitle: 'deep learning in software engineering',
        doi: '10.1000/182',
        normalizedDoi: '10.1000/182',
        year: 2023,
        authors: ['Alice Smith'],
        source: 'MANUAL',
        status: 'SCREENING_TITLE_ABSTRACT',
        isDuplicate: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    it('should detect match by DOI', () => {
      const match = deduplicationService.findDuplicateInList(
        {
          title: 'Deep Learning in SE: An Overview',
          doi: 'https://doi.org/10.1000/182',
          year: 2023,
        },
        existingPapers
      );

      expect(match).not.toBeNull();
      expect(match?.matchType).toBe('DOI');
      expect(match?.duplicateOfId).toBe('paper-1');
      expect(match?.confidence).toBe(1.0);
    });

    it('should detect legacy records even when normalizedDoi is missing', () => {
      const legacyPaper = { ...existingPapers[0], normalizedDoi: undefined };
      const match = deduplicationService.findDuplicateInList(
        {
          title: 'A different title',
          doi: '10.1000/182',
          year: 2023,
        },
        [legacyPaper],
      );

      expect(match?.matchType).toBe('DOI');
      expect(match?.duplicateOfId).toBe('paper-1');
    });

    it('should detect match by exact normalized title and year', () => {
      const match = deduplicationService.findDuplicateInList(
        {
          title: 'Deep Learning in Software Engineering!',
          year: 2023,
        },
        existingPapers
      );

      expect(match).not.toBeNull();
      expect(match?.matchType).toBe('TITLE_EXACT');
      expect(match?.duplicateOfId).toBe('paper-1');
    });

    it('should return null when paper is unique', () => {
      const match = deduplicationService.findDuplicateInList(
        {
          title: 'A Completely Different Study on Agile Methodology',
          doi: '10.1000/999',
          year: 2024,
        },
        existingPapers
      );

      expect(match).toBeNull();
    });
  });

  it('builds one canonical pair for each repeated DOI', () => {
    const duplicateFixture: Paper = {
      id: 'fixture-paper',
      projectId: 'proj-1',
      title: 'The Impact of AI on Developer Productivity',
      normalizedTitle: 'the impact of ai on developer productivity',
      doi: '10.48550/arxiv.2302.06590',
      normalizedDoi: '10.48550/arxiv.2302.06590',
      year: 2023,
      authors: ['A Researcher'],
      source: 'CROSSREF',
      status: 'IMPORTED',
      isDuplicate: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const papers = Array.from({ length: 4 }, (_, index) => ({
      ...duplicateFixture,
      id: `paper-${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      status: 'IMPORTED' as const,
    }));

    const pairs = deduplicationService.detectDuplicatePairs(papers);

    expect(pairs).toHaveLength(3);
    expect(pairs.every((pair) => pair.originalPaper.id === 'paper-1')).toBe(true);
    expect(pairs.every((pair) => pair.match.matchType === 'DOI')).toBe(true);
  });
});

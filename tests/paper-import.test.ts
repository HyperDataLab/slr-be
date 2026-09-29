import { describe, expect, it } from 'vitest';
import { mapCrossrefWorkToDto, mapCrossrefWorkToPaper, mapOpenAlexWorkToCrossrefWork, normalizeDoiInput } from '../src/modules/paper-import/paper-import.service.js';

describe('paper import Crossref adapter', () => {
  it('normalizes DOI URLs and prefixes', () => {
    expect(normalizeDoiInput('https://doi.org/10.48550/arXiv.2302.06590')).toBe('10.48550/arxiv.2302.06590');
    expect(normalizeDoiInput('doi:10.1145/3715108')).toBe('10.1145/3715108');
  });

  it('maps Crossref metadata into the canonical paper shape', () => {
    const paper = mapCrossrefWorkToPaper({
      DOI: '10.48550/arXiv.2302.06590',
      title: ['The Impact of AI on Developer Productivity'],
      abstract: '<jats:p>Developer productivity evidence.</jats:p>',
      author: [{ given: 'A', family: 'Researcher' }],
      'container-title': ['arXiv'],
      published: { 'date-parts': [[2023, 2, 1]] },
    }, 'crossref-source');

    expect(paper).toMatchObject({
      title: 'The Impact of AI on Developer Productivity',
      abstract: 'Developer productivity evidence.',
      doi: '10.48550/arxiv.2302.06590',
      year: 2023,
      journal: 'arXiv',
      source: 'CROSSREF',
      sourceId: 'crossref-source',
    });
    expect(paper.authors).toEqual([{ name: 'A Researcher', affiliation: undefined }]);
  });

  it('marks a Crossref work as imported in the frontend-compatible DTO', () => {
    const dto = mapCrossrefWorkToDto({ DOI: '10.1145/3715108', title: ['Correctness'] }, true);
    expect(dto).toMatchObject({ DOI: '10.1145/3715108', title: ['Correctness'], isImported: true });
  });

  it('converts OpenAlex DOI metadata into the common Crossref-shaped model', () => {
    const work = mapOpenAlexWorkToCrossrefWork({
      display_name: 'OpenAlex fallback paper',
      doi: 'https://doi.org/10.48550/arXiv.2302.06590',
      publication_year: 2023,
      publication_date: '2023-02-13',
      authorships: [{ author: { display_name: 'A Researcher' } }],
      abstract_inverted_index: { Generative: [0], AI: [1], helps: [2], developers: [3] },
    }, '10.48550/arXiv.2302.06590');

    expect(work).toMatchObject({
      DOI: '10.48550/arxiv.2302.06590',
      title: ['OpenAlex fallback paper'],
      abstract: 'Generative AI helps developers',
      published: { 'date-parts': [[2023, 2, 13]] },
    });
  });
});

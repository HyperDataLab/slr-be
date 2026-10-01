import { describe, expect, it } from 'vitest';
import { listPapersQuerySchema } from '../src/modules/papers/papers.schemas.js';
import {
  hasSelectedPoolFilter,
  isPaperPoolVisible,
} from '../src/modules/papers/papers.service.js';

describe('paper pool query compatibility', () => {
  it('preserves false query flags instead of coercing the string to true', () => {
    const parsed = listPapersQuerySchema.parse({
      query: {
        onlyUnused: 'false',
        recentlyImported: 'false',
      },
    });

    expect(parsed.query.onlyUnused).toBe(false);
    expect(parsed.query.recentlyImported).toBe(false);
  });

  it('treats the frontend all sentinel as no filter', () => {
    expect(hasSelectedPoolFilter('all')).toBe(false);
    expect(hasSelectedPoolFilter('ALL')).toBe(false);
    expect(hasSelectedPoolFilter('source-1')).toBe(true);
  });

  it('hides papers resolved as duplicates from the repository pool', () => {
    expect(isPaperPoolVisible({ status: 'SCREENING_TITLE_ABSTRACT', isDuplicate: false })).toBe(true);
    expect(isPaperPoolVisible({ status: 'DUPLICATE', isDuplicate: false })).toBe(false);
    expect(isPaperPoolVisible({ status: 'IMPORTED', isDuplicate: true })).toBe(false);
  });
});

import { describe, it, expect } from 'vitest';
import { PrismaCalculator } from '../src/modules/prisma/prisma.calculator.js';

describe('PrismaCalculator', () => {
  it('should compute PRISMA 2020 flowchart statistics correctly with real numbers', () => {
    const rawCounts = {
      totalImported: 1250,
      duplicates: 150,
      passedTitleAbstract: 300,
      excludedTitleAbstract: 800,
      reportsSought: 300,
      reportsNotRetrieved: 10,
      reportsAssessed: 290,
      excludedFullText: 210,
      studiesIncluded: 80,
    };

    const stats = PrismaCalculator.compute(rawCounts);

    expect(stats.recordsIdentified).toBe(1250);
    expect(stats.duplicatesRemoved).toBe(150);
    expect(stats.recordsScreenedTitleAbstract).toBe(1100);
    expect(stats.recordsExcludedTitleAbstract).toBe(800);
    expect(stats.reportsSoughtForRetrieval).toBe(300);
    expect(stats.reportsNotRetrieved).toBe(10);
    expect(stats.reportsAssessedForEligibility).toBe(290);
    expect(stats.reportsExcludedFullText).toBe(210);
    expect(stats.studiesIncluded).toBe(80);
  });
});

import { db } from '../../config/firebase.js';
import { Paper } from '../papers/papers.types.js';

export interface DeduplicationMatch {
  paperId: string;
  matchedWithPaperId: string;
  matchType: 'DOI' | 'TITLE_EXACT' | 'TITLE_YEAR';
  confidence: number;
}

export class DeduplicationService {
  /**
   * Normalizes a DOI string (e.g., "https://doi.org/10.1016/j.jss.2020.110584" -> "10.1016/j.jss.2020.110584")
   */
  normalizeDoi(doi?: string): string | undefined {
    if (!doi) return undefined;
    return doi
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
      .replace(/^doi:/, '');
  }

  /**
   * Normalizes a paper title for deduplication comparison:
   * lowercased, punctuation stripped, whitespace collapsed.
   */
  normalizeTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[\W_]+/g, ' ')
      .trim();
  }

  /**
   * Checks a candidate paper against existing project papers for duplicates.
   */
  findDuplicateInList(
    candidate: { title: string; doi?: string; year?: number },
    existingPapers: Paper[]
  ): { duplicateOfId: string; matchType: 'DOI' | 'TITLE_EXACT' | 'TITLE_YEAR'; confidence: number } | null {
    const candidateNormDoi = this.normalizeDoi(candidate.doi);
    const candidateNormTitle = this.normalizeTitle(candidate.title);

    for (const paper of existingPapers) {
      // 1. Exact DOI match
      if (candidateNormDoi && paper.normalizedDoi && candidateNormDoi === paper.normalizedDoi) {
        return {
          duplicateOfId: paper.id,
          matchType: 'DOI',
          confidence: 1.0,
        };
      }

      // 2. Exact normalized title match
      if (candidateNormTitle && paper.normalizedTitle && candidateNormTitle === paper.normalizedTitle) {
        // If year matches or either has no year, very high confidence
        if (!candidate.year || !paper.year || candidate.year === paper.year) {
          return {
            duplicateOfId: paper.id,
            matchType: 'TITLE_EXACT',
            confidence: 0.95,
          };
        }
      }
    }

    return null;
  }

  /**
   * Runs batch deduplication on all papers currently marked as IMPORTED in a project.
   */
  async runProjectDeduplication(projectId: string): Promise<{ duplicatesFound: number; totalScreenable: number }> {
    const papersRef = db.collection('projects').doc(projectId).collection('papers');
    const snapshot = await papersRef.get();

    const papers = snapshot.docs.map((doc) => doc.data() as Paper);

    const nonDuplicates = papers.filter((p) => !p.isDuplicate && p.status !== 'IMPORTED');
    const importedPapers = papers.filter((p) => p.status === 'IMPORTED');

    let duplicatesCount = 0;
    const batch = db.batch();

    const currentUniquePool = [...nonDuplicates];

    for (const candidate of importedPapers) {
      const match = this.findDuplicateInList(candidate, currentUniquePool);

      const candidateRef = papersRef.doc(candidate.id);

      if (match) {
        batch.update(candidateRef, {
          status: 'DUPLICATE',
          isDuplicate: true,
          duplicateOfPaperId: match.duplicateOfId,
          updatedAt: new Date().toISOString(),
        });
        duplicatesCount++;
      } else {
        // Not a duplicate, advances to TITLE_ABSTRACT screening
        batch.update(candidateRef, {
          status: 'SCREENING_TITLE_ABSTRACT',
          isDuplicate: false,
          updatedAt: new Date().toISOString(),
        });
        currentUniquePool.push(candidate);
      }
    }

    await batch.commit();

    return {
      duplicatesFound: duplicatesCount,
      totalScreenable: currentUniquePool.length,
    };
  }
}

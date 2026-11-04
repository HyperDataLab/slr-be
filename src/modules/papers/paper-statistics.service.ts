import { db } from '../../config/firebase.js';
import { hydratePapers } from './paper-assets.js';
import { isPaperPoolVisible } from './papers.service.js';
import type { Paper } from './papers.types.js';
import type {
  CountItemDto,
  DataQualityDto,
  PaperOverviewDto,
  PaperStatisticsFilter,
  StatusCountItemDto,
  YearCountDto,
} from './paper-statistics.types.js';

import { papersForProject } from './paper-collection.js';
import { cacheService } from '../../shared/cache/cache.service.js';
type PaperStatisticsRecord = {
  year?: number | null;
  doi?: boolean | string | null;
  abstract?: boolean | string | null;
  authors?: unknown[];
  pdfUrl?: boolean | string | null;
  pdf?: { storagePath?: boolean | string | null };
  pdfFileName?: boolean | string | null;
  fullText?: boolean | string | null;
  source?: string;
  journal?: string;
  conference?: string;
  bookTitle?: string;
  venue?: string;
  containerTitle?: string;
  proceedings?: string;
  publisher?: string;
  language?: string;
  publicationType?: string;
  documentType?: string;
  sourceType?: string;
  keywords?: string[] | string;
};

const hasText = (value: unknown): boolean =>
  typeof value === 'string' ? value.trim().length > 0 : Boolean(value);

const limitValue = (value: number, fallback: number): number =>
  Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;

export class PaperStatisticsService {
  private readonly datasetLoads = new Map<string, Promise<PaperStatisticsRecord[]>>();

  private async getFilteredPapers(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<PaperStatisticsRecord[]> {
    const cleanProjectId = projectId.replace(/^(?:rp_|sp_)/, '');
    const cacheKey = `paper-stats:v2:dataset:${cleanProjectId}`;
    let papers = await cacheService.get<PaperStatisticsRecord[]>(cacheKey);
    if (!papers) {
      let load = this.datasetLoads.get(cacheKey);
      if (!load) {
        load = (async () => {
          const snapshot = await papersForProject(db.collection('projects').doc(cleanProjectId)).get();
          const hydrated = await hydratePapers(snapshot.docs
            .map((doc) => ({ id: doc.id, ...doc.data() }) as Paper));
          // Keep only fields used by these aggregates; never put paper titles, author names, or abstracts in Redis.
          const visible = hydrated.filter(isPaperPoolVisible).map((paper): PaperStatisticsRecord => {
            const raw = paper as unknown as Record<string, unknown>;
            const pdf = raw.pdf && typeof raw.pdf === 'object' ? raw.pdf as Record<string, unknown> : {};
            const textField = (field: string) => typeof raw[field] === 'string' ? raw[field] as string : undefined;
            const rawKeywords = raw.keywords;
            return {
              year: paper.year,
              doi: hasText(paper.doi),
              abstract: hasText(paper.abstract),
              authors: Array.isArray(paper.authors) && paper.authors.length ? [true] : [],
              pdfUrl: hasText(paper.pdfUrl),
              pdf: hasText(pdf.storagePath) ? { storagePath: true } : undefined,
              pdfFileName: hasText(raw.pdfFileName),
              fullText: hasText(raw.fullText),
              source: paper.source,
              sourceType: textField('sourceType'),
              publicationType: textField('publicationType'),
              documentType: textField('documentType'),
              conference: textField('conference'),
              bookTitle: textField('bookTitle'),
              venue: textField('venue'),
              containerTitle: textField('containerTitle'),
              proceedings: textField('proceedings'),
              publisher: textField('publisher'),
              language: textField('language'),
              journal: paper.journal,
              keywords: Array.isArray(rawKeywords)
                ? rawKeywords.filter((keyword): keyword is string => typeof keyword === 'string')
                : typeof rawKeywords === 'string' ? rawKeywords : undefined,
            };
          });
          await cacheService.set(cacheKey, visible, 15_000);
          return visible;
        })();
        this.datasetLoads.set(cacheKey, load);
      }
      try {
        papers = await load;
      } finally {
        if (this.datasetLoads.get(cacheKey) === load) this.datasetLoads.delete(cacheKey);
      }
    }

    if (filter.yearFrom !== undefined && Number.isFinite(Number(filter.yearFrom))) {
      const yearFrom = Number(filter.yearFrom);
      papers = papers.filter((paper) => paper.year != null && Number(paper.year) >= yearFrom);
    }

    if (filter.yearTo !== undefined && Number.isFinite(Number(filter.yearTo))) {
      const yearTo = Number(filter.yearTo);
      papers = papers.filter((paper) => paper.year != null && Number(paper.year) <= yearTo);
    }

    const sourceFilter = filter.source?.trim().toLowerCase();
    if (sourceFilter && sourceFilter !== 'all') {
      papers = papers.filter((paper) => {
        const source = String(paper.source ?? '').toLowerCase();
        const sourceType = String(paper.sourceType ?? '').toLowerCase();
        return source.includes(sourceFilter) || sourceType.includes(sourceFilter);
      });
    }

    return papers;
  }

  async getOverview(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<PaperOverviewDto> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const totalPapers = papers.length;
    const totalPapersWithFulltext = papers.filter((paper) =>
      hasText(paper.pdfUrl) || hasText(paper.pdf?.storagePath) || hasText(paper.pdfFileName) || hasText(paper.fullText),
    ).length;

    return {
      totalPapers,
      totalPapersWithFulltext,
      fulltextAvailablePercentage:
        totalPapers > 0 ? Number(((totalPapersWithFulltext / totalPapers) * 100).toFixed(1)) : 0,
      totalMissingDoi: papers.filter((paper) => !hasText(paper.doi)).length,
      totalMissingAbstract: papers.filter((paper) => !hasText(paper.abstract)).length,
    };
  }

  async getByYear(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<YearCountDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const yearMap = new Map<number, number>();

    papers.forEach((paper) => {
      const year = Number(paper.year);
      if (Number.isInteger(year) && year > 0) {
        yearMap.set(year, (yearMap.get(year) ?? 0) + 1);
      }
    });

    return Array.from(yearMap, ([year, count]) => ({ year, count })).sort(
      (a, b) => a.year - b.year,
    );
  }

  async getPublicationTypes(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const typeMap = new Map<string, number>();

    papers.forEach((paper) => {
      const type = String(
        paper.publicationType ||
          paper.documentType ||
          (paper.conference || paper.proceedings
            ? 'Conference Paper'
            : paper.journal
              ? 'Journal Article'
              : 'Article'),
      ).trim();
      typeMap.set(type, (typeMap.get(type) ?? 0) + 1);
    });

    return Array.from(typeMap, ([label, count]) => ({ label, count })).sort(
      (a, b) => b.count - a.count,
    );
  }

  async getTopJournals(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const journalMap = new Map<string, number>();

    papers.forEach((paper) => {
      const journal = String(paper.journal || '').trim();
      if (journal) journalMap.set(journal, (journalMap.get(journal) ?? 0) + 1);
    });

    return Array.from(journalMap, ([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limitValue(top, 10));
  }

  async getTopConferences(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const conferenceMap = new Map<string, number>();

    papers.forEach((paper) => {
      const conference = String(paper.conference || paper.bookTitle || paper.proceedings || paper.venue || '').trim();
      if (conference && !hasText(paper.journal)) {
        conferenceMap.set(conference, (conferenceMap.get(conference) ?? 0) + 1);
      }
    });

    return Array.from(conferenceMap, ([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limitValue(top, 10));
  }

  async getTopPublishers(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const publisherMap = new Map<string, number>();

    papers.forEach((paper) => {
      const publisher = String(paper.publisher || '').trim();
      if (publisher) publisherMap.set(publisher, (publisherMap.get(publisher) ?? 0) + 1);
    });

    return Array.from(publisherMap, ([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limitValue(top, 10));
  }

  async getLanguages(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const languageMap = new Map<string, number>();

    papers.forEach((paper) => {
      const language = String(paper.language || 'English').trim() || 'English';
      languageMap.set(language, (languageMap.get(language) ?? 0) + 1);
    });

    return Array.from(languageMap, ([label, count]) => ({ label, count })).sort(
      (a, b) => b.count - a.count,
    );
  }

  async getFulltextStatus(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<StatusCountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const retrieved = papers.filter(
      (paper) =>
        hasText(paper.pdfUrl) ||
        hasText(paper.pdf?.storagePath) ||
        hasText(paper.pdfFileName) ||
        hasText(paper.fullText),
    ).length;

    return [
      { status: 1, label: 'Retrieved', count: retrieved },
      { status: 2, label: 'NotRetrieved', count: papers.length - retrieved },
    ];
  }

  async getTopKeywords(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 20,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const keywordMap = new Map<string, number>();

    papers.forEach((paper) => {
      const rawKeywords = paper.keywords;
      const keywords = Array.isArray(rawKeywords)
        ? rawKeywords
        : typeof rawKeywords === 'string'
          ? rawKeywords.split(/[,;]+/)
          : [];

      keywords
        .map((keyword) => String(keyword).trim().toLowerCase())
        .filter((keyword) => keyword.length > 1)
        .forEach((keyword) => {
          keywordMap.set(keyword, (keywordMap.get(keyword) ?? 0) + 1);
        });
    });

    return Array.from(keywordMap, ([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limitValue(top, 20));
  }

  async getDataQuality(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<DataQualityDto> {
    const papers = await this.getFilteredPapers(projectId, filter);
    return {
      missingDoiCount: papers.filter((paper) => !hasText(paper.doi)).length,
      missingAbstractCount: papers.filter((paper) => !hasText(paper.abstract)).length,
      missingAuthorsCount: papers.filter(
        (paper) => !Array.isArray(paper.authors) || paper.authors.length === 0,
      ).length,
      missingYearCount: papers.filter(
        (paper) => !Number.isInteger(Number(paper.year)) || Number(paper.year) <= 0,
      ).length,
    };
  }
}

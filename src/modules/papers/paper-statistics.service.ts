import { db } from '../../config/firebase.js';
import { isPaperPoolVisible } from './papers.service.js';
import { Paper } from './papers.types.js';
import {
  CountItemDto,
  DataQualityDto,
  PaperOverviewDto,
  PaperStatisticsFilter,
  StatusCountItemDto,
  YearCountDto,
} from './paper-statistics.types.js';

export class PaperStatisticsService {
  private async getFilteredPapers(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<Paper[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .get();

    let papers = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as Paper));

    // Filter by visibility in paper pool
    papers = papers.filter((p) => isPaperPoolVisible(p));

    if (filter.yearFrom !== undefined && filter.yearFrom !== null && !isNaN(Number(filter.yearFrom))) {
      const from = Number(filter.yearFrom);
      papers = papers.filter((p) => p.year !== undefined && p.year !== null && Number(p.year) >= from);
    }

    if (filter.yearTo !== undefined && filter.yearTo !== null && !isNaN(Number(filter.yearTo))) {
      const to = Number(filter.yearTo);
      papers = papers.filter((p) => p.year !== undefined && p.year !== null && Number(p.year) <= to);
    }

    if (filter.source && filter.source.trim()) {
      const src = filter.source.trim().toLowerCase();
      papers = papers.filter((p) => {
        const paperSrc = (p.source || '').toLowerCase();
        const paperSrcType = ((p as any).sourceType || '').toLowerCase();
        return paperSrc.includes(src) || paperSrcType.includes(src);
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

    const totalPapersWithFulltext = papers.filter(
      (p) => !!(p.pdfUrl || p.pdf?.storagePath || p.pdfFileName),
    ).length;

    const fulltextAvailablePercentage =
      totalPapers > 0 ? Number(((totalPapersWithFulltext / totalPapers) * 100).toFixed(1)) : 0;

    const totalMissingDoi = papers.filter((p) => !p.doi || !String(p.doi).trim()).length;
    const totalMissingAbstract = papers.filter(
      (p) => !p.abstract || !String(p.abstract).trim(),
    ).length;

    return {
      totalPapers,
      totalPapersWithFulltext,
      fulltextAvailablePercentage,
      totalMissingDoi,
      totalMissingAbstract,
    };
  }

  async getByYear(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<YearCountDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const yearMap = new Map<number, number>();

    papers.forEach((p) => {
      if (p.year && !isNaN(Number(p.year))) {
        const y = Number(p.year);
        yearMap.set(y, (yearMap.get(y) || 0) + 1);
      }
    });

    const result: YearCountDto[] = Array.from(yearMap.entries())
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => a.year - b.year);

    return result;
  }

  async getPublicationTypes(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const typeMap = new Map<string, number>();

    papers.forEach((p) => {
      const rawType =
        (p as any).publicationType ||
        ((p as any).conference ? 'Conference Paper' : p.journal ? 'Journal Article' : 'Journal Article');
      const label = String(rawType).trim() || 'Journal Article';
      typeMap.set(label, (typeMap.get(label) || 0) + 1);
    });

    return Array.from(typeMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }

  async getTopJournals(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const journalMap = new Map<string, number>();

    papers.forEach((p) => {
      const j = (p.journal || '').trim();
      if (j) {
        journalMap.set(j, (journalMap.get(j) || 0) + 1);
      }
    });

    return Array.from(journalMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getTopConferences(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const confMap = new Map<string, number>();

    papers.forEach((p) => {
      const c = ((p as any).conference || (p as any).bookTitle || (p as any).venue || '').trim();
      if (c) {
        confMap.set(c, (confMap.get(c) || 0) + 1);
      }
    });

    return Array.from(confMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getTopPublishers(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 10,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const pubMap = new Map<string, number>();

    papers.forEach((p) => {
      const pub = ((p as any).publisher || '').trim();
      if (pub) {
        pubMap.set(pub, (pubMap.get(pub) || 0) + 1);
      }
    });

    return Array.from(pubMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getLanguages(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const langMap = new Map<string, number>();

    papers.forEach((p) => {
      const lang = ((p as any).language || 'English').trim();
      langMap.set(lang, (langMap.get(lang) || 0) + 1);
    });

    return Array.from(langMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }

  async getFulltextStatus(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<StatusCountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);

    const retrieved = papers.filter(
      (p) => !!(p.pdfUrl || p.pdf?.storagePath || p.pdfFileName),
    ).length;
    const notRetrieved = papers.length - retrieved;

    return [
      { status: 1, label: 'Retrieved', count: retrieved },
      { status: 2, label: 'NotRetrieved', count: notRetrieved },
    ];
  }

  async getTopKeywords(
    projectId: string,
    filter: PaperStatisticsFilter = {},
    top = 20,
  ): Promise<CountItemDto[]> {
    const papers = await this.getFilteredPapers(projectId, filter);
    const kwMap = new Map<string, number>();

    papers.forEach((p) => {
      const rawKws = (p as any).keywords;
      let kwList: string[] = [];

      if (Array.isArray(rawKws)) {
        kwList = rawKws.map((k) => String(k).trim().toLowerCase());
      } else if (typeof rawKws === 'string') {
        kwList = rawKws
          .split(/[,;]+/)
          .map((k) => k.trim().toLowerCase());
      }

      kwList
        .filter((k) => k.length > 1)
        .forEach((k) => {
          kwMap.set(k, (kwMap.get(k) || 0) + 1);
        });
    });

    return Array.from(kwMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getDataQuality(
    projectId: string,
    filter: PaperStatisticsFilter = {},
  ): Promise<DataQualityDto> {
    const papers = await this.getFilteredPapers(projectId, filter);

    const missingDoiCount = papers.filter((p) => !p.doi || !String(p.doi).trim()).length;
    const missingAbstractCount = papers.filter(
      (p) => !p.abstract || !String(p.abstract).trim(),
    ).length;
    const missingAuthorsCount = papers.filter((p) => !p.authors || !p.authors.length).length;
    const missingYearCount = papers.filter((p) => !p.year || isNaN(Number(p.year))).length;

    return {
      missingDoiCount,
      missingAbstractCount,
      missingAuthorsCount,
      missingYearCount,
    };
  }
}

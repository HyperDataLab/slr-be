import { db } from '../../config/firebase.js';

export interface PaperStatisticsFilter {
  yearFrom?: number;
  yearTo?: number;
  source?: string;
}

export class PaperStatisticsService {
  private async getFilteredPapers(projectId: string, filter?: PaperStatisticsFilter) {
    const cleanProjectId = projectId.replace(/^(rp_|sp_)/, '');
    const snapshot = await db
      .collection('projects')
      .doc(cleanProjectId)
      .collection('papers')
      .get();

    let papers = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...(doc.data() as any),
    }));

    if (filter?.source && String(filter.source).trim() && String(filter.source).toLowerCase() !== 'all') {
      const src = String(filter.source).trim().toLowerCase();
      papers = papers.filter((p) => String(p.source || '').toLowerCase() === src);
    }

    if (filter?.yearFrom) {
      const from = Number(filter.yearFrom);
      if (!isNaN(from)) {
        papers = papers.filter((p) => p.year && Number(p.year) >= from);
      }
    }

    if (filter?.yearTo) {
      const to = Number(filter.yearTo);
      if (!isNaN(to)) {
        papers = papers.filter((p) => p.year && Number(p.year) <= to);
      }
    }

    return papers;
  }

  async getOverview(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const totalPapers = papers.length;
    const totalPapersWithFulltext = papers.filter(
      (p) => Boolean(p.pdfUrl || p.pdf?.storagePath || p.fullText),
    ).length;
    const fulltextAvailablePercentage =
      totalPapers > 0 ? Math.round((totalPapersWithFulltext / totalPapers) * 100) : 0;
    const totalMissingDoi = papers.filter((p) => !p.doi || !String(p.doi).trim()).length;
    const totalMissingAbstract = papers.filter((p) => !p.abstract || !String(p.abstract).trim()).length;

    return {
      totalPapers,
      totalPapersWithFulltext,
      fulltextAvailablePercentage,
      totalMissingDoi,
      totalMissingAbstract,
    };
  }

  async getByYear(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const yearMap = new Map<number, number>();

    papers.forEach((p) => {
      const yr = Number(p.year);
      if (yr && yr > 0) {
        yearMap.set(yr, (yearMap.get(yr) || 0) + 1);
      }
    });

    return Array.from(yearMap.entries())
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => a.year - b.year);
  }

  async getPublicationTypes(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const typeMap = new Map<string, number>();

    papers.forEach((p) => {
      let type = p.publicationType || p.type || p.documentType;
      if (!type) {
        if (p.journal) type = 'Journal Article';
        else if (p.conference || p.proceedings) type = 'Conference Paper';
        else type = 'Article';
      }
      typeMap.set(type, (typeMap.get(type) || 0) + 1);
    });

    return Array.from(typeMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }

  async getTopJournals(projectId: string, filter?: PaperStatisticsFilter, top = 10) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const journalMap = new Map<string, number>();

    papers.forEach((p) => {
      const j = String(p.journal || p.venue || p.containerTitle || '').trim();
      if (j) {
        journalMap.set(j, (journalMap.get(j) || 0) + 1);
      }
    });

    return Array.from(journalMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getTopConferences(projectId: string, filter?: PaperStatisticsFilter, top = 10) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const confMap = new Map<string, number>();

    papers.forEach((p) => {
      const c = String(p.conference || p.proceedings || p.venue || '').trim();
      if (c && !p.journal) {
        confMap.set(c, (confMap.get(c) || 0) + 1);
      }
    });

    return Array.from(confMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getTopPublishers(projectId: string, filter?: PaperStatisticsFilter, top = 10) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const publisherMap = new Map<string, number>();

    papers.forEach((p) => {
      const pub = String(p.publisher || '').trim();
      if (pub) {
        publisherMap.set(pub, (publisherMap.get(pub) || 0) + 1);
      }
    });

    return Array.from(publisherMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getLanguages(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const langMap = new Map<string, number>();

    papers.forEach((p) => {
      const lang = String(p.language || 'English').trim();
      langMap.set(lang, (langMap.get(lang) || 0) + 1);
    });

    return Array.from(langMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count);
  }

  async getFulltextStatus(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const withFulltext = papers.filter(
      (p) => Boolean(p.pdfUrl || p.pdf?.storagePath || p.fullText),
    ).length;
    const withoutFulltext = papers.length - withFulltext;

    return [
      { status: 1, label: 'Fulltext Available', count: withFulltext },
      { status: 0, label: 'Missing Fulltext', count: withoutFulltext },
    ];
  }

  async getTopKeywords(projectId: string, filter?: PaperStatisticsFilter, top = 20) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const keywordMap = new Map<string, number>();

    papers.forEach((p) => {
      const kws = Array.isArray(p.keywords) ? p.keywords : [];
      let foundKw = false;
      kws.forEach((k: any) => {
        const kw = String(k?.name || k || '').trim();
        if (kw) {
          foundKw = true;
          keywordMap.set(kw, (keywordMap.get(kw) || 0) + 1);
        }
      });

      if (!foundKw && p.title) {
        const words = String(p.title)
          .toLowerCase()
          .split(/\W+/)
          .filter(
            (w) =>
              w.length > 4 &&
              !['about', 'after', 'their', 'which', 'using', 'study', 'based', 'studies'].includes(
                w,
              ),
          );
        words.forEach((w) => keywordMap.set(w, (keywordMap.get(w) || 0) + 1));
      }
    });

    return Array.from(keywordMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, top);
  }

  async getDataQuality(projectId: string, filter?: PaperStatisticsFilter) {
    const papers = await this.getFilteredPapers(projectId, filter);
    const missingDoiCount = papers.filter((p) => !p.doi || !String(p.doi).trim()).length;
    const missingAbstractCount = papers.filter((p) => !p.abstract || !String(p.abstract).trim()).length;
    const missingAuthorsCount = papers.filter(
      (p) => !p.authors || !Array.isArray(p.authors) || p.authors.length === 0,
    ).length;
    const missingYearCount = papers.filter((p) => !p.year || Number(p.year) <= 0).length;

    return {
      missingDoiCount,
      missingAbstractCount,
      missingAuthorsCount,
      missingYearCount,
    };
  }
}

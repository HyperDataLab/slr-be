import { db } from '../../config/firebase.js';
import { PrismaStatistics, PrismaReport, PrismaFormattedReport } from './prisma.types.js';
import { generatePrismaDocxReport } from './prisma-report.generator.js';

export class PrismaService {
  formatReport(report: PrismaReport): PrismaFormattedReport {
    return {
      id: report.id,
      reviewProcessId: report.projectId,
      projectId: report.projectId,
      version: String(report.version),
      generatedAt: report.generatedAt,
      createdAt: report.generatedAt,
      modifiedAt: report.generatedAt,
      generatedBy: report.generatedBy,
      notes: report.notes ?? null,
      statistics: report.statistics,
      nodes: [
        {
          stage: 'RecordsIdentified',
          total: report.statistics.recordsIdentified,
          sideBox: {
            stage: 'DuplicateRecordsRemoved',
            total: report.statistics.duplicatesRemoved,
          },
        },
        {
          stage: 'RecordsScreened',
          total: report.statistics.recordsScreenedTitleAbstract,
          sideBox: {
            stage: 'RecordsExcluded',
            total: report.statistics.recordsExcludedTitleAbstract,
          },
        },
        {
          stage: 'ReportsSoughtForRetrieval',
          total: report.statistics.reportsSoughtForRetrieval,
          sideBox: {
            stage: 'ReportsNotRetrieved',
            total: report.statistics.reportsNotRetrieved,
          },
        },
        {
          stage: 'ReportsAssessed',
          total: report.statistics.reportsAssessedForEligibility,
          sideBox: {
            stage: 'ReportsExcluded',
            total: report.statistics.reportsExcludedFullText,
          },
        },
      ],
      included: {
        stage: 'StudiesIncludedInReview',
        total: report.statistics.studiesIncluded,
      },
    };
  }

  async calculateLiveStatistics(projectId: string): Promise<PrismaStatistics> {
    const papersRef = db.collection('projects').doc(projectId).collection('papers');

    // Records identified (all papers)
    const identifiedSnap = await papersRef.count().get();
    const recordsIdentified = identifiedSnap.data().count;

    // Duplicates removed
    const duplicatesSnap = await papersRef.where('isDuplicate', '==', true).count().get();
    const duplicatesRemoved = duplicatesSnap.data().count;

    const [
      titleAbstractSnap,
      fullTextSnap,
      includedSnap,
      excludedSnap,
    ] = await Promise.all([
      papersRef.where('status', '==', 'SCREENING_TITLE_ABSTRACT').count().get(),
      papersRef.where('status', '==', 'SCREENING_FULL_TEXT').count().get(),
      papersRef.where('status', '==', 'INCLUDED').count().get(),
      papersRef.where('status', '==', 'EXCLUDED').count().get(),
    ]);

    const recordsScreenedTitleAbstract = recordsIdentified - duplicatesRemoved;
    const passedTitleAbstract = fullTextSnap.data().count + includedSnap.data().count;
    const reportsAssessedForEligibility = passedTitleAbstract;
    const studiesIncluded = includedSnap.data().count;

    return {
      recordsIdentified,
      duplicatesRemoved,
      recordsScreenedTitleAbstract,
      recordsExcludedTitleAbstract: Math.max(0, recordsScreenedTitleAbstract - passedTitleAbstract),
      reportsSoughtForRetrieval: passedTitleAbstract,
      reportsNotRetrieved: 0,
      reportsAssessedForEligibility,
      reportsExcludedFullText: Math.max(0, reportsAssessedForEligibility - studiesIncluded),
      studiesIncluded,
    };
  }

  async generateReport(
    projectId: string,
    userId: string,
    options?: { version?: string; notes?: string; generatedBy?: string }
  ): Promise<PrismaFormattedReport> {
    const statistics = await this.calculateLiveStatistics(projectId);
    const reportsRef = db.collection('projects').doc(projectId).collection('prismaReports');

    let version: string | number = options?.version ?? '';
    if (!version) {
      const countSnap = await reportsRef.count().get();
      version = (countSnap.data().count + 1).toFixed(1);
    }

    const reportDoc = reportsRef.doc();
    const now = new Date().toISOString();

    const report: PrismaReport = {
      id: reportDoc.id,
      projectId,
      version,
      generatedBy: options?.generatedBy || userId,
      generatedAt: now,
      notes: options?.notes || null,
      statistics,
    };

    await reportDoc.set(report);
    return this.formatReport(report);
  }

  async listReports(projectId: string): Promise<Array<PrismaReport & { totalRecords: number }>> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('prismaReports')
      .orderBy('generatedAt', 'desc')
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data() as PrismaReport;
      return {
        ...data,
        totalRecords: data.statistics?.recordsIdentified || 0,
      };
    });
  }

  async getLatestReport(projectId: string): Promise<PrismaFormattedReport | null> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('prismaReports')
      .orderBy('generatedAt', 'desc')
      .limit(1)
      .get();

    if (!snapshot.empty) {
      const data = snapshot.docs[0].data() as PrismaReport;
      return this.formatReport(data);
    }

    // If no snapshot report exists yet, return a live draft report
    const liveStats = await this.calculateLiveStatistics(projectId);
    const draftReport: PrismaReport = {
      id: `draft_${projectId}`,
      projectId,
      version: '1.0',
      generatedBy: 'System (Live)',
      generatedAt: new Date().toISOString(),
      notes: 'Live calculation draft (no snapshot saved yet)',
      statistics: liveStats,
    };
    return this.formatReport(draftReport);
  }

  async getReportById(projectId: string, reportId: string): Promise<PrismaFormattedReport | null> {
    const doc = await db
      .collection('projects')
      .doc(projectId)
      .collection('prismaReports')
      .doc(reportId)
      .get();

    if (!doc.exists) {
      return null;
    }

    return this.formatReport(doc.data() as PrismaReport);
  }

  async generateDocxReport(projectId: string, reportId?: string): Promise<Buffer> {
    let report: PrismaFormattedReport | null = null;
    if (reportId && reportId !== 'latest') {
      report = await this.getReportById(projectId, reportId);
    }
    if (!report) {
      report = await this.getLatestReport(projectId);
    }
    if (!report) {
      const stats = await this.calculateLiveStatistics(projectId);
      report = this.formatReport({
        id: `live_${projectId}`,
        projectId,
        version: '1.0',
        generatedBy: 'System',
        generatedAt: new Date().toISOString(),
        notes: null,
        statistics: stats,
      });
    }

    const projectDoc = await db.collection('projects').doc(projectId).get();
    const project = projectDoc.exists ? (projectDoc.data() as any) : undefined;

    return await generatePrismaDocxReport(report, project);
  }
}



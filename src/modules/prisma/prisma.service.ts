import { db } from '../../config/firebase.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { PrismaCalculator, type PrismaPaperFacts } from './prisma.calculator.js';
import { PrismaStatistics, PrismaReport, PrismaFormattedReport } from './prisma.types.js';
import { generatePrismaDocxReport } from './prisma-report.generator.js';

/** The only paper fields the flow numbers depend on, so counting reads little more than ids. */
// Select the PDF map as a whole instead of projecting `pdf.storagePath`. The latter is
// valid in production Firestore but has returned an incomplete projection in some emulator
// versions, making papers with a top-level pdfUrl look like they had not been retrieved.
const FLOW_FIELDS = ['status', 'isDuplicate', 'screeningStage', 'pdfUrl', 'pdf'] as const;

const sameStatistics = (previous: PrismaStatistics | undefined, current: PrismaStatistics): boolean =>
  previous !== undefined &&
  (Object.keys(current) as Array<keyof PrismaStatistics>).every((key) => previous[key] === current[key]);

const nextVersion = (latest: PrismaReport | undefined): string => {
  if (!latest) return '1.0';
  const previous = parseFloat(String(latest.version)) || 1.0;
  return (Math.round((previous + 0.1) * 10) / 10).toFixed(1);
};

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
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('papers')
      .select(...FLOW_FIELDS)
      .get();
    return PrismaCalculator.fromPapers(snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as PrismaPaperFacts));
  }

  /**
   * Saves a snapshot of the live numbers. When they are identical to the latest snapshot nothing new is
   * saved and that snapshot is returned, so a double click never creates an empty version.
   */
  async generateReport(
    projectId: string,
    userId: string,
    options?: { version?: string; notes?: string | null; generatedBy?: string | null },
  ): Promise<PrismaFormattedReport> {
    const reportsRef = db.collection('projects').doc(projectId).collection('prismaReports');
    const statistics = await this.calculateLiveStatistics(projectId);

    const latestSnap = await reportsRef.orderBy('generatedAt', 'desc').limit(1).get();
    const latest = latestSnap.empty ? undefined : (latestSnap.docs[0].data() as PrismaReport);
    if (latest && sameStatistics(latest.statistics, statistics)) {
      return this.formatReport(latest);
    }

    const reportDoc = reportsRef.doc();
    const report: PrismaReport = {
      id: reportDoc.id,
      projectId,
      version: options?.version || nextVersion(latest),
      generatedBy: options?.generatedBy || userId,
      generatedAt: new Date().toISOString(),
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

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => {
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

    return snapshot.empty ? null : this.formatReport(snapshot.docs[0].data() as PrismaReport);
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

  /**
   * DOCX of one snapshot, or of the latest when no `reportId` is given. With no snapshot saved yet, the
   * latest export shows the live numbers. A named snapshot that does not exist is an error.
   */
  async generateDocxReport(projectId: string, reportId?: string): Promise<Buffer> {
    let report = reportId ? await this.getReportById(projectId, reportId) : await this.getLatestReport(projectId);
    if (!report && reportId) {
      throw new NotFoundError('PRISMA report not found', 'PRISMA_REPORT_NOT_FOUND');
    }
    if (!report) {
      const generatedAt = new Date().toISOString();
      report = this.formatReport({
        id: `live_${projectId}`,
        projectId,
        version: 'live',
        generatedBy: 'System',
        generatedAt,
        notes: null,
        statistics: await this.calculateLiveStatistics(projectId),
      });
    }

    const projectDoc = await db.collection('projects').doc(projectId).get();
    return generatePrismaDocxReport(report, projectDoc.exists ? (projectDoc.data() as any) : undefined);
  }
}

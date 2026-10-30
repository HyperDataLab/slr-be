import { db } from '../../config/firebase.js';
import { FieldValue } from 'firebase-admin/firestore';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { PrismaCalculator, type PrismaPaperFacts } from './prisma.calculator.js';
import {
  PrismaStatistics,
  PrismaReport,
  PrismaFormattedReport,
  PrismaWritingExport,
  PrismaWritingPaper,
  PrismaSourceGroup,
} from './prisma.types.js';
import { generatePrismaDocxReport } from './prisma-report.generator.js';

import { papersForProject } from '../papers/paper-collection.js';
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
    const snapshot = await papersForProject(db
      .collection('projects')
      .doc(projectId))
      .select(...FLOW_FIELDS)
      .get();
    return PrismaCalculator.fromPapers(snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as PrismaPaperFacts));
  }

  /** Build a writing handoff from current project records without changing saved report snapshots. */
  async buildWritingExport(projectId: string): Promise<PrismaWritingExport> {
    const projectRef = db.collection('projects').doc(projectId);
    const [projectDoc, paperSnapshot, reasonSnapshot, sourceSnapshot, batchSnapshot] = await Promise.all([
      projectRef.get(),
      papersForProject(projectRef).get(),
      projectRef.collection('studySelectionExclusionReasons').get(),
      projectRef.collection('searchSources').get(),
      projectRef.collection('importBatches').get(),
    ]);
    if (!projectDoc.exists) throw new NotFoundError('Project not found', 'PROJECT_NOT_FOUND');

    const project = projectDoc.data() as Record<string, unknown>;
    const reasonNames = new Map(reasonSnapshot.docs.map((doc) => [doc.id, String(doc.data().name || doc.data().label || '')]));
    const sourceGroups = new Map<string, PrismaSourceGroup>();
    for (const doc of sourceSnapshot.docs) {
      const source = doc.data();
      const group = source.prismaSourceGroup ?? source.sourceGroup;
      if (group === 'DATABASES_AND_REGISTERS' || group === 'OTHER_METHODS') sourceGroups.set(doc.id, group);
    }
    const batchSourceIds = new Map(batchSnapshot.docs.map((doc) => {
      const batch = doc.data();
      return [doc.id, String(batch.searchSource || batch.searchSourceId || '')] as const;
    }));
    const batchIds = new Set(batchSnapshot.docs.map((doc) => doc.id));

    const papers: PrismaWritingPaper[] = paperSnapshot.docs.map((doc) => {
      const data = doc.data() as Record<string, any>;
      const explicitGroup = data.prismaSourceGroup ?? data.sourceGroup;
      const sourceGroup: PrismaSourceGroup = explicitGroup === 'DATABASES_AND_REGISTERS' || explicitGroup === 'OTHER_METHODS'
        ? explicitGroup
        : sourceGroups.get(batchSourceIds.get(String(data.importBatchId || '')) || '') || 'UNCLASSIFIED';
      const reasonId = typeof data.exclusionReasonId === 'string' ? data.exclusionReasonId : '';
      return {
        id: String(data.id || doc.id),
        title: String(data.title || ''),
        authors: Array.isArray(data.authors) ? data.authors : [],
        year: typeof data.year === 'number' ? data.year : null,
        journal: typeof data.journal === 'string' ? data.journal : null,
        doi: typeof data.doi === 'string' ? data.doi : null,
        source: String(data.source || 'UNKNOWN'),
        importBatchId: typeof data.importBatchId === 'string' ? data.importBatchId : null,
        sourceGroup,
        status: String(data.status || 'UNKNOWN'),
        isDuplicate: data.isDuplicate === true || data.status === 'DUPLICATE',
        screeningStage: typeof data.screeningStage === 'string' ? data.screeningStage : null,
        exclusionReason: reasonNames.get(reasonId) || (reasonId ? 'Reason label unavailable' : null),
      };
    });
    const statistics = PrismaCalculator.fromPapers(papers.map((paper) => ({
      status: paper.status as PrismaPaperFacts['status'],
      isDuplicate: paper.isDuplicate,
      screeningStage: paper.screeningStage as PrismaPaperFacts['screeningStage'],
    })));
    const fullTextExclusions = papers.filter((paper) => paper.status === 'EXCLUDED' && paper.screeningStage === 'FULL_TEXT');
    const reasonCounts = new Map<string, number>();
    for (const paper of fullTextExclusions) {
      const reason = paper.exclusionReason || 'Reason not recorded';
      reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
    }
    const identifiedByGroup = { databasesAndRegisters: 0, otherMethods: 0, unclassified: 0 };
    const addIdentified = (group: PrismaSourceGroup, count: number) => {
      const key = group === 'DATABASES_AND_REGISTERS' ? 'databasesAndRegisters'
        : group === 'OTHER_METHODS' ? 'otherMethods' : 'unclassified';
      identifiedByGroup[key] += count;
    };
    let batchDuplicates = 0;
    let skippedBeforeScreening = 0;
    for (const batchDoc of batchSnapshot.docs) {
      const batch = batchDoc.data();
      const sourceId = String(batch.searchSource || batch.searchSourceId || '');
      const group = sourceGroups.get(sourceId) || 'UNCLASSIFIED';
      addIdentified(group, Math.max(0, Number(batch.totalRecords ?? batch.count ?? 0)));
      batchDuplicates += Math.max(0, Number(batch.duplicateRecords || 0));
      skippedBeforeScreening += Math.max(0, Number(batch.skippedRecords || 0));
    }
    const unbatchedPapers = papers.filter((paper) => !paper.importBatchId || !batchIds.has(paper.importBatchId));
    for (const paper of unbatchedPapers) addIdentified(paper.sourceGroup, 1);
    const paperDuplicates = papers.filter((paper) => paper.isDuplicate).length;

    return {
      schemaVersion: 'slr-prisma-writing-v1',
      reviewType: 'NEW_REVIEW',
      generatedAt: new Date().toISOString(),
      project: {
        id: projectId,
        title: String(project.title || project.name || projectId),
        description: typeof project.description === 'string' ? project.description : null,
        domain: typeof project.domain === 'string' ? project.domain : null,
      },
      flow: {
        recordsIdentified: {
          ...identifiedByGroup,
        },
        recordsRemovedBeforeScreening: {
          duplicates: batchDuplicates + paperDuplicates,
          automation: null,
          otherReasons: skippedBeforeScreening,
        },
        recordsScreened: statistics.recordsScreenedTitleAbstract,
        recordsExcluded: statistics.recordsExcludedTitleAbstract,
        reportsSoughtForRetrieval: statistics.reportsSoughtForRetrieval,
        reportsNotRetrieved: statistics.reportsNotRetrieved,
        reportsAssessedForEligibility: statistics.reportsAssessedForEligibility,
        reportsExcluded: [...reasonCounts].map(([reason, count]) => ({ reason, count })).sort((a, b) => a.reason.localeCompare(b.reason)),
        studiesIncluded: statistics.studiesIncluded,
        reportsOfIncludedStudies: null,
      },
      includedStudies: papers.filter((paper) => paper.status === 'INCLUDED'),
      excludedReports: fullTextExclusions,
      limitations: [
        'Records without an explicit PRISMA source group are reported as unclassified and must be assigned to databases/registers or other methods before publication.',
        'The project data model does not distinguish studies from reports; reportsOfIncludedStudies is therefore left blank.',
        'Automation-tool removals are not recorded. Other pre-screening removals include skipped import records only.',
      ],
    };
  }

  async classifySearchSource(projectId: string, sourceId: string, group: Exclude<PrismaSourceGroup, 'UNCLASSIFIED'> | null): Promise<void> {
    const sourceRef = db.collection('projects').doc(projectId).collection('searchSources').doc(sourceId);
    const source = await sourceRef.get();
    if (!source.exists) throw new NotFoundError('Search source not found', 'PRISMA_SOURCE_NOT_FOUND');
    await sourceRef.update({
      prismaSourceGroup: group ?? FieldValue.delete(),
      prismaSourceGroupUpdatedAt: new Date().toISOString(),
    });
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

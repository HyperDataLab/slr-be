import { db } from '../../config/firebase.js';
import { PrismaStatistics, PrismaReport } from './prisma.types.js';

export class PrismaService {
  async calculateLiveStatistics(projectId: string): Promise<PrismaStatistics> {
    const papersRef = db.collection('projects').doc(projectId).collection('papers');

    // Records identified (all papers)
    const identifiedSnap = await papersRef.count().get();
    const recordsIdentified = identifiedSnap.data().count;

    // Duplicates removed
    const duplicatesSnap = await papersRef.where('isDuplicate', '==', true).count().get();
    const duplicatesRemoved = duplicatesSnap.data().count;

    // The remaining logic requires examining the status of the papers.
    // Instead of doing many count queries which might overlap, we can do 
    // grouped counts or just a few specific count queries.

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
    
    // For a precise calculation, we should look at screeningDecisions or status.
    // Simplifying based on statuses:
    // Any paper that reached FULL_TEXT, INCLUDED, or was EXCLUDED at TITLE_ABSTRACT.
    // Without sub-status for EXCLUDED_AT_STAGE, we might need a composite query or just use the total EXCLUDED
    // Assuming reportsSoughtForRetrieval = papers that passed TITLE_ABSTRACT
    const passedTitleAbstract = fullTextSnap.data().count + includedSnap.data().count;
    
    const reportsAssessedForEligibility = passedTitleAbstract; // assuming all are retrieved for now
    const studiesIncluded = includedSnap.data().count;

    // To be perfectly accurate based on actual decisions, we would use an aggregation pipeline,
    // but Firestore doesn't have it natively. Using count() is the next best thing.

    return {
      recordsIdentified,
      duplicatesRemoved,
      recordsScreenedTitleAbstract,
      recordsExcludedTitleAbstract: recordsScreenedTitleAbstract - passedTitleAbstract,
      reportsSoughtForRetrieval: passedTitleAbstract,
      reportsNotRetrieved: 0, // simplified
      reportsAssessedForEligibility,
      reportsExcludedFullText: reportsAssessedForEligibility - studiesIncluded,
      studiesIncluded,
    };
  }

  async generateReport(projectId: string, userId: string): Promise<PrismaReport> {
    const statistics = await this.calculateLiveStatistics(projectId);
    const reportsRef = db.collection('projects').doc(projectId).collection('prismaReports');
    
    const countSnap = await reportsRef.count().get();
    const version = countSnap.data().count + 1;

    const reportDoc = reportsRef.doc();
    const now = new Date().toISOString();

    const report: PrismaReport = {
      id: reportDoc.id,
      projectId,
      version,
      generatedBy: userId,
      generatedAt: now,
      statistics,
    };

    await reportDoc.set(report);
    return report;
  }

  async listReports(projectId: string): Promise<PrismaReport[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('prismaReports')
      .orderBy('generatedAt', 'desc')
      .get();

    return snapshot.docs.map((doc) => doc.data() as PrismaReport);
  }
}

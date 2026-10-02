import { db } from '../../config/firebase.js';
import { SynthesisTheme, SynthesisEvidence } from './synthesis.types.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';

export class SynthesisService {
  async createTheme(
    projectId: string,
    data: { title: string; description?: string; researchQuestionId?: string }
  ): Promise<SynthesisTheme> {
    const themeRef = db.collection('projects').doc(projectId).collection('synthesisThemes').doc();
    const now = new Date().toISOString();

    const theme: SynthesisTheme = {
      id: themeRef.id,
      projectId,
      title: data.title,
      description: data.description,
      researchQuestionId: data.researchQuestionId,
      evidence: [],
      createdAt: now,
      updatedAt: now,
    };

    await themeRef.set(theme);
    return theme;
  }

  async listThemes(projectId: string): Promise<SynthesisTheme[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('synthesisThemes')
      .get();

    return snapshot.docs.map((doc: QueryDocumentSnapshot) => doc.data() as SynthesisTheme);
  }

  async addEvidence(
    projectId: string,
    themeId: string,
    evidenceData: { paperId: string; excerpt: string; findingSummary: string }
  ): Promise<SynthesisTheme> {
    const themeRef = db
      .collection('projects')
      .doc(projectId)
      .collection('synthesisThemes')
      .doc(themeId);

    const doc = await themeRef.get();
    if (!doc.exists) {
      throw new NotFoundError('Theme not found');
    }

    const theme = doc.data() as SynthesisTheme;
    const evidenceId = themeRef.collection('evidence').doc().id;
    const newEvidence: SynthesisEvidence = {
      id: evidenceId,
      ...evidenceData,
      createdAt: new Date().toISOString(),
    };


    const updatedEvidence = [...(theme.evidence || []), newEvidence];
    await themeRef.update({
      evidence: updatedEvidence,
      updatedAt: new Date().toISOString(),
    });

    return { ...theme, evidence: updatedEvidence };
  }
}

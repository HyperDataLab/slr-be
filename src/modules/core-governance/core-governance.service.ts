import { db } from '../../config/firebase.js';

export interface ReviewNeedItem {
  needId: string;
  projectId: string;
  description: string;
  justification: string;
  identifiedBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CommissioningDocumentItem {
  documentId: string;
  projectId: string;
  sponsor: string;
  scope: string;
  budget: number;
  documentUrl: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ReviewObjectiveItem {
  objectiveId: string;
  projectId: string;
  objectiveStatement: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ResearchQuestionItem {
  questionId: string;
  projectId: string;
  questionTypeId?: string;
  questionType?: string;
  questionText: string;
  rationale?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface PICOCElementItem {
  picocId: string;
  researchQuestionId: string;
  elementType: string;
  description: string;
  createdAt: string;
  updatedAt?: string;
}

const DEFAULT_QUESTION_TYPES = [
  { questionTypeId: 'qt_effectiveness', name: 'Effectiveness', description: 'Measures effectiveness of interventions' },
  { questionTypeId: 'qt_methodology', name: 'Methodology', description: 'Assesses methodological approaches and rigor' },
  { questionTypeId: 'qt_comparative', name: 'Comparative', description: 'Compares different techniques or models' },
  { questionTypeId: 'qt_exploratory', name: 'Exploratory', description: 'Identifies emerging trends and challenges' },
];

export class CoreGovernanceService {
  // ── Review Needs ──────────────────────────────────────────────────────────
  async getReviewNeeds(projectId: string): Promise<ReviewNeedItem[]> {
    const projectSubSnapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('reviewNeeds')
      .get();

    const snapshot = !projectSubSnapshot.empty
      ? projectSubSnapshot
      : await db.collection('reviewNeeds').where('projectId', '==', projectId).get();

    if (snapshot.empty) {
      // Default initial need if none created yet
      return [
        {
          needId: 'need_1',
          projectId,
          description: 'Synthesize recent advancements and open questions in the literature.',
          justification: 'The review is needed to identify the current research gap and guide the project scope.',
          identifiedBy: 'System',
          createdAt: new Date().toISOString(),
        },
      ];
    }

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        needId: doc.id,
        projectId: data.projectId || projectId,
        description: data.description || '',
        justification: data.justification || '',
        identifiedBy: data.identifiedBy || data.identified_by || 'Unknown',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt,
      };
    });
  }

  async createReviewNeed(data: {
    projectId: string;
    description: string;
    justification: string;
    identifiedBy?: string;
  }): Promise<ReviewNeedItem> {
    const docRef = db.collection('reviewNeeds').doc();
    const now = new Date().toISOString();
    const need: ReviewNeedItem = {
      needId: docRef.id,
      projectId: data.projectId,
      description: data.description,
      justification: data.justification,
      identifiedBy: data.identifiedBy || 'User',
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(need);
    // Also save in project subcollection for consistency with other services
    await db
      .collection('projects')
      .doc(data.projectId)
      .collection('reviewNeeds')
      .doc(docRef.id)
      .set(need);

    return need;
  }

  async deleteReviewNeed(needId: string): Promise<void> {
    await db.collection('reviewNeeds').doc(needId).delete();
  }

  // ── Commissioning Documents ───────────────────────────────────────────────
  async getDocuments(projectId: string): Promise<CommissioningDocumentItem[]> {
    const snapshot = await db
      .collection('commissioningDocuments')
      .where('projectId', '==', projectId)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        documentId: doc.id,
        projectId: data.projectId || projectId,
        sponsor: data.sponsor || '',
        scope: data.scope || '',
        budget: Number(data.budget) || 0,
        documentUrl: data.documentUrl || '',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt,
      };
    });
  }

  async createDocument(data: {
    projectId: string;
    sponsor?: string;
    scope?: string;
    budget?: number;
    documentUrl?: string;
  }): Promise<CommissioningDocumentItem> {
    const docRef = db.collection('commissioningDocuments').doc();
    const now = new Date().toISOString();
    const document: CommissioningDocumentItem = {
      documentId: docRef.id,
      projectId: data.projectId,
      sponsor: data.sponsor || '',
      scope: data.scope || '',
      budget: Number(data.budget) || 0,
      documentUrl: data.documentUrl || '',
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(document);
    return document;
  }

  async deleteDocument(documentId: string): Promise<void> {
    await db.collection('commissioningDocuments').doc(documentId).delete();
  }

  // ── Review Objectives ─────────────────────────────────────────────────────
  async getObjectives(projectId: string): Promise<ReviewObjectiveItem[]> {
    const snapshot = await db
      .collection('reviewObjectives')
      .where('projectId', '==', projectId)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        objectiveId: doc.id,
        projectId: data.projectId || projectId,
        objectiveStatement: data.objectiveStatement || '',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt,
      };
    });
  }

  async createObjective(data: {
    projectId: string;
    objectiveStatement: string;
  }): Promise<ReviewObjectiveItem> {
    const docRef = db.collection('reviewObjectives').doc();
    const now = new Date().toISOString();
    const objective: ReviewObjectiveItem = {
      objectiveId: docRef.id,
      projectId: data.projectId,
      objectiveStatement: data.objectiveStatement,
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(objective);
    return objective;
  }

  async deleteObjective(objectiveId: string): Promise<void> {
    await db.collection('reviewObjectives').doc(objectiveId).delete();
  }

  // ── Question Types ────────────────────────────────────────────────────────
  async getQuestionTypes() {
    return DEFAULT_QUESTION_TYPES;
  }

  // ── Research Questions ────────────────────────────────────────────────────
  async getResearchQuestions(projectId: string): Promise<ResearchQuestionItem[]> {
    const snapshot = await db
      .collection('researchQuestions')
      .where('projectId', '==', projectId)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        questionId: doc.id,
        projectId: data.projectId || projectId,
        questionTypeId: data.questionTypeId || '',
        questionType: data.questionType || '',
        questionText: data.questionText || '',
        rationale: data.rationale || '',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt,
      };
    });
  }

  async createResearchQuestion(data: {
    projectId: string;
    questionTypeId?: string;
    questionType?: string;
    questionText: string;
    rationale?: string;
  }): Promise<ResearchQuestionItem> {
    const docRef = db.collection('researchQuestions').doc();
    const now = new Date().toISOString();
    const question: ResearchQuestionItem = {
      questionId: docRef.id,
      projectId: data.projectId,
      questionTypeId: data.questionTypeId || '',
      questionType: data.questionType || '',
      questionText: data.questionText,
      rationale: data.rationale || '',
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(question);
    return question;
  }

  async deleteResearchQuestion(questionId: string): Promise<void> {
    await db.collection('researchQuestions').doc(questionId).delete();
  }

  // ── PICOC Elements ────────────────────────────────────────────────────────
  async getPicocElements(researchQuestionId: string): Promise<PICOCElementItem[]> {
    const snapshot = await db
      .collection('picocElements')
      .where('researchQuestionId', '==', researchQuestionId)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        picocId: doc.id,
        researchQuestionId: data.researchQuestionId || researchQuestionId,
        elementType: data.elementType || '',
        description: data.description || '',
        createdAt: data.createdAt || new Date().toISOString(),
        updatedAt: data.updatedAt,
      };
    });
  }

  async createPicocElement(data: {
    researchQuestionId: string;
    elementType: string;
    description: string;
  }): Promise<PICOCElementItem> {
    const docRef = db.collection('picocElements').doc();
    const now = new Date().toISOString();
    const item: PICOCElementItem = {
      picocId: docRef.id,
      researchQuestionId: data.researchQuestionId,
      elementType: data.elementType,
      description: data.description,
      createdAt: now,
      updatedAt: now,
    };

    await docRef.set(item);
    return item;
  }

  async deletePicocElement(picocId: string): Promise<void> {
    await db.collection('picocElements').doc(picocId).delete();
  }
}

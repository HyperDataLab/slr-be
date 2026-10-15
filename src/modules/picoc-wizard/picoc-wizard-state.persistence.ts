import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { ConflictError } from '../../shared/errors/app-error.js';
import type { LegacyWizardSources } from './picoc-wizard.compatibility.js';
import type { DecisionEvent, PicocWizardRecord } from './picoc-wizard-state.schemas.js';
import type { SemanticGateRecord } from './picoc-semantic-gates.js';

/** Project-scoped T-04+ storage, separate from the legacy aiSetup/details and protocol/main documents. */
export const PICOC_WIZARD_COLLECTION = 'picocWizard';
export const PICOC_WIZARD_STATE_DOC = 'state';
export const PICOC_WIZARD_SEMANTIC_GATES_DOC = 'semanticGates';
/** One document per saved revision holding that save's decision events. */
export const PICOC_WIZARD_EVENTS_COLLECTION = 'picocWizardEvents';

/** PICOC in the shapes the existing phases read (protocol/main.pico arrays, aiSetup/details.picoc strings). */
export interface LegacyPicocProjection {
  protocolPico: Record<'population' | 'intervention' | 'comparison' | 'outcome' | 'context', string[]>;
  setupPicoc: Record<'population' | 'intervention' | 'comparator' | 'outcome' | 'context', string>;
}

export interface PicocWizardCommit {
  record: PicocWizardRecord;
  events: DecisionEvent[];
  legacy?: LegacyPicocProjection;
}

export interface PicocWizardStateStore {
  get(projectId: string): Promise<PicocWizardRecord | null>;
  getLegacySources(projectId: string): Promise<LegacyWizardSources>;
  /**
   * Atomically checks the expected revision, then writes the record, its events, and the project
   * summary. `build` must be deterministic because Firestore may retry the transaction.
   */
  commit(
    projectId: string,
    expectedRevision: number,
    build: (current: PicocWizardRecord | null) => PicocWizardCommit,
  ): Promise<PicocWizardRecord>;
  listEvents(projectId: string, limit: number): Promise<DecisionEvent[]>;
  getSemanticGates(projectId: string): Promise<SemanticGateRecord | null>;
  saveSemanticGates(projectId: string, record: SemanticGateRecord): Promise<void>;
}

export const revisionConflict = (expected: number, current: number) =>
  new ConflictError(
    `PICOC was changed by someone else (expected revision ${expected}, current revision ${current}). Reload before saving.`,
    'PICOC_WIZARD_REVISION_CONFLICT',
  );

const revisionDocId = (revision: number) => String(revision).padStart(10, '0');

export class FirestorePicocWizardStateStore implements PicocWizardStateStore {
  constructor(private readonly firestore: Firestore = db) {}

  private projectRef(projectId: string) {
    return this.firestore.collection('projects').doc(projectId);
  }

  private stateRef(projectId: string) {
    return this.projectRef(projectId).collection(PICOC_WIZARD_COLLECTION).doc(PICOC_WIZARD_STATE_DOC);
  }

  async get(projectId: string): Promise<PicocWizardRecord | null> {
    const snapshot = await this.stateRef(projectId).get();
    return snapshot.exists ? (snapshot.data() as PicocWizardRecord) : null;
  }

  async getLegacySources(projectId: string): Promise<LegacyWizardSources> {
    const projectRef = this.projectRef(projectId);
    const [aiSetup, protocol, project] = await Promise.all([
      projectRef.collection('aiSetup').doc('details').get(),
      projectRef.collection('protocol').doc('main').get(),
      projectRef.get(),
    ]);
    return {
      aiSetupDetails: aiSetup.exists ? aiSetup.data() : null,
      protocolMain: protocol.exists ? protocol.data() : null,
      project: project.exists ? project.data() : null,
    };
  }

  async commit(
    projectId: string,
    expectedRevision: number,
    build: (current: PicocWizardRecord | null) => PicocWizardCommit,
  ): Promise<PicocWizardRecord> {
    const projectRef = this.projectRef(projectId);
    const stateRef = this.stateRef(projectId);
    return this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(stateRef);
      const current = snapshot.exists ? (snapshot.data() as PicocWizardRecord) : null;
      const currentRevision = current?.revision ?? 0;
      if (currentRevision !== expectedRevision) throw revisionConflict(expectedRevision, currentRevision);

      const { record, events, legacy } = build(current);
      transaction.set(stateRef, record);
      if (events.length > 0) {
        transaction.set(
          this.projectRef(projectId).collection(PICOC_WIZARD_EVENTS_COLLECTION).doc(revisionDocId(record.revision)),
          { revision: record.revision, at: record.updatedAt, actorId: record.updatedBy, events },
        );
      }
      transaction.set(this.projectRef(projectId), {
        picocStatus: record.status,
        reviewType: record.reviewType,
        picocUpdatedAt: record.updatedAt,
      }, { merge: true });
      // Keep the PICOC that later phases read in sync. merge:true only replaces the PICOC fields;
      // every other field of the legacy documents (research questions, criteria, ...) is untouched.
      if (legacy) {
        transaction.set(projectRef.collection('protocol').doc('main'), { pico: legacy.protocolPico }, { merge: true });
        transaction.set(projectRef.collection('aiSetup').doc('details'), { picoc: legacy.setupPicoc }, { merge: true });
      }
      return record;
    });
  }

  private semanticRef(projectId: string) {
    return this.projectRef(projectId).collection(PICOC_WIZARD_COLLECTION).doc(PICOC_WIZARD_SEMANTIC_GATES_DOC);
  }

  async getSemanticGates(projectId: string): Promise<SemanticGateRecord | null> {
    const snapshot = await this.semanticRef(projectId).get();
    return snapshot.exists ? (snapshot.data() as SemanticGateRecord) : null;
  }

  async saveSemanticGates(projectId: string, record: SemanticGateRecord): Promise<void> {
    await this.semanticRef(projectId).set(record);
  }

  async listEvents(projectId: string, limit: number): Promise<DecisionEvent[]> {
    const snapshot = await this.projectRef(projectId)
      .collection(PICOC_WIZARD_EVENTS_COLLECTION)
      .orderBy('revision', 'desc')
      .limit(limit)
      .get();
    return snapshot.docs.flatMap((doc) => (doc.data().events ?? []) as DecisionEvent[]);
  }
}

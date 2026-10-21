import type { DocumentReference } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';
import { assertPhasePrerequisites } from '../../shared/utils/phase-order.js';
import { toProcessId } from './synthesis-ids.js';
import type { SynthesisProcess, SynthesisStatusText } from './synthesis.types.js';

export const SYNTHESIS_NOT_STARTED_STATUS = 0;
export const SYNTHESIS_IN_PROGRESS_STATUS = 1;
export const SYNTHESIS_COMPLETED_STATUS = 2;

const STATUS_TEXT: Record<number, SynthesisStatusText> = {
  [SYNTHESIS_NOT_STARTED_STATUS]: 'NotStarted',
  [SYNTHESIS_IN_PROGRESS_STATUS]: 'InProgress',
  [SYNTHESIS_COMPLETED_STATUS]: 'Completed',
};

type PhaseMeta = { status?: unknown; startedAt?: unknown; completedAt?: unknown } | undefined;

const statusOf = (meta: PhaseMeta): number =>
  typeof meta?.status === 'number' && meta.status in STATUS_TEXT ? meta.status : SYNTHESIS_NOT_STARTED_STATUS;

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const assertArgumentGraphsApproved = async (projectRef: DocumentReference): Promise<void> => {
  const [papers, graphs] = await Promise.all([
    projectRef.collection('papers').where('status', '==', 'INCLUDED').get(),
    projectRef.collection('synthesisArgumentGraphs').get(),
  ]);
  const includedPaperIds = papers.docs
    .filter((paper) => paper.data().isDuplicate !== true)
    .map((paper) => paper.id);
  const approvedPaperIds = new Set(
    graphs.docs
      .filter((graph) => graph.data().status === 'APPROVED')
      .map((graph) => graph.id),
  );
  const missing = includedPaperIds.filter((paperId) => !approvedPaperIds.has(paperId));
  if (missing.length > 0) {
    throw new ConflictError(
      `Approve an Argument Web graph for every included paper before completing Synthesis. Missing: ${missing.join(', ')}`,
      'SYNTHESIS_ARGUMENT_GRAPHS_INCOMPLETE',
    );
  }
};

export const projectRefOf = (projectId: string): DocumentReference => db.collection('projects').doc(projectId);

const loadProject = async (projectRef: DocumentReference): Promise<Record<string, any>> => {
  const project = await projectRef.get();
  if (!project.exists) {
    throw new NotFoundError(`Project with ID ${projectRef.id} not found`);
  }
  return project.data() ?? {};
};

/** Loads the project for a change that is allowed before the phase starts too, such as planning the strategy. */
export const loadEditableProject = async (projectRef: DocumentReference, action: string): Promise<Record<string, any>> => {
  const project = await loadProject(projectRef);
  if (statusOf(project.synthesis) === SYNTHESIS_COMPLETED_STATUS) {
    throw new ConflictError(`Synthesis is completed; reopen the phase to ${action}`, 'SYNTHESIS_COMPLETED');
  }
  return project;
};

/**
 * Loads the project for a change to Synthesis. The work (themes, evidence, findings, strategies) only
 * makes sense while the phase runs: Completed is read-only (reopen first) and NotStarted must be started.
 */
export const loadRunningProject = async (projectRef: DocumentReference, action: string): Promise<Record<string, any>> => {
  const project = await loadProject(projectRef);
  const status = statusOf(project.synthesis);
  if (status === SYNTHESIS_COMPLETED_STATUS) {
    throw new ConflictError(`Synthesis is completed; reopen the phase to ${action}`, 'SYNTHESIS_COMPLETED');
  }
  if (status !== SYNTHESIS_IN_PROGRESS_STATUS) {
    throw new ConflictError(`Start the synthesis phase before you ${action}`, 'SYNTHESIS_NOT_STARTED');
  }
  return project;
};

/**
 * Lifecycle of the Synthesis phase: NotStarted -> InProgress -> Completed. Leaving Completed is done through
 * `POST /review-processes/:id/reopen-phase/synthesis` (OWNER), never by starting again.
 */
export class SynthesisPhaseService {
  private toProcess(projectId: string, meta: PhaseMeta): SynthesisProcess {
    return {
      id: toProcessId(projectId),
      reviewProcessId: `rp_${projectId}`,
      status: STATUS_TEXT[statusOf(meta)],
      startedAt: stringOrNull(meta?.startedAt),
      completedAt: stringOrNull(meta?.completedAt),
    };
  }

  async getProcess(projectId: string): Promise<SynthesisProcess> {
    const project = await loadProject(projectRefOf(projectId));
    return this.toProcess(projectId, project.synthesis);
  }

  /** Starting a running phase is a no-op. Data Extraction and Quality Assessment must be completed first. */
  async start(projectId: string): Promise<{ process: SynthesisProcess; changed: boolean }> {
    const projectRef = projectRefOf(projectId);
    const project = await loadProject(projectRef);
    const status = statusOf(project.synthesis);

    if (status === SYNTHESIS_COMPLETED_STATUS) {
      throw new ConflictError('Synthesis is completed; reopen the phase instead of starting it', 'SYNTHESIS_COMPLETED');
    }
    if (status === SYNTHESIS_IN_PROGRESS_STATUS) {
      return { process: this.toProcess(projectId, project.synthesis), changed: false };
    }

    assertPhasePrerequisites(project, 'synthesis');
    const now = new Date().toISOString();
    const synthesis = {
      status: SYNTHESIS_IN_PROGRESS_STATUS,
      statusText: STATUS_TEXT[SYNTHESIS_IN_PROGRESS_STATUS],
      startedAt: now,
      updatedAt: now,
    };
    await projectRef.set({ synthesis }, { merge: true });
    return { process: this.toProcess(projectId, { ...project.synthesis, ...synthesis }), changed: true };
  }

  async complete(projectId: string): Promise<{ process: SynthesisProcess; changed: boolean }> {
    const projectRef = projectRefOf(projectId);
    const project = await loadProject(projectRef);
    const status = statusOf(project.synthesis);

    if (status === SYNTHESIS_COMPLETED_STATUS) {
      return { process: this.toProcess(projectId, project.synthesis), changed: false };
    }
    if (status !== SYNTHESIS_IN_PROGRESS_STATUS) {
      throw new ConflictError('Start the synthesis phase before completing it', 'SYNTHESIS_NOT_STARTED');
    }

    await assertArgumentGraphsApproved(projectRef);

    const now = new Date().toISOString();
    const synthesis = {
      status: SYNTHESIS_COMPLETED_STATUS,
      statusText: STATUS_TEXT[SYNTHESIS_COMPLETED_STATUS],
      completedAt: now,
      updatedAt: now,
    };
    await projectRef.set({ synthesis }, { merge: true });
    return { process: this.toProcess(projectId, { ...project.synthesis, ...synthesis }), changed: true };
  }
}

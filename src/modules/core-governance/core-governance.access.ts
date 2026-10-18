import { db } from '../../config/firebase.js';
import { resolveProjectId as resolveProject } from '../../middleware/project-resolver.middleware.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';

/**
 * Governance records live in root collections and are addressed by their own id, not by a project, so
 * these middlewares first find the project that owns the record named by the request.
 */

const projectOf = async (collection: string, id: string): Promise<string> => {
  const snapshot = id ? await db.collection(collection).doc(id).get() : undefined;
  const projectId = snapshot?.data()?.projectId;
  if (typeof projectId !== 'string' || !projectId) {
    throw new NotFoundError('Governance record not found');
  }
  return projectId;
};

const projectOfQuestion = (questionId: unknown): Promise<string> => projectOf('researchQuestions', String(questionId ?? ''));

/** A record about to be created names its project in the body (the frontend also sends `project_id`). */
export const projectFromBody = resolveProject((req) => {
  const projectId = req.body?.projectId ?? req.body?.project_id;
  if (typeof projectId !== 'string' || !projectId) {
    throw new BadRequestError('projectId is required', 'PROJECT_ID_REQUIRED');
  }
  return projectId;
});

/** An existing record is found by the id in the URL. */
export const projectFromRecord = (collection: string, param: string) =>
  resolveProject((req) => projectOf(collection, req.params[param]));

export const projectFromQuestionParam = (param: string) =>
  resolveProject((req) => projectOfQuestion(req.params[param]));

export const projectFromQuestionBody = resolveProject((req) =>
  projectOfQuestion(req.body?.researchQuestionId ?? req.body?.research_question_id));

/** A PICOC element belongs to the project of its research question. */
export const projectFromPicocParam = (param: string) =>
  resolveProject(async (req) => {
    const element = await db.collection('picocElements').doc(req.params[param]).get();
    return projectOfQuestion(element.data()?.researchQuestionId);
  });

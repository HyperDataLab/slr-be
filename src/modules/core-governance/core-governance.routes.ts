import { Router } from 'express';
import { CoreGovernanceController } from './core-governance.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import {
  projectFromBody,
  projectFromPicocParam,
  projectFromQuestionBody,
  projectFromQuestionParam,
  projectFromRecord,
} from './core-governance.access.js';

/** Any member reads a project's governance records; only the project owner creates or deletes them. */
const router = Router();
const controller = new CoreGovernanceController();

router.use(requireAuth);

const member = requireProjectRole('MEMBER');
const owner = requireProjectRole('OWNER');

// Review Needs
router.get('/review-needs/project/:projectId', member, controller.getReviewNeeds);
router.post('/review-needs', projectFromBody, owner, controller.createReviewNeed);
router.delete('/review-needs/:needId', projectFromRecord('reviewNeeds', 'needId'), owner, controller.deleteReviewNeed);

// Commissioning Documents
router.get('/commissioning-documents/project/:projectId', member, controller.getDocuments);
router.post('/commissioning-documents', projectFromBody, owner, controller.createDocument);
router.delete('/commissioning-documents/:documentId', projectFromRecord('commissioningDocuments', 'documentId'), owner, controller.deleteDocument);
router.get('/timeline/project/:projectId', member, controller.getTimeline);

// Review Objectives
router.get('/review-objectives/project/:projectId', member, controller.getObjectives);
router.post('/review-objectives', projectFromBody, owner, controller.createObjective);
router.delete('/review-objectives/:objectiveId', projectFromRecord('reviewObjectives', 'objectiveId'), owner, controller.deleteObjective);

// Question Types
router.get('/question-types', controller.getQuestionTypes);

// Research Questions
router.get('/research-questions/project/:projectId', member, controller.getResearchQuestions);
router.post('/research-questions', projectFromBody, owner, controller.createResearchQuestion);
router.delete('/research-questions/:questionId', projectFromRecord('researchQuestions', 'questionId'), owner, controller.deleteResearchQuestion);

// PICOC Elements
router.get('/picoc-elements/research-question/:questionId', projectFromQuestionParam('questionId'), member, controller.getPicocElements);
router.post('/picoc-elements', projectFromQuestionBody, owner, controller.createPicocElement);
router.delete('/picoc-elements/:picocId', projectFromPicocParam('picocId'), owner, controller.deletePicocElement);

export default router;

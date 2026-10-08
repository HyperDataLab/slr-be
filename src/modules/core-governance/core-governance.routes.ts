import { Router } from 'express';
import { CoreGovernanceController } from './core-governance.controller.js';
import { requireAuth } from '../../middleware/auth.middleware.js';

const router = Router();
const controller = new CoreGovernanceController();

// Review Needs
router.get('/review-needs/project/:projectId', controller.getReviewNeeds);
router.post('/review-needs', requireAuth, controller.createReviewNeed);
router.delete('/review-needs/:needId', requireAuth, controller.deleteReviewNeed);

// Commissioning Documents
router.get('/commissioning-documents/project/:projectId', controller.getDocuments);
router.post('/commissioning-documents', requireAuth, controller.createDocument);
router.delete('/commissioning-documents/:documentId', requireAuth, controller.deleteDocument);
router.get('/timeline/project/:projectId', controller.getTimeline);

// Review Objectives
router.get('/review-objectives/project/:projectId', controller.getObjectives);
router.post('/review-objectives', requireAuth, controller.createObjective);
router.delete('/review-objectives/:objectiveId', requireAuth, controller.deleteObjective);

// Question Types
router.get('/question-types', controller.getQuestionTypes);

// Research Questions
router.get('/research-questions/project/:projectId', controller.getResearchQuestions);
router.post('/research-questions', requireAuth, controller.createResearchQuestion);
router.delete('/research-questions/:questionId', requireAuth, controller.deleteResearchQuestion);

// PICOC Elements
router.get('/picoc-elements/research-question/:questionId', controller.getPicocElements);
router.post('/picoc-elements', requireAuth, controller.createPicocElement);
router.delete('/picoc-elements/:picocId', requireAuth, controller.deletePicocElement);

export default router;

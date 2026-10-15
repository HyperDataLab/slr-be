import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireProjectRole } from '../../middleware/role.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { ExtractionController } from './extraction.controller.js';
import { ExtractionWorkflowController } from './extraction.workflow.controller.js';
import {
  assignExtractionPaperSchema,
  checkConsensusSchema,
  cloneExtractionTemplateSchema,
  createExtractionTemplateSchema,
  extractionAiDraftSchema,
  extractionAiFieldDraftSchema,
  extractionAuditQuerySchema,
  extractionCommentParamsSchema,
  extractionCommentSchema,
  extractionDashboardQuerySchema,
  extractionExportQuerySchema,
  extractionGridCellSchema,
  extractionGridQuerySchema,
  extractionPreviewQuerySchema,
  finalizeConsensusSchema,
  listExtractionPapersSchema,
  phaseTransitionSchema,
  promoteAgentProposalSchema,
  reopenExtractionSchema,
  reviewerExtractionParamsSchema,
  saveConsensusDraftSchema,
  saveReviewerDraftSchema,
  submitReviewerRecordSchema,
  templateIdParamsSchema,
  updateExtractionTemplateSchema,
} from './extraction.schemas.js';

const router = Router({ mergeParams: true });
const controller = new ExtractionController();
const workflowController = new ExtractionWorkflowController();

router.use(requireAuth);

router.get('/templates/presets', requireProjectRole('MEMBER'), controller.listTemplatePresets);
router.get('/templates', requireProjectRole('MEMBER'), controller.listTemplates);
router.post('/templates', requireProjectRole('LECTURER'), validate(createExtractionTemplateSchema), controller.createTemplate);
router.put('/templates/:templateId', requireProjectRole('LECTURER'), validate(updateExtractionTemplateSchema), controller.updateTemplate);
router.delete('/templates/:templateId', requireProjectRole('LECTURER'), validate(templateIdParamsSchema), controller.deleteTemplate);
router.post('/templates/:templateId/clone', requireProjectRole('LECTURER'), validate(cloneExtractionTemplateSchema), controller.cloneTemplate);

router.get('/papers', requireProjectRole('MEMBER'), validate(listExtractionPapersSchema), controller.listPapers);
router.put('/papers/:paperId/assignment', requireProjectRole('LECTURER'), validate(assignExtractionPaperSchema), controller.assignPaper);
router.get('/papers/:paperId/reviewer', requireProjectRole('REVIEWER'), validate(reviewerExtractionParamsSchema), workflowController.getReviewerWorkspace);
router.put('/papers/:paperId/reviewer/draft', requireProjectRole('REVIEWER'), validate(saveReviewerDraftSchema), workflowController.saveReviewerDraft);
router.post('/papers/:paperId/reviewer/submit', requireProjectRole('REVIEWER'), validate(submitReviewerRecordSchema), workflowController.submitReviewerRecord);
router.post('/papers/:paperId/agent-proposals/:proposalId/promote', requireProjectRole('MEMBER'), validate(promoteAgentProposalSchema), workflowController.promoteAgentProposal);
router.post('/papers/:paperId/ai-draft', requireProjectRole('MEMBER'), validate(extractionAiDraftSchema), workflowController.getAiDraft);
router.post('/papers/:paperId/fields/:fieldId/ai-draft', requireProjectRole('MEMBER'), validate(extractionAiFieldDraftSchema), workflowController.getAiFieldDraft);

router.get('/papers/:paperId/consensus', requireProjectRole('LECTURER'), validate(reviewerExtractionParamsSchema), workflowController.getConsensus);
router.post('/papers/:paperId/consensus/check', requireProjectRole('LECTURER'), validate(checkConsensusSchema), workflowController.checkConsensus);
router.put('/papers/:paperId/consensus/draft', requireProjectRole('LECTURER'), validate(saveConsensusDraftSchema), workflowController.saveConsensusDraft);
router.post('/papers/:paperId/consensus/finalize', requireProjectRole('LECTURER'), validate(finalizeConsensusSchema), workflowController.finalizeConsensus);
router.post('/papers/:paperId/reopen', requireProjectRole('LECTURER'), validate(reopenExtractionSchema), workflowController.reopen);

router.get('/dashboard', requireProjectRole('MEMBER'), validate(extractionDashboardQuerySchema), workflowController.getDashboard);
router.get('/workload', requireProjectRole('MEMBER'), workflowController.getWorkload);
router.get('/papers/:paperId/fields/:fieldId/comments', requireProjectRole('MEMBER'), validate(extractionCommentParamsSchema), workflowController.getComments);
router.post('/papers/:paperId/fields/:fieldId/comments', requireProjectRole('REVIEWER'), validate(extractionCommentSchema), workflowController.addComment);
router.get('/grid', requireProjectRole('MEMBER'), validate(extractionGridQuerySchema), workflowController.getGrid);
router.put('/grid/cells', requireProjectRole('LECTURER'), validate(extractionGridCellSchema), workflowController.updateGridCell);
router.get('/audit-logs', requireProjectRole('MEMBER'), validate(extractionAuditQuerySchema), workflowController.getAuditLogs);
router.post('/phase/start', requireProjectRole('LECTURER'), validate(phaseTransitionSchema), workflowController.startPhase);
router.post('/phase/complete', requireProjectRole('LECTURER'), validate(phaseTransitionSchema), workflowController.completePhase);
router.get('/export/preview', requireProjectRole('LECTURER'), validate(extractionPreviewQuerySchema), workflowController.getExportPreview);
router.get('/export', requireProjectRole('LECTURER'), validate(extractionExportQuerySchema), workflowController.exportData);

export default router;

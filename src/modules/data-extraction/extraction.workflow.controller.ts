import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ExtractionReportingService } from './extraction.reporting.service.js';
import { ExtractionWorkflowAuxiliaryService } from './extraction.workflow.auxiliary.service.js';
import { ExtractionWorkflowService } from './extraction.workflow.service.js';

export class ExtractionWorkflowController {
  private readonly workflow = new ExtractionWorkflowService();
  private readonly auxiliary = new ExtractionWorkflowAuxiliaryService();
  private readonly reporting = new ExtractionReportingService();

  getReviewerWorkspace = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.getReviewerWorkspace(req.params.projectId, req.params.paperId, req.user!.uid);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  saveReviewerDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.saveReviewerDraft(req.params.projectId, req.params.paperId, req.user!.uid, req.body);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  submitReviewerRecord = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.submitReviewerRecord(req.params.projectId, req.params.paperId, req.user!.uid, req.body);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  promoteAgentProposal = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.promoteAgentProposal(
        req.params.projectId, req.params.paperId, req.params.proposalId,
        req.user!.uid, req.projectContext!.role,
      );
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getAiDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const fieldIds = Array.isArray(req.body.fieldIds) ? req.body.fieldIds as string[] : undefined;
      const data = await this.auxiliary.getAiDraft(
        req.params.projectId, req.params.paperId, req.user!.uid, req.projectContext!.role, fieldIds,
      );
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getAiFieldDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.auxiliary.getAiDraft(
        req.params.projectId, req.params.paperId, req.user!.uid, req.projectContext!.role, [req.params.fieldId],
      );
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.getConsensus(req.params.projectId, req.params.paperId);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  checkConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.checkConsensus(req.params.projectId, req.params.paperId, req.body.submissionVersions);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  saveConsensusDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.saveConsensusDraft(req.params.projectId, req.params.paperId, req.user!.uid, req.body);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  finalizeConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const consensus = await this.workflow.finalizeConsensus(
        req.params.projectId, req.params.paperId, req.user!.uid, req.body.expectedVersion,
      );
      res.status(200).json({ success: true, data: { consensus, status: consensus.status } });
    } catch (error) { next(error); }
  };

  reopen = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.reopen(req.params.projectId, req.params.paperId, req.user!.uid, req.body);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getDashboard = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.reporting.getDashboard(req.params.projectId, req.user!.uid, req.projectContext!.role, {
        pageNumber: Number(req.query.pageNumber ?? 1),
        pageSize: Number(req.query.pageSize ?? 20),
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getWorkload = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.reporting.getWorkload(req.params.projectId, req.user!.uid, req.projectContext!.role);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getComments = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const comments = await this.auxiliary.listComments(
        req.params.projectId, req.params.paperId, req.params.fieldId, req.user!.uid, req.projectContext!.role,
      );
      res.status(200).json({ success: true, data: { comments } });
    } catch (error) { next(error); }
  };

  addComment = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.auxiliary.addComment(
        req.params.projectId, req.params.paperId, req.params.fieldId, req.user!.uid,
        req.body.text, req.body.expectedVersion,
      );
      res.status(201).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getGrid = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.reporting.getEditableGrid(req.params.projectId, req.user!.uid, req.projectContext!.role);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  updateGridCell = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.workflow.updateGridCell(
        req.params.projectId, req.body.paperId, req.user!.uid,
        { fieldId: req.body.fieldId, columnId: req.body.columnId, row: req.body.row, value: req.body.value, expectedVersion: req.body.expectedVersion },
      );
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getAuditLogs = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.reporting.getAuditLogs(req.params.projectId, req.user!.uid, req.projectContext!.role, {
        paperId: typeof req.query.paperId === 'string' ? req.query.paperId : undefined,
        fieldId: typeof req.query.fieldId === 'string' ? req.query.fieldId : undefined,
        pageSize: Number(req.query.pageSize ?? 50),
      });
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  startPhase = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.auxiliary.startPhase(req.params.projectId, req.body.expectedVersion);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  completePhase = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.auxiliary.completePhase(req.params.projectId, req.body.expectedVersion);
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  getExportPreview = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await this.reporting.getExportPreview(
        req.params.projectId, typeof req.query.search === 'string' ? req.query.search : undefined,
      );
      res.status(200).json({ success: true, data });
    } catch (error) { next(error); }
  };

  exportData = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const format = req.query.format as 'json' | 'markdown' | 'csv';
      if (format === 'json') {
        const data = await this.reporting.getExportProjection(
          req.params.projectId, typeof req.query.search === 'string' ? req.query.search : undefined,
        );
        res.status(200).json({ success: true, data });
        return;
      }
      const result = await this.reporting.renderExport(
        req.params.projectId, format, typeof req.query.search === 'string' ? req.query.search : undefined,
      );
      res.setHeader('Content-Type', result.contentType);
      res.status(200).send(result.content);
    } catch (error) { next(error); }
  };
}

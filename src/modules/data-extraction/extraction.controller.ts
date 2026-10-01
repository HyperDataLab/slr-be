import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ExtractionService } from './extraction.service.js';
import { AppError } from '../../shared/errors/app-error.js';

export class ExtractionController {
  private extractionService = new ExtractionService();

  createTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const template = await this.extractionService.createTemplate(projectId, req.body);
      res.status(201).json({ success: true, isSuccess: true, data: template });
    } catch (error) {
      next(error);
    }
  };

  listTemplates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const templates = await this.extractionService.listTemplates(projectId);
      res.status(200).json({ success: true, isSuccess: true, data: templates });
    } catch (error) {
      next(error);
    }
  };

  submitRecord = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const reviewerId = req.user!.uid;
      const record = await this.extractionService.submitRecord(
        projectId,
        paperId,
        reviewerId,
        req.body
      );
      res.status(201).json({ success: true, isSuccess: true, data: record });
    } catch (error) {
      next(error);
    }
  };

  getRecords = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = req.params;
      const records = await this.extractionService.getRecords(
        projectId,
        paperId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, isSuccess: true, data: records });
    } catch (error) {
      next(error);
    }
  };

  getTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.extractionService.getTemplate(req.params.projectId, req.params.templateId) });
    } catch (error) {
      next(error);
    }
  };

  deleteTemplate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await this.extractionService.deleteTemplate(req.params.projectId, req.params.templateId);
      res.status(200).json({ success: true, isSuccess: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  getConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.extractionService.getConsensus(req.params.projectId, req.params.paperId);
      const records = await this.extractionService.getRecords(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        'OWNER',
      );
      const fieldIds = Array.from(new Set([
        ...records.flatMap((record) => Object.keys(record.values || {})),
        ...Object.keys(consensus.values || {}),
      ]));
      const sections = [{
        sectionId: 'extraction',
        name: 'Extraction',
        sectionType: 0,
        fields: fieldIds.map((fieldId) => ({
          fieldId,
          name: fieldId,
          fieldType: 0,
          isRequired: false,
          answers: [{
            reviewer1Answer: records[0]?.values?.[fieldId] == null ? null : { displayValue: String(records[0].values[fieldId]) },
            reviewer2Answer: records[1]?.values?.[fieldId] == null ? null : { displayValue: String(records[1].values[fieldId]) },
            finalAnswer: consensus.values?.[fieldId] == null ? null : { displayValue: String(consensus.values[fieldId]) },
          }],
        })),
      }];
      res.status(200).json({ success: true, isSuccess: true, data: { ...consensus, records, sections } });
    } catch (error) {
      next(error);
    }
  };

  resolveConsensus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const consensus = await this.extractionService.resolveConsensus(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body,
      );
      res.status(200).json({ success: true, isSuccess: true, data: consensus });
    } catch (error) {
      next(error);
    }
  };

  getProgress = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.extractionService.getProgress(req.params.projectId) });
    } catch (error) {
      next(error);
    }
  };

  export = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await this.extractionService.exportSnapshot(req.params.projectId);
      if (req.query.format === 'csv') {
        const rows = snapshot.rows as Array<Record<string, unknown>>;
        const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
        const escape = (value: unknown) => `"${String(typeof value === 'string' ? value : JSON.stringify(value ?? '')).replace(/"/g, '""')}"`;
        const csv = [keys.map(escape).join(','), ...rows.map((row) => keys.map((key) => escape(row[key])).join(','))].join('\r\n');
        res.status(200).type('text/csv').attachment(`extraction-${req.params.projectId}.csv`).send(csv);
        return;
      }
      res.status(200).json({ success: true, isSuccess: true, data: snapshot });
    } catch (error) {
      next(error);
    }
  };

  listPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.listAssignedPapers(
        req.params.projectId,
        req.user!.uid,
        req.projectContext?.role,
      );
      res.status(200).json({ success: true, isSuccess: true, data });
    } catch (error) {
      next(error);
    }
  };

  saveDraft = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.saveDraft(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body,
      );
      res.status(200).json({ success: true, isSuccess: true, data });
    } catch (error) {
      next(error);
    }
  };

  getWorkspace = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const records = await this.extractionService.getRecords(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.projectContext?.role,
      );
      const consensus = await this.extractionService.getConsensus(req.params.projectId, req.params.paperId);
      const fieldIds = Array.from(new Set(records.flatMap((record) => Object.keys(record.values || {}))));
      const sections = [{
        sectionId: 'extraction',
        name: 'Extraction',
        sectionType: 0,
        fields: fieldIds.map((fieldId) => ({
          fieldId,
          name: fieldId,
          fieldType: 0,
          isRequired: false,
          answers: records.map((record) => ({
            answer: record.values?.[fieldId] == null ? null : {
              stringValue: String(record.values[fieldId]),
              optionId: null,
              numericValue: null,
              booleanValue: null,
              displayValue: String(record.values[fieldId]),
            },
          })),
        })),
      }];
      res.status(200).json({ success: true, isSuccess: true, data: { records, consensus, sections } });
    } catch (error) {
      next(error);
    }
  };

  addComment = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.extractionService.addComment(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        req.body.text,
        req.body.fieldId,
      );
      res.status(201).json({ success: true, isSuccess: true, data });
    } catch (error) {
      next(error);
    }
  };

  getGrid = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.extractionService.getEditableGrid(req.params.projectId) });
    } catch (error) {
      next(error);
    }
  };

  getAuditLogs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: await this.extractionService.getAuditLogs(req.params.projectId, req.params.paperId, String(req.query.fieldId || '') || undefined),
      });
    } catch (error) {
      next(error);
    }
  };

  reopen = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json({ success: true, isSuccess: true, data: await this.extractionService.reopen(
        req.params.projectId,
        req.params.paperId,
        req.user!.uid,
        Number(req.body.target),
      ) });
    } catch (error) {
      next(error);
    }
  };

  autoExtract = async (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('AI extraction provider is not configured for this environment', 501, 'AI_EXTRACTION_UNAVAILABLE'));
  };

  askAiField = async (_req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    next(new AppError('AI extraction provider is not configured for this environment', 501, 'AI_EXTRACTION_UNAVAILABLE'));
  };
}

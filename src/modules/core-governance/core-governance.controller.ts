import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { CoreGovernanceService } from './core-governance.service.js';

export class CoreGovernanceController {
  private service = new CoreGovernanceService();

  // ── Review Needs ──────────────────────────────────────────────────────────
  getReviewNeeds = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const data = await this.service.getReviewNeeds(projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  createReviewNeed = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createReviewNeed({
        projectId: req.body.projectId || req.body.project_id,
        description: req.body.description,
        justification: req.body.justification,
        identifiedBy: req.body.identifiedBy || req.body.identified_by || req.user?.displayName || 'User',
      });
      res.status(201).json({ isSuccess: true, data, message: 'Review need created successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deleteReviewNeed = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { needId } = req.params;
      await this.service.deleteReviewNeed(needId);
      res.status(200).json({ isSuccess: true, data: null, message: 'Review need deleted', errors: null });
    } catch (error) {
      next(error);
    }
  };

  // ── Commissioning Documents ───────────────────────────────────────────────
  getDocuments = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const data = await this.service.getDocuments(projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  createDocument = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createDocument({
        projectId: req.body.projectId || req.body.project_id,
        sponsor: req.body.sponsor,
        scope: req.body.scope,
        budget: req.body.budget,
        documentUrl: req.body.documentUrl || req.body.document_url,
      });
      res.status(201).json({ isSuccess: true, data, message: 'Document created successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deleteDocument = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { documentId } = req.params;
      await this.service.deleteDocument(documentId);
      res.status(200).json({ isSuccess: true, data: null, message: 'Document deleted', errors: null });
    } catch (error) {
      next(error);
    }
  };

  getTimeline = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getTimeline(req.params.projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  // ── Review Objectives ─────────────────────────────────────────────────────
  getObjectives = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const data = await this.service.getObjectives(projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  createObjective = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createObjective({
        projectId: req.body.projectId || req.body.project_id,
        objectiveStatement: req.body.objectiveStatement || req.body.objective_statement,
      });
      res.status(201).json({ isSuccess: true, data, message: 'Objective created successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deleteObjective = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { objectiveId } = req.params;
      await this.service.deleteObjective(objectiveId);
      res.status(200).json({ isSuccess: true, data: null, message: 'Objective deleted', errors: null });
    } catch (error) {
      next(error);
    }
  };

  // ── Question Types ────────────────────────────────────────────────────────
  getQuestionTypes = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getQuestionTypes();
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  // ── Research Questions ────────────────────────────────────────────────────
  getResearchQuestions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const data = await this.service.getResearchQuestions(projectId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  createResearchQuestion = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createResearchQuestion({
        projectId: req.body.projectId || req.body.project_id,
        questionTypeId: req.body.questionTypeId || req.body.question_type_id,
        questionType: req.body.questionType || req.body.question_type,
        questionText: req.body.questionText || req.body.question_text,
        rationale: req.body.rationale,
      });
      res.status(201).json({ isSuccess: true, data, message: 'Question created successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deleteResearchQuestion = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { questionId } = req.params;
      await this.service.deleteResearchQuestion(questionId);
      res.status(200).json({ isSuccess: true, data: null, message: 'Question deleted', errors: null });
    } catch (error) {
      next(error);
    }
  };

  // ── PICOC Elements ────────────────────────────────────────────────────────
  getPicocElements = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { questionId } = req.params;
      const data = await this.service.getPicocElements(questionId);
      res.status(200).json({ isSuccess: true, data, message: '', errors: null });
    } catch (error) {
      next(error);
    }
  };

  createPicocElement = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.createPicocElement({
        researchQuestionId: req.body.researchQuestionId || req.body.research_question_id,
        elementType: req.body.elementType || req.body.element_type,
        description: req.body.description,
      });
      res.status(201).json({ isSuccess: true, data, message: 'PICOC element created successfully', errors: null });
    } catch (error) {
      next(error);
    }
  };

  deletePicocElement = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { picocId } = req.params;
      await this.service.deletePicocElement(picocId);
      res.status(200).json({ isSuccess: true, data: null, message: 'PICOC element deleted', errors: null });
    } catch (error) {
      next(error);
    }
  };
}

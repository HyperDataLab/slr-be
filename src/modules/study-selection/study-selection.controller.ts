import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { StudySelectionService } from './study-selection.service.js';
import { getProjectIdFromStudySelectionId } from './study-selection.service.js';
import { ScreeningService } from '../screening/screening.service.js';
import type { ScreeningDecisionValue, ScreeningStage } from '../screening/screening.types.js';
import { db } from '../../config/firebase.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { hideOtherReviewerStatuses, hideOtherVotes, isBlindViewer } from './study-selection.blind.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

const isGlobalAdmin = (req: AuthenticatedRequest) => req.user?.roles?.includes('ADMIN') ?? false;

export class StudySelectionController {
  private service = new StudySelectionService();
  private screeningService = new ScreeningService();

  /** Reviewers screen blind: what they read never carries another reviewer's vote. */
  private blind = <T extends Parameters<typeof hideOtherVotes>[0]>(req: AuthenticatedRequest, paper: T): T =>
    isBlindViewer(req.projectContext?.role) ? hideOtherVotes(paper, req.user!.uid) : paper;

  start = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.startProcess(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      ), 'Study selection started successfully'));
    } catch (error) {
      next(error);
    }
  };

  complete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.completeProcess(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      ), 'Study selection completed successfully'));
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.getProcess(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      )));
    } catch (error) {
      next(error);
    }
  };

  getEligiblePapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.getEligiblePaperIds(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      )));
    } catch (error) {
      next(error);
    }
  };

  getIncludedPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = req.query;
      const pageNumber = Number(query.pageNumber);
      const pageSize = Number(query.pageSize);
      const data = await this.service.getIncludedPapers(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          search: typeof query.search === 'string' ? query.search : undefined,
          pageNumber: Number.isFinite(pageNumber) ? pageNumber : undefined,
          pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
        },
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getStatistics = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.getStatistics(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        req.query.phase === 'FullText' ? 'FULL_TEXT' : 'TITLE_ABSTRACT',
      )));
    } catch (error) {
      next(error);
    }
  };

  getPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = req.query;
      const status = query.status === undefined ? undefined : Number(query.status);
      const year = query.year === undefined ? undefined : Number(query.year);
      const hasFullText = query.hasFullText === undefined ? undefined : String(query.hasFullText) === 'true';
      const hasConflict = query.hasConflict === undefined ? undefined : String(query.hasConflict) === 'true';
      const stage: ScreeningStage = Number(query.phase) === 1 ? 'FULL_TEXT' : 'TITLE_ABSTRACT';
      const data = await this.service.getAssignedPapers(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          search: typeof query.search === 'string' ? query.search : undefined,
          year: Number.isFinite(year) ? year : undefined,
          status: Number.isFinite(status) ? status : undefined,
          phase: stage,
          pageNumber: Number(query.pageNumber) || undefined,
          pageSize: Number(query.pageSize) || undefined,
          hasFullText,
          hasConflict,
        },
        stage,
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getAssignmentPapers = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
    stage: ScreeningStage = 'TITLE_ABSTRACT',
  ) => {
    try {
      const query = req.query;
      const status = query.decisionStatus === undefined ? undefined : Number(query.decisionStatus);
      const year = query.year === undefined ? undefined : Number(query.year);
      const data = await this.service.getAssignmentPapers(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          search: typeof query.search === 'string' ? query.search : undefined,
          year: Number.isFinite(year) ? year : undefined,
          status: Number.isFinite(status) ? status : undefined,
          pageNumber: Number(query.pageNumber) || undefined,
          pageSize: Number(query.pageSize) || undefined,
        },
        stage,
      );
      res.status(200).json(success({ ...data, items: data.items.map((paper) => this.blind(req, paper)) }));
    } catch (error) {
      next(error);
    }
  };

  getPaper = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getPaper(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        Number(req.query.phase) === 1 ? 'FULL_TEXT' : 'TITLE_ABSTRACT',
      );
      const phase = Number(req.query.phase) === 1 ? 1 : 0;
      const myDecision = data.decisions.find(
        (decision) => decision.reviewerId === req.user!.uid && decision.phase === phase,
      ) || null;
      res.status(200).json(success({ ...this.blind(req, data), myDecision }));
    } catch (error) {
      next(error);
    }
  };

  getConflicts = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(success(await this.service.getConflicts(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      )));
    } catch (error) {
      next(error);
    }
  };

  getConflictsByPhase = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getConflictsPage(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          pageNumber: Number(req.query.pageNumber) || undefined,
          pageSize: Number(req.query.pageSize) || undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
        },
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getPaperDecisions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getPaperDecisions(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      res.status(200).json(success(this.blind(req, { decisions: data }).decisions));
    } catch (error) {
      next(error);
    }
  };

  getPaperStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getPaperStatus(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getConflictDetail = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getConflictDetail(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        Number(req.query.phase) === 1 ? 1 : 0,
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getConflictStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.getConflictStatus(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  getAiResult = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const phase = Number(req.query.phase) || 0;
      const data = await this.service.getAiResult(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        phase,
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  evaluateAi = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.evaluateAi(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        0,
      );
      res.status(200).json(success(data, 'AI evaluation completed successfully'));
    } catch (error) {
      next(error);
    }
  };

  evaluateFullTextAi = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.evaluateAi(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        1,
      );
      res.status(200).json(success(data, 'AI full-text evaluation completed successfully'));
    } catch (error) {
      next(error);
    }
  };

  getExclusionReasons = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const query = req.query;
      const data = await this.service.getExclusionReasons(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          onlyActive: query.onlyActive === undefined ? undefined : String(query.onlyActive) === 'true',
          source: query.source === undefined ? undefined : Number(query.source),
          search: typeof query.search === 'string' ? query.search : undefined,
          pageSize: query.pageSize === undefined ? undefined : Number(query.pageSize),
        },
      );
      res.status(200).json(success(data));
    } catch (error) {
      next(error);
    }
  };

  addExclusionReasons = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.service.addExclusionReasons(
        req.params.processId,
        req.user!.uid,
        isGlobalAdmin(req),
        {
          libraryReasonIds: Array.isArray(req.body?.libraryReasonIds)
            ? req.body.libraryReasonIds.map(String)
            : [],
          customReasons: Array.isArray(req.body?.customReasons)
            ? req.body.customReasons
            : [],
        },
      );
      res.status(201).json(success(data, 'Exclusion reasons added successfully'));
    } catch (error) {
      next(error);
    }
  };

  getReviewerDecisions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const decisions = await this.service.getReviewerDecisionStatuses(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
        Number(req.query.phase) === 1 ? 'FULL_TEXT' : 'TITLE_ABSTRACT',
      );
      res.status(200).json(success(
        isBlindViewer(req.projectContext?.role) ? hideOtherReviewerStatuses(decisions, req.user!.uid) : decisions,
      ));
    } catch (error) {
      next(error);
    }
  };

  submitDecision = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = getProjectIdFromStudySelectionId(req.params.processId);
      const phase = Number(req.body.phase) === 1 ? 'FULL_TEXT' : 'TITLE_ABSTRACT';
      const decision = Number(req.body.decision) === 0
        ? 'INCLUDE'
        : Number(req.body.decision) === 1
          ? 'EXCLUDE'
          : 'UNCERTAIN';
      const previousPaper = await this.service.getPaper(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      await this.screeningService.submitDecision(
        projectId,
        req.params.paperId,
        req.user!.uid,
        {
          stage: phase as ScreeningStage,
          decision: decision as ScreeningDecisionValue,
          exclusionReasonId: req.body.exclusionReasonId || undefined,
          comment: (req.body.comment ?? req.body.reason)?.trim() || undefined,
        },
        req.projectContext?.role === 'OWNER',
      );

      const data = await this.service.getPaper(
        req.params.processId,
        req.params.paperId,
        req.user!.uid,
        isGlobalAdmin(req),
      );
      if (!previousPaper.hasConflict && data.hasConflict) {
        try {
          const projectSnapshot = await db.collection('projects').doc(projectId).get();
          const ownerId = projectSnapshot.data()?.ownerId;
          if (typeof ownerId === 'string' && ownerId && ownerId !== req.user!.uid) {
            const paperTitle = String(data.title || 'A paper');
            await new NotificationsService().send(ownerId, {
              type: 'SCREENING_CONFLICT',
              title: 'Screening conflict needs review',
              message: `Reviewers disagree on “${paperTitle}”. Resolve the decision to continue.`,
              projectId,
              actionUrl: `/projects/${projectId}/screening`,
            });
          }
        } catch {
          // Keep decision submission successful if notification delivery is unavailable.
        }
      }
      const submittedDecision =
        data.decisions.find(
          (d) => d.reviewerId === req.user!.uid && d.phase === (phase === 'FULL_TEXT' ? 1 : 0),
        ) ||
        data.decisions[data.decisions.length - 1] ||
        null;
      res.status(201).json(success(submittedDecision, 'Screening decision submitted'));
    } catch (error) {
      next(error);
    }
  };

  resolveConflict = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = getProjectIdFromStudySelectionId(req.params.processId);
      const phase = Number(req.body.phase) === 1 ? 'FULL_TEXT' : 'TITLE_ABSTRACT';
      const finalDecision = Number(req.body.finalDecision) === 0 ? 'INCLUDE' : 'EXCLUDE';
      const result = await this.screeningService.resolveConflict(
        projectId,
        req.params.paperId,
        req.user!.uid,
        {
          stage: phase as ScreeningStage,
          finalDecision,
          reason: req.body.resolutionNotes || undefined,
          exclusionReasonId: req.body.exclusionReasonId || undefined,
        },
      );
      res.status(200).json(success({
        id: `${req.params.paperId}_resolution`,
        studySelectionProcessId: req.params.processId,
        paperTitle: '',
        finalDecision: finalDecision === 'INCLUDE' ? 0 : 1,
        finalDecisionText: finalDecision === 'INCLUDE' ? 'Include' : 'Exclude',
        phase: phase === 'FULL_TEXT' ? 1 : 0,
        phaseText: phase === 'FULL_TEXT' ? 'Full Text' : 'Title/Abstract',
        resolutionNotes: req.body.resolutionNotes || null,
        resolvedBy: req.user!.uid,
        resolverName: req.user!.displayName || req.user!.email || req.user!.uid,
        resolvedAt: new Date().toISOString(),
        ...result,
      }, 'Conflict resolved'));
    } catch (error) {
      next(error);
    }
  };

  getEmptyCriteria = (_req: AuthenticatedRequest, res: Response) => {
    res.status(200).json(success([]));
  };
}

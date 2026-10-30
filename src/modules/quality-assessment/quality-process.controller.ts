import type { NextFunction, Response } from 'express';
import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { hydratePaper } from '../papers/paper-assets.js';
import { MIN_REVIEWERS_PER_PAPER, QualityAssignmentService } from './quality-assignment.service.js';
import { QualityDashboardService } from './quality-dashboard.service.js';
import { recordQaAudit } from './quality-audit.js';
import { QualityPhaseService } from './quality-phase.service.js';
import { QualityStrategyService } from './quality-strategy.service.js';
import { parseDecisionId } from './quality-decision.js';
import { parseResolutionId } from './quality-resolution.js';
import { QualityResolutionService } from './quality-resolution.service.js';
import { QualityService } from './quality.service.js';
import { projectIdFromProcessId, toProcessId } from './quality-strategy.js';
import { NotificationsService } from '../notifications/notifications.service.js';

import { papersForProject } from '../papers/paper-collection.js';
const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

const getPagination = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const dashboardParams = (req: AuthenticatedRequest) => ({
  pageNumber: getPagination(req.query.pageNumber, 1),
  pageSize: Math.min(getPagination(req.query.pageSize, 20), 100),
  search: String(req.query.search || '').trim(),
});

const escapeCsvCell = (value: unknown): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
};

/** Process-centric endpoints (`/api/quality-assessment/:processId/*`) used by the current frontend. */
export class QualityProcessController {
  private strategyService = new QualityStrategyService();
  private phaseService = new QualityPhaseService();
  private assignmentService = new QualityAssignmentService();
  private dashboardService = new QualityDashboardService();
  private decisionService = new QualityService();
  private resolutionService = new QualityResolutionService();

  private async loadProject(projectId: string) {
    const projectRef = db.collection('projects').doc(projectId);
    if (!(await projectRef.get()).exists) {
      throw new NotFoundError(`Project with ID ${projectId} not found`);
    }
    return { projectRef };
  }

  getProcess = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      res.status(200).json(success(await this.phaseService.getProcess(req.params.processId, projectId)));
    } catch (error) {
      next(error);
    }
  };

  start = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      const { process, started, changed } = await this.phaseService.start(req.params.processId, projectId);
      if (changed) await recordQaAudit(projectId, req.user!.uid, 'Started quality assessment phase', req.params.processId);
      res.status(200).json(success(
        process,
        started
          ? 'Quality assessment started successfully'
          : 'Set up quality assessment criteria before starting the phase',
      ));
    } catch (error) {
      next(error);
    }
  };

  complete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      const force = req.query.force === 'true';
      const { process, changed } = await this.phaseService.complete(req.params.processId, projectId, { force });
      if (changed) {
        await recordQaAudit(projectId, req.user!.uid, 'Completed quality assessment phase', req.params.processId, { forced: force });
      }
      res.status(200).json(success(process, 'Quality assessment completed successfully'));
    } catch (error) {
      next(error);
    }
  };

  getStrategies = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      await this.loadProject(projectId);
      res.status(200).json(success(await this.strategyService.listStrategyDtos(projectId)));
    } catch (error) {
      next(error);
    }
  };

  upsertStrategy = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.body.qualityAssessmentProcessId);
      const strategy = await this.strategyService.upsertStrategy(projectId, req.body, req.user!.uid);
      res.status(200).json(success(strategy, 'Quality assessment strategy saved successfully'));
    } catch (error) {
      next(error);
    }
  };

  bulkChecklists = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const checklists = await this.strategyService.upsertChecklists(req.params.projectId, req.body);
      res.status(200).json(success(checklists, 'Quality assessment checklists saved successfully'));
    } catch (error) {
      next(error);
    }
  };

  bulkCriteria = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const criteria = await this.strategyService.replaceCriteria(req.params.projectId, req.body);
      await recordQaAudit(req.params.projectId, req.user!.uid, 'Updated quality assessment criteria', toProcessId(req.params.projectId), {
        criteriaCount: criteria.length,
      });
      res.status(200).json(success(criteria, 'Quality assessment criteria saved successfully'));
    } catch (error) {
      next(error);
    }
  };

  assignPapers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.body.qualityAssessmentProcessId);
      const result = await this.assignmentService.assign(projectId, req.body, req.user!.uid);
      const notifications = new NotificationsService();
      await Promise.allSettled(Object.entries(result.newlyAssignedByUser).map(([userId, count]) => (
        notifications.send(userId, {
          type: 'QUALITY_ASSIGNMENT',
          title: 'New papers assigned',
          message: `You have been assigned ${count} paper${count === 1 ? '' : 's'} for quality assessment.`,
          projectId,
          actionUrl: `/projects/${projectId}/quality-assessment`,
        })
      )));
      await recordQaAudit(projectId, req.user!.uid, 'Assigned quality assessment reviewers', toProcessId(projectId), {
        reviewerIds: req.body.userIds,
        paperIds: req.body.paperIds,
        assigned: result.assigned,
      });
      const warning = result.papersBelowMinimum.length > 0
        ? ` ${result.papersBelowMinimum.length} paper(s) have fewer than ${MIN_REVIEWERS_PER_PAPER} reviewers.`
        : '';
      res.status(200).json(success(result, `Assigned ${result.assigned} new reviewer assignment(s).${warning}`));
    } catch (error) {
      next(error);
    }
  };

  createDecision = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.body.qualityAssessmentProcessId);
      const decision = await this.decisionService.createDecision(projectId, req.body.paperId, req.user!.uid, req.body);
      await recordQaAudit(projectId, req.user!.uid, 'Submitted quality assessment review', decision.id, {
        paperId: decision.paperId,
        totalScore: decision.score,
      });
      res.status(200).json(success(decision, 'Quality assessment submitted successfully'));
    } catch (error) {
      next(error);
    }
  };

  updateDecision = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const decision = await this.decisionService.updateDecision(req.params.id, req.user!.uid, req.body);
      await recordQaAudit(parseDecisionId(req.params.id).projectId, req.user!.uid, 'Updated quality assessment review', decision.id, {
        paperId: decision.paperId,
        totalScore: decision.score,
      });
      res.status(200).json(success(decision, 'Quality assessment updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  createResolution = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.body.qualityAssessmentProcessId);
      const resolution = await this.resolutionService.resolvePaper(projectId, req.body.paperId, req.body, req.user!.uid, 'create');
      await recordQaAudit(projectId, req.user!.uid, 'Resolved paper quality', resolution.id, {
        paperId: resolution.paperId,
        finalDecision: resolution.finalDecision,
        finalScore: resolution.finalScore,
      });
      res.status(200).json(success(resolution, 'Quality assessment resolved successfully'));
    } catch (error) {
      next(error);
    }
  };

  updateResolution = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, paperId } = parseResolutionId(req.params.id);
      const resolution = await this.resolutionService.resolvePaper(projectId, paperId, req.body, req.user!.uid, 'update');
      await recordQaAudit(projectId, req.user!.uid, 'Updated paper quality resolution', resolution.id, {
        paperId: resolution.paperId,
        finalDecision: resolution.finalDecision,
        finalScore: resolution.finalScore,
      });
      res.status(200).json(success(resolution, 'Resolution updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  reopenPaper = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      const result = await this.resolutionService.reopenPaper(projectId, req.params.paperId, req.user!.uid);
      await recordQaAudit(projectId, req.user!.uid, 'Reopened quality assessment paper', req.params.paperId, {
        paperId: req.params.paperId,
        phaseReopened: result.phaseReopened,
        previousResolution: result.previousResolution,
      });
      res.status(200).json(success(result, 'Quality assessment paper reopened successfully'));
    } catch (error) {
      next(error);
    }
  };

  autoResolve = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.body.qualityAssessmentProcessId);
      const result = await this.resolutionService.autoResolve(projectId, req.body, req.user!.uid);
      await recordQaAudit(projectId, req.user!.uid, 'Auto-resolved quality assessment papers', toProcessId(projectId), { ...result });
      res.status(200).json(success(result, `Auto-resolved ${result.resolved} paper(s); ${result.skipped} not ready (unassigned or still being assessed).`));
    } catch (error) {
      next(error);
    }
  };

  getLeaderDashboard = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      res.status(200).json(success(await this.dashboardService.buildLeaderDashboard(projectId, dashboardParams(req))));
    } catch (error) {
      next(error);
    }
  };

  getMyAssignments = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      res.status(200).json(success(
        await this.dashboardService.buildMemberDashboard(projectId, req.user!.uid, dashboardParams(req)),
      ));
    } catch (error) {
      next(error);
    }
  };

  // CSV with one row per reviewer assessment.
  exportResults = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = projectIdFromProcessId(req.params.processId);
      const { projectRef } = await this.loadProject(projectId);

      const papersSnapshot = await papersForProject(projectRef).get();
      const rows: string[][] = [[
        'Paper ID',
        'Paper Title',
        'Reviewer ID',
        'Total Score',
        'Scores',
        'Created At',
        'Updated At',
      ]];

      for (const paperDoc of papersSnapshot.docs) {
        const paper = await hydratePaper(paperDoc.data());
        const assessments = await paperDoc.ref.collection('qualityAssessments').get();
        for (const assessmentDoc of assessments.docs) {
          const assessment = assessmentDoc.data();
          rows.push([
            String(assessment.paperId || paper.id || paperDoc.id),
            String(paper.title || paper.name || ''),
            String(assessment.reviewerId || assessmentDoc.id),
            String(assessment.totalScore ?? ''),
            JSON.stringify(assessment.scores || {}),
            String(assessment.createdAt || ''),
            String(assessment.updatedAt || ''),
          ]);
        }
      }

      const csv = `﻿${rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="qa_results_${toProcessId(projectId)}.csv"`);
      res.status(200).send(csv);
    } catch (error) {
      next(error);
    }
  };
}

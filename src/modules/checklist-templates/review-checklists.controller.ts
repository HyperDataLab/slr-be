import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ReviewChecklistsService } from './review-checklists.service.js';
import { generateChecklistDocxReport } from './checklist-report.generator.js';

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  message,
  data,
  errors: [],
});

export class ReviewChecklistsController {
  private service = new ReviewChecklistsService();

  cloneTemplateToReview = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { reviewId } = req.params;
      const { templateId } = req.body;
      const data = await this.service.cloneTemplateToReview(reviewId, templateId);
      res.status(201).json(success(data, 'Checklist cloned successfully to review'));
    } catch (error) {
      next(error);
    }
  };

  getReviewChecklists = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { reviewId } = req.params;
      const data = await this.service.getReviewChecklists(reviewId);
      res.status(200).json(success(data, 'Review checklists retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  getChecklistById = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { checkListId } = req.params;
      const data = await this.service.getChecklistById(checkListId);
      res.status(200).json(success(data, 'Checklist retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  updateChecklistItem = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { checkListId, itemId } = req.params;
      const data = await this.service.updateChecklistItem(checkListId, itemId, req.body);
      res.status(200).json(success(data, 'Checklist item updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  updateItemStatus = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { checkListId, itemId } = req.params;
      const { isReported } = req.body;
      const data = await this.service.updateChecklistItem(checkListId, itemId, { isReported });
      res.status(200).json(success(data, 'Checklist item status updated successfully'));
    } catch (error) {
      next(error);
    }
  };

  getChecklistCompletion = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { checkListId } = req.params;
      const data = await this.service.getChecklistCompletion(checkListId);
      res.status(200).json(success(data, 'Checklist completion retrieved successfully'));
    } catch (error) {
      next(error);
    }
  };

  generateReport = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { checkListId } = req.params;
      const { includeOnlyCompletedItems } = req.body || {};
      const checklist = await this.service.getChecklistById(checkListId);

      const buffer = await generateChecklistDocxReport(checklist, {
        includeOnlyCompletedItems,
      });

      const safeTitle = (checklist.reviewTitle || 'checklist-report')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeTitle}-${checkListId}.docx"`,
      );
      res.setHeader('Content-Length', buffer.length);
      res.status(200).send(buffer);
    } catch (error) {
      next(error);
    }
  };

  autoFillChecklist = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      res.status(202).json(success({ taskId: `task_${Date.now()}`, status: 'Queued' }, 'Auto-fill queued successfully'));
    } catch (error) {
      next(error);
    }
  };
}

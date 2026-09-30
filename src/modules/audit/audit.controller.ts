import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { AuditService } from './audit.service.js';

export class AuditController {
  private auditService = new AuditService();

  getAdminAuditLogs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const {
        pageNumber,
        pageSize,
        search,
        user,
        actionType,
        status,
        startDate,
        endDate,
      } = req.query;

      const result = await this.auditService.getAdminAuditLogs({
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        search: search as string,
        user: user as string,
        actionType: actionType as string,
        status: status as string,
        startDate: startDate as string,
        endDate: endDate as string,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Audit logs retrieved successfully',
        errors: null,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getProjectLeaderAuditLogs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const {
        pageNumber,
        pageSize,
        search,
        user,
        actionType,
        status,
        startDate,
        endDate,
      } = req.query;

      const result = await this.auditService.getProjectLeaderAuditLogs(projectId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        search: search as string,
        user: user as string,
        actionType: actionType as string,
        status: status as string,
        startDate: startDate as string,
        endDate: endDate as string,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Project audit logs retrieved successfully',
        errors: null,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}

import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PrismaService } from './prisma.service.js';

export class PrismaController {
  private prismaService = new PrismaService();

  getLive = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const stats = await this.prismaService.calculateLiveStatistics(projectId);
      res.status(200).json({ success: true, data: stats });
    } catch (error) {
      next(error);
    }
  };

  generateReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const userId = req.user!.uid;
      const { version, notes, generatedBy } = req.body || {};
      const report = await this.prismaService.generateReport(projectId, userId, {
        version,
        notes,
        generatedBy,
      });
      res.status(201).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  listReports = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const reports = await this.prismaService.listReports(projectId);
      res.status(200).json({ success: true, data: reports });
    } catch (error) {
      next(error);
    }
  };

  getLatestReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const report = await this.prismaService.getLatestReport(projectId);
      if (!report) {
        return res.status(404).json({ success: false, message: 'No PRISMA report found' });
      }
      res.status(200).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  getReportById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, reportId } = req.params;
      const report = await this.prismaService.getReportById(projectId, reportId);
      if (!report) {
        return res.status(404).json({ success: false, message: 'PRISMA report not found' });
      }
      res.status(200).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };
}

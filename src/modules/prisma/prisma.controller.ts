import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PrismaService } from './prisma.service.js';

const normalizeProjectId = (val?: string) => String(val || '').replace(/^(rp_|sp_)/, '');

export class PrismaController {
  private prismaService = new PrismaService();

  getLive = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
      const stats = await this.prismaService.calculateLiveStatistics(projectId);
      res.status(200).json({ success: true, data: stats });
    } catch (error) {
      next(error);
    }
  };

  generateReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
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
      const projectId = normalizeProjectId(req.params.projectId);
      const reports = await this.prismaService.listReports(projectId);
      res.status(200).json({ success: true, data: reports });
    } catch (error) {
      next(error);
    }
  };

  getLatestReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
      if (
        req.query.format === 'docx' ||
        req.headers.accept?.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      ) {
        return this.exportLatestDocx(req, res, next);
      }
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
      const projectId = normalizeProjectId(req.params.projectId);
      const { reportId } = req.params;
      if (
        req.query.format === 'docx' ||
        req.headers.accept?.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      ) {
        return this.exportDocx(req, res, next);
      }
      const report = await this.prismaService.getReportById(projectId, reportId);
      if (!report) {
        return res.status(404).json({ success: false, message: 'PRISMA report not found' });
      }
      res.status(200).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  exportLatestDocx = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
      const buffer = await this.prismaService.generateDocxReport(projectId, 'latest');
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="PRISMA_Flow_Diagram_${projectId}.docx"`,
      );
      return res.send(buffer);
    } catch (error) {
      next(error);
    }
  };

  exportDocx = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
      const { reportId } = req.params;
      const buffer = await this.prismaService.generateDocxReport(projectId, reportId);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="PRISMA_Flow_Diagram_${projectId}_${reportId}.docx"`,
      );
      return res.send(buffer);
    } catch (error) {
      next(error);
    }
  };

  cleanupReports = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = normalizeProjectId(req.params.projectId);
      const result = await this.prismaService.cleanupDuplicateReports(projectId);
      res.status(200).json({ success: true, data: result, message: 'Cleaned up duplicate reports' });
    } catch (error) {
      next(error);
    }
  };
}

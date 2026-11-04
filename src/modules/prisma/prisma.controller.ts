import { Response, NextFunction } from 'express';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { PrismaService } from './prisma.service.js';
import { generatePrismaFlowDiagramDocx } from './prisma-flow-diagram.generator.js';
import { cacheService } from '../../shared/cache/cache.service.js';

const LIVE_PRISMA_CACHE_TTL_MS = 3_000;

const DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export class PrismaController {
  private prismaService = new PrismaService();

  getLive = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const cacheKey = `prisma:live:${req.params.projectId}`;
      let stats = await cacheService.get<Awaited<ReturnType<PrismaService['calculateLiveStatistics']>>>(cacheKey);
      if (stats === null) {
        stats = await this.prismaService.calculateLiveStatistics(req.params.projectId);
        await cacheService.set(cacheKey, stats, LIVE_PRISMA_CACHE_TTL_MS);
      }
      res.status(200).json({ success: true, data: stats });
    } catch (error) {
      next(error);
    }
  };

  exportWritingJson = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.prismaService.buildWritingExport(req.params.projectId);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="prisma-writing-${req.params.projectId}.json"`);
      res.status(200).json(data);
    } catch (error) {
      next(error);
    }
  };

  exportFlowDiagramDocx = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const data = await this.prismaService.buildWritingExport(req.params.projectId);
      const buffer = await generatePrismaFlowDiagramDocx(data);
      res.setHeader('Content-Type', DOCX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="prisma-2020-flow-${req.params.projectId}.docx"`);
      res.send(buffer);
    } catch (error) {
      next(error);
    }
  };

  classifySource = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await this.prismaService.classifySearchSource(req.params.projectId, req.params.sourceId, req.body.group);
      res.status(200).json({ success: true, data: { sourceId: req.params.sourceId, group: req.body.group } });
    } catch (error) {
      next(error);
    }
  };

  generateReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const report = await this.prismaService.generateReport(req.params.projectId, req.user!.uid, req.body);
      res.status(201).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  listReports = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const reports = await this.prismaService.listReports(req.params.projectId);
      res.status(200).json({ success: true, data: reports });
    } catch (error) {
      next(error);
    }
  };

  getLatestReport = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const report = await this.prismaService.getLatestReport(req.params.projectId);
      if (!report) {
        throw new NotFoundError('No PRISMA report found', 'PRISMA_REPORT_NOT_FOUND');
      }
      res.status(200).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  getReportById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const report = await this.prismaService.getReportById(req.params.projectId, req.params.reportId);
      if (!report) {
        throw new NotFoundError('PRISMA report not found', 'PRISMA_REPORT_NOT_FOUND');
      }
      res.status(200).json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  };

  exportLatestDocx = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const buffer = await this.prismaService.generateDocxReport(projectId);
      res.setHeader('Content-Type', DOCX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="PRISMA_Flow_Diagram_${projectId}.docx"`);
      res.send(buffer);
    } catch (error) {
      next(error);
    }
  };

  exportDocx = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, reportId } = req.params;
      const buffer = await this.prismaService.generateDocxReport(projectId, reportId);
      res.setHeader('Content-Type', DOCX_CONTENT_TYPE);
      res.setHeader('Content-Disposition', `attachment; filename="PRISMA_Flow_Diagram_${projectId}_${reportId}.docx"`);
      res.send(buffer);
    } catch (error) {
      next(error);
    }
  };
}

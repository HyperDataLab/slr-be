import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ProjectsService } from './projects.service.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { env } from '../../config/env.js';
import { AISetupService } from '../ai-setup/ai-setup.service.js';

export class ProjectsController {
  private projectsService = new ProjectsService();
  private aiSetupService = new AISetupService();

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const project = await this.projectsService.createProject(userId, req.body);
      res.status(201).json({ success: true, data: project });
    } catch (error) {
      next(error);
    }
  };

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const projects = await this.projectsService.listUserProjects(userId);

      const pageNumber = parseInt(req.query.pageNumber as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 10;
      const totalCount = projects.length;
      const totalPages = Math.ceil(totalCount / pageSize);
      const start = (pageNumber - 1) * pageSize;
      const paginatedItems = projects.slice(start, start + pageSize);

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: {
          items: paginatedItems,
          pageNumber,
          pageSize,
          totalCount,
          totalPages,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.getProject(projectId);
      res.status(200).json({ success: true, data: project });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const updated = await this.projectsService.updateProject(projectId, req.body);
      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  activate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.activateProject(projectId);
      res.status(200).json({ success: true, data: project });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const userId = req.user!.uid;
      await this.projectsService.deleteProject(projectId, userId);
      res.status(200).json({ success: true, message: 'Project deleted successfully' });
    } catch (error) {
      next(error);
    }
  };

  // --- Member Handlers ---

  listMembers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const members = await this.projectsService.listMembers(projectId);
      res.status(200).json({ success: true, data: members });
    } catch (error) {
      next(error);
    }
  };

  addMember = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const member = await this.projectsService.addMember(projectId, req.body);
      res.status(201).json({ success: true, data: member });
    } catch (error) {
      next(error);
    }
  };

  updateMemberRole = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, userId } = req.params;
      const updated = await this.projectsService.updateMemberRole(projectId, userId, req.body.role);
      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  removeMember = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, userId } = req.params;
      await this.projectsService.removeMember(projectId, userId);
      res.status(200).json({ success: true, message: 'Member removed successfully' });
    } catch (error) {
      next(error);
    }
  };

  getMyMembership = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const userId = req.user!.uid;
      const member = await this.projectsService.getMember(projectId, userId);
      if (!member) {
        throw new NotFoundError('Member not found in project');
      }
      const roleNumberMap: Record<string, number> = {
        OWNER: 1,
        ADMIN: 2,
        REVIEWER: 3,
        VIEWER: 4,
      };
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
          role: member.role,
          roleNumber: roleNumberMap[member.role] || 3,
          roleText: member.role,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getReviewProcesses = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.getProject(projectId);
      const now = new Date().toISOString();
      const reviewProcess = {
        id: `rp_${projectId}`,
        processId: `rp_${projectId}`,
        projectId,
        name: project?.name || 'Systematic Literature Review',
        processName: project?.name || 'Systematic Literature Review',
        statusText: 'InProgress',
        status: 1,
        currentPhase: 1,
        currentPhaseText: 'Screening',
        progressPercent: 50,
        totalPapersImported: 0,
        totalIncludedPapers: 0,
        totalExcludedPapers: 0,
        startedAt: project?.createdAt || now,
        completedAt: null,
        notes: 'Primary review process running on Firebase backend.',
        createdAt: project?.createdAt || now,
        modifiedAt: project?.updatedAt || now,
      };
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: [reviewProcess],
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getAiSetupDetails = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const details = await this.aiSetupService.getSetupDetails(projectId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: details,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}


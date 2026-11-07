import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ProjectsService, formatProject, formatProjectForMember } from './projects.service.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';
import { parseOsfRegistration } from './osf-registration.parser.js';
import { env } from '../../config/env.js';
import { AISetupService } from '../ai-setup/ai-setup.service.js';
import { InvitationsService } from '../invitations/invitations.service.js';
import { ReviewProcessesService } from '../review-processes/review-processes.service.js';
import { normalizeProjectRole } from '../../middleware/role.middleware.js';
import { createProjectSlrArchive } from './project-package.service.js';

export class ProjectsController {
  private projectsService = new ProjectsService();
  private aiSetupService = new AISetupService();
  private invitationsService = new InvitationsService();
  private reviewProcessesService = new ReviewProcessesService();

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const project = await this.projectsService.createProject(userId, req.body);
      res.status(201).json({
        isSuccess: true,
        success: true,
        message: 'Project created successfully',
        errors: null,
        data: formatProjectForMember(formatProject(project), 'OWNER'),
      });
    } catch (error) {
      next(error);
    }
  };

  createFromOsfFile = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) {
        throw new BadRequestError('An OSF registration file is required', 'OSF_FILE_REQUIRED');
      }
      if (!['text/plain', 'text/markdown', 'application/octet-stream'].includes(file.mimetype)
        && !/\.(md|markdown|txt)$/i.test(file.originalname)) {
        throw new BadRequestError('Only .md, .markdown, and .txt OSF files are supported', 'INVALID_OSF_FILE_TYPE');
      }

      const content = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
      const registration = parseOsfRegistration(content);
      const title = registration.title;
      if (!title) {
        throw new BadRequestError('The OSF file does not contain a GSRRF-1 Title field', 'OSF_TITLE_REQUIRED');
      }

      const project = await this.projectsService.createProjectFromOsfFile(req.user!.uid, {
        title,
        domain: registration.subjects,
        description: registration.background,
        sourceFileName: file.originalname,
        registration,
      });

      res.status(201).json({
        isSuccess: true,
        success: true,
        message: 'Project created from OSF file successfully',
        errors: null,
        data: formatProjectForMember(formatProject(project), 'OWNER'),
        scan: {
          sectionCount: registration.sections.length,
          expectedSectionCount: 65,
          missingSectionIds: registration.missingSectionIds,
          authorCompletionSectionIds: registration.authorCompletionSectionIds,
          researchQuestionCount: registration.primaryResearchQuestions.length + registration.secondaryResearchQuestions.length,
          inclusionCriteriaCount: registration.inclusionCriteria.length,
          exclusionCriteriaCount: registration.exclusionCriteria.length,
          extractedEntityCount: registration.extractedEntities.length,
        },
        importedResources: {
          documentId: project.osfImport?.sourceDocumentId,
          timelineEventId: project.osfImport?.timelineEventId,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const allProjects = (await this.projectsService.listUserProjectsWithLeaders(
        userId,
        req.user!.roles?.includes('ADMIN') ?? false,
      )).filter((project) => !project.deletedAt);

      let filtered = [...allProjects];

      const statusQuery = (req.query.status as string)?.trim().toLowerCase();
      if (statusQuery) {
        filtered = filtered.filter((p: any) => {
          const text = (p.statusText || '').toLowerCase();
          const rawStatus = (typeof p.status === 'string' ? p.status : '').toLowerCase();
          if (statusQuery === 'draft') {
            return text === 'draft' || rawStatus === 'planning' || rawStatus === 'draft';
          }
          if (statusQuery === 'active') {
            return text === 'active' || (rawStatus !== 'planning' && rawStatus !== 'draft' && rawStatus !== 'completed');
          }
          if (statusQuery === 'completed') {
            return text === 'completed' || rawStatus === 'completed';
          }
          return text === statusQuery || rawStatus === statusQuery;
        });
      }

      const searchQuery = ((req.query.search || req.query.searchQuery || req.query.title) as string)?.trim().toLowerCase();
      if (searchQuery) {
        filtered = filtered.filter((p: any) =>
          (p.title && p.title.toLowerCase().includes(searchQuery)) ||
          (p.name && p.name.toLowerCase().includes(searchQuery)) ||
          (p.code && p.code.toLowerCase().includes(searchQuery)) ||
          (p.domain && p.domain.toLowerCase().includes(searchQuery))
        );
      }

      const pageNumber = parseInt(req.query.pageNumber as string) || 1;
      const pageSize = parseInt(req.query.pageSize as string) || 10;
      const totalCount = filtered.length;
      const totalPages = Math.ceil(totalCount / pageSize);
      const start = (pageNumber - 1) * pageSize;
      const paginatedItems = filtered.slice(start, start + pageSize);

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
          activeCount: allProjects.filter((p: any) => p.statusText === 'Active').length,
          completedCount: allProjects.filter((p: any) => p.statusText === 'Completed').length,
          draftCount: allProjects.filter((p: any) => p.statusText === 'Draft').length,
          allTotalCount: allProjects.length,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  listDeleted = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const isSystemAdmin = req.user!.roles?.includes('ADMIN') ?? false;
      const projects = await this.projectsService.listUserProjectsWithLeaders(userId, isSystemAdmin);
      let filtered = projects.filter((project) => Boolean(project.deletedAt)
        && (isSystemAdmin || project.ownerId === userId));
      const searchQuery = String(req.query.search || '').trim().toLowerCase();
      if (searchQuery) {
        filtered = filtered.filter((project) =>
          [project.name, project.id, project.domain]
            .some((value) => String(value || '').toLowerCase().includes(searchQuery)),
        );
      }

      const pageNumber = Math.max(1, Number.parseInt(String(req.query.pageNumber || '1'), 10) || 1);
      const pageSize = Math.max(1, Number.parseInt(String(req.query.pageSize || '10'), 10) || 10);
      const totalCount = filtered.length;
      const start = (pageNumber - 1) * pageSize;
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: {
          items: filtered.slice(start, start + pageSize),
          pageNumber,
          pageSize,
          totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  exportExcel = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.uid;
      const projects = await this.projectsService.listUserProjects(userId);
      const header = 'ID,Name,Domain,Status,Owner ID,Created At\n';
      const rows = projects.map((p) =>
        `"${p.id}","${p.name}","${p.domain}","${p.status}","${p.ownerId}","${p.createdAt}"`
      ).join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="projects_export.csv"');
      res.status(200).send(header + rows);
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.getProjectForMember(
        projectId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ success: true, isSuccess: true, data: project });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const updated = await this.projectsService.updateProject(projectId, req.body);
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: formatProjectForMember(formatProject(updated), 'OWNER'),
      });
    } catch (error) {
      next(error);
    }
  };

  activate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.activateProject(projectId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: formatProjectForMember(formatProject(project), 'OWNER'),
      });
    } catch (error) {
      next(error);
    }
  };

  updateDates = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      await this.projectsService.updateProjectDates(projectId, req.body);
      const detail = await this.projectsService.getProjectForMember(
        projectId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({
        success: true,
        isSuccess: true,
        message: 'Project dates updated successfully',
        errors: null,
        data: detail,
      });
    } catch (error) {
      next(error);
    }
  };

  complete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.completeProject(projectId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Project marked as completed',
        data: formatProjectForMember(formatProject(project), 'OWNER'),
      });
    } catch (error) {
      next(error);
    }
  };

  archive = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const project = await this.projectsService.archiveProject(projectId);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Project archived',
        data: formatProjectForMember(formatProject(project), 'OWNER'),
      });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const userId = req.user!.uid;
      await this.projectsService.deleteProject(
        projectId,
        userId,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ success: true, message: 'Project deleted successfully' });
    } catch (error) {
      next(error);
    }
  };

  softDelete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await this.projectsService.softDeleteProject(
        req.params.projectId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ success: true, message: 'Project moved to deleted projects' });
    } catch (error) {
      next(error);
    }
  };

  restore = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      await this.projectsService.restoreProject(
        req.params.projectId,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(200).json({ success: true, message: 'Project restored successfully' });
    } catch (error) {
      next(error);
    }
  };

  // --- Member Handlers ---

  listMembers = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const members = await this.projectsService.listMembers(projectId);
      const formatted = members.map((m: any) => {
        const role = normalizeProjectRole(m.role);
        return {
          userId: m.userId || m.id,
          projectId,
          role: role === 'OWNER' ? 1 : role === 'REVIEWER' ? 3 : 0,
          roleText: role || 'UNKNOWN',
          joinedAt: m.joinedAt || new Date().toISOString(),
          userName: m.userName || m.username || m.email?.split('@')[0] || 'User',
          fullName: m.fullName || m.displayName || m.userName || 'User',
          email: m.email || '',
        };
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: {
          items: formatted,
          pageNumber: 1,
          pageSize: formatted.length || 10,
          totalCount: formatted.length,
          totalPages: 1,
        },
      });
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
      const isSystemAdmin = req.user!.roles?.includes('ADMIN') ?? false;
      const [project, member] = await Promise.all([
        this.projectsService.getProject(projectId),
        isSystemAdmin ? Promise.resolve(null) : this.projectsService.getMember(projectId, userId),
      ]);
      const role = isSystemAdmin || project.ownerId === userId
        ? 'OWNER'
        : normalizeProjectRole(member?.role);
      if (!role) {
        throw new NotFoundError('Member not found in project');
      }
      const roleNumberMap: Record<'OWNER' | 'LECTURER' | 'REVIEWER', number> = {
        OWNER: 1,
        LECTURER: 2,
        REVIEWER: 3,
      };
      res.status(200).json({
        success: true,
        isSuccess: true,
        data: {
          role,
          roleNumber: roleNumberMap[role] || 3,
          roleText: role,
          isLeader: role === 'OWNER',
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getReviewProcesses = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const reviewProcess = await this.reviewProcessesService.getOverview(
        `rp_${projectId}`,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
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

  createReviewProcess = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const process = await this.reviewProcessesService.createProjectReviewProcess(
        req.params.projectId,
        req.body,
        req.user!.uid,
        req.user!.roles?.includes('ADMIN') ?? false,
      );
      res.status(201).json({
        isSuccess: true,
        success: true,
        data: process,
        message: 'Review process created successfully',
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
  sendInvitations = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const invitedByUserId = req.user!.uid;
      await this.invitationsService.sendInvitations(projectId, invitedByUserId, req.body);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: 'Invitations sent successfully',
        errors: null,
        data: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getPicocs = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const setup = await this.aiSetupService.getSetupDetails(projectId);
      const picoc = setup.picoc;
      const hasPicoc = Object.values(picoc).some((value) => String(value || '').trim().length > 0);
      const project = await this.projectsService.getProject(projectId);

      res.status(200).json({
        isSuccess: true,
        success: true,
        data: hasPicoc ? [{
          id: `${projectId}_picoc`,
          projectId,
          population: picoc.population || '',
          intervention: picoc.intervention || '',
          comparator: picoc.comparator || '',
          outcome: picoc.outcome || '',
          context: picoc.context || '',
          createdAt: project?.createdAt || new Date().toISOString(),
        }] : [],
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getResearchQuestions = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const setup = await this.aiSetupService.getSetupDetails(projectId);
      const project = await this.projectsService.getProject(projectId);
      const createdAt = project?.createdAt || new Date().toISOString();
      const researchQuestions = (setup.researchQuestions || []).map((question: { id?: string; questionText?: string }, index: number) => ({
        id: question.id || `${projectId}_rq_${index + 1}`,
        projectId,
        questionText: question.questionText || '',
        createdAt,
      }));

      res.status(200).json({
        isSuccess: true,
        success: true,
        data: researchQuestions,
        message: '',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  exportSlrPackage = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = req.params.projectId;
      const archive = await createProjectSlrArchive(projectId);
      const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'application/vnd.slr+zip');
      res.setHeader('Content-Disposition', `attachment; filename="slr-project-${safeId}.slr"`);
      archive.on('error', (error) => res.destroy(error));
      archive.pipe(res);
      void archive.finalize().catch((error: Error) => res.destroy(error));
    } catch (error) {
      next(error);
    }
  };
  listInvitations = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const status = req.query.status !== undefined ? Number(req.query.status) : undefined;
      const invitations = await this.invitationsService.getInvitationsFrom(projectId, status);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: '',
        errors: null,
        data: invitations,
      });
    } catch (error) {
      next(error);
    }
  };
}

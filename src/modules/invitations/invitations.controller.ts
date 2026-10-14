import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { InvitationsService } from './invitations.service.js';

export class InvitationsController {
  private service = new InvitationsService();

  getFromProject = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const status = req.query.status !== undefined ? Number(req.query.status) : undefined;
      const invitations = await this.service.getInvitationsFrom(projectId, status);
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

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const invitation = await this.service.getInvitationById(id, req.user!);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: invitation,
      });
    } catch (error) {
      next(error);
    }
  };

  sendInvitations = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const invitedByUserId = req.user!.uid;
      const result = await this.service.sendInvitations(projectId, invitedByUserId, req.body);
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

  accept = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { invitationId } = req.params;
      await this.service.acceptInvitation(invitationId, req.user!.uid);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: null,
      });
    } catch (error) {
      next(error);
    }
  };

  reject = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { invitationId } = req.params;
      const { responseMessage } = req.body;
      await this.service.rejectInvitation(invitationId, req.user!.uid, responseMessage);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: null,
      });
    } catch (error) {
      next(error);
    }
  };

  cancel = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      await this.service.cancelInvitation(id, req.user!);
      res.status(200).json({
        isSuccess: true,
        success: true,
        data: null,
      });
    } catch (error) {
      next(error);
    }
  };
}

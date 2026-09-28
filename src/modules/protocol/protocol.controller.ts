import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ProtocolService } from './protocol.service.js';

export class ProtocolController {
  private protocolService = new ProtocolService();

  get = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const protocol = await this.protocolService.getProtocol(projectId);
      res.status(200).json({ success: true, data: protocol });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const updated = await this.protocolService.updateProtocol(projectId, req.body);
      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  };
}

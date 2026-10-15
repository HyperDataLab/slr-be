import { createLogger } from '../../config/logger.js';
import { AuditService } from '../audit/audit.service.js';

const logger = createLogger('QUALITY_ASSESSMENT');

const audit = new AuditService();

const QA_RESOURCE = 'QualityAssessment';

/**
 * Records who did what in Quality Assessment. Called after the action succeeded; a failure to write the
 * audit entry is logged but never fails the request the user already completed.
 */
export const recordQaAudit = async (
  projectId: string,
  userId: string,
  action: string,
  entityId: string,
  metadata?: Record<string, unknown>,
): Promise<void> => {
  try {
    await audit.log(projectId, userId, action, QA_RESOURCE, entityId, metadata);
  } catch (error) {
    logger.warn({ err: error, projectId, action }, 'Failed to write quality assessment audit log');
  }
};

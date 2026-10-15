import { createLogger } from '../../config/logger.js';
import { AuditService } from '../audit/audit.service.js';

const logger = createLogger('SYNTHESIS');
const audit = new AuditService();

const SYNTHESIS_RESOURCE = 'Synthesis';

/**
 * Records who did what in Synthesis. Called after the action succeeded; a failure to write the audit
 * entry is logged but never fails the request the user already completed.
 */
export const recordSynthesisAudit = async (
  projectId: string,
  userId: string,
  action: string,
  entityId: string,
  metadata?: Record<string, unknown>,
): Promise<void> => {
  try {
    await audit.log(projectId, userId, action, SYNTHESIS_RESOURCE, entityId, metadata);
  } catch (error) {
    logger.warn({ err: error, projectId, action }, 'Failed to write synthesis audit log');
  }
};

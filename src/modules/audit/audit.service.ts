import { db } from '../../config/firebase.js';

export interface AuditLogEntry {
  id: string;
  projectId: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, any>;
  timestamp: string;
}

export class AuditService {
  async log(
    projectId: string,
    userId: string,
    action: string,
    entityType: string,
    entityId: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    const auditRef = db.collection('projects').doc(projectId).collection('auditLogs').doc();
    const entry: AuditLogEntry = {
      id: auditRef.id,
      projectId,
      userId,
      action,
      entityType,
      entityId,
      metadata,
      timestamp: new Date().toISOString(),
    };

    await auditRef.set(entry);
  }

  async listProjectLogs(projectId: string, limit = 100): Promise<AuditLogEntry[]> {
    const snapshot = await db
      .collection('projects')
      .doc(projectId)
      .collection('auditLogs')
      .orderBy('timestamp', 'desc')
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => doc.data() as AuditLogEntry);
  }
}

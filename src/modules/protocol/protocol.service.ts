import { db } from '../../config/firebase.js';
import { NotFoundError } from '../../shared/errors/app-error.js';

export interface ProtocolData {
  researchQuestions: Array<{ id: string; code?: string; question: string; rationale?: string }>;
  pico: {
    population: string[];
    intervention: string[];
    comparison: string[];
    outcome: string[];
    context: string[];
  };
  inclusionCriteria: Array<{ id: string; code?: string; description: string }>;
  exclusionCriteria: Array<{ id: string; code?: string; description: string }>;
  updatedAt: string;
}

export class ProtocolService {
  async getProtocol(projectId: string): Promise<ProtocolData> {
    const protocolDoc = await db
      .collection('projects')
      .doc(projectId)
      .collection('protocol')
      .doc('main')
      .get();

    if (!protocolDoc.exists) {
      throw new NotFoundError('Protocol document not found');
    }

    return protocolDoc.data() as ProtocolData;
  }

  async updateProtocol(projectId: string, updates: Partial<ProtocolData>): Promise<ProtocolData> {
    const protocolRef = db
      .collection('projects')
      .doc(projectId)
      .collection('protocol')
      .doc('main');

    const payload = {
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    await protocolRef.set(payload, { merge: true });
    return this.getProtocol(projectId);
  }
}

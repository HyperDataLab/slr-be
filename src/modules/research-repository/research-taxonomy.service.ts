import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { cacheService } from '../../shared/cache/cache.service.js';

export type ResearchTaxonomyLevel = 'domain' | 'field' | 'subfield' | 'topic';
const collectionFor: Record<ResearchTaxonomyLevel, string> = {
  domain: 'researchTaxonomyDomains', field: 'researchTaxonomyFields',
  subfield: 'researchTaxonomySubfields', topic: 'researchTaxonomyTopics',
};

export interface ResearchTaxonomyNode {
  id: string;
  openAlexId: string;
  label: string;
  level: ResearchTaxonomyLevel;
  parentId?: string;
  parentOpenAlexId?: string;
  taxonomyVersion: string;
  synchronizedAt: string;
}

/** Persistence only: this service does not crawl OpenAlex or run PICOC suggestions. */
export class ResearchTaxonomyService {
  constructor(private readonly firestore: Firestore = db) {}

  async upsertNodes(nodes: ResearchTaxonomyNode[], taxonomyVersion: string): Promise<number> {
    let count = 0;
    for (let offset = 0; offset < nodes.length; offset += 400) {
      const batch = this.firestore.batch();
      for (const node of nodes.slice(offset, offset + 400)) {
        const collection = collectionFor[node.level];
        const docId = node.openAlexId.replace(/^https?:\/\/openalex\.org\//i, '').replace(/[^A-Za-z0-9_-]/g, '_');
        batch.set(this.firestore.collection(collection).doc(docId), {
          ...node, id: docId, taxonomyVersion, synchronizedAt: new Date().toISOString(),
        }, { merge: true });
        count++;
      }
      await batch.commit();
    }
    await this.firestore.collection('researchTaxonomySyncs').doc('openalex').set({ taxonomyVersion, synchronizedAt: new Date().toISOString(), nodeCount: count }, { merge: true });
    await cacheService.deleteByPrefix('repository-taxonomy:');
    return count;
  }

  async getNode(level: ResearchTaxonomyLevel, openAlexId: string): Promise<ResearchTaxonomyNode | null> {
    const docId = openAlexId.replace(/^https?:\/\/openalex\.org\//i, '').replace(/[^A-Za-z0-9_-]/g, '_');
    const doc = await this.firestore.collection(collectionFor[level]).doc(docId).get();
    return doc.exists ? doc.data() as ResearchTaxonomyNode : null;
  }
}

export const researchTaxonomy = new ResearchTaxonomyService();

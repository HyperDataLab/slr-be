import { createHash, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { ForbiddenError } from '../../shared/errors/app-error.js';
import { canonicalMetadataSchema, type ArtifactKind, type ArtifactProvenance, type ArtifactRecord, type CanonicalMetadata, type DocumentStructureRecord, type ResearchWorkRecord } from './repository.types.js';
import { buildRepositoryStorageLocation } from './repository-storage-location.js';

import { papersForProject } from '../papers/paper-collection.js';
const nowIso = () => new Date().toISOString();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function mergeCanonicalMetadata(previous: CanonicalMetadata | undefined, incoming: CanonicalMetadata): CanonicalMetadata {
  if (!previous) return incoming;
  const nonEmpty = Object.fromEntries(Object.entries(incoming).filter(([, value]) =>
    value !== undefined && value !== null && !(typeof value === 'string' && !value.trim()) && !(Array.isArray(value) && value.length === 0)
      && !(typeof value === 'object' && !Array.isArray(value) && Object.keys(value as Record<string, unknown>).length === 0),
  ));
  return canonicalMetadataSchema.parse({ ...previous, ...nonEmpty });
}

export function normalizeDoi(value?: string | null): string | undefined {
  if (!value?.trim()) return undefined;
  const doi = value.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '').replace(/[.\s]+$/, '');
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi : undefined;
}

export function normalizeOpenAlexId(value?: string | null): string | undefined {
  if (!value?.trim()) return undefined;
  const id = value.trim().replace(/^https?:\/\/openalex\.org\//i, '').toUpperCase();
  return /^[W]\d+$/.test(id) ? `https://openalex.org/${id}` : undefined;
}

export function identifierKey(type: string, value: string): string {
  return `${type.toLowerCase()}_${hash(value.toLowerCase()).slice(0, 48)}`;
}

export function workIdForIdentifiers(doi?: string, openAlexId?: string, external?: Record<string, string>, internalIdentity?: string): string {
  const trustedExternal = Object.entries(external || {}).sort(([a], [b]) => a.localeCompare(b))[0];
  const preferred = doi ? `doi:${doi}` : openAlexId ? `openalex:${openAlexId.toLowerCase()}` : trustedExternal ? `${trustedExternal[0].toLowerCase()}:${trustedExternal[1].toLowerCase()}` : internalIdentity ? `internal:${internalIdentity}` : randomUUID();
  return `work_${hash(preferred).slice(0, 40)}`;
}

export class ResearchRepositoryService {
  constructor(private readonly firestore: Firestore = db) {}

  async resolveOrCreateWork(input: {
    metadata: Partial<CanonicalMetadata> & Pick<CanonicalMetadata, 'title' | 'normalizedTitle'>;
    identifier?: { doi?: string; openAlexId?: string; external?: Record<string, string> };
    source: { provider: string; externalId?: string; sourceUrl?: string; originalMetadata?: unknown; priority?: number };
    projectId?: string;
    internalIdentity?: string;
    rejectRestrictedWork?: { message: string; code: string };
    retrievedAt?: string;
    classification?: Partial<ResearchWorkRecord['classification']>;
  }): Promise<{ workId: string; created: boolean }> {
    const doi = normalizeDoi(input.identifier?.doi || input.metadata.doi || input.metadata.normalizedDoi);
    const openAlexId = normalizeOpenAlexId(input.identifier?.openAlexId || input.metadata.openAlexId);
    const external = input.identifier?.external || input.metadata.externalIdentifiers || {};
    const mappings = [
      ...(doi ? [{ type: 'doi', value: doi }] : []),
      ...(openAlexId ? [{ type: 'openalex', value: openAlexId }] : []),
      ...Object.entries(external).map(([type, value]) => ({ type, value })),
    ];
    const metadata = canonicalMetadataSchema.parse({ ...input.metadata, doi, normalizedDoi: doi, openAlexId, externalIdentifiers: external, keywords: input.metadata.keywords || [], authors: input.metadata.authors || [] });
    const sourceId = hash(`${input.source.provider}:${input.source.externalId || ''}:${JSON.stringify(input.source.originalMetadata || metadata)}`).slice(0, 40);
    const workRef = this.firestore.collection('researchWorks').doc(workIdForIdentifiers(doi, openAlexId, external, input.internalIdentity));
    const identifierRefs = mappings.map(({ type, value }) => this.firestore.collection('researchIdentifiers').doc(identifierKey(type, value)));
    const now = input.retrievedAt || nowIso();

    try {
      return await this.firestore.runTransaction(async (tx) => {
      const existingMappings = await Promise.all(identifierRefs.map((ref) => tx.get(ref)));
      const mappedWorkIds = [...new Set(existingMappings.filter((snap) => snap.exists).map((snap) => String(snap.data()?.workId || '')))];
      if (mappedWorkIds.length > 1) {
        throw Object.assign(new Error(`Conflicting identifier mappings: ${mappedWorkIds.join(', ')}`), { code: 'IDENTIFIER_CONFLICT', workIds: mappedWorkIds });
      }
      const workId = mappedWorkIds[0] || workRef.id;
      const targetRef = this.firestore.collection('researchWorks').doc(workId);
      const existingWork = await tx.get(targetRef);
      const previous = existingWork.exists ? existingWork.data() as ResearchWorkRecord : undefined;
      if (input.rejectRestrictedWork && previous?.accessPolicy?.visibility === 'RESTRICTED') {
        throw new ForbiddenError(input.rejectRestrictedWork.message, input.rejectRestrictedWork.code);
      }
      const access = previous?.accessPolicy || { visibility: 'SYSTEM_WIDE' as const, allowedProjectIds: [] };
      const allowedProjectIds = [...new Set([...access.allowedProjectIds, ...(input.projectId ? [input.projectId] : [])])];
      const priority = input.source.priority ?? 50;
      const previousPriority = previous?.metadataProvenance?.sourcePriority ?? -1;
      const canonicalMetadata = !previous || priority >= previousPriority
        ? mergeCanonicalMetadata(previous?.canonicalMetadata, metadata)
        : previous.canonicalMetadata;
      const oldClassification = previous?.classification;
      const classification = {
        primaryTopicId: input.classification?.primaryTopicId || oldClassification?.primaryTopicId,
        topicIds: [...new Set([...(oldClassification?.topicIds || []), ...(input.classification?.topicIds || [])])],
        subfieldIds: [...new Set([...(oldClassification?.subfieldIds || []), ...(input.classification?.subfieldIds || [])])],
        fieldIds: [...new Set([...(oldClassification?.fieldIds || []), ...(input.classification?.fieldIds || [])])],
        domainIds: [...new Set([...(oldClassification?.domainIds || []), ...(input.classification?.domainIds || [])])],
        topics: [...new Map([...(oldClassification?.topics || []), ...(input.classification?.topics || [])].map((topic) => [topic.id, topic])).values()],
        taxonomyVersion: input.classification?.taxonomyVersion || oldClassification?.taxonomyVersion,
        taxonomyLabels: input.classification?.taxonomyLabels || oldClassification?.taxonomyLabels,
      };
      if (classification.primaryTopicId && !classification.topicIds.includes(classification.primaryTopicId)) classification.topicIds.unshift(classification.primaryTopicId);
      const record: ResearchWorkRecord = {
        schemaVersion: 2,
        canonicalMetadata,
        identifiers: {
          doi: doi || previous?.identifiers.doi,
          openAlexId: openAlexId || previous?.identifiers.openAlexId,
          external: { ...(previous?.identifiers.external || {}), ...external },
          aliases: previous?.identifiers.aliases || [],
        },
        classification,
        storageLocation: previous?.storageLocation || buildRepositoryStorageLocation(workId, canonicalMetadata, classification),
        currentArtifactIds: previous?.currentArtifactIds || {},
        contentAvailability: previous?.contentAvailability || { hasPdf: false, hasFullText: false, processingStatus: 'NOT_STARTED' },
        accessPolicy: { visibility: access.visibility === 'RESTRICTED' ? 'RESTRICTED' : 'SYSTEM_WIDE', allowedProjectIds },
        metadataProvenance: priority >= previousPriority ? { source: input.source.provider, sourcePriority: priority, retrievedAt: now, schemaVersion: 2 } : previous!.metadataProvenance,
        createdAt: previous?.createdAt || now,
        updatedAt: now,
      };
      tx.set(targetRef, record, { merge: true });
      tx.set(targetRef.collection('sourceRecords').doc(sourceId), {
        provider: input.source.provider,
        externalId: input.source.externalId || null,
        sourceUrl: input.source.sourceUrl || null,
        retrievedAt: now,
        originalMetadata: input.source.originalMetadata ?? metadata,
      }, { merge: true });
      mappings.forEach(({ type, value }, index) => {
        const snap = existingMappings[index];
        if (snap.exists && snap.data()?.workId !== workId) throw Object.assign(new Error(`Identifier ${type}:${value} is already mapped to another Work`), { code: 'IDENTIFIER_CONFLICT' });
        tx.set(identifierRefs[index], { identifierType: type.toLowerCase(), normalizedValue: value, workId, updatedAt: now }, { merge: true });
      });
      return { workId, created: !existingWork.exists };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'IDENTIFIER_CONFLICT') {
        const conflictId = `conflict_${hash(`${mappings.map(({ type, value }) => `${type}:${value}`).sort().join('|')}:${input.projectId || ''}`).slice(0, 40)}`;
        await this.firestore.collection('researchIdentityConflicts').doc(conflictId).set({
          conflictId, identifierKeys: mappings.map(({ type, value }) => identifierKey(type, value)),
          identifierValues: mappings, projectId: input.projectId || null, source: input.source.provider,
          error: error instanceof Error ? error.message : String(error), status: 'UNRESOLVED', createdAt: nowIso(),
        }, { merge: true });
      }
      throw error;
    }
  }

  async linkProjectPaper(projectId: string, paperId: string, workId: string, sourceId?: string, importBatchId?: string): Promise<void> {
    const membershipRef = papersForProject(projectId, this.firestore).doc(paperId);
    await this.firestore.runTransaction(async (tx) => {
      const [membership, work] = await Promise.all([tx.get(membershipRef), tx.get(this.firestore.collection('researchWorks').doc(workId))]);
      if (!membership.exists || membership.data()?.projectId !== projectId) throw new Error(`Project paper ${projectId}/${paperId} was not found`);
      if (!work.exists) throw new Error(`Research Work ${workId} was not found`);
      tx.update(membershipRef, { workId, ...(sourceId ? { sourceId } : {}), ...(importBatchId ? { importBatchId } : {}), updatedAt: nowIso() });
    });
  }

  async registerArtifact(input: {
    workId: string; kind: ArtifactKind; publicId: string; contentType: string; artifactId?: string; version?: number; checksum?: string | null;
    sizeBytes?: number | null; status?: ArtifactRecord['status']; sourceArtifactId?: string | null; processingRunId?: string | null;
    projectId?: string; deliveryType?: string; resourceType?: 'raw' | 'image' | 'video'; provenance?: ArtifactProvenance;
  }): Promise<string> {
    const artifactId = input.artifactId || `artifact_${hash(`${input.workId}:${input.kind}:${input.publicId}`).slice(0, 40)}`;
    const workRef = this.firestore.collection('researchWorks').doc(input.workId);
    const artifactRef = workRef.collection('artifacts').doc(artifactId);
    const now = nowIso();
    await this.firestore.runTransaction(async (tx) => {
      const [work, existing, siblings] = await Promise.all([
        tx.get(workRef), tx.get(artifactRef), tx.get(workRef.collection('artifacts').where('kind', '==', input.kind)),
      ]);
      if (!work.exists) throw new Error(`Research Work ${input.workId} was not found`);
      const previous = work.data() as ResearchWorkRecord;
      const allowedProjectIds = [...new Set([...(existing.data()?.accessPolicy?.allowedProjectIds || []), ...(input.projectId ? [input.projectId] : [])])];
      const record: ArtifactRecord = {
        artifactId, workId: input.workId, kind: input.kind, version: input.version || (existing.exists ? Number(existing.data()?.version || 1) : siblings.docs.reduce((max, doc) => Math.max(max, Number(doc.data().version) || 0), 0) + 1),
        checksum: input.checksum || null, contentType: input.contentType, storageProvider: 'CLOUDINARY', publicId: input.publicId,
        resourceType: input.resourceType || 'raw', deliveryType: input.deliveryType || 'upload', sizeBytes: input.sizeBytes ?? null,
        status: input.status || 'READY', sourceArtifactId: input.sourceArtifactId || null, processingRunId: input.processingRunId || null,
        schemaVersion: 2, accessPolicy: { visibility: existing.data()?.accessPolicy?.visibility === 'RESTRICTED' ? 'RESTRICTED' : 'SYSTEM_WIDE', allowedProjectIds }, createdAt: existing.data()?.createdAt || now, updatedAt: now,
        ...(input.provenance ? { provenance: input.provenance } : {}),
      };
      tx.set(artifactRef, record, { merge: true });
      const patch: Record<string, unknown> = { updatedAt: now };
      if (record.status === 'READY' && input.kind === 'SOURCE_PDF') {
        patch['contentAvailability.hasPdf'] = true; patch['contentAvailability.currentPdfArtifactId'] = artifactId; patch['currentArtifactIds.sourcePdf'] = artifactId;
      }
      if (record.status === 'READY' && input.kind === 'FULLTEXT_MARKDOWN') {
        patch['contentAvailability.hasFullText'] = true; patch['contentAvailability.currentFullTextArtifactId'] = artifactId; patch['currentArtifactIds.fullTextMarkdown'] = artifactId;
      }
      if (record.status === 'READY' && input.kind === 'FETCHER_FULLTEXT_MAPPING') {
        patch['contentAvailability.hasFullText'] = true;
      }
      if (record.status === 'READY' && ['PAPER_ANALYSIS_JSON', 'FETCHER_FULLTEXT_MARKDOWN'].includes(input.kind)) {
        patch['contentAvailability.hasAnalysis'] = true;
      }
      if (record.status === 'READY' && input.kind === 'METADATA_SNAPSHOT') patch['currentArtifactIds.metadataSnapshot'] = artifactId;
      if (record.status === 'READY' && input.kind === 'GROBID_TEI') patch['currentArtifactIds.grobidTei'] = artifactId;
      if (record.status === 'READY' && input.kind === 'STRUCTURED_SECTIONS') patch['currentArtifactIds.structuredSections'] = artifactId;
      if (record.status === 'READY' && input.kind === 'REFERENCES') patch['currentArtifactIds.references'] = artifactId;
      if (record.status === 'READY' && input.kind === 'TABLES') patch['currentArtifactIds.tables'] = artifactId;
      if (record.status === 'READY' && input.kind === 'FIGURES') patch['currentArtifactIds.figures'] = artifactId;
      tx.update(workRef, patch);
    });
    return artifactId;
  }

  async transitionArtifact(workId: string, artifactId: string, status: ArtifactRecord['status'], details: Record<string, unknown> = {}): Promise<void> {
    const ref = this.firestore.collection('researchWorks').doc(workId).collection('artifacts').doc(artifactId);
    const allowed: Record<ArtifactRecord['status'], ArtifactRecord['status'][]> = {
      PENDING: ['UPLOADING', 'FAILED'], UPLOADING: ['READY', 'FAILED'], PROCESSING: ['READY', 'FAILED'], READY: [], FAILED: ['PENDING', 'UPLOADING', 'PROCESSING'],
    };
    await this.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) throw new Error(`Artifact ${artifactId} was not found`);
      const current = snapshot.data() as ArtifactRecord;
      if (current.status !== status && !allowed[current.status].includes(status)) {
        throw new Error(`Invalid artifact status transition: ${current.status} -> ${status}`);
      }
      tx.update(ref, { ...details, status, updatedAt: nowIso() });
    });
  }

  async listArtifacts(workId: string): Promise<ArtifactRecord[]> {
    const snap = await this.firestore.collection('researchWorks').doc(workId).collection('artifacts').orderBy('createdAt', 'desc').get();
    return snap.docs.map((doc) => doc.data() as ArtifactRecord);
  }

  async findReadyArtifactByChecksum(workId: string, kind: ArtifactKind, checksum: string, projectId?: string): Promise<ArtifactRecord | null> {
    const work = projectId ? await this.getWorkForProject(workId, projectId) : null;
    if (projectId && !work) return null;
    const artifacts = await this.listArtifacts(workId);
    return artifacts.find((artifact) => artifact.kind === kind && artifact.status === 'READY' && artifact.checksum === checksum
      && artifact.accessPolicy.visibility !== 'RESTRICTED'
      && (!projectId || work?.accessPolicy.visibility === 'SYSTEM_WIDE' || artifact.accessPolicy.visibility === 'SYSTEM_WIDE' || artifact.accessPolicy.allowedProjectIds.includes(projectId))) || null;
  }

  async getWorkForProject(workId: string, projectId: string): Promise<ResearchWorkRecord | null> {
    const snapshot = await this.firestore.collection('researchWorks').doc(workId).get();
    if (!snapshot.exists) return null;
    const work = snapshot.data() as ResearchWorkRecord;
    return work.accessPolicy.visibility === 'SYSTEM_WIDE' || work.accessPolicy.allowedProjectIds.includes(projectId) ? work : null;
  }

  async listArtifactsForProject(workId: string, projectId: string): Promise<ArtifactRecord[]> {
    const work = await this.getWorkForProject(workId, projectId);
    if (!work) return [];
    return (await this.listArtifacts(workId)).filter((artifact) => {
      if (artifact.accessPolicy.visibility === 'RESTRICTED') return artifact.accessPolicy.allowedProjectIds.includes(projectId);
      return work.accessPolicy.visibility === 'SYSTEM_WIDE' || artifact.accessPolicy.visibility === 'SYSTEM_WIDE' || artifact.accessPolicy.allowedProjectIds.includes(projectId);
    });
  }

  async updateWorkClassification(workId: string, classification: ResearchWorkRecord['classification']): Promise<void> {
    const ref = this.firestore.collection('researchWorks').doc(workId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new Error(`Research Work ${workId} was not found`);
    const normalized = {
      ...classification,
      topicIds: [...new Set(classification.topicIds || [])],
      subfieldIds: [...new Set(classification.subfieldIds || [])],
      fieldIds: [...new Set(classification.fieldIds || [])],
      domainIds: [...new Set(classification.domainIds || [])],
      topics: [...new Map((classification.topics || []).map((topic) => [topic.id, topic])).values()],
    };
    if (normalized.primaryTopicId && !normalized.topicIds.includes(normalized.primaryTopicId)) normalized.topicIds.unshift(normalized.primaryTopicId);
    // storageLocation is intentionally not recomputed; file addresses remain immutable.
    await ref.update({ classification: normalized, updatedAt: nowIso() });
  }

  async mergeWorkClassification(workId: string, incoming: Partial<ResearchWorkRecord['classification']>): Promise<void> {
    const ref = this.firestore.collection('researchWorks').doc(workId);
    await this.firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) throw new Error(`Research Work ${workId} was not found`);
      const current = snapshot.data() as ResearchWorkRecord;
      const previous = current.classification || { topicIds: [], subfieldIds: [], fieldIds: [], domainIds: [] };
      const classification = {
        primaryTopicId: incoming.primaryTopicId || previous.primaryTopicId,
        topicIds: [...new Set([...(previous.topicIds || []), ...(incoming.topicIds || [])])],
        subfieldIds: [...new Set([...(previous.subfieldIds || []), ...(incoming.subfieldIds || [])])],
        fieldIds: [...new Set([...(previous.fieldIds || []), ...(incoming.fieldIds || [])])],
        domainIds: [...new Set([...(previous.domainIds || []), ...(incoming.domainIds || [])])],
        topics: [...new Map([...(previous.topics || []), ...(incoming.topics || [])].map((topic) => [topic.id, topic])).values()],
        taxonomyVersion: incoming.taxonomyVersion || previous.taxonomyVersion,
        taxonomyLabels: incoming.taxonomyLabels || previous.taxonomyLabels,
      };
      if (classification.primaryTopicId && !classification.topicIds.includes(classification.primaryTopicId)) {
        classification.topicIds.unshift(classification.primaryTopicId);
      }
      tx.update(ref, { classification, updatedAt: nowIso() });
    });
  }

  async getStorageLocation(workId: string): Promise<string> {
    const snapshot = await this.firestore.collection('researchWorks').doc(workId).get();
    if (!snapshot.exists) throw new Error(`Research Work ${workId} was not found`);
    const work = snapshot.data() as ResearchWorkRecord;
    if (work.storageLocation) return work.storageLocation;
    const location = buildRepositoryStorageLocation(workId, work.canonicalMetadata, work.classification);
    await snapshot.ref.update({ storageLocation: location, updatedAt: nowIso() });
    return location;
  }

  async registerDocumentStructure(workId: string, structure: Omit<DocumentStructureRecord, 'createdAt' | 'updatedAt'>): Promise<void> {
    const workRef = this.firestore.collection('researchWorks').doc(workId);
    const structureRef = workRef.collection('documentStructures').doc(structure.structureId);
    await this.firestore.runTransaction(async (tx) => {
      const [work, sourceArtifact, sectionsArtifact, existing] = await Promise.all([
        tx.get(workRef),
        tx.get(workRef.collection('artifacts').doc(structure.sourceArtifactId)),
        tx.get(workRef.collection('artifacts').doc(structure.sectionsArtifactId)),
        tx.get(structureRef),
      ]);
      if (!work.exists || !sourceArtifact.exists || !sectionsArtifact.exists) throw new Error('Document structure must reference registered Work artifacts');
      const now = nowIso();
      tx.set(structureRef, { ...structure, createdAt: existing.data()?.createdAt || now, updatedAt: now }, { merge: true });
    });
  }
}

export const researchRepository = new ResearchRepositoryService();

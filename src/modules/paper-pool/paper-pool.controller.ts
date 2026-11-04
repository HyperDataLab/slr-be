import { Response, NextFunction } from 'express';
import { db } from '../../config/firebase.js';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/app-error.js';

import { papersForProject } from '../papers/paper-collection.js';
import { cacheService } from '../../shared/cache/cache.service.js';
const availableMasterSources = [
  { id: 'crossref', name: 'Crossref' },
  { id: 'semantic-scholar', name: 'Semantic Scholar' },
  { id: 'openalex', name: 'OpenAlex' },
  { id: 'google-scholar', name: 'Google Scholar' },
];

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

export class PaperPoolController {
  listSources = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const snapshot = await db.collection('projects').doc(projectId).collection('searchSources').get();
      const sources = snapshot.docs.map((doc) => ({ sourceId: doc.id, ...doc.data(), projectId }));
      res.status(200).json(success(sources));
    } catch (error) {
      next(error);
    }
  };

  listAvailableMasterSources = async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection('masterSearchSources').where('isActive', '==', true).get();
      const configuredSources = snapshot.docs.map((doc) => ({
        id: doc.id,
        name: String(doc.data().sourceName || ''),
      }));
      const configuredNames = new Set(configuredSources.map((source) => source.name.toLowerCase()));
      const defaults = availableMasterSources.filter((source) => !configuredNames.has(source.name.toLowerCase()));
      res.status(200).json(success([...configuredSources, ...defaults]));
    } catch (error) {
      next(error);
    }
  };

  getFilterMetadata = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId } = req.params;
      const cacheKey = `paper-pool:filter-metadata:${projectId}`;
      let metadata = await cacheService.get<{ searchSources: unknown[]; importBatches: unknown[]; paperSources: string[] }>(cacheKey);
      if (!metadata) {
        const [sourcesSnapshot, batchesSnapshot, papersSnapshot] = await Promise.all([
          db.collection('projects').doc(projectId).collection('searchSources').get(),
          db.collection('projects').doc(projectId).collection('importBatches').get(),
          papersForProject(db.collection('projects').doc(projectId)).get(),
        ]);

        const searchSources = sourcesSnapshot.docs.map((doc) => ({
          id: doc.id,
          name: doc.data().name || doc.data().source || doc.id,
        }));
        const importBatches = batchesSnapshot.docs.map((doc) => ({
          id: doc.id,
          name: `${doc.data().source || 'Import'} (${doc.data().count || 0})`,
        }));
        const paperSourceByKey = new Map<string, string>();
        for (const doc of papersSnapshot.docs) {
          const source = String(doc.data().source || '').trim() || 'Unknown source';
          if (!paperSourceByKey.has(source.toLowerCase())) {
            paperSourceByKey.set(source.toLowerCase(), source);
          }
        }
        const paperSources = [...paperSourceByKey.values()].sort((left, right) => left.localeCompare(right));
        metadata = { searchSources, importBatches, paperSources };
        await cacheService.set(cacheKey, metadata, 15_000);
      }

      res.status(200).json(success(metadata));
    } catch (error) {
      next(error);
    }
  };

  listFilterSettings = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection('projects').doc(req.params.projectId).collection('filterSettings').get();
      const settings = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort((left: any, right: any) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
      res.status(200).json(success(settings));
    } catch (error) {
      next(error);
    }
  };

  getFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const doc = await db.collection('projects').doc(req.params.projectId).collection('filterSettings').doc(req.params.filterId).get();
      if (!doc.exists) throw new NotFoundError('Saved filter not found');
      res.status(200).json(success({ id: doc.id, ...doc.data() }));
    } catch (error) {
      next(error);
    }
  };

  createFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { name, searchText, filters } = req.body;
      const now = new Date().toISOString();
      const ref = db.collection('projects').doc(req.params.projectId).collection('filterSettings').doc();
      const setting = { id: ref.id, projectId: req.params.projectId, name, searchText: searchText || '', filters, createdAt: now, updatedAt: now };
      await ref.set(setting);
      res.status(201).json(success(setting, 'Saved filter created'));
    } catch (error) {
      next(error);
    }
  };

  updateFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collection('projects').doc(req.params.projectId).collection('filterSettings').doc(req.params.filterId);
      const doc = await ref.get();
      if (!doc.exists) throw new NotFoundError('Saved filter not found');
      const updates = { ...req.body, updatedAt: new Date().toISOString() };
      await ref.update(updates);
      res.status(200).json(success({ id: doc.id, ...(doc.data() as object), ...updates }));
    } catch (error) {
      next(error);
    }
  };

  deleteFilterSetting = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collection('projects').doc(req.params.projectId).collection('filterSettings').doc(req.params.filterId);
      const doc = await ref.get();
      if (!doc.exists) throw new NotFoundError('Saved filter not found');
      await ref.delete();
      res.status(200).json(success(null, 'Saved filter deleted'));
    } catch (error) {
      next(error);
    }
  };

  upsertSource = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { projectId, sourceId, ...data } = req.body;
      const collection = db.collection('projects').doc(projectId).collection('searchSources');
      const ref = sourceId ? collection.doc(sourceId) : collection.doc();
      const source = { ...data, projectId, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString() };
      await ref.set(source, { merge: true });
      res.status(200).json(success({ sourceId: ref.id, ...source }, 'Search source saved'));
    } catch (error) {
      next(error);
    }
  };

  bulkUpsertSources = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const sources = req.body as Array<Record<string, unknown> & { projectId?: string; sourceId?: string }>;
      if (!sources.length) throw new BadRequestError('At least one search source is required');
      const projectId = sources[0].projectId;
      if (!projectId || sources.some((source) => source.projectId !== projectId)) {
        throw new BadRequestError('All search sources must belong to the same project');
      }

      const batch = db.batch();
      const now = new Date().toISOString();
      const result = sources.map((source) => {
        const { sourceId, ...data } = source;
        const collection = db.collection('projects').doc(projectId).collection('searchSources');
        const ref = sourceId ? collection.doc(sourceId) : collection.doc();
        batch.set(ref, { ...data, projectId, updatedAt: now, createdAt: now }, { merge: true });
        return { sourceId: ref.id, ...data, projectId };
      });
      await batch.commit();
      res.status(200).json(success(result, 'Search sources saved'));
    } catch (error) {
      next(error);
    }
  };

  updateStrategies = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collectionGroup('searchSources').where('__name__', '==', req.params.sourceId);
      const snapshot = await ref.get();
      if (snapshot.empty) throw new NotFoundError('Search source not found');
      const sourceRef = snapshot.docs[0].ref;
      await sourceRef.update({ strategies: req.body, updatedAt: new Date().toISOString() });
      res.status(200).json(success({ sourceId: req.params.sourceId, ...snapshot.docs[0].data(), strategies: req.body }));
    } catch (error) {
      next(error);
    }
  };
}

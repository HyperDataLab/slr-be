import type { NextFunction, Response } from 'express';
import { db } from '../../config/firebase.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { ConflictError, NotFoundError } from '../../shared/errors/app-error.js';

const COLLECTION = 'masterSearchSources';
type MasterSourceRecord = {
  id: string;
  sourceName: string;
  baseUrl: string;
  isActive: boolean;
  logoUrl?: string;
  usageCount: number;
  createdAt?: string;
  updatedAt?: string;
};

const success = <T>(data: T, message = '') => ({
  success: true,
  isSuccess: true,
  data,
  message,
  errors: null,
});

const getSourceUsageCount = async (sourceId: string) => {
  const snapshot = await db.collectionGroup('searchSources').get();
  return snapshot.docs.reduce(
    (count, doc) => count + (doc.data().masterSourceId === sourceId ? 1 : 0),
    0,
  );
};

export class MasterSourcesController {
  list = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = await db.collection(COLLECTION).get();
      const nameFilter = String(req.query.sourceName || '').trim().toLowerCase();
      const activeFilter = req.query.isActive;
      const searchSourcesSnapshot = await db.collectionGroup('searchSources').get();
      const usageBySource = new Map<string, number>();
      for (const sourceDoc of searchSourcesSnapshot.docs) {
        const masterSourceId = sourceDoc.data().masterSourceId;
        if (typeof masterSourceId === 'string') {
          usageBySource.set(masterSourceId, (usageBySource.get(masterSourceId) || 0) + 1);
        }
      }
      const items = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
        usageCount: usageBySource.get(doc.id) || 0,
      }) as MasterSourceRecord);
      const filtered = items.filter((source) =>
        (!nameFilter || String(source.sourceName).toLowerCase().includes(nameFilter)) &&
        (activeFilter === undefined || source.isActive === (activeFilter === 'true')),
      );
      filtered.sort((a, b) => String(a.sourceName).localeCompare(String(b.sourceName)));
      res.status(200).json(success(filtered));
    } catch (error) {
      next(error);
    }
  };

  create = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const now = new Date().toISOString();
      const ref = db.collection(COLLECTION).doc();
      const source = { ...req.body, id: ref.id, usageCount: 0, createdAt: now, updatedAt: now };
      await ref.set(source);
      res.status(201).json(success(source, 'Search source created'));
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const doc = await db.collection(COLLECTION).doc(req.params.id).get();
      if (!doc.exists) throw new NotFoundError('Search source not found');
      const usageCount = await getSourceUsageCount(doc.id);
      res.status(200).json(success({ ...doc.data(), id: doc.id, usageCount }));
    } catch (error) {
      next(error);
    }
  };

  update = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collection(COLLECTION).doc(req.params.id);
      const doc = await ref.get();
      if (!doc.exists) throw new NotFoundError('Search source not found');
      const updates = { ...req.body, updatedAt: new Date().toISOString() };
      await ref.update(updates);
      res.status(200).json(success({ ...doc.data(), ...updates, id: doc.id }));
    } catch (error) {
      next(error);
    }
  };

  toggleStatus = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collection(COLLECTION).doc(req.params.id);
      const doc = await ref.get();
      if (!doc.exists) throw new NotFoundError('Search source not found');
      const updates = { isActive: !doc.data()?.isActive, updatedAt: new Date().toISOString() };
      await ref.update(updates);
      res.status(200).json(success({ ...doc.data(), ...updates, id: doc.id }));
    } catch (error) {
      next(error);
    }
  };

  getUsage = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const doc = await db.collection(COLLECTION).doc(req.params.id).get();
      if (!doc.exists) throw new NotFoundError('Search source not found');
      const usageCount = await getSourceUsageCount(doc.id);
      res.status(200).json(success({ usageCount }));
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const ref = db.collection(COLLECTION).doc(req.params.id);
      const doc = await ref.get();
      if (!doc.exists) throw new NotFoundError('Search source not found');
      const usageCount = await getSourceUsageCount(doc.id);
      if (usageCount > 0) {
        throw new ConflictError('Search source is in use and cannot be deleted');
      }
      await ref.delete();
      res.status(200).json(success(null, 'Search source deleted'));
    } catch (error) {
      next(error);
    }
  };
}

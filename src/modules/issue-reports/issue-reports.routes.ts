import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { db } from '../../config/firebase.js';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { requireGlobalAdmin } from '../../middleware/global-admin.middleware.js';
import { validate } from '../../middleware/validation.middleware.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';

const statuses = ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED'] as const;
const categories = ['BUG', 'ACCESS', 'DATA', 'OTHER'] as const;
const reports = db.collection('issueReports');
const submissionLimits = db.collection('issueReportSubmissionLimits');
const submissionWindowMs = 10 * 60 * 1000;
const maxSubmissionsPerWindow = 5;
const allowedIssueReportOrigins = new Set(env.FRONTEND_URL.split(',').map((origin) => new URL(origin.trim()).origin));

const createSchema = z.object({
  body: z.object({
    title: z.string().trim().min(3).max(160),
    category: z.enum(categories),
    description: z.string().trim().min(10).max(5000),
    pageUrl: z.string().url().max(2048).refine((value) => {
      try {
        const url = new URL(value);
        const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
        return isHttp && allowedIssueReportOrigins.has(url.origin) && !url.username && !url.password;
      } catch {
        return false;
      }
    }, 'pageUrl must use HTTP(S) and match an allowed application origin'),
  }).strict(),
});

const updateSchema = z.object({
  params: z.object({ reportId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/) }),
  body: z.object({
    status: z.enum(statuses),
    adminNote: z.string().trim().max(5000).optional(),
  }).strict(),
});

const issueReportUserRouter = Router();
issueReportUserRouter.use(requireAuth);

issueReportUserRouter.post('/', validate(createSchema), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    const now = new Date().toISOString();
    const nowMs = Date.now();
    const ref = reports.doc();
    const limitRef = submissionLimits.doc(createHash('sha256').update(user.uid).digest('hex'));
    const report = {
      id: ref.id,
      reporterUid: user.uid,
      reporterName: user.displayName || '',
      reporterEmail: user.email || '',
      title: req.body.title as string,
      category: req.body.category as typeof categories[number],
      description: req.body.description as string,
      pageUrl: req.body.pageUrl as string,
      status: 'OPEN' as const,
      adminNote: '',
      createdAt: now,
      updatedAt: now,
      adminUpdatedBy: '',
    };
    const limitResult = await db.runTransaction(async (transaction) => {
      const limitSnapshot = await transaction.get(limitRef);
      const timestamps = (limitSnapshot.data()?.timestamps as unknown[] | undefined) || [];
      const recentTimestamps = timestamps.filter((timestamp): timestamp is number =>
        typeof timestamp === 'number'
          && Number.isSafeInteger(timestamp)
          && timestamp <= nowMs
          && nowMs - timestamp < submissionWindowMs,
      ).sort((left, right) => left - right);

      if (recentTimestamps.length >= maxSubmissionsPerWindow) {
        return { retryAfterSeconds: Math.max(1, Math.ceil((recentTimestamps[0]! + submissionWindowMs - nowMs) / 1000)) };
      }

      transaction.create(ref, report);
      transaction.set(limitRef, { timestamps: [...recentTimestamps, nowMs], updatedAt: now });
      return null;
    });
    if (limitResult) {
      res.set('Retry-After', String(limitResult.retryAfterSeconds));
      throw new AppError('You have submitted too many reports. Please try again later.', 429, 'RATE_LIMITED');
    }
    return res.status(201).json({ isSuccess: true, data: report, message: 'Issue report submitted', errors: null });
  } catch (error) {
    return next(error);
  }
});

issueReportUserRouter.get('/mine', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const snapshot = await reports.where('reporterUid', '==', req.user!.uid).get();
    const items = snapshot.docs.map((doc) => doc.data())
      .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
    return res.json({ isSuccess: true, data: { items }, errors: null });
  } catch (error) {
    return next(error);
  }
});

const issueReportAdminRouter = Router();
issueReportAdminRouter.use(requireAuth, requireGlobalAdmin);

issueReportAdminRouter.get('/', async (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const snapshot = await reports.orderBy('createdAt', 'desc').get();
    return res.json({ isSuccess: true, data: { items: snapshot.docs.map((doc) => doc.data()) }, errors: null });
  } catch (error) {
    return next(error);
  }
});

issueReportAdminRouter.patch('/:reportId', validate(updateSchema), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const ref = reports.doc(req.params.reportId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new NotFoundError('Issue report not found', 'ISSUE_REPORT_NOT_FOUND');

    const updatedAt = new Date().toISOString();
    const changes = {
      status: req.body.status as typeof statuses[number],
      adminNote: typeof req.body.adminNote === 'string' ? req.body.adminNote : String(snapshot.data()?.adminNote || ''),
      updatedAt,
      adminUpdatedBy: req.user!.uid,
    };
    await ref.update(changes);
    return res.json({
      isSuccess: true,
      data: { ...snapshot.data(), ...changes },
      message: 'Issue report updated',
      errors: null,
    });
  } catch (error) {
    return next(error);
  }
});

export { issueReportUserRouter, issueReportAdminRouter };

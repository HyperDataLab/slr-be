import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { CandidatePapersService } from './candidate-papers.service.js';
import { watchPaperReferenceExtractionJob } from './paper-reference-extraction.jobs.js';

export class CandidatePapersController {
  private service = new CandidatePapersService();

  getPapersWithCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { projectId } = req.params;
      const { pageNumber, pageSize, searchTerm, year } = req.query;
      const data = await this.service.getPapersWithCandidates(projectId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        year: year as string | undefined,
      });

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Papers with candidates retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getCandidatesByPaperId = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { paperId } = req.params;
      const { pageNumber, pageSize, searchTerm, status, year } = req.query;
      const data = await this.service.getCandidatesByPaperId(paperId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        status: status !== undefined ? Number(status) : undefined,
        year: year as string | undefined,
      }, req.user!);

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Candidate papers retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  extractReferences = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const job = await this.service.startReferenceExtraction(req.params.paperId, req.user!);
      const eventsUrl = `${req.baseUrl}/${encodeURIComponent(req.params.paperId)}/extract-references/${encodeURIComponent(job.jobId)}/events`;
      res.status(202).json({
        isSuccess: true,
        success: true,
        message: 'Reference extraction queued',
        data: { jobId: job.jobId, status: job.status, eventsUrl },
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getReferenceExtractionStatus = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const job = await this.service.getReferenceExtractionJob(req.params.paperId, req.params.jobId, req.user!);
      res.status(200).json({ isSuccess: true, success: true, data: job, errors: null });
    } catch (error) {
      next(error);
    }
  };

  streamReferenceExtractionStatus = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const { paperId, jobId } = req.params;
      const initialJob = await this.service.getReferenceExtractionJob(paperId, jobId, req.user!);
      res.status(200);
      res.set({
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders();
      res.write('retry: 3000\n\n');

      let closed = false;
      let lastPayload = '';
      let heartbeatTimer: NodeJS.Timeout | undefined;
      let unsubscribe: (() => void) | undefined;
      const stop = () => {
        closed = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        unsubscribe?.();
      };
      const emit = (job: Awaited<ReturnType<CandidatePapersService['getReferenceExtractionJob']>>) => {
        const { jobId: currentJobId, paperId: currentPaperId, status, createdAt, updatedAt, startedAt, completedAt, found, added, error } = job;
        const payload = JSON.stringify({ jobId: currentJobId, paperId: currentPaperId, status, createdAt, updatedAt, startedAt, completedAt, found, added, error });
        if (payload !== lastPayload && !closed) {
          lastPayload = payload;
          res.write(`event: status\ndata: ${payload}\n\n`);
        }
        return status === 'COMPLETED' || status === 'FAILED';
      };
      const finish = () => {
        stop();
        if (!res.writableEnded) res.end();
      };
      const streamError = (error: Error) => {
        req.log?.warn({ err: error, paperId, jobId }, 'Reference extraction status stream ended');
        if (!closed) {
          res.write(`event: stream-error\ndata: ${JSON.stringify({ message: 'Could not read job status. Reconnect and retry.' })}\n\n`);
          finish();
        }
      };

      res.once('close', stop);
      if (emit(initialJob)) {
        finish();
        return;
      }
      heartbeatTimer = setInterval(() => {
        if (!closed) res.write(': keep-alive\n\n');
      }, 10_000);
      heartbeatTimer.unref();
      try {
        unsubscribe = watchPaperReferenceExtractionJob(paperId, jobId, (job) => {
          if (emit(job)) finish();
        }, streamError);
        if (closed) unsubscribe();
      } catch (error) {
        streamError(error instanceof Error ? error : new Error('Status subscription failed'));
      }
    } catch (error) {
      next(error);
    }
  };

  selectCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const result = await this.service.selectCandidates(req.body, req.user!);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: result.message,
        data: null,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  rejectCandidates = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const result = await this.service.rejectCandidates(req.body, req.user!);
      res.status(200).json({
        isSuccess: true,
        success: true,
        message: result.message,
        data: null,
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };

  getCandidatesByReviewProcess = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const processId = String(req.query.processId || req.params.processId || '');
      const { pageNumber, pageSize, searchTerm, status, year } = req.query;
      const data = await this.service.getCandidatesByReviewProcess(processId, {
        pageNumber: pageNumber ? Number(pageNumber) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        searchTerm: searchTerm as string | undefined,
        status: status !== undefined ? Number(status) : undefined,
        year: year as string | undefined,
      }, req.user!);

      res.status(200).json({
        isSuccess: true,
        success: true,
        data,
        message: 'Candidate papers retrieved successfully.',
        errors: null,
      });
    } catch (error) {
      next(error);
    }
  };
}

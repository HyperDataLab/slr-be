import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../../shared/types/common.types.js';
import { recordSynthesisAudit } from './synthesis-audit.js';
import { toProcessId } from './synthesis-ids.js';
import { SynthesisPhaseService } from './synthesis-phase.service.js';
import { SynthesisService } from './synthesis.service.js';

const success = <T>(data: T, message = '') => ({
  isSuccess: true,
  success: true,
  data,
  message,
  errors: null,
});

type Handler = (req: AuthenticatedRequest) => Promise<{ data: unknown; message?: string; status?: number }>;

/**
 * Handlers read the project and the theme/evidence/finding from `req.params`. The project-scoped routes
 * get them from the URL; the process-centric routes (used by the current frontend) resolve them from the
 * process or entity id first, see `synthesis-process.routes.ts`.
 */
export class SynthesisController {
  private phase = new SynthesisPhaseService();
  private synthesis = new SynthesisService();

  private handle = (handler: Handler) => async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { data, message, status } = await handler(req);
      res.status(status ?? 200).json(success(data, message));
    } catch (error) {
      next(error);
    }
  };

  getWorkspace = this.handle(async (req) => ({ data: await this.synthesis.getWorkspace(req.params.projectId) }));

  listSourceData = this.handle(async (req) => ({ data: await this.synthesis.listSourceData(req.params.projectId) }));

  start = this.handle(async (req) => {
    const { projectId } = req.params;
    const { process, changed } = await this.phase.start(projectId);
    if (changed) await recordSynthesisAudit(projectId, req.user!.uid, 'Started synthesis phase', toProcessId(projectId));
    return { data: process, message: 'Synthesis started successfully' };
  });

  complete = this.handle(async (req) => {
    const { projectId } = req.params;
    const { changed } = await this.phase.complete(projectId);
    if (changed) await recordSynthesisAudit(projectId, req.user!.uid, 'Completed synthesis phase', toProcessId(projectId));
    return { data: null, message: 'Synthesis completed successfully' };
  });

  listThemes = this.handle(async (req) => ({ data: await this.synthesis.listThemes(req.params.projectId) }));

  createTheme = this.handle(async (req) => {
    const { projectId } = req.params;
    const theme = await this.synthesis.createTheme(projectId, req.user!.uid, req.body);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Created synthesis theme', theme.id, { name: theme.name });
    return { data: theme, status: 201 };
  });

  updateTheme = this.handle(async (req) => {
    const { projectId, themeId } = req.params;
    await this.synthesis.updateTheme(projectId, themeId, req.body);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Updated synthesis theme', themeId);
    return { data: null, message: 'Theme updated successfully' };
  });

  deleteTheme = this.handle(async (req) => {
    const { projectId, themeId } = req.params;
    await this.synthesis.deleteTheme(projectId, themeId);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Deleted synthesis theme', themeId);
    return { data: null, message: 'Theme deleted successfully' };
  });

  addEvidence = this.handle(async (req) => {
    const { projectId, themeId } = req.params;
    const evidence = await this.synthesis.addEvidence(projectId, themeId, req.user!.uid, req.body);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Added synthesis evidence', evidence.id, {
      themeId,
      extractedDataValueId: evidence.extractedDataValueId,
    });
    return { data: evidence, status: 201 };
  });

  removeEvidence = this.handle(async (req) => {
    const { projectId, themeId, evidenceId } = req.params;
    await this.synthesis.removeEvidence(projectId, themeId, evidenceId);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Removed synthesis evidence', evidenceId, { themeId });
    return { data: null, message: 'Evidence removed successfully' };
  });

  listFindings = this.handle(async (req) => ({ data: await this.synthesis.listFindings(req.params.projectId) }));

  saveFinding = this.handle(async (req) => {
    const { projectId, researchQuestionId } = req.params;
    const finding = await this.synthesis.saveFinding(projectId, researchQuestionId, req.user!.uid, req.body);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Saved synthesis finding', finding.id, { status: finding.status });
    return { data: finding };
  });

  listStrategies = this.handle(async (req) => ({ data: await this.synthesis.listStrategies(req.params.projectId) }));

  upsertStrategy = this.handle(async (req) => {
    const { projectId } = req.params;
    const strategy = await this.synthesis.upsertStrategy(projectId, req.body);
    await recordSynthesisAudit(projectId, req.user!.uid, 'Saved synthesis strategy', strategy.synthesisStrategyId);
    return { data: strategy, message: 'Synthesis strategy saved successfully' };
  });
}

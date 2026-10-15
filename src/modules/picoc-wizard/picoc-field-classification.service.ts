import type { Firestore } from 'firebase-admin/firestore';
import { db } from '../../config/firebase.js';
import { OpenAlexTaxonomyService } from './openalex-taxonomy.service.js';
import {
  picocWizardClassifyRequestSchema,
  type PicocWizardClassifyResult,
} from './openalex-taxonomy.schemas.js';
import { normalizeOpenAlexInputText, OPENALEX_TEXT_CLASSIFIER_VERSION } from './openalex-text.schemas.js';
import { createOpenAlexTextCacheKey, OpenAlexTextService } from './openalex-text.service.js';
import { BadRequestError } from '../../shared/errors/app-error.js';

export const PICOC_CONSENT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export interface ConsentEvidence {
  actorId: string;
  disclosureVersion: string;
  inputHash: string;
  classifierVersion: string;
  acceptedAtMs: number;
  expiresAtMs: number;
}

export interface ConsentEvidenceStore {
  record(projectId: string, evidence: ConsentEvidence): Promise<string>;
}

/** Consent evidence holds a hash of the submitted text, never the text itself. */
export class FirestoreConsentEvidenceStore implements ConsentEvidenceStore {
  constructor(private readonly firestore: Firestore = db) {}

  async record(projectId: string, evidence: ConsentEvidence): Promise<string> {
    const ref = this.firestore.collection('projects').doc(projectId).collection('picocWizardConsents').doc();
    await ref.set({
      actorId: evidence.actorId,
      disclosureVersion: evidence.disclosureVersion,
      inputHash: evidence.inputHash,
      classifierVersion: evidence.classifierVersion,
      acceptedAt: new Date(evidence.acceptedAtMs),
      // Cleanup job / Firestore TTL policy deletes documents after this instant.
      expiresAt: new Date(evidence.expiresAtMs),
    });
    return ref.id;
  }
}

export interface PicocFieldClassificationDeps {
  textService?: Pick<OpenAlexTextService, 'classify'>;
  taxonomyService?: Pick<OpenAlexTaxonomyService, 'normalizeClassification'>;
  consentStore?: ConsentEvidenceStore;
  now?: () => number;
}

export class PicocFieldClassificationService {
  private readonly textService: Pick<OpenAlexTextService, 'classify'>;
  private readonly taxonomyService: Pick<OpenAlexTaxonomyService, 'normalizeClassification'>;
  private readonly consentStore: ConsentEvidenceStore;
  private readonly now: () => number;

  constructor(deps: PicocFieldClassificationDeps = {}) {
    this.textService = deps.textService ?? new OpenAlexTextService();
    this.taxonomyService = deps.taxonomyService ?? new OpenAlexTaxonomyService();
    this.consentStore = deps.consentStore ?? new FirestoreConsentEvidenceStore();
    this.now = deps.now ?? Date.now;
  }

  /**
   * Consent is recorded before every call, including cache hits, because the cache lookup happens
   * inside the T-03 client and a prior consent never authorizes a later request.
   */
  async classify(
    projectId: string,
    actorId: string,
    input: unknown,
  ): Promise<PicocWizardClassifyResult & { consentId: string }> {
    const parsed = picocWizardClassifyRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestError(
        'Title and abstract are both required (20 to 2000 characters in total) and consent must be accepted',
        'PICOC_WIZARD_INVALID_CLASSIFY_REQUEST',
      );
    }
    const { title, abstract, consent } = parsed.data;
    const acceptedAtMs = this.now();
    const consentId = await this.consentStore.record(projectId, {
      actorId,
      disclosureVersion: consent.disclosureVersion,
      inputHash: createOpenAlexTextCacheKey(normalizeOpenAlexInputText(title), normalizeOpenAlexInputText(abstract)),
      classifierVersion: OPENALEX_TEXT_CLASSIFIER_VERSION,
      acceptedAtMs,
      expiresAtMs: acceptedAtMs + PICOC_CONSENT_RETENTION_MS,
    });

    const result = await this.textService.classify({ title, abstract });
    return { ...this.taxonomyService.normalizeClassification(result), consentId };
  }
}

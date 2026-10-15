import type { Firestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { db } from '../../config/firebase.js';
import { createLogger } from '../../config/logger.js';
import { BadRequestError } from '../../shared/errors/app-error.js';
import { LlmError, ProviderLlmClient, type LlmJsonClient } from './picoc-llm.client.js';
import {
  llmSuggestionItemSchema,
  llmSuggestionResponseSchema,
  picocSuggestionRequestSchema,
  picocSuggestionBatchRequestSchema,
  llmSuggestionBatchSchema,
  type PicocSuggestion,
  type PicocSuggestionRequest,
  type PicocSuggestionResponse,
  type PicocSuggestionBatchResponse,
  type PicocSuggestionContext,
} from './picoc-suggestion.schemas.js';
import type { PicocComponent } from './picoc-wizard-state.schemas.js';

const logger = createLogger('PICOC_SUGGESTIONS');

export const PICOC_SUGGESTION_PROMPT_VERSION = 'picoc-suggest-v1';
const MIN_SUGGESTIONS = 5;
const MAX_SUGGESTIONS = 8;

export const COMPONENT_GUIDE: Record<PicocComponent, string> = {
  context: 'Context = the environment, setting, or conditions in which the studies take place (e.g. deployment setting, constraints, domain of application). Not the people/objects studied and not the method.',
  population: 'Population = the subjects or objects being studied (people, systems, devices, organizations, artefacts). Not the setting and not the method.',
  intervention: 'Intervention = the method, technique, approach, tool, or treatment whose use is investigated.',
  outcome: 'Outcome = what is measured or reported as a result (metrics, effects, qualities). Not the method itself.',
  comparison: 'Comparison = the baseline or alternative the intervention is compared against. Suggest only real alternatives, never "no comparison".',
};

const WIZARD_ORDER: PicocComponent[] = ['context', 'population', 'intervention', 'outcome', 'comparison'];

// Fabricated-evidence guard: suggestions must not cite papers, authors, DOIs, URLs, or years.
export const CITATION_PATTERN = /\b10\.\d{4,9}\/\S+|https?:\/\/|www\.|\bdoi\b|\bet al\b|\(\s*(19|20)\d{2}[a-z]?\s*\)|\b(19|20)\d{2}[a-z]?\)/i;

export function normalizeTerm(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
    .join(' ');
}

const slug = (value: string) => normalizeTerm(value).replace(/\s+/g, '-').slice(0, 80);

/** Builds the prompt. Only the research context is sent — never member names, emails, or IDs. */
export function buildSuggestionPrompt(request: PicocSuggestionRequest): string {
  const { component, context, exclude } = request;
  const earlier = WIZARD_ORDER
    .filter((other) => other !== component && context.confirmed[other].length > 0)
    .map((other) => `- ${other}: ${context.confirmed[other].join('; ')}`)
    .join('\n') || '- (none yet)';
  const field = context.researchField
    ? [context.researchField.domain, context.researchField.field, context.researchField.subfield, context.researchField.topic].filter(Boolean).join(' > ')
    : '(not confirmed)';
  const keywords = context.keywords.map((keyword) => keyword.label).join('; ') || '(none)';
  const avoid = [...context.confirmed[component], ...exclude].join('; ') || '(none)';

  return `You help a researcher scope a systematic literature review with PICOC.
Suggest candidate terms for ONE component: ${component.toUpperCase()}.
${COMPONENT_GUIDE[component]}

Research topic: ${context.topic}
Description: ${context.description || '(none)'}
Review type: ${context.reviewType ?? '(not chosen)'}
OpenAlex research field: ${field}
Keywords kept by the researcher: ${keywords}
Selections already confirmed in other components:
${earlier}

Rules:
1. Return ${MIN_SUGGESTIONS} to ${MAX_SUGGESTIONS} distinct suggestions, most relevant first.
2. Use concise canonical English terms suitable for database search; put alternative spellings, acronyms and close synonyms in "synonyms" instead of separate suggestions.
3. Build on the confirmed selections. When an earlier selection implies a specific constraint or mechanism (for example a connectivity constraint in Context), include at least one suggestion that addresses it and say so in its rationale.
4. Each rationale is one or two short sentences explaining the link to the topic or earlier selections.
5. NEVER mention paper titles, authors, DOIs, URLs, publication years, citation counts, statistics, or claims that a research gap exists.
6. Do not repeat or rephrase any of these terms: ${avoid}
7. "confidence" is "high", "medium" or "low" relevance to this topic.

Respond with JSON only:
{"suggestions":[{"label":"string","synonyms":["string"],"rationale":"string","confidence":"high|medium|low"}]}`;
}


/** One compact model call seeds all five components; labels only keep output-token use low. */
export function buildBatchSuggestionPrompt(context: PicocSuggestionContext): string {
  const field = context.researchField
    ? [context.researchField.domain, context.researchField.field, context.researchField.subfield, context.researchField.topic].filter(Boolean).join(' > ')
    : '(not confirmed)';
  const keywords = context.keywords.slice(0, 12).map((item) => item.label.slice(0, 80)).join('; ') || '(none)';
  const selections = WIZARD_ORDER.map((component) => `${component}: ${context.confirmed[component].slice(0, 8).join('; ') || '(none)'}`).join('\n');
  const description = context.description.replace(/\s+/g, ' ').trim().slice(0, 1200) || '(none)';
  return `Generate a compact initial PICOC term set for a systematic literature review. Return exactly this shape: {"components":{"context":["term"],"population":["term"],"intervention":["term"],"outcome":["term"],"comparison":["term"]}}. Each value is an array of strings.\n` +
    `Return at most 3 concise English search terms per component; use fewer instead of guessing. Terms only: no explanations, synonyms, citations, markdown, or repeated terms. Empty arrays are allowed.\n` +
    `Topic: ${context.topic.slice(0, 200)}\nDescription: ${description}\nReview type: ${context.reviewType ?? '(not chosen)'}\nResearch field: ${field}\nKeywords: ${keywords}\nConfirmed terms:\n${selections}`;
}

/** Validates, de-duplicates, and guards raw LLM output. Invalid items are dropped, never repaired. */
export function sanitizeSuggestions(raw: unknown, request: PicocSuggestionRequest): PicocSuggestion[] {
  const parsed = llmSuggestionResponseSchema.safeParse(raw);
  if (!parsed.success) return [];

  const blocked = new Set([...request.context.confirmed[request.component], ...request.exclude].map(normalizeTerm));
  const accepted: PicocSuggestion[] = [];
  const keyOwner = new Map<string, PicocSuggestion>();

  for (const candidate of parsed.data.suggestions) {
    const item = llmSuggestionItemSchema.safeParse(candidate);
    if (!item.success) continue;
    const { label, rationale, confidence } = item.data;
    const synonyms = [...new Set(item.data.synonyms.filter((synonym) => normalizeTerm(synonym) !== normalizeTerm(label)))];
    if ([label, rationale, ...synonyms].some((text) => CITATION_PATTERN.test(text))) continue;

    const keys = [label, ...synonyms].map(normalizeTerm).filter(Boolean);
    if (keys.some((key) => blocked.has(key))) continue;

    // Synonymous suggestions merge into the first one: keep its canonical term, add aliases.
    const existing = keys.map((key) => keyOwner.get(key)).find(Boolean);
    if (existing) {
      for (const alias of [label, ...synonyms]) {
        if (normalizeTerm(alias) !== normalizeTerm(existing.label) && !existing.synonyms.some((known) => normalizeTerm(known) === normalizeTerm(alias))) {
          existing.synonyms.push(alias);
        }
      }
      keys.forEach((key) => keyOwner.set(key, existing));
      continue;
    }
    if (accepted.length >= MAX_SUGGESTIONS) continue;

    const suggestion: PicocSuggestion = {
      conceptId: `${request.component}:${slug(label)}`,
      label,
      component: request.component,
      synonyms,
      rationale,
      sourceType: 'ai',
      evidenceRefs: [],
      selectionStatus: 'suggested',
      confidence,
    };
    accepted.push(suggestion);
    keys.forEach((key) => keyOwner.set(key, suggestion));
  }
  return accepted;
}

/** T-07: OpenAlex keywords stand in for AI suggestions so the wizard is never blocked. */
export function fallbackSuggestions(request: PicocSuggestionRequest): PicocSuggestion[] {
  const blocked = new Set([...request.context.confirmed[request.component], ...request.exclude].map(normalizeTerm));
  const seen = new Set<string>();
  return request.context.keywords
    .filter((keyword) => keyword.origin === 'openalex')
    .filter((keyword) => {
      const key = normalizeTerm(keyword.label);
      if (!key || blocked.has(key) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_SUGGESTIONS)
    .map((keyword) => ({
      conceptId: `${request.component}:${slug(keyword.label)}`,
      label: keyword.label,
      component: request.component,
      synonyms: [],
      rationale: 'OpenAlex keyword for your topic, shown because AI suggestions are unavailable. Check that it fits this component.',
      sourceType: 'openalex' as const,
      evidenceRefs: [],
      selectionStatus: 'suggested' as const,
      confidence: 'low' as const,
    }));
}

const STARTER_TERMS: Record<PicocComponent, string[]> = {
  context: ['Real-world setting', 'Laboratory setting', 'Community setting', 'Online setting', 'Clinical setting', 'Resource-constrained setting'],
  population: ['Adults', 'Patients', 'Healthcare professionals', 'Organizations', 'Computer systems', 'Edge devices', 'Machine learning models'],
  intervention: ['Standard care', 'Digital intervention', 'Training program', 'Algorithmic method', 'Optimization method', 'Policy intervention'],
  outcome: ['Effectiveness', 'Performance', 'Safety', 'Accuracy', 'Reliability', 'Feasibility', 'Cost-effectiveness'],
  comparison: ['Usual care', 'Control group', 'Alternative intervention', 'Baseline method', 'Standard practice', 'Previous approach'],
};

/** Final, clearly labelled starter terms keep every component usable when upstream sources are empty. */
export function defaultSuggestions(request: PicocSuggestionRequest): PicocSuggestion[] {
  const blocked = new Set([...request.context.confirmed[request.component], ...request.exclude].map(normalizeTerm));
  const candidates = STARTER_TERMS[request.component];
  const usable = candidates.filter((label) => !blocked.has(normalizeTerm(label)));
  // If the user already has every starter, show the known options in their selected state.
  return (usable.length ? usable : candidates).slice(0, 6).map((label) => ({
    conceptId: `${request.component}:${slug(label)}`,
    label,
    component: request.component,
    synonyms: [],
    rationale: `General ${request.component} starter term. Check that it fits this review before selecting it.`,
    sourceType: 'default' as const,
    evidenceRefs: [],
    selectionStatus: 'suggested' as const,
    confidence: 'low' as const,
  }));
}

/** T-08: AI/OpenAlex selections absent from refreshed suggestions are flagged, never removed. */
export function selectionsToReview(request: PicocSuggestionRequest, suggestions: PicocSuggestion[]): string[] {
  if (request.mode !== 'refresh') return [];
  const offered = new Set(suggestions.flatMap((suggestion) => [suggestion.label, ...suggestion.synonyms]).map(normalizeTerm));
  return request.currentSelections
    .filter((selection) => selection.origin !== 'user')
    .filter((selection) => ![selection.label, ...selection.synonyms].some((term) => offered.has(normalizeTerm(term))))
    .map((selection) => selection.id);
}

export interface SuggestionLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

/**
 * Safe, loggable description of an AI failure. The raw error is never logged: an AxiosError carries
 * the request config (headers with the API key, body with the prompt and research text).
 */
export function describeAiFailure(error: unknown): { aiError: string; providerStatus: number | null } {
  if (error instanceof LlmError) return { aiError: error.message, providerStatus: error.status ?? null };
  const name = error instanceof Error && /^\w{1,40}$/.test(error.name) ? error.name : 'Error';
  return { aiError: `Unexpected AI client error (${name})`, providerStatus: null };
}

export interface SuggestionLogStore {
  record(projectId: string, entry: Record<string, unknown>): Promise<void>;
  findByField?(topicId: string, component: PicocComponent): Promise<PicocSuggestion[]>;
  saveByField?(topicId: string, component: PicocComponent, suggestions: PicocSuggestion[]): Promise<void>;
}

/** Keeps recommendation provenance (model, prompt version, labels) without the research description. */
export class FirestoreSuggestionLogStore implements SuggestionLogStore {
  constructor(private readonly firestore: Firestore = db) {}

  async record(projectId: string, entry: Record<string, unknown>): Promise<void> {
    await this.firestore.collection('projects').doc(projectId).collection('picocWizardRecommendations').add(entry);
  }

  async findByField(topicId: string, component: PicocComponent): Promise<PicocSuggestion[]> {
    const id = createHash('sha256').update(`${topicId}:${component}`).digest('hex');
    const snapshot = await this.firestore.collection('picocSuggestionLibrary').doc(id).get();
    const data = snapshot.data();
    if (!data || data.component !== component || !Array.isArray(data.suggestions)) return [];
    return data.suggestions.flatMap((value: unknown) => {
      if (!value || typeof value !== 'object') return [];
      const item = value as Partial<PicocSuggestion>;
      if (typeof item.label !== 'string' || !item.label.trim()) return [];
      return [{
        conceptId: `${component}:${slug(item.label)}`,
        label: item.label,
        component,
        synonyms: Array.isArray(item.synonyms) ? item.synonyms.filter((synonym): synonym is string => typeof synonym === 'string').slice(0, 10) : [],
        rationale: 'Previously suggested for this OpenAlex research field. Check that it fits this review.',
        sourceType: 'storage' as const,
        evidenceRefs: [],
        selectionStatus: 'suggested' as const,
        confidence: 'low' as const,
      }];
    }).slice(0, MAX_SUGGESTIONS);
  }

  async saveByField(topicId: string, component: PicocComponent, suggestions: PicocSuggestion[]): Promise<void> {
    if (!suggestions.length) return;
    const id = createHash('sha256').update(`${topicId}:${component}`).digest('hex');
    const ref = this.firestore.collection('picocSuggestionLibrary').doc(id);
    await this.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const previous = snapshot.data()?.suggestions;
      const values = [...suggestions.filter((item) => item.sourceType === 'ai' || item.sourceType === 'openalex'), ...(Array.isArray(previous) ? previous as PicocSuggestion[] : [])];
      const seen = new Set<string>();
      const merged = values.filter((item) => {
        if (!item || typeof item.label !== 'string') return false;
        const key = normalizeTerm(item.label);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 30).map(({ label, synonyms }) => ({ label, synonyms: synonyms.slice(0, 10) }));
      transaction.set(ref, { component, suggestions: merged, updatedAt: new Date().toISOString() });
    });
  }
}

export class PicocSuggestionService {
  private readonly batchCache = new Map<string, { expiresAt: number; response: PicocSuggestionBatchResponse }>();
  constructor(
    private readonly llm: LlmJsonClient = new ProviderLlmClient(),
    private readonly logStore: SuggestionLogStore = new FirestoreSuggestionLogStore(),
    private readonly now: () => Date = () => new Date(),
    private readonly log: SuggestionLogger = logger,
  ) {}

  private async saveFieldSuggestions(topicId: string | undefined, component: PicocComponent, suggestions: PicocSuggestion[]): Promise<void> {
    if (!topicId || !this.logStore.saveByField) return;
    try {
      await this.logStore.saveByField(topicId, component, suggestions);
    } catch (error) {
      this.log.warn({ err: error, component }, 'Could not update shared PICOC suggestion storage');
    }
  }

  private async resolveFallback(projectId: string, request: PicocSuggestionRequest): Promise<{
    source: Exclude<PicocSuggestionResponse['source'], 'ai'>;
    suggestions: PicocSuggestion[];
  }> {
    const openAlex = fallbackSuggestions(request);
    if (openAlex.length) {
      await this.saveFieldSuggestions(request.context.researchField?.topicId, request.component, openAlex);
      return { source: 'openalex_fallback', suggestions: openAlex };
    }

    if (request.context.researchField?.topicId && this.logStore.findByField) {
      try {
        const stored = await this.logStore.findByField(request.context.researchField.topicId, request.component);
        const blocked = new Set([...request.context.confirmed[request.component], ...request.exclude].map(normalizeTerm));
        const seen = new Set<string>();
        const usable = stored.filter((suggestion) => {
          const key = normalizeTerm(suggestion.label);
          if (!key || blocked.has(key) || seen.has(key) || CITATION_PATTERN.test(suggestion.label)) return false;
          seen.add(key);
          return true;
        });
        if (usable.length) return { source: 'storage_fallback', suggestions: usable };
      } catch (error) {
        this.log.warn({ err: error, projectId, component: request.component }, 'Could not read shared PICOC suggestion storage');
      }
    }

    return { source: 'default_fallback', suggestions: defaultSuggestions(request) };
  }

  async suggest(projectId: string, actorId: string, body: unknown): Promise<PicocSuggestionResponse> {
    const parsed = picocSuggestionRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestError(`Invalid suggestion request at ${issue.path.join('.') || 'body'}: ${issue.message}`, 'PICOC_WIZARD_INVALID_SUGGESTION_REQUEST');
    }
    const request = parsed.data;
    const startedAt = Date.now();

    let suggestions: PicocSuggestion[] = [];
    let fallbackReason: string | null = null;
    let failure: { aiError: string; providerStatus: number | null } | null = null;
    let source: PicocSuggestionResponse['source'] = 'ai';
    try {
      suggestions = sanitizeSuggestions(await this.llm.generateJson(buildSuggestionPrompt(request)), request);
      if (suggestions.length === 0) {
        fallbackReason = 'AI_INVALID_OUTPUT';
        failure = { aiError: 'AI returned no usable suggestions', providerStatus: null };
      }
    } catch (error) {
      fallbackReason = error instanceof LlmError ? error.code : 'AI_UNAVAILABLE';
      failure = describeAiFailure(error);
    }
    if (fallbackReason) {
      const fallback = await this.resolveFallback(projectId, request);
      suggestions = fallback.suggestions;
      source = fallback.source;
    } else {
      await this.saveFieldSuggestions(request.context.researchField?.topicId, request.component, suggestions);
    }

    const response: PicocSuggestionResponse = {
      component: request.component,
      source,
      fallbackReason,
      suggestions,
      selectionsToReview: fallbackReason ? [] : selectionsToReview(request, suggestions),
      model: fallbackReason ? null : this.llm.model,
      promptVersion: PICOC_SUGGESTION_PROMPT_VERSION,
    };

    // AI failures are logged at warn level with the reason code and a safe error description
    // (HTTP status when available); never the key, headers, prompt, or research text.
    this.log[fallbackReason ? 'warn' : 'info']({
      projectId,
      component: request.component,
      mode: request.mode,
      source: response.source,
      fallbackReason,
      ...(failure ?? {}),
      count: suggestions.length,
      durationMs: Date.now() - startedAt,
    }, 'PICOC suggestions generated');

    try {
      await this.logStore.record(projectId, {
        component: request.component,
        mode: request.mode,
        source: response.source,
        fallbackReason,
        model: response.model,
        promptVersion: response.promptVersion,
        suggestions: suggestions.map(({ label, synonyms, rationale, sourceType }) => ({ label, synonyms, rationale, sourceType })),
        actorId,
        createdAt: this.now().toISOString(),
      });
    } catch (error) {
      this.log.warn({ err: error, projectId }, 'Could not record PICOC suggestion provenance');
    }
    return response;
  }

  async suggestBatch(projectId: string, actorId: string, body: unknown): Promise<PicocSuggestionBatchResponse> {
    const parsed = picocSuggestionBatchRequestSchema.safeParse(body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestError(`Invalid batch suggestion request at ${issue.path.join('.') || 'body'}: ${issue.message}`, 'PICOC_WIZARD_INVALID_SUGGESTION_REQUEST');
    }
    const context = parsed.data.context;
    const cacheKey = createHash('sha256').update(`${projectId}:${JSON.stringify(context)}`).digest('hex');
    const cached = this.batchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { ...cached.response, cached: true };
    if (cached) this.batchCache.delete(cacheKey);
    const startedAt = Date.now();
    let raw: unknown = null;
    let failure: { aiError: string; providerStatus: number | null } | null = null;
    let fallbackReason: string | null = null;
    try {
      const isGemini36 = this.llm.model?.toLocaleLowerCase() === 'gemini-3.6-flash';
      raw = await this.llm.generateJson(buildBatchSuggestionPrompt(context), {
        maxOutputTokens: 512,
        maxRetries: 0,
        temperature: isGemini36 ? 1 : 0.4,
        ...(isGemini36 ? { thinkingLevel: 'minimal' as const } : {}),
      });
    } catch (error) {
      fallbackReason = error instanceof LlmError ? error.code : 'AI_UNAVAILABLE';
      failure = describeAiFailure(error);
    }
    const parsedOutput = raw === null ? null : llmSuggestionBatchSchema.safeParse(raw);
    if (parsedOutput && !parsedOutput.success) {
      fallbackReason = 'AI_INVALID_OUTPUT';
      failure = { aiError: 'AI returned unusable batch suggestions', providerStatus: null };
    }

    const componentEntries = await Promise.all(WIZARD_ORDER.map(async (component) => {
      const labels = parsedOutput?.success ? parsedOutput.data.components[component] : [];
      const blocked = new Set(context.confirmed[component].map(normalizeTerm));
      const seen = new Set<string>();
      const suggestions: PicocSuggestion[] = labels.filter((label) => {
        const key = normalizeTerm(label);
        if (!key || seen.has(key) || blocked.has(key) || CITATION_PATTERN.test(label)) return false;
        seen.add(key);
        return true;
      }).map((label) => ({
        conceptId: `${component}:${slug(label)}`,
        label,
        component,
        synonyms: [],
        rationale: '',
        sourceType: 'ai',
        evidenceRefs: [],
        selectionStatus: 'suggested',
        confidence: 'medium',
      }));
      const failed = suggestions.length === 0;
      const fallbackRequest = picocSuggestionRequestSchema.parse({ component, mode: 'refresh', context, exclude: [], currentSelections: [] });
      const fallback = failed
        ? await this.resolveFallback(projectId, fallbackRequest)
        : null;
      if (!failed) await this.saveFieldSuggestions(context.researchField?.topicId, component, suggestions);
      return [component, {
        source: fallback?.source ?? 'ai',
        fallbackReason: failed ? fallbackReason ?? 'AI_INVALID_OUTPUT' : null,
        suggestions: fallback?.suggestions ?? suggestions,
        selectionsToReview: [],
        model: failed ? null : this.llm.model,
        promptVersion: 'picoc-batch-v1',
      }] as const;
    }));
    const components = Object.fromEntries(componentEntries) as unknown as PicocSuggestionBatchResponse['components'];

    const response: PicocSuggestionBatchResponse = { components, cached: false };
    const allAi = WIZARD_ORDER.every((component) => components[component].source === 'ai');
    const hasFallback = !allAi;
    if (allAi) {
      if (this.batchCache.size >= 200) this.batchCache.delete(this.batchCache.keys().next().value!);
      this.batchCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60 * 1000, response });
    }
    this.log[hasFallback ? 'warn' : 'info']({
      projectId,
      component: 'all',
      source: hasFallback ? 'partial_fallback' : 'ai',
      fallbackReason,
      ...(failure ?? {}),
      counts: Object.fromEntries(WIZARD_ORDER.map((component) => [component, components[component].suggestions.length])),
      durationMs: Date.now() - startedAt,
    }, 'PICOC batch suggestions generated');
    try {
      await this.logStore.record(projectId, {
        component: 'all', mode: 'batch', source: hasFallback ? 'partial_fallback' : 'ai', fallbackReason: hasFallback ? fallbackReason ?? 'AI_INVALID_OUTPUT' : null,
        model: hasFallback ? null : this.llm.model, promptVersion: 'picoc-batch-v1',
        components: Object.fromEntries(WIZARD_ORDER.map((component) => [component, {
          source: components[component].source,
          suggestions: components[component].suggestions.map(({ label, sourceType }) => ({ label, sourceType })),
        }])),
        actorId, createdAt: this.now().toISOString(),
      });
    } catch (error) {
      this.log.warn({ err: error, projectId }, 'Could not record PICOC batch suggestion provenance');
    }
    return response;
  }

}

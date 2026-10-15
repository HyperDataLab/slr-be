// Live check for handoff scenarios 5 and 13 against the configured AI_PROVIDER.
// Sends a public sample topic (no project data) to the configured AI_PROVIDER; ~21 requests.
// Usage: npx tsx src/scripts/check-picoc-suggestions-live.ts
import { ProviderLlmClient } from '../modules/picoc-wizard/picoc-llm.client.js';
import {
  buildSuggestionPrompt,
  sanitizeSuggestions,
} from '../modules/picoc-wizard/picoc-suggestion.service.js';
import { picocSuggestionRequestSchema } from '../modules/picoc-wizard/picoc-suggestion.schemas.js';

const CITATION = /\b10\.\d{4,9}\/\S+|https?:\/\/|www\.|\bdoi\b|\bet al\b|\(\s*(19|20)\d{2}[a-z]?\s*\)|\b(19|20)\d{2}[a-z]?\)/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const base = {
  topic: 'Byzantine-robust asynchronous federated learning for heterogeneous edge systems',
  description: 'Systematic review of aggregation methods that tolerate malicious clients when edge devices train asynchronously and lose connectivity.',
  reviewType: 'mapping',
  researchField: { topic: 'Privacy-Preserving Technologies in Data', subfield: 'Artificial Intelligence', field: 'Computer Science', domain: 'Physical Sciences' },
  keywords: [{ label: 'Federated learning', origin: 'openalex' }, { label: 'Byzantine fault tolerance', origin: 'openalex' }],
};

async function main() {
  const llm = new ProviderLlmClient();
  console.log('model:', llm.model);

  // Scenario 5: Context = Intermittent connectivity -> Intervention suggestions should address it.
  const s5 = picocSuggestionRequestSchema.parse({
    component: 'intervention',
    context: { ...base, confirmed: { context: ['Intermittent connectivity'], population: ['Edge devices'] } },
  });
  const raw5 = await llm.generateJson(buildSuggestionPrompt(s5));
  const out5 = sanitizeSuggestions(raw5, s5);
  const related = out5.filter((s) => /connectiv|stale|asynchron|delay|intermittent|offline|dropout|straggler/i.test([s.label, ...s.synonyms, s.rationale].join(' ')));
  console.log(`S5: ${out5.length} suggestions, ${related.length} connectivity/staleness-related:`);
  for (const s of related) console.log(`   - ${s.label} :: ${s.rationale}`);

  // Scenario 13: >= 20 generations; count citation-like text in RAW model output and after sanitizing.
  const components = ['context', 'population', 'intervention', 'outcome', 'comparison'] as const;
  let rawViolations = 0;
  let sanitizedViolations = 0;
  let calls = 0;
  let suggestionsSeen = 0;
  for (let i = 0; i < 20; i += 1) {
    await sleep(4500);
    const request = picocSuggestionRequestSchema.parse({ component: components[i % components.length], context: { ...base, confirmed: { context: ['Intermittent connectivity'] } } });
    try {
      const raw = await llm.generateJson(buildSuggestionPrompt(request));
      calls += 1;
      const rawItems: any[] = Array.isArray((raw as any)?.suggestions) ? (raw as any).suggestions : [];
      suggestionsSeen += rawItems.length;
      const rawHits = rawItems.filter((item) => CITATION.test(JSON.stringify(item)));
      rawViolations += rawHits.length;
      for (const hit of rawHits) console.log(`   raw citation-like text (dropped by guard): ${JSON.stringify(hit).slice(0, 160)}`);
      sanitizedViolations += sanitizeSuggestions(raw, request).filter((s) => CITATION.test(JSON.stringify(s))).length;
    } catch (error) {
      console.log(`   call ${i + 1} failed: ${(error as Error).message}`);
    }
  }
  console.log(`S13: ${calls}/20 successful calls, ${suggestionsSeen} raw suggestions, raw citation-like items: ${rawViolations}, after guard: ${sanitizedViolations}`);
}

main().then(() => process.exit(0), (error) => { console.error('FAILED', error?.code ?? '', error?.message); process.exit(1); });

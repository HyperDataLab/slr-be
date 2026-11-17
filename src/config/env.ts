import 'dotenv/config';
import { z } from 'zod';



const booleanEnv = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');

const booleanEnvDefaultTrue = z.enum(['true', 'false']).default('true').transform((value) => value === 'true');
const optionalBooleanEnv = z.enum(['true', 'false']).optional().transform((value) =>
  value === undefined ? undefined : value === 'true',
);

const envSchema = z.object({
  // Missing deployment configuration must never enable development auth.
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  LOG_PRETTY: optionalBooleanEnv,
  PORT: z.coerce.number().default(5000),
  // Optional shared cache. When omitted or unavailable, the API uses bounded process-local TTL caching.
  REDIS_URL: z.string().url().optional(),
  DEV_AUTH_ENABLED: booleanEnv,
  DEV_AUTH_UID: z.string().optional(),
  DEV_AUTH_EMAIL: z.string().email().optional(),
  DEV_AUTH_DISPLAY_NAME: z.string().optional(),
  DEV_AUTH_ROLE: z.enum(['ADMIN', 'USER']).default('USER'),
  DEV_AUTH_REVIEWER_UID: z.string().default('reviewer_user'),
  DEV_AUTH_REVIEWER_EMAIL: z.string().email().default('reviewer@slr.local'),
  DEV_AUTH_REVIEWER_DISPLAY_NAME: z.string().default('Jane Doe (Reviewer)'),
  DEV_AUTH_EXTRA_USERS_JSON: z.string().optional(),
  HYPERDATALAB_SSO_BASE_URL: z.string().url().default('https://rpr-grobid-gateway.hpl-storage.workers.dev'),
  PUBLIC_UPLOAD_API_KEY: z.string().min(16).optional(),
  // Project IDs allowed to use the Paper Fetcher analysis API with the shared public API key.
  PUBLIC_ANALYSIS_PROJECT_IDS: z.string().default(''),
  AGENT_TOKEN_ENCRYPTION_KEY: z.string().optional(),

  // CORS
  FRONTEND_URL: z.string().default('http://localhost:5173,http://localhost:3000'),

  // Firebase Admin Credentials
  FIREBASE_PROJECT_ID: z.string().optional().default('slr-system-dev'),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),

  // External APIs
  LAB_RESEARCH_URL: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional()),
  LAB_RESEARCH_API_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().min(1).optional()),
  LAB_RESEARCH_TIMEOUT_MS: z.preprocess((value) => value === '' ? undefined : value, z.coerce.number().int().min(1000).max(60000).default(20000)),
  GROBID_URL: z.string().url().default('http://localhost:8070'),
  GROBID_TIMEOUT_MS: z.coerce.number().default(8000),
  GROBID_FULLTEXT_TIMEOUT_MS: z.coerce.number().default(180000),
  GROBID_CONSOLIDATE_HEADER: z.enum(['0', '1', '2']).default('1'),
  GROBID_CONSOLIDATE_CITATIONS: z.enum(['0', '1', '2']).default('0'),
  // Background PDF full-text processing (in-process, Firestore-backed job queue)
  PDF_PROCESSING_ENABLED: booleanEnvDefaultTrue,
  // Keep bibliographic fields inline on paper docs (Firestore = source of truth, Markdown = derived copy).
  // false = legacy behaviour (bibliography only in the Cloudinary Markdown).
  PAPER_BIBLIOGRAPHY_INLINE: booleanEnv,
  // Cloudinary root folder of project paper assets. Changing it orphans existing assets: keep the default unless migrating.
  CLOUDINARY_PAPER_ROOT: z.string().trim().min(1).default('slr-system/projects'),
  PDF_PROCESSING_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  PDF_PROCESSING_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  // Batch PDF import must remain above the legacy 10 MB upload cap. A lower
  // environment override would make the public import contract nondeterministic.
  PDF_PROCESSING_MAX_BYTES: z.coerce.number().transform((value) => Math.max(value, 50 * 1024 * 1024)).default(50 * 1024 * 1024),
  CROSSREF_BASE_URL: z.string().url().default('https://api.crossref.org'),
  CROSSREF_MAILTO: z.string().email().optional(),
  OPENALEX_BASE_URL: z.string().url().default('https://api.openalex.org'),
  OPENALEX_MAILTO: z.string().email().optional(),
  OPENALEX_API_KEY: z.string().trim().min(1).optional(),
  OPENALEX_TEXT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  OPENALEX_TEXT_MAX_WAIT_MS: z.coerce.number().int().min(0).max(30000).default(10000),
  OPENALEX_TEXT_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
  OPENALEX_TEXT_CACHE_TTL_MS: z.coerce.number().int().min(60_000).max(30 * 24 * 60 * 60 * 1000).default(24 * 60 * 60 * 1000),
  // Optional daily request budget for the shared key; a warning is logged once usage crosses the ratio.
  OPENALEX_DAILY_REQUEST_BUDGET: z.coerce.number().int().min(1).optional(),
  OPENALEX_BUDGET_WARN_RATIO: z.coerce.number().min(0.1).max(1).default(0.8),
  // Taxonomy page cache: domains/fields (static) and subfields/topics (on demand).
  OPENALEX_TAXONOMY_STATIC_TTL_MS: z.coerce.number().int().min(60_000).default(30 * 24 * 60 * 60 * 1000),
  OPENALEX_TAXONOMY_CACHE_TTL_MS: z.coerce.number().int().min(60_000).default(7 * 24 * 60 * 60 * 1000),
  SEMANTIC_SCHOLAR_API_KEY: z.string().optional(),
  SEMANTIC_SCHOLAR_BASE_URL: z.string().url().default('https://api.semanticscholar.org/graph/v1/paper/search'),

  // AI Service: all backend model traffic goes through OpenRouter.
  AI_PROVIDER: z.literal('openrouter').default('openrouter'),
  OPENROUTER_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('openai/gpt-5-mini'),
  AI_SUGGESTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(20000),

  // Cloudinary Storage
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),

  // Development-only seed credentials. Never use these in production.
  SEED_ADMIN_PASSWORD: z.string().min(12).optional(),
  SEED_REVIEWER_PASSWORD: z.string().min(12).optional(),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('❌ Invalid environment variables:', parsedEnv.error.format());
  process.exit(1);
}

export const env = parsedEnv.data;

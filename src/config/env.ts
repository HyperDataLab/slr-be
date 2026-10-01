import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanEnv = z.enum(['true', 'false']).default('false').transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(5000),
  DEV_AUTH_ENABLED: booleanEnv,
  DEV_AUTH_UID: z.string().optional(),
  DEV_AUTH_EMAIL: z.string().email().optional(),
  DEV_AUTH_DISPLAY_NAME: z.string().optional(),
  DEV_AUTH_ROLE: z.enum(['ADMIN', 'USER']).default('USER'),
  DEV_AUTH_REVIEWER_UID: z.string().default('reviewer_user'),
  DEV_AUTH_REVIEWER_EMAIL: z.string().email().default('reviewer@slr.local'),
  DEV_AUTH_REVIEWER_DISPLAY_NAME: z.string().default('Jane Doe (Reviewer)'),
  DEV_AUTH_EXTRA_USERS_JSON: z.string().optional(),
  ENABLE_COMPATIBILITY_ROUTES: booleanEnv,
  COMPATIBILITY_SUNSET_MAX_REQUESTS: z.coerce.number().int().nonnegative().default(0),
  REVIEW_ASSIGNMENTS_READ_MODE: z.enum(['LEGACY', 'DUAL', 'CANONICAL']).default('DUAL'),

  // CORS
  FRONTEND_URL: z.string().default('http://localhost:5173,http://localhost:3000'),

  // Firebase Admin Credentials
  FIREBASE_PROJECT_ID: z.string().optional().default('slr-system-dev'),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),

  // External APIs
  GROBID_URL: z.string().url().default('http://localhost:8070'),
  CROSSREF_BASE_URL: z.string().url().default('https://api.crossref.org'),
  CROSSREF_MAILTO: z.string().email().optional(),
  OPENALEX_BASE_URL: z.string().url().default('https://api.openalex.org'),
  OPENALEX_MAILTO: z.string().email().optional(),
  SEMANTIC_SCHOLAR_API_KEY: z.string().optional(),
  SEMANTIC_SCHOLAR_BASE_URL: z.string().url().default('https://api.semanticscholar.org/graph/v1/paper/search'),

  // AI Service
  AI_PROVIDER: z.enum(['gemini', 'openai', 'groq', 'openrouter']).default('gemini'),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('gemini-1.5-flash'),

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

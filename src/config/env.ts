import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(5000),

  // CORS
  FRONTEND_URL: z.string().default('http://localhost:5173,http://localhost:3000'),

  // Firebase Admin Credentials
  FIREBASE_PROJECT_ID: z.string().optional().default('slr-system-dev'),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  FIREBASE_STORAGE_BUCKET: z.string().optional(),

  // External APIs
  GROBID_URL: z.string().url().default('http://localhost:8070'),
  SEMANTIC_SCHOLAR_API_KEY: z.string().optional(),

  // AI Service
  AI_PROVIDER: z.enum(['gemini', 'openai', 'groq', 'openrouter']).default('gemini'),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('gemini-1.5-flash'),

  // Cloudinary Storage
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('❌ Invalid environment variables:', parsedEnv.error.format());
  process.exit(1);
}

export const env = parsedEnv.data;

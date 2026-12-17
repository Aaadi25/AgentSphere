import { z } from 'zod';
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be >= 32 chars'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(14),
  ANALYTICS_SERVICE_URL: z.string().url().default('http://localhost:8000'),
  ANALYTICS_SERVICE_TOKEN: z.string().min(16).optional(),
  APP_URL: z.string().url().default('http://localhost:3000'),
  MAIL_FROM: z.string().default('App <no-reply@app.local>'),
  SMTP_URL: z.string().optional(),
  S3_ENDPOINT: z.string().url().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  WEBHOOK_SIGNING_SECRET: z.string().min(16).optional(),
  METRICS_TOKEN: z.string().min(16).optional(),
  // AI extension. AI_ENABLED=false disables every AI endpoint; the rest of the app is unaffected.
  AI_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  AI_PROVIDER: z.enum(['mock', 'openai', 'gateway']).default('mock'),          // 'openai' = any OpenAI-compatible server (hosted or local)
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('mock-1'),
  AI_EMBED_MODEL: z.string().default('mock-embed-1'),
  AI_TIMEOUT_MS: z.coerce.number().default(15000),
  AI_MAX_TOKENS: z.coerce.number().default(800),
  AI_RATE_LIMIT_PER_MIN: z.coerce.number().default(20),
  AI_FALLBACK_BASE_URL: z.string().url().optional(),                // optional secondary OpenAI-compatible provider used for chat when the primary fails
  AI_FALLBACK_API_KEY: z.string().optional(),
  AI_FALLBACK_MODEL: z.string().optional(),
  AI_DAILY_TOKEN_BUDGET: z.coerce.number().default(200000),         // per organization per rolling 24h; blocks AI (not the app) when exceeded
  AI_PROMPT_QA_VERSION: z.string().default('1.1.0'),                // pin/rollback a prompt version without a deploy of code
  AI_PROMPT_PLAN_VERSION: z.string().default('1.0.0'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  // AgentSphere
  SECRETS_ENCRYPTION_KEY: z.string().min(32).optional(),            // AES-256-GCM key material for tenant secrets (falls back to a key derived from JWT_ACCESS_SECRET)
  COST_PER_1K_TOKENS_CENTS: z.coerce.number().int().min(1).default(10), // billing simulation price
  EXECUTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(30000),
  AGENT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(16).default(200),
});
export const config = schema.parse(process.env); // fail fast on bad configuration

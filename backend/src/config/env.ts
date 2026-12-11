import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const schema = z.object({
  NODE_ENV:       z.enum(['development', 'production', 'test']).default('development'),
  PORT:           z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL:   z.string().regex(/^postgres(ql)?:\/\//),
  JWT_SECRET:     z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('7d'),
  OLLAMA_URL:     z.string().url().default('http://localhost:11434'),
  UPLOAD_DIR:     z.string().default('./uploads'),
  MAX_UPLOAD_MB:  z.coerce.number().int().min(1).default(50),
  FRONTEND_URL:   z.string().url().default('http://localhost:3000'),
}).strict();

function load() {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const lines = result.error.issues.map(i => `  ${i.path.join('.')}: ${i.message}`);
    console.error(`Invalid environment:\n${lines.join('\n')}`);
    process.exit(1);
  }
  return Object.freeze(result.data);
}

export const env = load();
export type Env = typeof env;

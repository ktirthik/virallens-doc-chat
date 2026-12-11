import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { embed, chat as ollamaChat } from '../lib/ollama';

const router = Router();
router.use(requireAuth);

const SIMILARITY_THRESHOLD = 0.28;
const TOP_K = 8;

const bodySchema = z.object({
  query: z.string().min(1).max(2000),
  documentIds: z.array(z.string().uuid()).optional(),
});

const SYSTEM_PROMPT = `You are a document assistant. You will be given retrieved document excerpts and a user question.

Rules:
1. Answer ONLY using information present in the provided excerpts. Do NOT fabricate or infer beyond what is stated.
2. If the excerpts don't contain enough information to answer, set "grounded" to false and "answer" to "I could not find relevant information in your documents to answer this question."
3. For every claim in your answer, include a citation referencing the source chunk.
4. Return ONLY valid JSON in this exact shape (no markdown fences):
{
  "answer": "<your answer>",
  "grounded": true,
  "citations": [
    { "documentId": "<uuid>", "filename": "<name>", "pageNumber": <n>, "quote": "<verbatim excerpt ≤120 chars>" }
  ]
}`;

interface ChunkRow {
  chunk_id: string;
  document_id: string;
  filename: string;
  page_number: number;
  content: string;
  similarity: number;
}

interface Citation {
  documentId: string;
  filename: string;
  pageNumber: number;
  quote: string;
}

interface LLMResponse {
  answer: string;
  grounded: boolean;
  citations: Citation[];
}

router.post('/', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid input' }); return; }
  const { query, documentIds } = parsed.data;

  // Embed query
  let queryVec: number[];
  try {
    queryVec = await embed(query);
  } catch {
    res.status(503).json({ error: 'Embedding service unavailable' }); return;
  }
  const pgVec = `[${queryVec.join(',')}]`;

  // Build document filter clause
  const params: unknown[] = [userId, pgVec, pgVec, TOP_K];
  let docFilter = '';
  if (documentIds?.length) {
    // $5, $6, ...
    const placeholders = documentIds.map((_, i) => `$${i + 5}`).join(', ');
    docFilter = `AND c.document_id IN (${placeholders})`;
    params.push(...documentIds);
  }

  // Hybrid retrieval: 70% cosine + 30% ts_rank, filtered by user_id + is_active
  const sql = `
    WITH vec AS (
      SELECT
        c.id            AS chunk_id,
        c.document_id,
        d.filename,
        c.page_number,
        c.content,
        1 - (c.embedding <=> $2::vector) AS vec_score,
        ts_rank(to_tsvector('english', c.content), plainto_tsquery('english', $3)) AS kw_score
      FROM document_chunks c
      JOIN documents d ON d.id = c.document_id
      WHERE c.user_id = $1
        AND d.is_active = true
        AND d.status = 'ready'
        ${docFilter}
    )
    SELECT
      chunk_id, document_id, filename, page_number, content,
      (0.7 * vec_score + 0.3 * kw_score) AS similarity
    FROM vec
    ORDER BY similarity DESC
    LIMIT $4
  `;

  const { rows } = await pool.query<ChunkRow>(sql, params);

  // Abstain if top result is below threshold
  if (!rows.length || rows[0].similarity < SIMILARITY_THRESHOLD) {
    const refusal: LLMResponse = {
      answer: 'I could not find relevant information in your documents to answer this question.',
      grounded: false,
      citations: [],
    };
    // Persist messages
    await pool.query(
      'INSERT INTO chat_messages (user_id, role, content, citations) VALUES ($1, $2, $3, $4)',
      [userId, 'user', query, '[]']
    );
    await pool.query(
      'INSERT INTO chat_messages (user_id, role, content, citations) VALUES ($1, $2, $3, $4)',
      [userId, 'assistant', refusal.answer, '[]']
    );
    res.json(refusal);
    return;
  }

  // Build context for LLM
  const context = rows
    .map((r, i) =>
      `[${i + 1}] Document: "${r.filename}" (page ${r.page_number})\nID: ${r.document_id}\n${r.content}`
    )
    .join('\n\n---\n\n');

  const userMessage = `Excerpts:\n${context}\n\nQuestion: ${query}`;

  let llmRaw: string;
  try {
    llmRaw = await ollamaChat([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userMessage },
    ]);
  } catch {
    res.status(503).json({ error: 'LLM service unavailable' }); return;
  }

  let result: LLMResponse;
  try {
    result = JSON.parse(llmRaw) as LLMResponse;
    if (!result.answer || typeof result.grounded !== 'boolean') throw new Error('malformed');
    result.citations = Array.isArray(result.citations) ? result.citations : [];
  } catch {
    // Fallback: return raw as answer with no citations
    result = { answer: llmRaw, grounded: true, citations: [] };
  }

  // Persist messages
  await pool.query(
    'INSERT INTO chat_messages (user_id, role, content, citations) VALUES ($1, $2, $3, $4)',
    [userId, 'user', query, '[]']
  );
  await pool.query(
    'INSERT INTO chat_messages (user_id, role, content, citations) VALUES ($1, $2, $3, $4)',
    [userId, 'assistant', result.answer, JSON.stringify(result.citations)]
  );

  res.json(result);
});

router.get('/history', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const { rows } = await pool.query(
    'SELECT id, role, content, citations, created_at FROM chat_messages WHERE user_id = $1 ORDER BY created_at ASC',
    [userId]
  );
  res.json(rows);
});

router.delete('/history', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  await pool.query('DELETE FROM chat_messages WHERE user_id = $1', [userId]);
  res.status(204).send();
});

export default router;

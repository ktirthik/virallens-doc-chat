import { pool } from '../db/pool';
import { extractText } from './extractor';
import { chunkText } from './chunker';
import { embed, chat } from './ollama';

const SUMMARY_PROMPT = `You are a document analyst. Given the first part of a document, return a JSON object with:
- "summary": a 2-sentence plain-English description of what the document covers
- "suggested_questions": an array of exactly 3 specific questions a user might ask about its content

Respond only with valid JSON. No markdown fences.`;

export async function ingestDocument(documentId: string): Promise<void> {
  const { rows } = await pool.query(
    'SELECT id, user_id, file_path FROM documents WHERE id = $1',
    [documentId]
  );
  if (!rows[0]) throw new Error(`Document ${documentId} not found`);
  const doc = rows[0] as { id: string; user_id: string; file_path: string };

  try {
    const text = await extractText(doc.file_path);
    const chunks = chunkText(text);

    // Generate summary from first ~2000 chars
    const preview = text.slice(0, 2000);
    let summary = '';
    let suggestedQuestions: string[] = [];
    try {
      const raw = await chat([
        { role: 'system', content: SUMMARY_PROMPT },
        { role: 'user', content: preview },
      ]);
      const parsed = JSON.parse(raw) as { summary: string; suggested_questions: string[] };
      summary = parsed.summary ?? '';
      suggestedQuestions = Array.isArray(parsed.suggested_questions)
        ? parsed.suggested_questions.slice(0, 3)
        : [];
    } catch {
      // non-fatal: proceed without summary
    }

    // Embed and insert chunks in batches
    for (const chunk of chunks) {
      const vector = await embed(chunk.content);
      const pgVec = `[${vector.join(',')}]`;
      await pool.query(
        `INSERT INTO document_chunks (document_id, user_id, content, page_number, chunk_index, embedding)
         VALUES ($1, $2, $3, $4, $5, $6::vector)`,
        [doc.id, doc.user_id, chunk.content, chunk.pageNumber, chunk.chunkIndex, pgVec]
      );
    }

    await pool.query(
      `UPDATE documents
       SET status = 'ready', summary = $1, suggested_questions = $2
       WHERE id = $3`,
      [summary, JSON.stringify(suggestedQuestions), doc.id]
    );
  } catch (err) {
    await pool.query(`UPDATE documents SET status = 'failed' WHERE id = $1`, [doc.id]);
    throw err;
  }
}

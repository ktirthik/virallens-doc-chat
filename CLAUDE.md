# CLAUDE.md

## Stack
- **Frontend**: Next.js 14 App Router, TypeScript, Tailwind CSS, Lucide icons — `/frontend`
- **Backend**: Express, TypeScript, tsx, Zod — `/backend`
- **Database**: PostgreSQL 16 + pgvector (`vector(768)`)
- **Local AI**: Ollama — `nomic-embed-text` (embeddings), `qwen2.5:3b` (chat + summaries). Zero external API keys.

## Security
Every query to `documents`, `document_chunks`, or `chat_messages` MUST filter by `user_id` from the verified auth middleware. No exceptions.

## RAG Grounding
- Temperature must be `0`.
- Return structured JSON: `{ answer, citations: [{ documentId, filename, pageNumber, quote }], grounded }`.
- If top similarity < 0.28 or context lacks the answer, refuse cleanly. Never fabricate.

## Versioning & Deletes
- Re-uploading same filename: insert new version, deactivate old — inside a transaction.
- Delete: remove disk file first, then DB row. Cascade handles chunks.

## Git Discipline
Commit cleanly after each major feature milestone.

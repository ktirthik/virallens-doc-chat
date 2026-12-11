# DocChat — RAG Document Q&A

Chat with your documents using 100% local AI. No external API keys required.

**Stack:** Next.js 14 · Express · PostgreSQL 16 + pgvector · Ollama (nomic-embed-text + qwen2.5:3b)

---

## One-command start

```bash
chmod +x start.sh && ./start.sh
```

The script:
1. Generates a random `JWT_SECRET` in `.env` on first run
2. Builds and starts all Docker services
3. Polls `http://localhost:4000/health` until the backend is ready
4. Opens `http://localhost:3000` in your browser

> **First run:** Ollama must pull `nomic-embed-text` (~274 MB) and `qwen2.5:3b` (~2 GB). This takes 5–10 minutes on a typical connection. Follow progress with:
> ```bash
> docker compose logs -f ollama-init
> ```

---

## Requirements

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2)
- 4 GB free disk (models + DB)
- 4 GB RAM recommended

No Python, Node, or Ollama installation needed — everything runs in Docker.

---

## Architecture

```
Browser (port 3000)
  └── Next.js 14 App Router (frontend)
        └── Express API (port 4000, backend)
              ├── PostgreSQL 16 + pgvector (db)
              └── Ollama (port 11434)
                    ├── nomic-embed-text  — 768-dim embeddings
                    └── qwen2.5:3b        — chat + summaries
```

### RAG pipeline

1. **Ingest** — Extract text (PDF/DOCX/TXT/MD) → 800-token chunks (150-token overlap) → embed with `nomic-embed-text` → store in `document_chunks` with HNSW index
2. **Retrieve** — Hybrid: 70% cosine similarity + 30% `ts_rank` keyword score, filtered by `user_id + is_active + status='ready'`
3. **Abstain** — If top similarity < 0.28, return `grounded: false` immediately — no LLM call, no fabrication
4. **Generate** — `qwen2.5:3b` at temperature 0 with strict JSON schema: `{ answer, grounded, citations: [{ documentId, filename, pageNumber, quote }] }`

---

## Services (docker-compose.yml)

| Service | Image | Purpose |
|---|---|---|
| `db` | `pgvector/pgvector:pg16` | PostgreSQL + pgvector extension |
| `ollama` | `ollama/ollama:latest` | Local inference server |
| `ollama-init` | `ollama/ollama:latest` | One-shot model pull (exits when done) |
| `backend` | Built from `./backend` | Express REST API |
| `frontend` | Built from `./frontend` | Next.js workspace UI |

The backend waits for `ollama-init` to complete (`service_completed_successfully`) before starting, so models are always available on first request.

---

## API endpoints

```
POST   /api/auth/register
POST   /api/auth/login
GET    /api/auth/me

GET    /api/documents
POST   /api/documents          (multipart/form-data, file field)
GET    /api/documents/:id
DELETE /api/documents/:id

POST   /api/chat               { query, documentIds? }
GET    /api/chat/history
DELETE /api/chat/history

GET    /health
```

All `/api/documents` and `/api/chat` routes require `Authorization: Bearer <token>`. Every query filters by `user_id` from the verified JWT — no cross-user data leakage.

---

## Project structure

```
virallens-doc-chat/
├── backend/
│   ├── db/init.sql          # Schema: users, documents, document_chunks, chat_messages
│   ├── src/
│   │   ├── config/env.ts    # Zod env validation
│   │   ├── db/pool.ts
│   │   ├── middleware/auth.ts
│   │   ├── lib/
│   │   │   ├── ollama.ts    # embed() + chat()
│   │   │   ├── chunker.ts   # 800-token / 150-overlap splitter
│   │   │   ├── extractor.ts # pdf-parse, mammoth, fs.readFile
│   │   │   └── ingest.ts    # extract → chunk → embed → summarise
│   │   ├── routes/
│   │   │   ├── auth.ts
│   │   │   ├── documents.ts
│   │   │   └── chat.ts      # Hybrid retrieval + abstention + LLM call
│   │   └── index.ts
│   ├── Dockerfile
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── lib/api.ts       # Typed API client
│   │   └── app/
│   │       ├── auth/login/page.tsx
│   │       └── chat/page.tsx  # 3-pane workspace
│   └── Dockerfile
├── docker-compose.yml
├── start.sh
├── .env.example
└── CLAUDE.md
```

---

## Useful commands

```bash
# View logs for a service
docker compose logs -f backend
docker compose logs -f ollama-init

# Check service health
docker compose ps

# Stop everything
docker compose down

# Full reset (removes volumes — wipes DB and models)
docker compose down -v

# Rebuild after code changes
docker compose up --build -d
```

---

## Document versioning

Re-uploading a file with the same name inserts the new version inside a transaction before deactivating the old one — no gap in availability, full history preserved.

## Security

- Passwords hashed with bcrypt (cost 10)
- JWT HS256, secret from env — never hardcoded
- Every DB query filtered by `user_id` from verified middleware
- File delete: disk unlink first, then DB row (cascade handles chunks)

---

## Demo

[▶ Animated demo](https://claude.ai/artifact/5UA2RqRGbqZKeLX3mDnaoY)

---

## License

MIT

import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/pool';
import { env } from '../config/env';
import { requireAuth, AuthRequest } from '../middleware/auth';
import { ingestDocument } from '../lib/ingest';

const router = Router();
router.use(requireAuth);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`),
});
const upload = multer({
  storage,
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.pdf', '.docx', '.txt', '.md'];
    cb(null, allowed.includes(path.extname(file.originalname).toLowerCase()));
  },
});

router.get('/', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const { rows } = await pool.query(
    `SELECT id, filename, version, is_active, summary, suggested_questions, status, created_at
     FROM documents WHERE user_id = $1 AND is_active = true ORDER BY created_at DESC`,
    [userId]
  );
  res.json(rows);
});

router.post('/', upload.single('file'), async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  if (!req.file) { res.status(400).json({ error: 'No file uploaded' }); return; }

  const filename = req.file.originalname;
  const filePath = req.file.path;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Determine next version and deactivate old ones
    const { rows: existing } = await client.query(
      'SELECT MAX(version) as max_ver FROM documents WHERE user_id = $1 AND filename = $2',
      [userId, filename]
    );
    const nextVersion = ((existing[0]?.max_ver as number | null) ?? 0) + 1;

    const { rows } = await client.query(
      `INSERT INTO documents (user_id, filename, version, file_path, status)
       VALUES ($1, $2, $3, $4, 'processing') RETURNING id`,
      [userId, filename, nextVersion, filePath]
    );
    const docId = (rows[0] as { id: string }).id;

    // Deactivate previous active version AFTER new one is inserted
    if (nextVersion > 1) {
      await client.query(
        'UPDATE documents SET is_active = false WHERE user_id = $1 AND filename = $2 AND id != $3',
        [userId, filename, docId]
      );
    }

    await client.query('COMMIT');

    // Fire and forget ingestion
    setImmediate(() => {
      ingestDocument(docId).catch(err => console.error('Ingest failed:', err));
    });

    res.status(202).json({ id: docId, filename, version: nextVersion, status: 'processing' });
  } catch (err) {
    await client.query('ROLLBACK');
    await fs.unlink(filePath).catch(() => {});
    throw err;
  } finally {
    client.release();
  }
});

router.get('/:id', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const { rows } = await pool.query(
    'SELECT id, filename, version, is_active, summary, suggested_questions, status, created_at FROM documents WHERE id = $1 AND user_id = $2',
    [req.params.id, userId]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(rows[0]);
});

router.delete('/:id', async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const { rows } = await pool.query(
    'SELECT id, file_path FROM documents WHERE id = $1 AND user_id = $2',
    [req.params.id, userId]
  );
  const doc = rows[0] as { id: string; file_path: string } | undefined;
  if (!doc) { res.status(404).json({ error: 'Not found' }); return; }

  // Delete file first, then DB (cascade handles chunks)
  await fs.unlink(doc.file_path).catch(() => {});
  await pool.query('DELETE FROM documents WHERE id = $1 AND user_id = $2', [doc.id, userId]);
  res.status(204).send();
});

export default router;

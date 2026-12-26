import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

import {
  DEFAULT_DATA_DIR,
  handleStorageApiMiddleware,
  processAndPersistSyncBatch
} from './src/server/diskStorage.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '15mb' }));

// Baseline security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isAuthorizedSyncRequest = (req: express.Request): boolean => {
  const expected = process.env.SYNC_API_TOKEN?.trim();
  if (!expected) return true; // Optional token auth when configured on server
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return false;
  const a = Buffer.from(token, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

// Lightweight health check for branch sync connectivity test
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'offline-first-inventory-sync',
    diskStorageActive: true,
    timestamp: new Date().toISOString()
  });
});

// Durable, idempotent batch outbox sync receiver (persists to disk + prevents duplicate writes via processed_tx_ids.json)
app.post('/api/sync/batch', async (req, res) => {
  if (!isAuthorizedSyncRequest(req)) {
    res.status(401).json({ ok: false, error: 'Unauthorized sync token' });
    return;
  }

  const { branch_id, operations } = req.body || {};
  if (!Array.isArray(operations)) {
    res.status(400).json({ ok: false, error: 'operations array is required' });
    return;
  }

  try {
    const out = await processAndPersistSyncBatch(
      typeof branch_id === 'string' ? branch_id : 'branch_main',
      operations
    );
    res.json({ ok: true, ...out });
  } catch (err: any) {
    console.error('[SyncBatch] Error persisting batch to server disk:', err);
    res.status(500).json({ ok: false, error: err?.message || 'Failed to persist sync batch' });
  }
});

// Mount unified local disk file storage routes (/api/storage/*)
app.use((req, res, next) => {
  handleStorageApiMiddleware(req, res, next).catch(next);
});

// Serve static production build
app.use(
  express.static(path.join(__dirname, 'dist'), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    }
  })
);

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Disk file storage active at: ${DEFAULT_DATA_DIR}`);
});

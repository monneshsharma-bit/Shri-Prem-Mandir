import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import multer from 'multer';
import { z } from 'zod';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
  firestoreDatabaseId?: string;
};

// Initialize Firebase Admin solely with projectId for ID token verification (requires no IAM).
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const PRIMARY_ADMIN_EMAIL = 'mail2monesh@gmail.com';
const MEDIA_DIR = path.resolve(process.cwd(), 'uploads', 'media');
const CHUNK_TMP_DIR = path.resolve(process.cwd(), 'uploads', '.tmp-chunks');
const MAX_MEDIA_BYTES = 150 * 1024 * 1024; // 150 MB
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(CHUNK_TMP_DIR, { recursive: true });

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function resolveAllowedMime(rawMime: string | undefined, fileName: string | undefined): string | null {
  const mime = (rawMime || '').toLowerCase().trim();
  if (ALLOWED_IMAGE_MIMES.has(mime) || ALLOWED_VIDEO_MIMES.has(mime)) {
    return mime;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  const byExt = MIME_BY_EXT[ext];
  return byExt || null;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, MEDIA_DIR);
  },
  filename: (_req, file, cb) => {
    const resolvedMime = resolveAllowedMime(file.mimetype, file.originalname);
    const ext = (resolvedMime && EXT_BY_MIME[resolvedMime]) || '';
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    cb(null, `spm-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_MEDIA_BYTES,
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    const resolvedMime = resolveAllowedMime(file.mimetype, file.originalname);
    if (resolvedMime) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported media format. Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV.'));
    }
  },
});

const chunkUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 6 * 1024 * 1024, // Up to 6 MB per single chunk (well within 32 MB Cloud Run cap)
    files: 1,
  },
});

interface AuthedRequest extends Request {
  adminUser?: {
    uid: string;
    email: string;
  };
}

async function firestoreDocExistsWithToken(docPath: string, idToken: string): Promise<boolean> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function isAuthorizedMediaUser(uid: string, email: string, idToken: string): Promise<boolean> {
  const emailLower = email.toLowerCase().trim();
  if (emailLower === PRIMARY_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const [hasEmailGrant, hasUidGrant] = await Promise.all([
    firestoreDocExistsWithToken(`admin_emails/${encodeURIComponent(emailLower)}`, idToken),
    firestoreDocExistsWithToken(`admins/${encodeURIComponent(uid)}`, idToken),
  ]);
  return hasEmailGrant || hasUidGrant;
}

async function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Invalid authorization token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified || !decoded.email) {
      res.status(403).json({ error: 'Verified email account required.' });
      return;
    }

    const authorized = await isAuthorizedMediaUser(decoded.uid, decoded.email, token);
    if (!authorized) {
      res.status(403).json({ error: 'Administrator or approved uploader privileges required.' });
      return;
    }

    req.adminUser = { uid: decoded.uid, email: decoded.email };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

function cleanupStaleChunkDirs() {
  try {
    const now = Date.now();
    const entries = fs.readdirSync(CHUNK_TMP_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dirPath = path.resolve(CHUNK_TMP_DIR, entry.name);
      if (!dirPath.startsWith(CHUNK_TMP_DIR + path.sep)) continue;
      const stat = fs.statSync(dirPath);
      if (now - stat.mtimeMs > 2 * 60 * 60 * 1000) {
        fs.rmSync(dirPath, { recursive: true, force: true });
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

function getDirectUpiStatus() {
  return {
    liveEnabled: true,
    provider: 'direct_upi_qr',
    credentialsConfigured: true,
    supportedChannels: ['Paytm', 'UPI', 'Google Pay', 'PhonePe', 'Card'],
    message: 'Direct Mandir UPI QR Code is active for free Seva offerings.',
  };
}

const createOrderSchema = z.object({
  amount: z.number().min(1).max(10000000),
  purpose: z.string().min(2).max(120),
  paymentMethod: z.enum(['Paytm', 'UPI', 'Google Pay', 'PhonePe', 'Card']),
  donorName: z.string().min(2).max(100),
  mobile: z.string().min(8).max(20),
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Serve persistent uploaded media with HTTP Range streaming support
  app.use(
    '/uploads/media',
    express.static(MEDIA_DIR, {
      acceptRanges: true,
      maxAge: '7d',
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'shri-prem-mandir' });
  });

  // Direct Mandir UPI QR Status
  app.get('/api/payments/status', (_req, res) => {
    res.json(getDirectUpiStatus());
  });

  // Register Direct UPI QR Seva Reference (100% Free — no paid gateway required)
  app.post('/api/payments/create-order', (req, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid donation request payload.' });
      return;
    }

    res.json({
      provider: 'direct_upi_qr',
      orderId: `UPI-${Date.now()}`,
      amount: Math.round(parsed.data.amount * 100),
      currency: 'INR',
      message: 'Scan the Mandir UPI QR Code to complete your Seva offering.',
    });
  });

  // Admin Media Upload (Android, iPhone, Windows PC small & multi-file uploads)
  app.post(
    '/api/media/upload',
    requireAdminAuth,
    (req, res, next) => {
      upload.array('files', 20)(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'File upload failed.' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res) => {
      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'No media files received.' });
        return;
      }

      const uploaded = files.map((file) => {
        const resolvedMime = resolveAllowedMime(file.mimetype, file.originalname) || file.mimetype;
        return {
          filename: file.filename,
          originalName: file.originalname,
          mimeType: resolvedMime,
          kind: ALLOWED_VIDEO_MIMES.has(resolvedMime) ? 'video' : 'image',
          size: file.size,
          url: `/uploads/media/${file.filename}`,
        };
      });

      res.status(201).json({ files: uploaded });
    }
  );

  // Chunked Media Upload Step 1: Receive individual 1.5 MB chunk (eliminates proxy/Cloud Run body limit errors)
  app.post(
    '/api/media/upload-chunk',
    requireAdminAuth,
    (req, res, next) => {
      chunkUpload.single('chunk')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'Chunk upload failed.' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res) => {
      const file = req.file;
      const uploadId = String(req.body?.uploadId || '').trim();
      const chunkIndex = Number(req.body?.chunkIndex);
      const totalChunks = Number(req.body?.totalChunks);

      if (!file || !file.buffer) {
        res.status(400).json({ error: 'Chunk binary payload missing.' });
        return;
      }
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
        res.status(400).json({ error: 'Invalid uploadId.' });
        return;
      }
      if (
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        totalChunks < 1 ||
        totalChunks > 2000 ||
        chunkIndex < 0 ||
        chunkIndex >= totalChunks
      ) {
        res.status(400).json({ error: 'Invalid chunk index or count.' });
        return;
      }

      const uploadDir = path.resolve(CHUNK_TMP_DIR, uploadId);
      if (!uploadDir.startsWith(CHUNK_TMP_DIR + path.sep)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }
      fs.mkdirSync(uploadDir, { recursive: true });
      const chunkPath = path.resolve(uploadDir, `${chunkIndex}.part`);
      if (!chunkPath.startsWith(uploadDir + path.sep)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      fs.writeFileSync(chunkPath, file.buffer);
      res.status(200).json({ ok: true, chunkIndex });
    }
  );

  const completeChunkSchema = z.object({
    uploadId: z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/),
    totalChunks: z.number().int().min(1).max(2000),
    fileName: z.string().min(1).max(255),
    mimeType: z.string().max(120).optional().default(''),
  });

  // Chunked Media Upload Step 2: Reassemble verified chunks into MEDIA_DIR
  app.post('/api/media/upload-complete', requireAdminAuth, async (req: AuthedRequest, res) => {
    const parsed = completeChunkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload completion payload.' });
      return;
    }

    const { uploadId, totalChunks, fileName, mimeType } = parsed.data;
    const resolvedMime = resolveAllowedMime(mimeType, fileName);
    if (!resolvedMime) {
      res.status(400).json({
        error: 'Unsupported media format. Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV.',
      });
      return;
    }

    const uploadDir = path.resolve(CHUNK_TMP_DIR, uploadId);
    if (!uploadDir.startsWith(CHUNK_TMP_DIR + path.sep) || !fs.existsSync(uploadDir)) {
      res.status(400).json({ error: 'Upload session not found or expired.' });
      return;
    }

    const ext = EXT_BY_MIME[resolvedMime] || '';
    const finalName = `spm-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    const finalPath = path.resolve(MEDIA_DIR, finalName);
    if (!finalPath.startsWith(MEDIA_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    let totalSize = 0;
    try {
      const writeStream = fs.createWriteStream(finalPath);
      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = path.resolve(uploadDir, `${i}.part`);
        if (!chunkPath.startsWith(uploadDir + path.sep) || !fs.existsSync(chunkPath)) {
          writeStream.destroy();
          if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
          res.status(400).json({ error: `Missing chunk ${i + 1} of ${totalChunks}. Please retry.` });
          return;
        }
        const chunkBuf = fs.readFileSync(chunkPath);
        totalSize += chunkBuf.length;
        if (totalSize > MAX_MEDIA_BYTES) {
          writeStream.destroy();
          if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
          res.status(400).json({ error: 'Uploaded file exceeds maximum 150 MB size.' });
          return;
        }
        writeStream.write(chunkBuf);
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });
    } catch {
      if (fs.existsSync(finalPath)) {
        try {
          fs.unlinkSync(finalPath);
        } catch {
          // ignore cleanup failure
        }
      }
      res.status(500).json({ error: 'Failed to assemble uploaded media file.' });
      return;
    } finally {
      try {
        fs.rmSync(uploadDir, { recursive: true, force: true });
      } catch {
        // ignore temp dir cleanup error
      }
      cleanupStaleChunkDirs();
    }

    res.status(201).json({
      file: {
        filename: finalName,
        originalName: path.basename(fileName),
        mimeType: resolvedMime,
        kind: ALLOWED_VIDEO_MIMES.has(resolvedMime) ? 'video' : 'image',
        size: totalSize,
        url: `/uploads/media/${finalName}`,
      },
    });
  });

  // Notify Mandir Admin Email when a 3rd user submits an Access Request
  const accessNotifySchema = z.object({
    displayName: z.string().min(2).max(100),
    message: z.string().min(2).max(500),
    requestedRole: z.enum(['media_uploader', 'admin']).default('media_uploader'),
  });

  app.post('/api/admin/access-request-notify', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Invalid authorization token.' });
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(token);
      if (!decoded.email_verified || !decoded.email) {
        res.status(403).json({ error: 'Verified Gmail account required.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
      return;
    }

    const parsed = accessNotifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid access request details.' });
      return;
    }

    res.json({
      emailed: false,
      adminEmail: PRIMARY_ADMIN_EMAIL,
      message: 'Request saved to Admin Dashboard Inbox.',
    });
  });

  // Admin Media Delete
  app.delete('/api/media/:filename', requireAdminAuth, (req, res) => {
    const rawName = path.basename(String(req.params.filename || ''));
    if (!rawName || !/^[a-zA-Z0-9._-]+$/.test(rawName)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const targetPath = path.resolve(MEDIA_DIR, rawName);
    if (!targetPath.startsWith(MEDIA_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
    res.json({ deleted: true });
  });

  // Return JSON 404 for unknown API routes instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite dev middleware vs production static dist
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (process.env.NODE_ENV !== 'production' || !fs.existsSync(distIndex)) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(distIndex);
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Shri Prem Mandir server running on http://0.0.0.0:${PORT}`);
  });
  // Prevent proxy / mobile upload socket drops
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
  httpServer.requestTimeout = 300000;
}

startServer().catch((err) => {
  console.error('Failed to start Shri Prem Mandir server:', err);
  process.exit(1);
});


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

const ADMIN_1_EMAIL = 'mail2monesh@gmail.com';
const ADMIN_2_EMAIL = 'maneshsharma934@gmail.com';
const ADMIN_2_MOBILE_E164 = '+919935418739';
const ADMIN_2_MOBILE_DISPLAY = '+91 9935418739';
const ADMIN_2_MOBILE_MASKED = '+91 ******8739';
const SESSION_COOKIE_NAME = 'spm_admin_session';

const UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads');
const MEDIA_DIR = path.resolve(UPLOADS_ROOT, 'media');
const CHUNK_TMP_DIR = path.resolve(UPLOADS_ROOT, '.tmp-chunks');
const SESSION_KEY_FILE = path.resolve(UPLOADS_ROOT, '.session-key');
const TEMPLE_STATE_FILE = path.resolve(UPLOADS_ROOT, 'temple-state.json');
const ADMIN_PROFILES_FILE = path.resolve(UPLOADS_ROOT, 'admin-profiles.json');
const MAX_MEDIA_BYTES = 250 * 1024 * 1024; // 250 MB

fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(CHUNK_TMP_DIR, { recursive: true });

function loadOrCreateSigningSecret(): string {
  const fromEnv = process.env.OTP_SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 24) {
    return fromEnv;
  }
  try {
    if (fs.existsSync(SESSION_KEY_FILE)) {
      const existing = fs.readFileSync(SESSION_KEY_FILE, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SESSION_KEY_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(48).toString('hex');
  }
}

const SIGNING_SECRET = loadOrCreateSigningSecret();

interface OtpChallenge {
  challengeId: string;
  email: string;
  otpHash: string;
  createdAt: number;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
  maxAttempts: number;
}

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 3;
const otpChallenges = new Map<string, OtpChallenge>();
const ipRateLimits = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(bucketKey: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = ipRateLimits.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    ipRateLimits.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function isConfiguredSecret(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  return trimmed.length > 0 && !trimmed.startsWith('MY_');
}

function getSmsGatewayStatus(): { configured: boolean; provider: 'twilio' | 'msg91' | 'unconfigured' } {
  if (
    isConfiguredSecret(process.env.TWILIO_ACCOUNT_SID) &&
    isConfiguredSecret(process.env.TWILIO_AUTH_TOKEN) &&
    isConfiguredSecret(process.env.TWILIO_FROM_NUMBER)
  ) {
    return { configured: true, provider: 'twilio' };
  }
  if (
    isConfiguredSecret(process.env.MSG91_AUTH_KEY) &&
    isConfiguredSecret(process.env.MSG91_TEMPLATE_ID)
  ) {
    return { configured: true, provider: 'msg91' };
  }
  return { configured: false, provider: 'unconfigured' };
}

function hashOtp(challengeId: string, email: string, otp: string): string {
  return crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(`${challengeId}:${email}:${otp}`)
    .digest('hex');
}

async function sendRealSmsOtp(otp: string): Promise<{ provider: 'twilio' | 'msg91' }> {
  const gateway = getSmsGatewayStatus();
  if (!gateway.configured) {
    throw new Error('SMS_GATEWAY_NOT_CONFIGURED');
  }

  if (gateway.provider === 'twilio') {
    const accountSid = process.env.TWILIO_ACCOUNT_SID!.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN!.trim();
    const fromNumber = process.env.TWILIO_FROM_NUMBER!.trim();
    const body = new URLSearchParams({
      To: ADMIN_2_MOBILE_E164,
      From: fromNumber,
      Body: `Shri Prem Mandir Admin Verification OTP: ${otp}. Valid for 5 minutes. Do not share with anyone.`,
    });

    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Twilio SMS delivery failed (${resp.status}): ${errText.slice(0, 180)}`);
    }
    return { provider: 'twilio' };
  }

  // MSG91 Flow/OTP v5 API
  const authKey = process.env.MSG91_AUTH_KEY!.trim();
  const templateId = process.env.MSG91_TEMPLATE_ID!.trim();
  const senderId = isConfiguredSecret(process.env.MSG91_SENDER_ID)
    ? process.env.MSG91_SENDER_ID!.trim()
    : 'PREMMN';

  const msgResp = await fetch('https://control.msg91.com/api/v5/otp', {
    method: 'POST',
    headers: {
      authkey: authKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      template_id: templateId,
      mobile: '919935418739',
      otp,
      otp_expiry: 5,
      sender: senderId,
    }),
  });

  if (!msgResp.ok) {
    const errText = await msgResp.text().catch(() => '');
    throw new Error(`MSG91 SMS delivery failed (${msgResp.status}): ${errText.slice(0, 180)}`);
  }

  return { provider: 'msg91' };
}

interface AdminSessionPayload {
  sub: string;
  email: string;
  mobile: string;
  authMethod: 'mobile_otp';
  iat: number;
  exp: number;
}

function signAdminSessionToken(payload: AdminSessionPayload): string {
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(bodyB64)
    .digest('base64url');
  return `${bodyB64}.${sig}`;
}

function verifyAdminSessionToken(token: string): AdminSessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [bodyB64, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SIGNING_SECRET)
      .update(bodyB64)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf-8')) as AdminSessionPayload;
    if (
      decoded.email !== ADMIN_2_EMAIL ||
      decoded.authMethod !== 'mobile_otp' ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

interface AdminProfileRecord {
  email: string;
  displayName: string;
  photoURL: string;
  mobile: string;
  updatedAt: string;
}

function readAdminProfiles(): Record<string, AdminProfileRecord> {
  const defaults: Record<string, AdminProfileRecord> = {
    [ADMIN_1_EMAIL]: {
      email: ADMIN_1_EMAIL,
      displayName: 'Mr. Monesh Sharma',
      photoURL: '',
      mobile: '',
      updatedAt: new Date(0).toISOString(),
    },
    [ADMIN_2_EMAIL]: {
      email: ADMIN_2_EMAIL,
      displayName: 'Mr. Manish Sharma',
      photoURL: '',
      mobile: ADMIN_2_MOBILE_DISPLAY,
      updatedAt: new Date(0).toISOString(),
    },
  };
  try {
    if (!fs.existsSync(ADMIN_PROFILES_FILE)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(ADMIN_PROFILES_FILE, 'utf-8')) as Record<string, AdminProfileRecord>;
    return {
      [ADMIN_1_EMAIL]: { ...defaults[ADMIN_1_EMAIL], ...(parsed[ADMIN_1_EMAIL] || {}) },
      [ADMIN_2_EMAIL]: { ...defaults[ADMIN_2_EMAIL], ...(parsed[ADMIN_2_EMAIL] || {}), mobile: ADMIN_2_MOBILE_DISPLAY },
    };
  } catch {
    return defaults;
  }
}

function writeAdminProfiles(profiles: Record<string, AdminProfileRecord>) {
  fs.writeFileSync(ADMIN_PROFILES_FILE, JSON.stringify(profiles, null, 2), 'utf-8');
}

interface TempleStateOverlay {
  imageSlots: Record<string, unknown>;
  deityOverrides: Record<string, Record<string, unknown>>;
  galleryAdded: Record<string, unknown>[];
  galleryUpdated: Record<string, Record<string, unknown>>;
  galleryDeletedIds: string[];
  videosAdded: Record<string, unknown>[];
  videosUpdated: Record<string, Record<string, unknown>>;
  videosDeletedIds: string[];
  festivalsAdded: Record<string, unknown>[];
  festivalsUpdated: Record<string, Record<string, unknown>>;
  festivalsDeletedIds: string[];
  notificationsAdded: Record<string, unknown>[];
  notificationsUpdated: Record<string, Record<string, unknown>>;
  notificationsDeletedIds: string[];
  aartiUpdated: Record<string, Record<string, unknown>>;
  settingsOverride: Record<string, unknown>;
  updatedAt: string;
}

function emptyTempleState(): TempleStateOverlay {
  return {
    imageSlots: {},
    deityOverrides: {},
    galleryAdded: [],
    galleryUpdated: {},
    galleryDeletedIds: [],
    videosAdded: [],
    videosUpdated: {},
    videosDeletedIds: [],
    festivalsAdded: [],
    festivalsUpdated: {},
    festivalsDeletedIds: [],
    notificationsAdded: [],
    notificationsUpdated: {},
    notificationsDeletedIds: [],
    aartiUpdated: {},
    settingsOverride: {},
    updatedAt: new Date().toISOString(),
  };
}

function readTempleState(): TempleStateOverlay {
  try {
    if (!fs.existsSync(TEMPLE_STATE_FILE)) return emptyTempleState();
    const raw = JSON.parse(fs.readFileSync(TEMPLE_STATE_FILE, 'utf-8')) as Partial<TempleStateOverlay>;
    return {
      ...emptyTempleState(),
      ...raw,
      imageSlots: raw.imageSlots || {},
      deityOverrides: raw.deityOverrides || {},
      galleryAdded: Array.isArray(raw.galleryAdded) ? raw.galleryAdded : [],
      galleryUpdated: raw.galleryUpdated || {},
      galleryDeletedIds: Array.isArray(raw.galleryDeletedIds) ? raw.galleryDeletedIds : [],
      videosAdded: Array.isArray(raw.videosAdded) ? raw.videosAdded : [],
      videosUpdated: raw.videosUpdated || {},
      videosDeletedIds: Array.isArray(raw.videosDeletedIds) ? raw.videosDeletedIds : [],
      festivalsAdded: Array.isArray(raw.festivalsAdded) ? raw.festivalsAdded : [],
      festivalsUpdated: raw.festivalsUpdated || {},
      festivalsDeletedIds: Array.isArray(raw.festivalsDeletedIds) ? raw.festivalsDeletedIds : [],
      notificationsAdded: Array.isArray(raw.notificationsAdded) ? raw.notificationsAdded : [],
      notificationsUpdated: raw.notificationsUpdated || {},
      notificationsDeletedIds: Array.isArray(raw.notificationsDeletedIds) ? raw.notificationsDeletedIds : [],
      aartiUpdated: raw.aartiUpdated || {},
      settingsOverride: raw.settingsOverride || {},
    };
  } catch {
    return emptyTempleState();
  }
}

function writeTempleState(state: TempleStateOverlay) {
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(TEMPLE_STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
]);

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/x-m4v': '.mp4',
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
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function resolveAllowedMime(rawMime: string | undefined, fileName: string | undefined): string | null {
  const mime = (rawMime || '').split(';')[0].toLowerCase().trim();
  if (ALLOWED_IMAGE_MIMES.has(mime)) {
    return mime;
  }
  if (ALLOWED_VIDEO_MIMES.has(mime)) {
    return mime === 'video/x-m4v' ? 'video/mp4' : mime;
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
    fileSize: 6 * 1024 * 1024,
    files: 1,
  },
});

interface AuthedRequest extends Request {
  adminUser?: {
    uid: string;
    email: string;
    authMethod: 'firebase' | 'mobile_otp';
  };
}

function hasValidCsrfCheck(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const xrw = String(req.headers['x-requested-with'] || '');
  return xrw === 'ShriPremMandir';
}

async function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  let bearerToken = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    bearerToken = authHeader.slice('Bearer '.length).trim();
  }

  // 1. Check HMAC-signed OTP admin session token (either Bearer or HttpOnly cookie)
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  const otpCandidate = bearerToken || cookieToken;
  if (otpCandidate) {
    const otpSession = verifyAdminSessionToken(otpCandidate);
    if (otpSession) {
      // Require custom header on cookie-only state-changing requests to prevent CSRF
      if (!bearerToken && !hasValidCsrfCheck(req)) {
        res.status(403).json({ error: 'Invalid request origin header.' });
        return;
      }
      req.adminUser = {
        uid: otpSession.sub,
        email: otpSession.email,
        authMethod: 'mobile_otp',
      };
      next();
      return;
    }
  }

  // 2. Check Firebase ID token for BOTH authorized Mandir Admins (100% Free via Email/Password & Google Sign-In)
  if (!bearerToken) {
    res.status(401).json({ error: 'Authorized Mandir Admin authentication required.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(bearerToken);
    const normalizedEmail = (decoded.email || '').toLowerCase().trim();
    if (!normalizedEmail) {
      res.status(403).json({ error: 'Authorized administrator email missing from credentials.' });
      return;
    }
    if (normalizedEmail !== ADMIN_1_EMAIL && normalizedEmail !== ADMIN_2_EMAIL) {
      res.status(403).json({
        error: `Access denied. Only authorized Mandir Admins (${ADMIN_1_EMAIL} or ${ADMIN_2_EMAIL}) may manage website media and settings.`,
      });
      return;
    }
    if (!decoded.email_verified) {
      res.status(403).json({
        error: `Please verify ${normalizedEmail} before uploading or modifying website content.`,
      });
      return;
    }

    req.adminUser = { uid: decoded.uid, email: normalizedEmail, authMethod: 'firebase' };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired Admin session. Please sign in again.' });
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

function cleanupExpiredOtpChallenges() {
  const now = Date.now();
  for (const [id, ch] of otpChallenges.entries()) {
    if (now > ch.expiresAt + 60 * 1000) {
      otpChallenges.delete(id);
    }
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

const otpRequestSchema = z.object({
  email: z.string().email().max(140),
});

const otpVerifySchema = z.object({
  email: z.string().email().max(140),
  challengeId: z.string().min(8).max(80),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code.'),
});

const adminCheckSchema = z.object({
  email: z.string().email().max(140),
});

const accountUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(100).optional(),
  photoURL: z.string().trim().max(600).optional(),
});

const templeMutationSchema = z.object({
  action: z.enum([
    'setImageSlot',
    'restoreImageSlot',
    'deleteImageSlot',
    'upsertDeity',
    'upsertGalleryPhoto',
    'deleteGalleryPhoto',
    'upsertGalleryVideo',
    'deleteGalleryVideo',
    'upsertFestival',
    'deleteFestival',
    'upsertNotification',
    'deleteNotification',
    'upsertAarti',
    'updateSettings',
  ]),
  id: z.string().max(120).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Support cross-origin calls if static frontend points VITE_MEDIA_API_URL to this Express media server
  app.use(['/api', '/uploads/media'], (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With, Range'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Serve ONLY uploaded media files with HTTP byte-range streaming & explicit video MIME types
  app.use(
    '/uploads/media',
    express.static(MEDIA_DIR, {
      acceptRanges: true,
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        const ext = path.extname(filePath).toLowerCase();
        if (MIME_BY_EXT[ext]) {
          res.setHeader('Content-Type', MIME_BY_EXT[ext]);
        }
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'shri-prem-mandir' });
  });

  app.get('/api/media/health', (_req, res) => {
    res.json({
      ok: true,
      storage: 'local_disk',
      resumable: true,
      maxFileSizeBytes: MAX_MEDIA_BYTES,
    });
  });

  // Identify login policy for an email address without leaking sensitive records
  app.post('/api/auth/admin-check', (req, res) => {
    const parsed = adminCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    if (email === ADMIN_1_EMAIL) {
      res.json({
        authorizedAdmin: true,
        adminTier: 'admin_1',
        authMethod: 'email_password',
        email: ADMIN_1_EMAIL,
      });
      return;
    }
    if (email === ADMIN_2_EMAIL) {
      const gateway = getSmsGatewayStatus();
      res.json({
        authorizedAdmin: true,
        adminTier: 'admin_2',
        authMethod: 'email_password',
        email: ADMIN_2_EMAIL,
        maskedMobile: ADMIN_2_MOBILE_MASKED,
        registeredMobileDisplay: ADMIN_2_MOBILE_DISPLAY,
        smsGatewayConfigured: gateway.configured,
        smsProvider: gateway.provider,
      });
      return;
    }
    res.json({
      authorizedAdmin: false,
      adminTier: 'visitor',
      authMethod: 'standard_visitor',
      email,
    });
  });

  app.get('/api/auth/otp-status', (_req, res) => {
    const gateway = getSmsGatewayStatus();
    res.json({
      email: ADMIN_2_EMAIL,
      maskedMobile: ADMIN_2_MOBILE_MASKED,
      registeredMobileDisplay: ADMIN_2_MOBILE_DISPLAY,
      smsGatewayConfigured: gateway.configured,
      smsProvider: gateway.provider,
    });
  });

  // Step 1 of Admin 2 Mobile OTP Login: Request real SMS OTP to fixed +91 9935418739
  app.post('/api/auth/otp/request', async (req, res) => {
    cleanupExpiredOtpChallenges();
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (email !== ADMIN_2_EMAIL) {
      res.status(403).json({
        error: `Unauthorized email. Mobile OTP login is strictly reserved for authorized Admin (${ADMIN_2_EMAIL}).`,
      });
      return;
    }

    const clientIp = getClientIp(req);
    const ipCheck = checkRateLimit(`otp-req-ip:${clientIp}`, 8, 15 * 60 * 1000);
    if (!ipCheck.allowed) {
      res.status(429).json({
        error: `Too many OTP requests from this network. Please wait ${ipCheck.retryAfterSec} seconds and try again.`,
        retryAfterSeconds: ipCheck.retryAfterSec,
      });
      return;
    }

    // Enforce 60-second resend cooldown for active OTP requests on this admin account
    const now = Date.now();
    for (const ch of otpChallenges.values()) {
      if (ch.email === ADMIN_2_EMAIL && now - ch.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
        const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - ch.lastSentAt)) / 1000);
        res.status(429).json({
          error: `Please wait ${waitSec} seconds before requesting another OTP.`,
          retryAfterSeconds: waitSec,
        });
        return;
      }
    }

    const gateway = getSmsGatewayStatus();
    if (!gateway.configured) {
      res.status(503).json({
        error:
          'SMS OTP gateway is not configured yet on the server. Set Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER) or MSG91 (MSG91_AUTH_KEY, MSG91_TEMPLATE_ID) environment secrets to deliver live SMS OTP to +91 9935418739.',
        smsGatewayConfigured: false,
      });
      return;
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomBytes(16).toString('hex');
    const challenge: OtpChallenge = {
      challengeId,
      email: ADMIN_2_EMAIL,
      otpHash: hashOtp(challengeId, ADMIN_2_EMAIL, otp),
      createdAt: now,
      expiresAt: now + OTP_EXPIRY_MS,
      lastSentAt: now,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
    };

    try {
      await sendRealSmsOtp(otp);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SMS delivery failed.';
      res.status(502).json({
        error: `Unable to deliver SMS OTP to ${ADMIN_2_MOBILE_MASKED}: ${message}`,
      });
      return;
    }

    // Invalidate previous challenges for Admin 2 after new SMS succeeds
    for (const [id, ch] of otpChallenges.entries()) {
      if (ch.email === ADMIN_2_EMAIL) otpChallenges.delete(id);
    }
    otpChallenges.set(challengeId, challenge);

    res.json({
      ok: true,
      challengeId,
      email: ADMIN_2_EMAIL,
      maskedMobile: ADMIN_2_MOBILE_MASKED,
      registeredMobileDisplay: ADMIN_2_MOBILE_DISPLAY,
      expiresInSeconds: Math.floor(OTP_EXPIRY_MS / 1000),
      resendCooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      message: `A 6-digit verification OTP has been sent via SMS to ${ADMIN_2_MOBILE_MASKED}.`,
    });
  });

  // Step 2 of Admin 2 Mobile OTP Login: Verify OTP & issue signed Admin Session
  app.post('/api/auth/otp/verify', (req, res) => {
    cleanupExpiredOtpChallenges();
    const clientIp = getClientIp(req);
    const verifyIpCheck = checkRateLimit(`otp-verify-ip:${clientIp}`, 15, 15 * 60 * 1000);
    if (!verifyIpCheck.allowed) {
      res.status(429).json({
        error: `Too many OTP verification attempts. Please try again in ${verifyIpCheck.retryAfterSec} seconds.`,
      });
      return;
    }

    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit OTP.' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (email !== ADMIN_2_EMAIL) {
      res.status(403).json({ error: 'Unauthorized email for Mobile OTP verification.' });
      return;
    }

    const challenge = otpChallenges.get(parsed.data.challengeId);
    if (!challenge || challenge.email !== ADMIN_2_EMAIL) {
      res.status(400).json({ error: 'OTP session not found or already used. Please request a new OTP.' });
      return;
    }

    const now = Date.now();
    if (now > challenge.expiresAt) {
      otpChallenges.delete(challenge.challengeId);
      res.status(410).json({ error: 'OTP has expired (5-minute limit). Please request a new OTP.' });
      return;
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      otpChallenges.delete(challenge.challengeId);
      res.status(429).json({ error: 'Maximum 3 invalid OTP attempts reached. Please request a new OTP.' });
      return;
    }

    const incomingHash = hashOtp(challenge.challengeId, email, parsed.data.otp.trim());
    const expectedBuf = Buffer.from(challenge.otpHash, 'hex');
    const incomingBuf = Buffer.from(incomingHash, 'hex');
    const valid =
      expectedBuf.length === incomingBuf.length && crypto.timingSafeEqual(expectedBuf, incomingBuf);

    if (!valid) {
      challenge.attempts += 1;
      const remaining = challenge.maxAttempts - challenge.attempts;
      if (remaining <= 0) {
        otpChallenges.delete(challenge.challengeId);
        res.status(429).json({
          error: 'Maximum 3 invalid OTP attempts reached. This OTP is now locked; please request a new OTP.',
        });
        return;
      }
      res.status(401).json({
        error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
        attemptsRemaining: remaining,
      });
      return;
    }

    // Consume single-use OTP immediately
    otpChallenges.delete(challenge.challengeId);

    const profiles = readAdminProfiles();
    const admin2Profile = profiles[ADMIN_2_EMAIL];
    const token = signAdminSessionToken({
      sub: 'admin-2-manish',
      email: ADMIN_2_EMAIL,
      mobile: ADMIN_2_MOBILE_DISPLAY,
      authMethod: 'mobile_otp',
      iat: now,
      exp: now + 12 * 60 * 60 * 1000,
    });

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 12 * 60 * 60 * 1000,
      path: '/',
    });

    res.json({
      ok: true,
      token,
      admin: {
        uid: 'admin-2-manish',
        email: ADMIN_2_EMAIL,
        displayName: admin2Profile.displayName,
        photoURL: admin2Profile.photoURL,
        mobile: ADMIN_2_MOBILE_DISPLAY,
        role: 'admin',
        authMethod: 'mobile_otp',
      },
    });
  });

  // Restore OTP-verified Admin 2 session or return current profile info
  app.get('/api/auth/session', (req, res) => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const token = bearer || cookies[SESSION_COOKIE_NAME] || '';
    if (!token) {
      res.json({ authenticated: false });
      return;
    }
    const decoded = verifyAdminSessionToken(token);
    if (!decoded) {
      res.json({ authenticated: false });
      return;
    }
    const profiles = readAdminProfiles();
    const profile = profiles[ADMIN_2_EMAIL];
    res.json({
      authenticated: true,
      token,
      admin: {
        uid: decoded.sub,
        email: decoded.email,
        displayName: profile.displayName,
        photoURL: profile.photoURL,
        mobile: ADMIN_2_MOBILE_DISPLAY,
        role: 'admin',
        authMethod: 'mobile_otp',
      },
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
    });
    res.json({ ok: true });
  });

  // Update Admin profile (displayName & photoURL persisted cleanly on backend for both Admins)
  app.patch('/api/admin/account', requireAdminAuth, (req: AuthedRequest, res) => {
    const parsed = accountUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }
    const email = req.adminUser!.email;
    const profiles = readAdminProfiles();
    const existing = profiles[email] || {
      email,
      displayName: email === ADMIN_2_EMAIL ? 'Mr. Manish Sharma' : 'Mr. Monesh Sharma',
      photoURL: '',
      mobile: email === ADMIN_2_EMAIL ? ADMIN_2_MOBILE_DISPLAY : '',
      updatedAt: new Date().toISOString(),
    };

    profiles[email] = {
      ...existing,
      ...(typeof parsed.data.displayName === 'string' ? { displayName: parsed.data.displayName } : {}),
      ...(typeof parsed.data.photoURL === 'string' ? { photoURL: parsed.data.photoURL } : {}),
      updatedAt: new Date().toISOString(),
    };
    writeAdminProfiles(profiles);
    res.json({ ok: true, profile: profiles[email] });
  });

  // Public Temple Content State Overlay (persists all Admin 1 & Admin 2 photo/gallery/festival/notice edits across browsers/reloads)
  app.get('/api/temple-state', (_req, res) => {
    res.json(readTempleState());
  });

  // Admin-only Temple Content Mutation endpoint (protected for BOTH Admin 1 and OTP-verified Admin 2)
  app.post('/api/admin/temple-mutation', requireAdminAuth, (req: AuthedRequest, res) => {
    const parsed = templeMutationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid temple update payload.' });
      return;
    }

    const { action, id, payload = {} } = parsed.data;
    const state = readTempleState();

    switch (action) {
      case 'setImageSlot': {
        if (!id) {
          res.status(400).json({ error: 'Missing image slot id.' });
          return;
        }
        state.imageSlots[id] = {
          ...payload,
          slotId: id,
          updatedBy: req.adminUser!.email,
          updatedAt: new Date().toISOString(),
        };
        break;
      }
      case 'restoreImageSlot': {
        if (!id) {
          res.status(400).json({ error: 'Missing image slot id.' });
          return;
        }
        state.imageSlots[id] = {
          ...payload,
          slotId: id,
          updatedBy: req.adminUser!.email,
          updatedAt: new Date().toISOString(),
        };
        break;
      }
      case 'deleteImageSlot': {
        if (!id) {
          res.status(400).json({ error: 'Missing image slot id.' });
          return;
        }
        delete state.imageSlots[id];
        break;
      }
      case 'upsertDeity': {
        if (!id) {
          res.status(400).json({ error: 'Missing deity id.' });
          return;
        }
        state.deityOverrides[id] = {
          ...(state.deityOverrides[id] || {}),
          ...payload,
          id,
          updatedAt: new Date().toISOString(),
        };
        break;
      }
      case 'upsertGalleryPhoto': {
        if (!id) {
          res.status(400).json({ error: 'Missing photo id.' });
          return;
        }
        state.galleryDeletedIds = state.galleryDeletedIds.filter((item) => item !== id);
        const idx = state.galleryAdded.findIndex((p) => p.id === id);
        const record = { ...payload, id, uploadedBy: payload.uploadedBy || req.adminUser!.email, updatedAt: new Date().toISOString() };
        if (idx >= 0) {
          state.galleryAdded[idx] = { ...state.galleryAdded[idx], ...record };
        } else if (payload.isUpdateOnly) {
          state.galleryUpdated[id] = { ...(state.galleryUpdated[id] || {}), ...record };
        } else {
          state.galleryAdded.unshift(record);
        }
        break;
      }
      case 'deleteGalleryPhoto': {
        if (!id) {
          res.status(400).json({ error: 'Missing photo id.' });
          return;
        }
        state.galleryAdded = state.galleryAdded.filter((p) => p.id !== id);
        delete state.galleryUpdated[id];
        if (!state.galleryDeletedIds.includes(id)) state.galleryDeletedIds.push(id);
        break;
      }
      case 'upsertGalleryVideo': {
        if (!id) {
          res.status(400).json({ error: 'Missing video id.' });
          return;
        }
        state.videosDeletedIds = state.videosDeletedIds.filter((item) => item !== id);
        const idx = state.videosAdded.findIndex((v) => v.id === id);
        const record = { ...payload, id, uploadedBy: payload.uploadedBy || req.adminUser!.email, updatedAt: new Date().toISOString() };
        if (idx >= 0) {
          state.videosAdded[idx] = { ...state.videosAdded[idx], ...record };
        } else if (payload.isUpdateOnly) {
          state.videosUpdated[id] = { ...(state.videosUpdated[id] || {}), ...record };
        } else {
          state.videosAdded.unshift(record);
        }
        break;
      }
      case 'deleteGalleryVideo': {
        if (!id) {
          res.status(400).json({ error: 'Missing video id.' });
          return;
        }
        state.videosAdded = state.videosAdded.filter((v) => v.id !== id);
        delete state.videosUpdated[id];
        if (!state.videosDeletedIds.includes(id)) state.videosDeletedIds.push(id);
        break;
      }
      case 'upsertFestival': {
        if (!id) {
          res.status(400).json({ error: 'Missing festival id.' });
          return;
        }
        state.festivalsDeletedIds = state.festivalsDeletedIds.filter((item) => item !== id);
        const idx = state.festivalsAdded.findIndex((f) => f.id === id);
        const record = { ...payload, id, updatedAt: new Date().toISOString() };
        if (idx >= 0) {
          state.festivalsAdded[idx] = { ...state.festivalsAdded[idx], ...record };
        } else if (payload.isUpdateOnly) {
          state.festivalsUpdated[id] = { ...(state.festivalsUpdated[id] || {}), ...record };
        } else {
          state.festivalsAdded.unshift(record);
        }
        break;
      }
      case 'deleteFestival': {
        if (!id) {
          res.status(400).json({ error: 'Missing festival id.' });
          return;
        }
        state.festivalsAdded = state.festivalsAdded.filter((f) => f.id !== id);
        delete state.festivalsUpdated[id];
        if (!state.festivalsDeletedIds.includes(id)) state.festivalsDeletedIds.push(id);
        break;
      }
      case 'upsertNotification': {
        if (!id) {
          res.status(400).json({ error: 'Missing notification id.' });
          return;
        }
        state.notificationsDeletedIds = state.notificationsDeletedIds.filter((item) => item !== id);
        const idx = state.notificationsAdded.findIndex((n) => n.id === id);
        const record = { ...payload, id, updatedAt: new Date().toISOString() };
        if (idx >= 0) {
          state.notificationsAdded[idx] = { ...state.notificationsAdded[idx], ...record };
        } else if (payload.isUpdateOnly) {
          state.notificationsUpdated[id] = { ...(state.notificationsUpdated[id] || {}), ...record };
        } else {
          state.notificationsAdded.unshift(record);
        }
        break;
      }
      case 'deleteNotification': {
        if (!id) {
          res.status(400).json({ error: 'Missing notification id.' });
          return;
        }
        state.notificationsAdded = state.notificationsAdded.filter((n) => n.id !== id);
        delete state.notificationsUpdated[id];
        if (!state.notificationsDeletedIds.includes(id)) state.notificationsDeletedIds.push(id);
        break;
      }
      case 'upsertAarti': {
        if (!id) {
          res.status(400).json({ error: 'Missing aarti id.' });
          return;
        }
        state.aartiUpdated[id] = { ...(state.aartiUpdated[id] || {}), ...payload, id, updatedAt: new Date().toISOString() };
        break;
      }
      case 'updateSettings': {
        state.settingsOverride = {
          ...state.settingsOverride,
          ...payload,
          updatedAt: new Date().toISOString(),
        };
        break;
      }
    }

    writeTempleState(state);
    res.json({ ok: true, state });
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

  // Resumable Media Upload Status: returns chunk indices already received on disk
  app.get('/api/media/upload-status/:uploadId', requireAdminAuth, async (req, res) => {
    const uploadId = String(req.params.uploadId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(uploadId)) {
      res.status(400).json({ error: 'Invalid uploadId.' });
      return;
    }

    const uploadDir = path.resolve(CHUNK_TMP_DIR, uploadId);
    if (!uploadDir.startsWith(CHUNK_TMP_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (!fs.existsSync(uploadDir)) {
      res.json({ uploadId, uploadedChunks: [], totalBytesReceived: 0 });
      return;
    }

    try {
      const entries = await fs.promises.readdir(uploadDir);
      const uploadedChunks: number[] = [];
      let totalBytesReceived = 0;

      for (const name of entries) {
        const match = /^(\d+)\.part$/.exec(name);
        if (!match) continue;
        const partPath = path.resolve(uploadDir, name);
        const stat = await fs.promises.stat(partPath).catch(() => null);
        if (stat && stat.isFile() && stat.size > 0) {
          uploadedChunks.push(Number(match[1]));
          totalBytesReceived += stat.size;
        }
      }

      uploadedChunks.sort((a, b) => a - b);
      res.json({ uploadId, uploadedChunks, totalBytesReceived });
    } catch {
      res.json({ uploadId, uploadedChunks: [], totalBytesReceived: 0 });
    }
  });

  // Chunked Media Upload Step 1: Receive individual chunk (resumable & proxy-safe)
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
    async (req: AuthedRequest, res) => {
      const file = req.file;
      const uploadId = String(req.body?.uploadId || '').trim();
      const chunkIndex = Number(req.body?.chunkIndex);
      const totalChunks = Number(req.body?.totalChunks);

      if (!file || !file.buffer) {
        res.status(400).json({ error: 'Chunk binary payload missing.' });
        return;
      }
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(uploadId)) {
        res.status(400).json({ error: 'Invalid uploadId.' });
        return;
      }
      if (
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        totalChunks < 1 ||
        totalChunks > 2500 ||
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
      await fs.promises.mkdir(uploadDir, { recursive: true });
      const chunkPath = path.resolve(uploadDir, `${chunkIndex}.part`);
      if (!chunkPath.startsWith(uploadDir + path.sep)) {
        res.status(403).json({ error: 'Access denied.' });
        return;
      }

      await fs.promises.writeFile(chunkPath, file.buffer);
      res.status(200).json({ ok: true, chunkIndex, size: file.buffer.length });
    }
  );

  const completeChunkSchema = z.object({
    uploadId: z.string().regex(/^[a-zA-Z0-9_-]{8,80}$/),
    totalChunks: z.number().int().min(1).max(2500),
    fileName: z.string().min(1).max(255),
    mimeType: z.string().max(120).optional().default(''),
  });

  // Chunked Media Upload Step 2: Stream-reassemble verified chunks into MEDIA_DIR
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

    // Verify all chunks exist and total size stays within limit BEFORE cleaning up temp chunks
    let totalSize = 0;
    const missingChunks: number[] = [];
    for (let i = 0; i < totalChunks; i++) {
      const chunkPath = path.resolve(uploadDir, `${i}.part`);
      if (!chunkPath.startsWith(uploadDir + path.sep) || !fs.existsSync(chunkPath)) {
        missingChunks.push(i);
        continue;
      }
      const stat = await fs.promises.stat(chunkPath);
      totalSize += stat.size;
    }

    if (missingChunks.length > 0) {
      res.status(409).json({
        error: `Missing ${missingChunks.length} chunk(s) (starting at #${missingChunks[0] + 1}). Resume upload to transfer missing parts.`,
        missingChunks,
      });
      return;
    }

    if (totalSize > MAX_MEDIA_BYTES) {
      try {
        await fs.promises.rm(uploadDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
      res.status(400).json({ error: 'Uploaded file exceeds maximum 250 MB size.' });
      return;
    }

    const ext = EXT_BY_MIME[resolvedMime] || '';
    const finalName = `spm-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    const finalPath = path.resolve(MEDIA_DIR, finalName);
    if (!finalPath.startsWith(MEDIA_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    try {
      const writeStream = fs.createWriteStream(finalPath);
      const streamError = new Promise<never>((_, reject) => {
        writeStream.on('error', reject);
      });

      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = path.resolve(uploadDir, `${i}.part`);
        await Promise.race([
          streamError,
          new Promise<void>((resolve, reject) => {
            const readStream = fs.createReadStream(chunkPath);
            readStream.on('error', reject);
            readStream.on('end', resolve);
            readStream.pipe(writeStream, { end: false });
          }),
        ]);
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.on('error', reject);
        writeStream.end(() => resolve());
      });

      try {
        await fs.promises.rm(uploadDir, { recursive: true, force: true });
      } catch {
        // ignore temp dir cleanup error
      }
      cleanupStaleChunkDirs();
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
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
  httpServer.requestTimeout = 300000;
}

startServer().catch((err) => {
  console.error('Failed to start Shri Prem Mandir server:', err);
  process.exit(1);
});

import {
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
  deleteObject,
} from 'firebase/storage';
import { auth, isAuthorizedAdminEmail, storage } from '../firebase';
import {
  deleteMediaAssetIfOwned,
  MAX_CHUNKED_FIRESTORE_VIDEO_BYTES,
  MAX_VIDEO_FIRESTORE_BYTES,
  saveChunkedVideoAssetToFirestore,
  saveMediaAssetToFirestore,
} from './mediaAssets';
import {
  clampString,
  normalizeMediaServerUrl,
  resolveMediaUrlWithOrigin,
  setRuntimeMediaServerOrigin,
} from './templeUtils';

export const MAX_MEDIA_FILE_BYTES = 250 * 1024 * 1024; // 250 MB
const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB per chunk for Express resumable uploads
const CHUNK_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024; // Files > 2 MB upload in resumable chunks
const CLOUDINARY_CHUNK_BYTES = 6 * 1024 * 1024; // Cloudinary chunked upload requires >= 5 MB per chunk
const IMAGE_OPTIMIZE_MIN_BYTES = 220 * 1024; // Optimize photos above 220 KB
const IMAGE_MAX_DIMENSION = 1920;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
]);

export const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;
export const ALLOWED_VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m4v)$/i;

interface CloudVideoConfig {
  cloudinaryCloudName: string;
  cloudinaryUploadPreset: string;
  mediaServerUrl: string;
}

const envCloudinaryCloudName =
  (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME as string | undefined)?.trim() || '';
const envCloudinaryUploadPreset =
  (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET as string | undefined)?.trim() || '';
const envMediaServerUrl = normalizeMediaServerUrl(
  import.meta.env.VITE_MEDIA_API_URL as string | undefined
);

let runtimeCloudConfig: CloudVideoConfig = {
  cloudinaryCloudName: envCloudinaryCloudName,
  cloudinaryUploadPreset: envCloudinaryUploadPreset,
  mediaServerUrl: envMediaServerUrl,
};
setRuntimeMediaServerOrigin(envMediaServerUrl);

let cachedExpressHealth: { ok: boolean; checkedAt: number; baseUrl: string } | null = null;
let firebaseStorageUnavailable = false;
let memoryOtpTokenGetter: (() => string | null) | null = null;

export function setMediaAuthTokenProvider(getter: () => string | null) {
  memoryOtpTokenGetter = getter;
}

export function setCloudVideoHostingConfig(config: Partial<CloudVideoConfig>) {
  const nextMediaUrl = normalizeMediaServerUrl(config.mediaServerUrl) || envMediaServerUrl;
  runtimeCloudConfig = {
    cloudinaryCloudName: (config.cloudinaryCloudName || '').trim() || envCloudinaryCloudName,
    cloudinaryUploadPreset:
      (config.cloudinaryUploadPreset || '').trim() || envCloudinaryUploadPreset,
    mediaServerUrl: nextMediaUrl,
  };
  setRuntimeMediaServerOrigin(nextMediaUrl);
  cachedExpressHealth = null;
}

export function getCloudVideoHostingConfig(): CloudVideoConfig {
  return { ...runtimeCloudConfig };
}

export function getMediaServerOrigin(): string {
  return runtimeCloudConfig.mediaServerUrl || '';
}

export function resolveMediaRequestUrl(url: string): string {
  return resolveMediaUrlWithOrigin(url);
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    runtimeCloudConfig.cloudinaryCloudName && runtimeCloudConfig.cloudinaryUploadPreset
  );
}

async function resolveAdminBearerToken(): Promise<{ token: string | null; usingOtpCookie: boolean }> {
  const otpToken = memoryOtpTokenGetter ? memoryOtpTokenGetter() : null;
  if (otpToken) {
    return { token: otpToken, usingOtpCookie: true };
  }

  const currentUser = auth.currentUser;
  if (currentUser && isAuthorizedAdminEmail(currentUser.email)) {
    const firebaseToken = await currentUser.getIdToken(true);
    if (firebaseToken) {
      return { token: firebaseToken, usingOtpCookie: false };
    }
  }

  return { token: null, usingOtpCookie: true };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeVideoMimeType(file: File): string {
  const raw = (file.type || '').split(';')[0].toLowerCase().trim();
  if (raw === 'video/mp4' || raw === 'video/x-m4v') return 'video/mp4';
  if (raw === 'video/quicktime') return 'video/quicktime';
  if (raw === 'video/webm') return 'video/webm';
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.mov')) return 'video/quicktime';
  if (name.endsWith('.webm')) return 'video/webm';
  return 'video/mp4';
}

export function detectMediaKind(file: File): 'image' | 'video' | null {
  const rawMime = (file.type || '').split(';')[0].toLowerCase().trim();
  if (ALLOWED_IMAGE_MIME_TYPES.has(rawMime)) return 'image';
  if (ALLOWED_VIDEO_MIME_TYPES.has(rawMime)) return 'video';
  if (ALLOWED_IMAGE_EXTENSIONS.test(file.name)) return 'image';
  if (ALLOWED_VIDEO_EXTENSIONS.test(file.name)) return 'video';
  return null;
}

export function validateMediaFile(
  file: File,
  expectedKind?: 'image' | 'video'
): { valid: boolean; kind?: 'image' | 'video'; error?: string } {
  const kind = detectMediaKind(file);
  if (!kind) {
    return {
      valid: false,
      error: `Unsupported file format (${file.name}). ${
        expectedKind === 'video'
          ? 'Allowed video formats: MP4, MOV, WEBM.'
          : expectedKind === 'image'
          ? 'Allowed image formats: JPG, JPEG, PNG, WEBP, GIF.'
          : 'Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, MOV, WEBM.'
      }`,
    };
  }
  if (expectedKind && kind !== expectedKind) {
    return {
      valid: false,
      error:
        expectedKind === 'image'
          ? `Please choose an image file (JPG, JPEG, PNG, WEBP, GIF) instead of ${file.name}. Use the Video Upload button for MP4/MOV/WEBM videos.`
          : `Please choose a video file (MP4, MOV, WEBM) instead of ${file.name}.`,
    };
  }
  if (file.size <= 0) {
    return {
      valid: false,
      error: `${file.name} appears to be empty (0 bytes). Please select a valid file.`,
    };
  }
  if (file.size > MAX_MEDIA_FILE_BYTES) {
    return {
      valid: false,
      error: `${file.name} exceeds 250 MB limit (${formatFileSize(file.size)}).`,
    };
  }
  return { valid: true, kind };
}

export async function computeFileFingerprint(file: File): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof file.arrayBuffer === 'function') {
      // For huge videos (> 40 MB), hash head + tail + size so UI stays snappy and instant on mobile!
      if (file.size > 40 * 1024 * 1024) {
        const head = await file.slice(0, 2 * 1024 * 1024).arrayBuffer();
        const tail = await file.slice(Math.max(0, file.size - 1024 * 1024), file.size).arrayBuffer();
        const meta = new TextEncoder().encode(`${file.size}:${file.lastModified}:${file.name}`);
        const combined = new Uint8Array(head.byteLength + tail.byteLength + meta.byteLength);
        combined.set(new Uint8Array(head), 0);
        combined.set(new Uint8Array(tail), head.byteLength);
        combined.set(meta, head.byteLength + tail.byteLength);
        const digest = await crypto.subtle.digest('SHA-256', combined);
        const hex = Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        return clampString(hex, 80);
      }

      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return clampString(hex, 80);
    }
  } catch {
    // Fallback below
  }
  return clampString(
    `fb-${file.size}-${file.lastModified}-${file.name.toLowerCase().replace(/[^a-z0-9._-]/g, '_')}`,
    80
  );
}

export async function optimizeImageFile(
  file: File,
  maxDimension = IMAGE_MAX_DIMENSION,
  quality = 0.86
): Promise<File> {
  if (
    detectMediaKind(file) !== 'image' ||
    file.type === 'image/gif' ||
    /\.gif$/i.test(file.name)
  ) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const maxNatural = Math.max(img.naturalWidth, img.naturalHeight);
    if (!maxNatural) return file;

    const needsResize = maxNatural > maxDimension;
    if (!needsResize && file.size <= IMAGE_OPTIMIZE_MIN_BYTES) {
      return file;
    }

    const scale = needsResize ? maxDimension / maxNatural : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const targetMime =
      file.type === 'image/png' || file.type === 'image/webp' || /\.(png|webp)$/i.test(file.name)
        ? 'image/webp'
        : 'image/jpeg';

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), targetMime, quality)
    );
    if (!blob) return file;

    if (!needsResize && blob.size >= file.size * 0.95) {
      return file;
    }

    const ext = targetMime === 'image/webp' ? '.webp' : '.jpg';
    const stem = file.name.replace(/\.[^/.]+$/, '') || 'photo';
    return new File([blob], `${stem}${ext}`, {
      type: targetMime,
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateImageThumbnail(file: File, maxWidth = 480): Promise<File | null> {
  if (file.type === 'image/gif' || file.size <= 90 * 1024) {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image for thumbnail'));
      el.src = objectUrl;
    });

    if (img.naturalWidth <= maxWidth) {
      return null;
    }

    const scale = maxWidth / img.naturalWidth;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.82)
    );
    if (!blob) return null;

    return new File([blob], `thumb-${Date.now()}.webp`, { type: 'image/webp' });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateVideoThumbnail(file: File, maxWidth = 480): Promise<File | null> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Video thumb timeout')), 4000);
      video.onloadeddata = () => {
        const targetTime = Number.isFinite(video.duration) && video.duration > 1 ? 0.6 : 0.1;
        video.currentTime = Math.min(targetTime, Math.max(0.05, video.duration * 0.25 || 0.1));
      };
      video.onseeked = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('Video frame capture unsupported'));
      };
      video.src = objectUrl;
    });

    if (!video.videoWidth || !video.videoHeight) return null;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.8)
    );
    if (!blob) return null;

    return new File([blob], `vthumb-${Date.now()}.jpg`, { type: 'image/jpeg' });
  } catch {
    return null;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export interface UploadedMediaResult {
  url: string;
  thumbUrl: string;
  kind: 'image' | 'video';
  mimeType: string;
  size: number;
  fileHash: string;
  optimizedFromSize?: number;
}

interface ServerFileInfo {
  url: string;
  kind: 'image' | 'video';
  mimeType: string;
  size: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function waitForOnlineIfNeeded(maxWaitMs = 30000): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('online', onOnline);
      resolve();
    }, maxWaitMs);
    const onOnline = () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      resolve();
    };
    window.addEventListener('online', onOnline);
  });
}

export async function isExpressUploadAvailable(): Promise<boolean> {
  const apiBase = getMediaServerOrigin();
  if (
    cachedExpressHealth &&
    cachedExpressHealth.baseUrl === apiBase &&
    Date.now() - cachedExpressHealth.checkedAt < 25000
  ) {
    return cachedExpressHealth.ok;
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${apiBase}/api/media/health`, { signal: controller.signal });
    window.clearTimeout(timer);
    const ctype = res.headers.get('content-type') || '';
    const ok =
      res.ok &&
      ctype.includes('application/json') &&
      Boolean(((await res.json()) as { ok?: boolean })?.ok);
    cachedExpressHealth = { ok, checkedAt: Date.now(), baseUrl: apiBase };
    return ok;
  } catch {
    cachedExpressHealth = { ok: false, checkedAt: Date.now(), baseUrl: apiBase };
    return false;
  }
}

function sendXhrForm(
  url: string,
  formData: FormData,
  options: {
    token?: string | null;
    withCredentials?: boolean;
    customHeaders?: Record<string, string>;
    includeAppHeaders?: boolean;
    onProgress?: (loaded: number, total: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = options.withCredentials !== false;
    if (options.includeAppHeaders !== false) {
      xhr.setRequestHeader('X-Requested-With', 'ShriPremMandir');
    }
    if (options.token) {
      xhr.setRequestHeader('Authorization', `Bearer ${options.token}`);
    }
    if (options.customHeaders) {
      Object.entries(options.customHeaders).forEach(([k, v]) => {
        xhr.setRequestHeader(k, v);
      });
    }
    xhr.timeout = 180000;

    const abortHandler = () => {
      xhr.abort();
      reject(new Error('Upload cancelled.'));
    };
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new Error('Upload cancelled.'));
        return;
      }
      options.signal.addEventListener('abort', abortHandler, { once: true });
    }

    if (options.onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          options.onProgress!(ev.loaded, ev.total);
        }
      };
    }

    xhr.onload = () => {
      options.signal?.removeEventListener('abort', abortHandler);
      resolve({ status: xhr.status, responseText: xhr.responseText });
    };
    xhr.onerror = () => {
      options.signal?.removeEventListener('abort', abortHandler);
      reject(new Error('Network connection interrupted during upload.'));
    };
    xhr.ontimeout = () => {
      options.signal?.removeEventListener('abort', abortHandler);
      reject(new Error('Upload request timed out. Retrying...'));
    };
    xhr.send(formData);
  });
}

async function uploadSmallFileDirect(
  file: File,
  token: string | null,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<ServerFileInfo> {
  const apiBase = getMediaServerOrigin();
  const maxAttempts = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await waitForOnlineIfNeeded();
      const formData = new FormData();
      formData.append('files', file);

      const { status, responseText } = await sendXhrForm(`${apiBase}/api/media/upload`, formData, {
        token,
        signal,
        onProgress: (loaded, total) => {
          if (onProgress && total > 0) {
            onProgress(Math.min(99, Math.round((loaded / total) * 100)));
          }
        },
      });

      if (status >= 200 && status < 300) {
        const resp = JSON.parse(responseText) as { files?: ServerFileInfo[] };
        if (resp.files?.[0]?.url) {
          return {
            ...resp.files[0],
            url: resolveMediaRequestUrl(resp.files[0].url),
          };
        }
        throw new Error('Invalid upload response from server.');
      }

      const errMsg = (() => {
        try {
          return (JSON.parse(responseText) as { error?: string }).error;
        } catch {
          return undefined;
        }
      })();
      if (status === 401 || status === 403 || status === 400 || status === 404) {
        throw new Error(errMsg || `Upload endpoint unavailable (${status}).`);
      }
      throw new Error(errMsg || `Upload failed (${status}).`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Upload failed.');
      if (
        lastError.message.includes('cancelled') ||
        lastError.message.includes('Access denied') ||
        lastError.message.includes('Authentication') ||
        lastError.message.includes('Authorized') ||
        lastError.message.includes('(401)') ||
        lastError.message.includes('(403)') ||
        lastError.message.includes('(404)')
      ) {
        throw lastError;
      }
      if (attempt < maxAttempts) {
        await sleep(600 * attempt);
      }
    }
  }

  throw lastError || new Error('Network error while uploading media.');
}

async function fetchUploadedChunkIndices(
  uploadId: string,
  token: string | null
): Promise<Set<number>> {
  const apiBase = getMediaServerOrigin();
  try {
    const res = await fetch(`${apiBase}/api/media/upload-status/${encodeURIComponent(uploadId)}`, {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'X-Requested-With': 'ShriPremMandir',
      },
    });
    if (!res.ok) return new Set();
    const data = (await res.json()) as { uploadedChunks?: number[] };
    return new Set(Array.isArray(data.uploadedChunks) ? data.uploadedChunks : []);
  } catch {
    return new Set();
  }
}

async function uploadFileInChunks(
  file: File,
  fileHash: string,
  token: string | null,
  onProgress: (pct: number) => void,
  signal?: AbortSignal
): Promise<ServerFileInfo> {
  const apiBase = getMediaServerOrigin();
  const storageKey = `spm_resumable_${fileHash.slice(0, 24)}_${file.size}`;
  let uploadId = '';
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && /^[a-zA-Z0-9_-]{8,80}$/.test(saved)) {
      uploadId = saved;
    }
  } catch {
    // ignore storage read error
  }
  if (!uploadId) {
    uploadId = `u_${Date.now().toString(36)}_${fileHash.slice(0, 12)}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      localStorage.setItem(storageKey, uploadId);
    } catch {
      // ignore storage write error
    }
  }

  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

  // Query server for chunks already received so interrupted uploads resume seamlessly
  const alreadyUploaded = await fetchUploadedChunkIndices(uploadId, token);
  let completedBytes = 0;
  for (let i = 0; i < totalChunks; i++) {
    if (alreadyUploaded.has(i)) {
      const start = i * CHUNK_SIZE_BYTES;
      const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
      completedBytes += end - start;
    }
  }
  if (completedBytes > 0) {
    onProgress(Math.min(95, Math.round((completedBytes / file.size) * 95)));
  }

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    if (signal?.aborted) {
      throw new Error('Upload cancelled.');
    }
    if (alreadyUploaded.has(chunkIndex)) {
      continue;
    }

    const start = chunkIndex * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const chunkBlob = file.slice(start, end);

    let chunkSuccess = false;
    let lastChunkErr: Error | null = null;

    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        await waitForOnlineIfNeeded();
        const formData = new FormData();
        formData.append('uploadId', uploadId);
        formData.append('chunkIndex', String(chunkIndex));
        formData.append('totalChunks', String(totalChunks));
        formData.append('chunk', chunkBlob, `${file.name}.part`);

        const { status, responseText } = await sendXhrForm(
          `${apiBase}/api/media/upload-chunk`,
          formData,
          {
            token,
            signal,
            onProgress: (loaded, total) => {
              const currentChunkProgress = Math.min(
                chunkBlob.size,
                (loaded / Math.max(1, total)) * chunkBlob.size
              );
              const totalSoFar = completedBytes + currentChunkProgress;
              onProgress(Math.min(95, Math.round((totalSoFar / file.size) * 95)));
            },
          }
        );

        if (status >= 200 && status < 300) {
          chunkSuccess = true;
          completedBytes += chunkBlob.size;
          break;
        }

        const errMsg = (() => {
          try {
            return (JSON.parse(responseText) as { error?: string }).error;
          } catch {
            return undefined;
          }
        })();
        if (status === 401 || status === 403 || status === 400 || status === 404) {
          throw new Error(errMsg || `Upload endpoint unavailable (${status}).`);
        }
        throw new Error(errMsg || `Chunk upload failed (${status}).`);
      } catch (err) {
        lastChunkErr = err instanceof Error ? err : new Error('Chunk upload error.');
        if (
          lastChunkErr.message.includes('cancelled') ||
          lastChunkErr.message.includes('Access denied') ||
          lastChunkErr.message.includes('Authentication') ||
          lastChunkErr.message.includes('Authorized') ||
          lastChunkErr.message.includes('(404)')
        ) {
          throw lastChunkErr;
        }
        if (attempt < 5) {
          await sleep(Math.min(5000, 700 * Math.pow(1.6, attempt - 1)));
        }
      }
    }

    if (!chunkSuccess) {
      throw (
        lastChunkErr ||
        new Error('Network interrupted while uploading chunks. Click Retry to resume from last chunk.')
      );
    }

    onProgress(Math.min(95, Math.round((completedBytes / file.size) * 95)));
  }

  const completeRes = await fetch(`${apiBase}/api/media/upload-complete`, {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Requested-With': 'ShriPremMandir',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      uploadId,
      totalChunks,
      fileName: file.name,
      mimeType: file.type || normalizeVideoMimeType(file),
    }),
  });

  if (!completeRes.ok) {
    let errText = `Failed to finalize upload (${completeRes.status}).`;
    try {
      const errBody = (await completeRes.json()) as { error?: string };
      if (errBody.error) errText = errBody.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(errText);
  }

  try {
    localStorage.removeItem(storageKey);
  } catch {
    // ignore storage cleanup failure
  }

  const completed = (await completeRes.json()) as { file?: ServerFileInfo };
  if (!completed.file?.url) {
    throw new Error('Server did not return uploaded media URL.');
  }
  onProgress(100);
  return {
    ...completed.file,
    url: resolveMediaRequestUrl(completed.file.url),
  };
}

async function uploadVideoToCloudinary(
  file: File,
  onProgress: (pct: number) => void,
  signal?: AbortSignal
): Promise<{ url: string; thumbUrl: string; mimeType: string; size: number }> {
  const { cloudinaryCloudName, cloudinaryUploadPreset } = runtimeCloudConfig;
  if (!cloudinaryCloudName || !cloudinaryUploadPreset) {
    throw new Error('Cloudinary video hosting is not configured.');
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    cloudinaryCloudName
  )}/video/upload`;
  const uniqueUploadId = `spm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  const totalChunks = Math.max(1, Math.ceil(file.size / CLOUDINARY_CHUNK_BYTES));
  let finalResponse: { secure_url?: string; format?: string; bytes?: number } | null = null;

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * CLOUDINARY_CHUNK_BYTES;
    const end = Math.min(file.size, start + CLOUDINARY_CHUNK_BYTES);
    const chunkBlob = totalChunks > 1 ? file.slice(start, end) : file;

    let chunkOk = false;
    let lastErr: Error | null = null;

    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await waitForOnlineIfNeeded();
        const formData = new FormData();
        formData.append('file', chunkBlob, file.name);
        formData.append('upload_preset', cloudinaryUploadPreset);
        formData.append('folder', 'shri_prem_mandir/videos');

        const customHeaders: Record<string, string> = {};
        if (totalChunks > 1) {
          customHeaders['X-Unique-Upload-Id'] = uniqueUploadId;
          customHeaders['Content-Range'] = `bytes ${start}-${end - 1}/${file.size}`;
        }

        const { status, responseText } = await sendXhrForm(endpoint, formData, {
          withCredentials: false,
          includeAppHeaders: false,
          customHeaders,
          signal,
          onProgress: (loaded, total) => {
            const currentBytes = start + Math.min(chunkBlob.size, (loaded / Math.max(1, total)) * chunkBlob.size);
            onProgress(Math.min(98, Math.round((currentBytes / file.size) * 98)));
          },
        });

        if (status >= 200 && status < 300) {
          chunkOk = true;
          try {
            finalResponse = JSON.parse(responseText) as {
              secure_url?: string;
              format?: string;
              bytes?: number;
            };
          } catch {
            finalResponse = null;
          }
          break;
        }

        const errMsg = (() => {
          try {
            return (JSON.parse(responseText) as { error?: { message?: string } })?.error?.message;
          } catch {
            return undefined;
          }
        })();
        if (status === 400 || status === 401 || status === 403 || status === 404) {
          throw new Error(
            errMsg || `Cloudinary upload rejected (${status}). Check Cloud Name and Unsigned Preset.`
          );
        }
        throw new Error(errMsg || `Cloud upload error (${status}).`);
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Cloud video upload failed.');
        if (lastErr.message.includes('cancelled') || lastErr.message.includes('Cloudinary upload rejected')) {
          throw lastErr;
        }
        if (attempt < 4) {
          await sleep(800 * attempt);
        }
      }
    }

    if (!chunkOk) {
      throw lastErr || new Error('Network error while uploading video to Cloudinary.');
    }
  }

  const secureUrl = finalResponse?.secure_url;
  if (!secureUrl) {
    throw new Error('Cloudinary did not return a playable video URL.');
  }

  const posterUrl = secureUrl.replace(/\.[a-z0-9]+(\?.*)?$/i, '.jpg');
  onProgress(100);
  return {
    url: secureUrl,
    thumbUrl: posterUrl,
    mimeType: normalizeVideoMimeType(file),
    size: finalResponse?.bytes || file.size,
  };
}

async function uploadFileToFirebaseStorage(
  file: File,
  folderPath: string,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<{ url: string; mimeType: string; size: number }> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isAuthorizedAdminEmail(currentUser.email) || !currentUser.emailVerified) {
    throw new Error('Verified Mandir Admin Firebase login required for Firebase Storage upload.');
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-60) || 'video.mp4';
  const objectRef = storageRef(storage, `${folderPath}/${Date.now()}_${safeName}`);
  const contentType = file.type && file.type.includes('/') ? file.type : normalizeVideoMimeType(file);

  const task = uploadBytesResumable(objectRef, file, { contentType });

  return new Promise((resolve, reject) => {
    let lastProgressAt = Date.now();
    let anyBytesTransferred = false;

    const abortHandler = () => {
      task.cancel();
      reject(new Error('Upload cancelled.'));
    };
    if (signal) {
      if (signal.aborted) {
        task.cancel();
        reject(new Error('Upload cancelled.'));
        return;
      }
      signal.addEventListener('abort', abortHandler, { once: true });
    }

    // Detect uninitialized Firebase Storage bucket or stalled preflight within 5 seconds if 0 bytes move
    const stallTimer = window.setInterval(() => {
      if (!anyBytesTransferred && Date.now() - lastProgressAt > 5000) {
        window.clearInterval(stallTimer);
        signal?.removeEventListener('abort', abortHandler);
        firebaseStorageUnavailable = true;
        task.cancel();
        reject(
          new Error(
            'Firebase Storage bucket is not responding yet.'
          )
        );
      }
    }, 1500);

    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.bytesTransferred > 0) {
          anyBytesTransferred = true;
          lastProgressAt = Date.now();
        }
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.min(99, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress(pct);
        }
      },
      (error) => {
        window.clearInterval(stallTimer);
        signal?.removeEventListener('abort', abortHandler);
        const code = (error as { code?: string })?.code || '';
        if (code === 'storage/canceled') {
          reject(new Error('Upload cancelled.'));
        } else if (code === 'storage/unauthorized') {
          reject(new Error('Firebase Storage rules denied write access or Storage is not initialized.'));
        } else {
          reject(new Error(error.message || 'Firebase Storage upload failed.'));
        }
      },
      async () => {
        window.clearInterval(stallTimer);
        signal?.removeEventListener('abort', abortHandler);
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          onProgress?.(100);
          resolve({ url, mimeType: contentType, size: file.size });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to get uploaded video URL.'));
        }
      }
    );
  });
}

export async function uploadMediaWithProgress(
  file: File,
  thumbnailFile: File | null,
  onProgress: (pct: number) => void,
  folderPath = 'temple_media/videos',
  signal?: AbortSignal
): Promise<UploadedMediaResult> {
  const kind = detectMediaKind(file);
  if (!kind) {
    throw new Error(
      `Unsupported file format (${file.name}). Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, MOV, WEBM.`
    );
  }

  const fileHash = await computeFileFingerprint(file);
  const currentUser = auth.currentUser;
  const isFirebaseAdmin = Boolean(
    currentUser && isAuthorizedAdminEmail(currentUser.email) && currentUser.emailVerified
  );

  // 1. Photos: store optimized image in Firestore media_assets on Firebase Admin, or Express when using OTP Admin
  if (kind === 'image' && isFirebaseAdmin) {
    const saved = await saveMediaAssetToFirestore({
      file,
      kind: 'image',
      fileHash,
      onProgress,
    });
    return {
      url: saved.url,
      thumbUrl: saved.url,
      kind: 'image',
      mimeType: saved.mimeType,
      size: saved.size,
      fileHash,
      optimizedFromSize: saved.optimizedFromSize,
    };
  }

  const expressUp = await isExpressUploadAvailable();

  // 2. Express Resumable Upload Server (AI Studio preview / Node deployment / custom VITE_MEDIA_API_URL)
  if (expressUp) {
    const { token } = await resolveAdminBearerToken();
    const uploadFile = kind === 'image' ? await optimizeImageFile(file) : file;
    const optimizedFromSize = uploadFile.size < file.size ? file.size : undefined;

    const primary =
      uploadFile.size > CHUNK_UPLOAD_THRESHOLD_BYTES
        ? await uploadFileInChunks(uploadFile, fileHash, token, onProgress, signal)
        : await uploadSmallFileDirect(uploadFile, token, onProgress, signal);

    let thumbUrl = primary.kind === 'image' ? primary.url : '';
    if (thumbnailFile) {
      try {
        if (isFirebaseAdmin) {
          const thumbHash = await computeFileFingerprint(thumbnailFile);
          const savedThumb = await saveMediaAssetToFirestore({
            file: thumbnailFile,
            kind: 'image',
            fileHash: thumbHash,
          });
          thumbUrl = savedThumb.url;
        } else {
          const thumbUploaded = await uploadSmallFileDirect(thumbnailFile, token);
          if (thumbUploaded.url) {
            thumbUrl = thumbUploaded.url;
          }
        }
      } catch {
        // Optional thumbnail failure must not block primary upload
      }
    }

    onProgress(100);
    return {
      url: primary.url,
      thumbUrl,
      kind: primary.kind,
      mimeType: primary.mimeType || uploadFile.type || file.type || normalizeVideoMimeType(file),
      size: primary.size || uploadFile.size,
      fileHash,
      optimizedFromSize,
    };
  }

  // 3. Videos on Static Hosting (Netlify etc.): Cloudinary Free Cloud CDN -> Firebase Storage -> Small Firestore Clip
  if (kind === 'video') {
    const saveVideoPoster = async (fallbackThumb: string): Promise<string> => {
      if (!thumbnailFile) return fallbackThumb;
      if (isFirebaseAdmin) {
        try {
          const thumbHash = await computeFileFingerprint(thumbnailFile);
          const savedThumb = await saveMediaAssetToFirestore({
            file: thumbnailFile,
            kind: 'image',
            fileHash: thumbHash,
          });
          return savedThumb.url || fallbackThumb;
        } catch {
          return fallbackThumb;
        }
      }
      return fallbackThumb;
    };

    if (isCloudinaryConfigured()) {
      const cloudRes = await uploadVideoToCloudinary(file, onProgress, signal);
      const thumbUrl = await saveVideoPoster(cloudRes.thumbUrl);
      return {
        url: cloudRes.url,
        thumbUrl,
        kind: 'video',
        mimeType: cloudRes.mimeType,
        size: cloudRes.size,
        fileHash,
      };
    }

    if (file.size <= MAX_VIDEO_FIRESTORE_BYTES && isFirebaseAdmin) {
      const savedVideo = await saveMediaAssetToFirestore({
        file,
        kind: 'video',
        fileHash,
        onProgress,
      });
      const thumbUrl = await saveVideoPoster('');
      return {
        url: savedVideo.url,
        thumbUrl,
        kind: 'video',
        mimeType: savedVideo.mimeType,
        size: savedVideo.size,
        fileHash,
      };
    }

    if (isFirebaseAdmin) {
      let storageErrDetail = '';

      if (!firebaseStorageUnavailable) {
        try {
          const fbRes = await uploadFileToFirebaseStorage(file, folderPath, onProgress, signal);
          const thumbUrl = await saveVideoPoster('');
          return {
            url: fbRes.url,
            thumbUrl,
            kind: 'video',
            mimeType: fbRes.mimeType,
            size: fbRes.size,
            fileHash,
          };
        } catch (fbErr) {
          if (signal?.aborted || (fbErr instanceof Error && fbErr.message === 'Upload cancelled.')) {
            throw fbErr;
          }
          firebaseStorageUnavailable = true;
          storageErrDetail = fbErr instanceof Error ? fbErr.message : '';
        }
      }

      if (file.size <= MAX_CHUNKED_FIRESTORE_VIDEO_BYTES) {
        const savedChunked = await saveChunkedVideoAssetToFirestore({
          file,
          mimeType: normalizeVideoMimeType(file),
          fileHash,
          onProgress,
          signal,
        });
        const thumbUrl = await saveVideoPoster('');
        return {
          url: savedChunked.url,
          thumbUrl,
          kind: 'video',
          mimeType: savedChunked.mimeType,
          size: savedChunked.size,
          fileHash,
        };
      }

      throw new Error(
        `Video "${file.name}" (${formatFileSize(file.size)}) exceeds the 25 MB free built-in static hosting limit${
          storageErrDetail ? ` (${storageErrDetail})` : '.'
        } For videos 25 MB–250 MB on static hosting, paste a YouTube link or configure free Cloudinary in Admin -> Website Content -> Free Cloud Video Hosting.`
      );
    }

    throw new Error(
      'Please sign in with an authorized Mandir Admin Gmail account (verified email) or enable the upload server / free Cloudinary preset in Admin Settings.'
    );
  }

  throw new Error(
    'Please sign in with an authorized Mandir Admin Gmail account (verified email) and try again.'
  );
}

export async function deleteRemoteMediaIfOwned(url: string): Promise<void> {
  if (!url) return;

  if (url.startsWith('/spm-media/')) {
    await deleteMediaAssetIfOwned(url);
    return;
  }

  if (url.includes('/uploads/media/')) {
    const expressUp = await isExpressUploadAvailable();
    if (!expressUp) return;
    const { token } = await resolveAdminBearerToken();
    const apiBase = getMediaServerOrigin();
    const filename = url.split('?')[0].split('/').pop();
    if (filename) {
      await fetch(`${apiBase}/api/media/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'X-Requested-With': 'ShriPremMandir',
        },
      }).catch(() => {});
    }
    return;
  }

  if (url.includes('firebasestorage.googleapis.com') && auth.currentUser) {
    try {
      const objRef = storageRef(storage, url);
      await deleteObject(objRef);
    } catch {
      // ignore missing/unowned storage object
    }
  }
}

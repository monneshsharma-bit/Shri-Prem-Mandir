import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage';
import { auth, isAuthorizedAdminEmail, storage } from '../firebase';

export const MAX_MEDIA_FILE_BYTES = 150 * 1024 * 1024; // 150 MB
const CHUNK_SIZE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB per chunk (avoids proxy/Cloud Run body limit)
const CHUNK_UPLOAD_THRESHOLD_BYTES = 2 * 1024 * 1024; // Files > 2 MB automatically upload in chunks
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
]);

export const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif)$/i;
export const ALLOWED_VIDEO_EXTENSIONS = /\.(mp4|webm|mov)$/i;

let cachedExpressHealth: { ok: boolean; checkedAt: number } | null = null;
let memoryOtpTokenGetter: (() => string | null) | null = null;

export function setMediaAuthTokenProvider(getter: () => string | null) {
  memoryOtpTokenGetter = getter;
}

async function resolveAdminBearerToken(): Promise<{ token: string | null; usingOtpCookie: boolean }> {
  // 1. Check in-memory OTP Admin 2 session token first if present
  const otpToken = memoryOtpTokenGetter ? memoryOtpTokenGetter() : null;
  if (otpToken) {
    return { token: otpToken, usingOtpCookie: true };
  }

  // 2. Check Authorized Admin Firebase session (Admin 1 or Admin 2)
  const currentUser = auth.currentUser;
  if (currentUser && isAuthorizedAdminEmail(currentUser.email)) {
    const firebaseToken = await currentUser.getIdToken(true);
    if (firebaseToken) {
      return { token: firebaseToken, usingOtpCookie: false };
    }
  }

  // 3. Fallback to HttpOnly cookie check (if OTP cookie exists without in-memory token yet)
  return { token: null, usingOtpCookie: true };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function detectMediaKind(file: File): 'image' | 'video' | null {
  if (ALLOWED_IMAGE_MIME_TYPES.has(file.type)) return 'image';
  if (ALLOWED_VIDEO_MIME_TYPES.has(file.type)) return 'video';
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
      error: `Unsupported file format (${file.name}). Allowed: JPG, JPEG, PNG, WEBP${
        expectedKind === 'image' ? '' : ', GIF, MP4, WEBM, MOV'
      }.`,
    };
  }
  if (expectedKind && kind !== expectedKind) {
    return {
      valid: false,
      error:
        expectedKind === 'image'
          ? `Please choose an image file (JPG, JPEG, PNG, WEBP, GIF) instead of ${file.name}.`
          : `Please choose a video file (MP4, WEBM, MOV) instead of ${file.name}.`,
    };
  }
  if (file.size > MAX_MEDIA_FILE_BYTES) {
    return {
      valid: false,
      error: `${file.name} exceeds 150 MB limit (${formatFileSize(file.size)}).`,
    };
  }
  return { valid: true, kind };
}

export async function computeFileFingerprint(file: File): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof file.arrayBuffer === 'function') {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return `fallback-${file.name.toLowerCase()}-${file.size}-${file.lastModified}`;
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
      const timeout = window.setTimeout(() => reject(new Error('Video thumb timeout')), 3500);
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

async function isExpressUploadAvailable(): Promise<boolean> {
  if (cachedExpressHealth && Date.now() - cachedExpressHealth.checkedAt < 25000) {
    return cachedExpressHealth.ok;
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    const res = await fetch('/api/media/health', { signal: controller.signal });
    window.clearTimeout(timer);
    const ctype = res.headers.get('content-type') || '';
    const ok = res.ok && ctype.includes('application/json') && Boolean(((await res.json()) as { ok?: boolean })?.ok);
    cachedExpressHealth = { ok, checkedAt: Date.now() };
    return ok;
  } catch {
    cachedExpressHealth = { ok: false, checkedAt: Date.now() };
    return false;
  }
}

function safeStorageFilename(file: File): string {
  const clean = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `${stamp}_${clean.slice(-80) || 'media'}`;
}

async function uploadFileToFirebaseStorage(
  file: File,
  folderPath: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  const cleanFolder = folderPath.replace(/^\/+|\/+$/g, '') || 'temple_media/media';
  const fileRef = storageRef(storage, `${cleanFolder}/${safeStorageFilename(file)}`);
  const task = uploadBytesResumable(fileRef, file, {
    contentType: file.type || 'application/octet-stream',
    cacheControl: 'public, max-age=31536000',
  });

  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          onProgress(Math.min(99, Math.round((snap.bytesTransferred / snap.totalBytes) * 100)));
        }
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  return getDownloadURL(task.snapshot.ref);
}

function sendXhrForm(
  url: string,
  formData: FormData,
  token: string | null,
  onProgress?: (loaded: number, total: number) => void
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'ShriPremMandir');
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.timeout = 120000;

    if (onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          onProgress(ev.loaded, ev.total);
        }
      };
    }

    xhr.onload = () => resolve({ status: xhr.status, responseText: xhr.responseText });
    xhr.onerror = () => reject(new Error('Network connection interrupted during upload.'));
    xhr.ontimeout = () => reject(new Error('Upload request timed out. Retrying...'));
    xhr.send(formData);
  });
}

async function uploadSmallFileDirect(
  file: File,
  token: string | null,
  onProgress?: (pct: number) => void
): Promise<ServerFileInfo> {
  const maxAttempts = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const formData = new FormData();
      formData.append('files', file);

      const { status, responseText } = await sendXhrForm(
        '/api/media/upload',
        formData,
        token,
        (loaded, total) => {
          if (onProgress && total > 0) {
            onProgress(Math.min(99, Math.round((loaded / total) * 100)));
          }
        }
      );

      if (status >= 200 && status < 300) {
        const resp = JSON.parse(responseText) as { files?: ServerFileInfo[] };
        if (resp.files?.[0]?.url) {
          return resp.files[0];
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
        await sleep(500 * attempt);
      }
    }
  }

  throw lastError || new Error('Network error while uploading media.');
}

async function uploadFileInChunks(
  file: File,
  token: string | null,
  onProgress: (pct: number) => void
): Promise<ServerFileInfo> {
  const uploadId = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const chunkBlob = file.slice(start, end);

    let chunkSuccess = false;
    let lastChunkErr: Error | null = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const formData = new FormData();
        formData.append('uploadId', uploadId);
        formData.append('chunkIndex', String(chunkIndex));
        formData.append('totalChunks', String(totalChunks));
        formData.append('chunk', chunkBlob, `${file.name}.part`);

        const { status, responseText } = await sendXhrForm(
          '/api/media/upload-chunk',
          formData,
          token,
          (loaded, total) => {
            const completedBytes =
              start + Math.min(chunkBlob.size, (loaded / Math.max(1, total)) * chunkBlob.size);
            onProgress(Math.min(95, Math.round((completedBytes / file.size) * 95)));
          }
        );

        if (status >= 200 && status < 300) {
          chunkSuccess = true;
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
          lastChunkErr.message.includes('Access denied') ||
          lastChunkErr.message.includes('Authentication') ||
          lastChunkErr.message.includes('Authorized') ||
          lastChunkErr.message.includes('(404)')
        ) {
          throw lastChunkErr;
        }
        if (attempt < 3) {
          await sleep(600 * attempt);
        }
      }
    }

    if (!chunkSuccess) {
      throw lastChunkErr || new Error('Network connection failed while uploading chunks.');
    }

    onProgress(Math.min(95, Math.round((end / file.size) * 95)));
  }

  const completeRes = await fetch('/api/media/upload-complete', {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Requested-With': 'ShriPremMandir',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      uploadId,
      totalChunks,
      fileName: file.name,
      mimeType: file.type || '',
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

  const completed = (await completeRes.json()) as { file?: ServerFileInfo };
  if (!completed.file?.url) {
    throw new Error('Server did not return uploaded media URL.');
  }
  onProgress(100);
  return completed.file;
}

export async function uploadMediaWithProgress(
  file: File,
  thumbnailFile: File | null,
  onProgress: (pct: number) => void,
  folderPath = 'temple_media/media'
): Promise<UploadedMediaResult> {
  const { token } = await resolveAdminBearerToken();

  const kind = detectMediaKind(file);
  if (!kind) {
    throw new Error(`Unsupported file format (${file.name}). Allowed: JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV.`);
  }

  const fileHash = await computeFileFingerprint(file);
  const uploadFile = kind === 'image' ? await optimizeImageFile(file) : file;
  const optimizedFromSize = uploadFile.size < file.size ? file.size : undefined;

  // Tier 1: Direct Express Backend Storage (/api/media/*) — immediate, reliable across Admin 1 & OTP Admin 2, zero CORS stalls
  const expressUp = await isExpressUploadAvailable();
  if (expressUp) {
    const primary =
      uploadFile.size > CHUNK_UPLOAD_THRESHOLD_BYTES
        ? await uploadFileInChunks(uploadFile, token, onProgress)
        : await uploadSmallFileDirect(uploadFile, token, onProgress);

    let thumbUrl = primary.kind === 'image' ? primary.url : '';
    if (thumbnailFile) {
      try {
        const thumbUploaded = await uploadSmallFileDirect(thumbnailFile, token);
        if (thumbUploaded.url) {
          thumbUrl = thumbUploaded.url;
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
      mimeType: primary.mimeType || uploadFile.type || file.type,
      size: primary.size || uploadFile.size,
      fileHash,
      optimizedFromSize,
    };
  }

  // Tier 2: Firebase Cloud Storage fallback when backend Express server is unavailable
  if (auth.currentUser && isAuthorizedAdminEmail(auth.currentUser.email)) {
    const storageFolder =
      folderPath || (kind === 'video' ? 'temple_media/videos' : 'temple_media/images');
    const primaryUrl = await uploadFileToFirebaseStorage(uploadFile, storageFolder, onProgress);

    let thumbUrl = kind === 'image' ? primaryUrl : '';
    if (thumbnailFile) {
      try {
        thumbUrl = await uploadFileToFirebaseStorage(thumbnailFile, 'temple_media/thumbs');
      } catch {
        // Optional thumbnail failure must not block primary upload
      }
    }

    onProgress(100);
    return {
      url: primaryUrl,
      thumbUrl,
      kind,
      mimeType: uploadFile.type || file.type || (kind === 'image' ? 'image/jpeg' : 'video/mp4'),
      size: uploadFile.size,
      fileHash,
      optimizedFromSize,
    };
  }

  throw new Error(
    'Unable to reach temple media upload server. Please ensure you are signed in as an authorized Mandir Admin and try again.'
  );
}

export async function deleteRemoteMediaIfOwned(url: string): Promise<void> {
  if (!url) return;
  if (url.startsWith('/uploads/media/')) {
    const { token } = await resolveAdminBearerToken();
    const filename = url.split('/').pop();
    if (filename) {
      await fetch(`/api/media/${encodeURIComponent(filename)}`, {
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

  if (url.includes('firebasestorage.googleapis.com') || url.includes('.firebasestorage.app')) {
    try {
      const objRef = storageRef(storage, url);
      await deleteObject(objRef);
    } catch {
      // Ignore storage cleanup error
    }
  }
}

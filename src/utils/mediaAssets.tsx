import React, { forwardRef, useEffect, useState } from 'react';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db, isAuthorizedAdminEmail } from '../firebase';
import {
  clampString,
  generateRecordId,
  resolveMediaUrlWithOrigin,
} from './templeUtils';

export const FIRESTORE_MEDIA_PREFIX = '/spm-media/';
const MAX_IMAGE_DATA_URL_LENGTH = 580_000;
export const MAX_VIDEO_FIRESTORE_BYTES = 520 * 1024; // ~520 KB fits safely inside a 1 MiB Firestore document
export const MAX_CHUNKED_FIRESTORE_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB across up to 50 Firestore chunk docs
const FIRESTORE_CHUNK_BYTES = 520 * 1024; // ~710k base64 chars per chunk (< 850k rule & 1 MiB doc limit)

const IDB_NAME = 'spm_media_cache_v1';
const IDB_STORE = 'assets';

const memoryAssetCache = new Map<string, string>();
const inFlightResolutions = new Map<string, Promise<string>>();

export function isFirestoreMediaUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.startsWith(FIRESTORE_MEDIA_PREFIX);
}

export function extractMediaAssetId(url?: string | null): string | null {
  if (!isFirestoreMediaUrl(url)) return null;
  const rawId = url!.slice(FIRESTORE_MEDIA_PREFIX.length).split(/[?#]/)[0].trim();
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(rawId)) return null;
  return rawId;
}

export function getCachedMediaUrlSync(url?: string | null): string {
  if (!url) return '';
  const assetId = extractMediaAssetId(url);
  if (!assetId) return url;
  return memoryAssetCache.get(assetId) || '';
}

function openMediaIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbAsset(assetId: string): Promise<string | Blob | null> {
  const database = await openMediaIdb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(assetId);
      req.onsuccess = () => {
        if (typeof req.result === 'string' || req.result instanceof Blob) {
          resolve(req.result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbAsset(assetId: string, value: string | Blob): Promise<void> {
  const database = await openMediaIdb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function removeIdbAsset(assetId: string): Promise<void> {
  const database = await openMediaIdb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function cacheResolvedMediaAsset(assetId: string, value: string | Blob): string {
  if (!assetId || !value) return '';
  if (typeof value === 'string') {
    memoryAssetCache.set(assetId, value);
    void writeIdbAsset(assetId, value);
    return value;
  }
  const existing = memoryAssetCache.get(assetId);
  if (existing && existing.startsWith('blob:')) {
    return existing;
  }
  const objectUrl = URL.createObjectURL(value);
  memoryAssetCache.set(assetId, objectUrl);
  void writeIdbAsset(assetId, value);
  return objectUrl;
}

export async function resolveMediaAssetUrl(url?: string | null): Promise<string> {
  if (!url) return '';
  if (!isFirestoreMediaUrl(url)) return url;

  const assetId = extractMediaAssetId(url);
  if (!assetId) return '';

  const mem = memoryAssetCache.get(assetId);
  if (mem) return mem;

  const existingPromise = inFlightResolutions.get(assetId);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      const idbHit = await readIdbAsset(assetId);
      if (idbHit instanceof Blob) {
        const objectUrl = URL.createObjectURL(idbHit);
        memoryAssetCache.set(assetId, objectUrl);
        return objectUrl;
      }
      if (typeof idbHit === 'string' && idbHit.startsWith('data:')) {
        memoryAssetCache.set(assetId, idbHit);
        return idbHit;
      }

      const snap = await getDoc(doc(db, 'media_assets', assetId));
      if (!snap.exists()) return '';

      const data = snap.data() as {
        kind?: string;
        chunkCount?: number;
        mimeType?: string;
        dataUrl?: string;
      };

      if (data?.kind === 'chunked' && typeof data.chunkCount === 'number' && data.chunkCount > 0) {
        const total = data.chunkCount;
        const buffers: BlobPart[] = new Array<BlobPart>(total);
        const batchSize = 4;

        for (let start = 0; start < total; start += batchSize) {
          const end = Math.min(total, start + batchSize);
          const indices: number[] = [];
          for (let idx = start; idx < end; idx++) indices.push(idx);

          const chunkSnaps = await Promise.all(
            indices.map((idx) => getDoc(doc(db, 'media_assets', assetId, 'chunks', `c${idx}`)))
          );

          for (let k = 0; k < indices.length; k++) {
            const cSnap = chunkSnaps[k];
            if (!cSnap.exists()) return '';
            const cData = cSnap.data() as { dataBase64?: string };
            if (typeof cData?.dataBase64 !== 'string' || !cData.dataBase64) return '';
            buffers[indices[k]] = base64ToUint8Array(cData.dataBase64) as unknown as BlobPart;
          }
        }

        const blob = new Blob(buffers, { type: data.mimeType || 'video/mp4' });
        return cacheResolvedMediaAsset(assetId, blob);
      }

      const dataUrl = typeof data?.dataUrl === 'string' ? data.dataUrl : '';
      if (!dataUrl.startsWith('data:')) return '';

      return cacheResolvedMediaAsset(assetId, dataUrl);
    } catch {
      return '';
    } finally {
      inFlightResolutions.delete(assetId);
    }
  })();

  inFlightResolutions.set(assetId, task);
  return task;
}

export function useResolvedMediaUrl(url?: string | null): {
  resolvedUrl: string;
  resolving: boolean;
} {
  const needsAsyncResolve = isFirestoreMediaUrl(url);
  const [resolvedUrl, setResolvedUrl] = useState<string>(() =>
    needsAsyncResolve ? getCachedMediaUrlSync(url) : resolveMediaUrlWithOrigin(url)
  );
  const [resolving, setResolving] = useState<boolean>(
    () => needsAsyncResolve && !getCachedMediaUrlSync(url)
  );

  useEffect(() => {
    if (!url) {
      setResolvedUrl('');
      setResolving(false);
      return;
    }

    if (!isFirestoreMediaUrl(url)) {
      setResolvedUrl(resolveMediaUrlWithOrigin(url));
      setResolving(false);
      return;
    }

    const syncHit = getCachedMediaUrlSync(url);
    if (syncHit) {
      setResolvedUrl(syncHit);
      setResolving(false);
      return;
    }

    let cancelled = false;
    setResolvedUrl('');
    setResolving(true);

    resolveMediaAssetUrl(url).then((result) => {
      if (cancelled) return;
      setResolvedUrl(result);
      setResolving(false);
    });

    return () => {
      cancelled = true;
    };
  }, [url]);

  return { resolvedUrl, resolving };
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode file data.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read media file.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageToFirestoreDataUrl(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
  byteSize: number;
}> {
  const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
  if (isGif && file.size <= 380 * 1024) {
    const rawDataUrl = await readBlobAsDataUrl(file);
    if (rawDataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH && rawDataUrl.startsWith('data:image/')) {
      return {
        dataUrl: rawDataUrl,
        mimeType: 'image/gif',
        byteSize: file.size,
      };
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to read image file (${file.name}).`));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || 1200;
    const natH = img.naturalHeight || 900;
    const maxNat = Math.max(natW, natH);

    // If original JPG/PNG/WEBP is already small enough and has valid image data URI prefix, keep original directly
    if (!isGif && maxNat <= 1920 && file.size <= 360 * 1024) {
      const rawDataUrl = await readBlobAsDataUrl(file);
      if (rawDataUrl.length <= MAX_IMAGE_DATA_URL_LENGTH && rawDataUrl.startsWith('data:image/')) {
        const safeMime =
          file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
        return {
          dataUrl: rawDataUrl,
          mimeType: safeMime,
          byteSize: file.size,
        };
      }
    }

    const dimensionSteps = [1600, 1280, 1024, 800, 640, 480];
    const qualitySteps = [0.86, 0.76, 0.66, 0.56, 0.46];

    for (const maxDim of dimensionSteps) {
      const scale = maxNat > maxDim ? maxDim / maxNat : 1;
      const width = Math.max(1, Math.round(natW * scale));
      const height = Math.max(1, Math.round(natH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);

      for (const quality of qualitySteps) {
        let candidate = canvas.toDataURL('image/webp', quality);
        let mime = 'image/webp';
        if (!candidate.startsWith('data:image/webp')) {
          candidate = canvas.toDataURL('image/jpeg', quality);
          mime = 'image/jpeg';
        }
        if (candidate.length <= MAX_IMAGE_DATA_URL_LENGTH) {
          const approxBytes = Math.max(1, Math.round((candidate.length * 3) / 4));
          return {
            dataUrl: candidate,
            mimeType: mime,
            byteSize: approxBytes,
          };
        }

        // Also test JPEG if WebP exceeded threshold
        if (mime === 'image/webp') {
          const jpegCandidate = canvas.toDataURL('image/jpeg', quality);
          if (jpegCandidate.length <= MAX_IMAGE_DATA_URL_LENGTH) {
            const approxBytes = Math.max(1, Math.round((jpegCandidate.length * 3) / 4));
            return {
              dataUrl: jpegCandidate,
              mimeType: 'image/jpeg',
              byteSize: approxBytes,
            };
          }
        }
      }
    }

    throw new Error(
      `Photo "${file.name}" is too large even after compression. Please select a smaller image.`
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function saveMediaAssetToFirestore(params: {
  file: File;
  kind: 'image' | 'video';
  fileHash: string;
  onProgress?: (pct: number) => void;
}): Promise<{
  assetId: string;
  url: string;
  mimeType: string;
  size: number;
  optimizedFromSize?: number;
}> {
  const { file, kind, fileHash, onProgress } = params;
  const currentUser = auth.currentUser;
  if (!currentUser || !isAuthorizedAdminEmail(currentUser.email)) {
    throw new Error(
      'Please sign in with an authorized Mandir Admin Gmail account to upload photos.'
    );
  }
  if (!currentUser.emailVerified) {
    throw new Error(
      'Please verify your Mandir Admin email address before uploading photos.'
    );
  }

  onProgress?.(20);

  let dataUrl = '';
  let mimeType = file.type || (kind === 'image' ? 'image/webp' : 'video/mp4');
  let byteSize = file.size;

  if (kind === 'image') {
    const compressed = await compressImageToFirestoreDataUrl(file);
    dataUrl = compressed.dataUrl;
    mimeType = compressed.mimeType;
    byteSize = compressed.byteSize;
  } else {
    if (file.size > MAX_VIDEO_FIRESTORE_BYTES) {
      throw new Error(
        'Free website hosting supports direct photo uploads and small video clips (under 500 KB). For longer videos, please paste a free YouTube video link in the Video / Aarti manager.'
      );
    }
    dataUrl = await readBlobAsDataUrl(file);
    if (dataUrl.length > 740_000 || !dataUrl.startsWith('data:video/')) {
      throw new Error(
        'This video is too large for free database storage. Please paste a free YouTube link instead.'
      );
    }
  }

  onProgress?.(65);

  const assetId = generateRecordId(kind === 'video' ? 'MV' : 'MA');
  const rawMime = clampString(mimeType, 80);
  const cleanMime =
    rawMime.startsWith('image/') || rawMime.startsWith('video/')
      ? rawMime
      : kind === 'video'
      ? 'video/mp4'
      : 'image/webp';
  const cleanHash = clampString(fileHash || '', 80);

  await setDoc(doc(db, 'media_assets', assetId), {
    id: assetId,
    dataUrl,
    mimeType: cleanMime,
    size: Math.max(1, Math.min(1_000_000, byteSize)),
    ...(cleanHash ? { fileHash: cleanHash } : {}),
    uploadedBy: currentUser.uid,
    createdAt: serverTimestamp(),
  });

  cacheResolvedMediaAsset(assetId, dataUrl);
  onProgress?.(100);

  return {
    assetId,
    url: `${FIRESTORE_MEDIA_PREFIX}${assetId}`,
    mimeType: cleanMime,
    size: byteSize,
    optimizedFromSize: byteSize < file.size ? file.size : undefined,
  };
}

export async function saveChunkedVideoAssetToFirestore(params: {
  file: File;
  mimeType: string;
  fileHash: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}): Promise<{
  assetId: string;
  url: string;
  mimeType: string;
  size: number;
}> {
  const { file, mimeType, fileHash, onProgress, signal } = params;
  const currentUser = auth.currentUser;
  if (!currentUser || !isAuthorizedAdminEmail(currentUser.email)) {
    throw new Error(
      'Please sign in with an authorized Mandir Admin Gmail account to upload videos.'
    );
  }
  if (!currentUser.emailVerified) {
    throw new Error(
      'Please verify your Mandir Admin email address before uploading videos.'
    );
  }
  if (file.size <= 0 || file.size > MAX_CHUNKED_FIRESTORE_VIDEO_BYTES) {
    throw new Error(
      `Video exceeds the 25 MB free built-in static hosting limit.`
    );
  }
  if (signal?.aborted) {
    throw new Error('Upload cancelled.');
  }

  const rawMime = clampString(mimeType || 'video/mp4', 80);
  const cleanMime = rawMime.startsWith('video/') ? rawMime : 'video/mp4';
  const cleanHash = clampString(fileHash || '', 80);
  const assetId = generateRecordId('MV');
  const chunkCount = Math.max(1, Math.ceil(file.size / FIRESTORE_CHUNK_BYTES));

  onProgress?.(2);

  await setDoc(doc(db, 'media_assets', assetId), {
    id: assetId,
    kind: 'chunked',
    chunkCount,
    dataUrl: '',
    mimeType: cleanMime,
    size: file.size,
    ...(cleanHash ? { fileHash: cleanHash } : {}),
    uploadedBy: currentUser.uid,
    createdAt: serverTimestamp(),
  });

  try {
    for (let index = 0; index < chunkCount; index++) {
      if (signal?.aborted) {
        throw new Error('Upload cancelled.');
      }

      const start = index * FIRESTORE_CHUNK_BYTES;
      const end = Math.min(file.size, start + FIRESTORE_CHUNK_BYTES);
      const slice = file.slice(start, end);
      const buffer = await slice.arrayBuffer();
      const dataBase64 = arrayBufferToBase64(buffer);

      let uploadedChunk = false;
      let lastChunkErr: unknown = null;

      for (let attempt = 1; attempt <= 3; attempt++) {
        if (signal?.aborted) {
          throw new Error('Upload cancelled.');
        }
        try {
          await setDoc(doc(db, 'media_assets', assetId, 'chunks', `c${index}`), {
            id: `c${index}`,
            assetId,
            index,
            dataBase64,
            size: end - start,
            uploadedBy: currentUser.uid,
            createdAt: serverTimestamp(),
          });
          uploadedChunk = true;
          break;
        } catch (err) {
          lastChunkErr = err;
          const code = (err as { code?: string })?.code || '';
          if (code === 'permission-denied' || code === 'invalid-argument') {
            throw err;
          }
          if (attempt < 3) {
            await new Promise((r) => window.setTimeout(r, 600 * attempt));
          }
        }
      }

      if (!uploadedChunk) {
        throw lastChunkErr instanceof Error
          ? lastChunkErr
          : new Error('Network interrupted while saving video chunks.');
      }

      onProgress?.(Math.min(98, Math.round(((index + 1) / chunkCount) * 95) + 3));
    }

    cacheResolvedMediaAsset(assetId, file);
    onProgress?.(100);

    return {
      assetId,
      url: `${FIRESTORE_MEDIA_PREFIX}${assetId}`,
      mimeType: cleanMime,
      size: file.size,
    };
  } catch (err) {
    await deleteMediaAssetIfOwned(`${FIRESTORE_MEDIA_PREFIX}${assetId}`).catch(() => {});
    throw err;
  }
}

export async function deleteMediaAssetIfOwned(url?: string | null): Promise<void> {
  const assetId = extractMediaAssetId(url);
  if (!assetId) return;
  const cached = memoryAssetCache.get(assetId);
  if (cached && cached.startsWith('blob:')) {
    URL.revokeObjectURL(cached);
  }
  memoryAssetCache.delete(assetId);
  await removeIdbAsset(assetId);

  const currentUser = auth.currentUser;
  if (!currentUser || !isAuthorizedAdminEmail(currentUser.email) || !currentUser.emailVerified) {
    return;
  }

  try {
    const assetRef = doc(db, 'media_assets', assetId);
    const snap = await getDoc(assetRef).catch(() => null);
    if (snap && snap.exists()) {
      const data = snap.data() as { kind?: string; chunkCount?: number };
      if (data?.kind === 'chunked' && typeof data.chunkCount === 'number' && data.chunkCount > 0) {
        const batchSize = 8;
        for (let start = 0; start < data.chunkCount; start += batchSize) {
          const end = Math.min(data.chunkCount, start + batchSize);
          const dels: Promise<void>[] = [];
          for (let idx = start; idx < end; idx++) {
            dels.push(
              deleteDoc(doc(db, 'media_assets', assetId, 'chunks', `c${idx}`)).catch(() => {})
            );
          }
          await Promise.all(dels);
        }
      }
      await deleteDoc(assetRef);
    }
  } catch {
    // Ignore cleanup permission/missing errors
  }
}

export interface ResolvedImgProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string;
  fallbackSrc?: string;
}

export function ResolvedImg({
  src,
  fallbackSrc,
  onError,
  alt = '',
  className = '',
  ...rest
}: ResolvedImgProps) {
  const { resolvedUrl, resolving } = useResolvedMediaUrl(src);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
  }, [src, resolvedUrl]);

  const effectiveSrc = errored && fallbackSrc ? fallbackSrc : resolvedUrl;

  if (resolving && !effectiveSrc) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`${className} bg-[#2B070D]/80 animate-pulse`}
      />
    );
  }

  if (!effectiveSrc) {
    if (fallbackSrc) {
      return (
        <img
          src={fallbackSrc}
          alt={alt}
          className={className}
          onError={onError}
          {...rest}
        />
      );
    }
    return <div role="img" aria-label={alt} className={`${className} bg-[#2B070D]`} />;
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      className={className}
      onError={(e) => {
        setErrored(true);
        onError?.(e);
      }}
      {...rest}
    />
  );
}

export interface ResolvedVideoProps
  extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'src' | 'poster'> {
  src?: string;
  poster?: string;
}

export const ResolvedVideo = forwardRef<HTMLVideoElement, ResolvedVideoProps>(
  function ResolvedVideo({ src, poster, onError, className = '', preload, playsInline, ...rest }, ref) {
    const { resolvedUrl: resolvedSrc } = useResolvedMediaUrl(src);
    const { resolvedUrl: resolvedPoster } = useResolvedMediaUrl(poster);
    const [playbackError, setPlaybackError] = useState(false);
    const [retryNonce, setRetryNonce] = useState(0);

    useEffect(() => {
      setPlaybackError(false);
    }, [src, resolvedSrc]);

    const effectiveSrc =
      resolvedSrc && retryNonce > 0
        ? `${resolvedSrc}${resolvedSrc.includes('?') ? '&' : '?'}r=${retryNonce}`
        : resolvedSrc;

    return (
      <div className="relative w-full h-full">
        <video
          ref={ref}
          src={effectiveSrc || undefined}
          poster={resolvedPoster || undefined}
          preload={preload ?? 'metadata'}
          playsInline={playsInline ?? true}
          className={className}
          onLoadedData={() => setPlaybackError(false)}
          onError={(e) => {
            setPlaybackError(true);
            onError?.(e);
          }}
          {...rest}
        />
        {playbackError && (
          <div className="absolute inset-0 bg-[#1A0408]/85 flex flex-col items-center justify-center p-4 text-center text-[#FBF7EE] gap-2">
            <p className="text-xs text-[#F6DF9B] max-w-xs">
              Video stream could not load cleanly right now. Check connection or retry playback.
            </p>
            <button
              type="button"
              onClick={() => {
                setPlaybackError(false);
                setRetryNonce((n) => n + 1);
              }}
              className="px-3.5 py-1.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
            >
              Retry Playback
            </button>
          </div>
        )}
      </div>
    );
  }
);

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, isAuthorizedAdminEmail } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from './AdminImageControl';
import { DeityArtwork } from './DeityArtwork';
import { EVENING_AARTI_IMAGE } from '../data/templeDefaults';
import {
  GalleryPhoto,
  GalleryVideo,
  MediaStatus,
  SlideDurationSeconds,
} from '../types';
import {
  buildWebsiteSettingsFirestorePayload,
  clampString,
  detectDeviceSource,
  generateRecordId,
} from '../utils/templeUtils';
import {
  computeFileFingerprint,
  deleteRemoteMediaIfOwned,
  formatFileSize,
  generateImageThumbnail,
  generateVideoThumbnail,
  isCloudinaryConfigured,
  isExpressUploadAvailable,
  uploadMediaWithProgress,
  validateMediaFile,
} from '../utils/mediaUpload';
import { ResolvedImg } from '../utils/mediaAssets';
import { t } from '../data/translations';

const MAX_BATCH_FILES = 500;
const UPLOAD_CONCURRENCY = 3;
const SLIDE_DURATIONS: SlideDurationSeconds[] = [3, 5, 6, 10, 15];
const MANAGE_PAGE_SIZE = 30;

type QueueItemState = 'pending' | 'uploading' | 'succeeded' | 'failed';

interface BatchQueueItem {
  localId: string;
  file: File;
  previewUrl: string;
  fileHash: string;
  kind: 'image' | 'video';
  fileName: string;
  fileSize: number;
  fileTypeLabel: string;
  title: string;
  album: string;
  caption: string;
  status: MediaStatus;
  isSliderFeatured: boolean;
  loopPlayback: boolean;
  progress: number;
  uploadState: QueueItemState;
  error?: string;
}

type UnifiedMediaEntry =
  | {
      key: string;
      kind: 'photo';
      id: string;
      title: string;
      album: string;
      caption: string;
      status: MediaStatus;
      sortOrder: number;
      thumbUrl: string;
      fullUrl: string;
      raw: GalleryPhoto;
    }
  | {
      key: string;
      kind: 'video';
      id: string;
      title: string;
      album: string;
      caption: string;
      status: MediaStatus;
      sortOrder: number;
      thumbUrl: string;
      fullUrl: string;
      raw: GalleryVideo;
    };

interface AdminBatchMediaManagerProps {
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}

export function AdminBatchMediaManager({ onNotify, onError }: AdminBatchMediaManagerProps) {
  const {
    language,
    isAdmin,
    activeAdminProfile,
    galleryPhotos,
    galleryVideos,
    websiteSettings,
    saveTempleMutation,
    refreshPublicData,
  } = useTemple();

  const isFirebaseAdmin = Boolean(
    auth.currentUser &&
      auth.currentUser.emailVerified &&
      isAuthorizedAdminEmail(auth.currentUser.email)
  );

  const photoBrowseRef = useRef<HTMLInputElement>(null);
  const videoBrowseRef = useRef<HTMLInputElement>(null);
  const allMediaBrowseRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const [defaultAlbum, setDefaultAlbum] = useState('Deities Darshan');
  const [defaultStatus, setDefaultStatus] = useState<MediaStatus>('approved');
  const [batchDropActive, setBatchDropActive] = useState(false);

  // Unified Library Filter, Selection, Caption Editing, and Reordering
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'photo' | 'video'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [manageLimit, setManageLimit] = useState(MANAGE_PAGE_SIZE);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const [orderedList, setOrderedList] = useState<UnifiedMediaEntry[]>([]);
  const [orderDirty, setOrderDirty] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);

  const [editingCaptionKey, setEditingCaptionKey] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [savingDuration, setSavingDuration] = useState(false);

  const replaceVideoInputRef = useRef<HTMLInputElement>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const replaceAbortRef = useRef<AbortController | null>(null);
  const [replacingVideoId, setReplacingVideoId] = useState<string | null>(null);
  const [replaceTargetVideo, setReplaceTargetVideo] = useState<GalleryVideo | null>(null);
  const [replaceVideoPct, setReplaceVideoPct] = useState(0);
  const [hostingLabel, setHostingLabel] = useState('Resumable Video Upload (up to 250 MB)');
  const [expressAvailable, setExpressAvailable] = useState(true);

  // Sync unified sorted library list whenever Firestore data refreshes
  const baseUnifiedList = useMemo<UnifiedMediaEntry[]>(() => {
    const entries: UnifiedMediaEntry[] = [];
    galleryPhotos.forEach((p, idx) => {
      entries.push({
        key: `photo:${p.id}`,
        kind: 'photo',
        id: p.id,
        title: p.title,
        album: p.album,
        caption: p.caption || '',
        status: p.status,
        sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : (idx + 1) * 10,
        thumbUrl: p.thumbnailUrl || p.imageUrl,
        fullUrl: p.imageUrl,
        raw: p,
      });
    });

    galleryVideos.forEach((v, idx) => {
      entries.push({
        key: `video:${v.id}`,
        kind: 'video',
        id: v.id,
        title: v.title,
        album: v.album,
        caption: v.description || '',
        status: v.status,
        sortOrder:
          typeof v.sortOrder === 'number'
            ? v.sortOrder
            : (galleryPhotos.length + idx + 1) * 10,
        thumbUrl: v.thumbnailUrl || EVENING_AARTI_IMAGE,
        fullUrl: v.videoUrl || '',
        raw: v,
      });
    });

    return entries.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [galleryPhotos, galleryVideos]);

  useEffect(() => {
    setOrderedList(baseUnifiedList);
    setOrderDirty(false);
  }, [baseUnifiedList]);

  // Clean up object URLs on unmount
  const queueRef = useRef(queue);
  queueRef.current = queue;
  useEffect(() => {
    return () => {
      queueRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      batchAbortRef.current?.abort();
      replaceAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    isExpressUploadAvailable().then((expressOk) => {
      setExpressAvailable(expressOk);
      if (expressOk) {
        setHostingLabel('Resumable Media Server (up to 250 MB)');
      } else if (isCloudinaryConfigured()) {
        setHostingLabel('Cloudinary Free Video CDN (up to 250 MB)');
      } else {
        setHostingLabel('Free Built-in Video Hosting (up to 25 MB) / YouTube Link');
      }
    });
  }, []);

  const existingPhotoHashes = useMemo(() => {
    const set = new Set<string>();
    galleryPhotos.forEach((p) => {
      if (!p.fileHash) return;
      if (!expressAvailable && p.imageUrl && p.imageUrl.startsWith('/uploads/media/')) return;
      set.add(p.fileHash);
    });
    return set;
  }, [expressAvailable, galleryPhotos]);

  const handleFilesSelected = async (
    filesList: FileList | null,
    expectedKind?: 'image' | 'video'
  ) => {
    if (!filesList || filesList.length === 0) return;
    onError('');

    const remainingSlots = MAX_BATCH_FILES - queueRef.current.length;
    if (remainingSlots <= 0) {
      onError(
        t(
          language,
          `Upload queue reached maximum batch size of ${MAX_BATCH_FILES} files. Upload or clear items first.`,
          `एक बैच में अधिकतम ${MAX_BATCH_FILES} फ़ाइलें चुनी जा सकती हैं।`
        )
      );
      return;
    }

    const picked = Array.from(filesList).slice(0, remainingSlots);
    const rejectedReasons: string[] = [];
    if (filesList.length > remainingSlots) {
      rejectedReasons.push(
        t(
          language,
          `Added first ${remainingSlots} files (maximum ${MAX_BATCH_FILES} per batch).`,
          `अधिकतम सीमा (${MAX_BATCH_FILES}) के कारण प्रथम ${remainingSlots} फ़ाइलें जोड़ी गईं।`
        )
      );
    }

    const currentHashes = new Set(queueRef.current.map((q) => q.fileHash));
    const currentNames = new Set(
      queueRef.current.map((q) => `${q.fileName.toLowerCase()}:${q.fileSize}`)
    );

    const newItems: BatchQueueItem[] = [];

    for (const file of picked) {
      const check = validateMediaFile(file, expectedKind);
      if (!check.valid || !check.kind) {
        rejectedReasons.push(check.error || file.name);
        continue;
      }

      const nameKey = `${file.name.toLowerCase()}:${file.size}`;
      const hash = await computeFileFingerprint(file);

      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        rejectedReasons.push(`Duplicate skipped: ${file.name}`);
        continue;
      }
      if (check.kind === 'image' && existingPhotoHashes.has(hash)) {
        rejectedReasons.push(`Already in Temple Gallery: ${file.name}`);
        continue;
      }

      currentHashes.add(hash);
      currentNames.add(nameKey);

      const ext = file.name.split('.').pop()?.toUpperCase() || check.kind.toUpperCase();
      const baseTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80);

      newItems.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        fileHash: hash,
        kind: check.kind,
        fileName: file.name,
        fileSize: file.size,
        fileTypeLabel: ext,
        title: baseTitle.length >= 2 ? baseTitle : check.kind === 'video' ? 'Temple Video' : 'Temple Photo',
        album: defaultAlbum || (check.kind === 'video' ? 'Daily Aarti' : 'Deities Darshan'),
        caption: '',
        status: defaultStatus,
        isSliderFeatured: false,
        loopPlayback: true,
        progress: 0,
        uploadState: 'pending',
      });
    }

    if (rejectedReasons.length > 0) {
      onError(rejectedReasons.slice(0, 3).join(' '));
    }

    if (newItems.length > 0) {
      setQueue((prev) => [...prev, ...newItems]);
    }

    if (photoBrowseRef.current) photoBrowseRef.current.value = '';
    if (videoBrowseRef.current) videoBrowseRef.current.value = '';
    if (allMediaBrowseRef.current) allMediaBrowseRef.current.value = '';
  };

  const runBatchUpload = async (onlyFailed: boolean) => {
    if (!isAdmin || !activeAdminProfile) {
      onError('Administrator authentication required.');
      return;
    }

    const targets = queue.filter((q) =>
      onlyFailed ? q.uploadState === 'failed' : q.uploadState === 'pending' || q.uploadState === 'failed'
    );
    if (targets.length === 0) return;

    setBatchRunning(true);
    const controller = new AbortController();
    batchAbortRef.current = controller;
    const uid = activeAdminProfile.uid;
    const device = detectDeviceSource();

    const maxExistingOrder = orderedList.reduce(
      (max, item) => Math.max(max, item.sortOrder),
      0
    );

    const targetIndexMap = new Map<string, number>();
    targets.forEach((tItem, idx) => {
      targetIndexMap.set(tItem.localId, maxExistingOrder + (idx + 1) * 10);
    });

    let cursor = 0;
    let successCount = 0;
    let failCount = 0;
    const hasVideoTargets = targets.some((tItem) => tItem.kind === 'video');
    const workerCount = hasVideoTargets ? 2 : UPLOAD_CONCURRENCY;

    const processOne = async (item: BatchQueueItem) => {
      if (controller.signal.aborted) return;
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? { ...q, uploadState: 'uploading', progress: 2, error: undefined }
            : q
        )
      );

      try {
        const thumbFile =
          item.kind === 'image'
            ? await generateImageThumbnail(item.file, 480)
            : await generateVideoThumbnail(item.file, 480);

        const uploaded = await uploadMediaWithProgress(
          item.file,
          thumbFile,
          (pct) => {
            setQueue((prev) =>
              prev.map((q) => (q.localId === item.localId ? { ...q, progress: pct } : q))
            );
          },
          item.kind === 'video' ? 'temple_media/videos' : 'temple_media/photos',
          controller.signal
        );

        const assignedOrder = targetIndexMap.get(item.localId) || 1000;
        const recordId = generateRecordId(uploaded.kind === 'video' ? 'VID' : 'PHO');

        const safeAlbumRaw = (item.album || (uploaded.kind === 'video' ? 'Daily Aarti' : 'Deities Darshan')).trim();
        const safeAlbum = clampString(
          safeAlbumRaw.length >= 2 ? safeAlbumRaw : 'Deities Darshan',
          80
        );

        const canWriteFirestore = Boolean(
          isFirebaseAdmin ||
            (auth.currentUser &&
              auth.currentUser.emailVerified &&
              isAuthorizedAdminEmail(auth.currentUser.email))
        );
        const trimmedTitle = item.title.trim();

        if (uploaded.kind === 'image') {
          const photoDoc: GalleryPhoto = {
            id: recordId,
            title: clampString(trimmedTitle.length >= 2 ? trimmedTitle : 'Temple Photograph', 120),
            album: safeAlbum,
            caption: clampString(item.caption, 400),
            imageUrl: clampString(uploaded.url, 600),
            thumbnailUrl: clampString(uploaded.thumbUrl || uploaded.url, 600),
            fileHash: clampString(uploaded.fileHash || item.fileHash, 80),
            sortOrder: Math.min(100000, Math.max(0, assignedOrder)),
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || item.file.type || 'image/webp', 80),
            sourceDevice: clampString(device, 40),
            status: item.status,
            isSliderFeatured: item.isSliderFeatured,
            uploadedBy: uid,
          };
          const savedViaExpress = await saveTempleMutation(
            'upsertGalleryPhoto',
            recordId,
            photoDoc as unknown as Record<string, unknown>,
            true
          );
          if (canWriteFirestore) {
            await setDoc(doc(db, 'gallery', recordId), {
              ...photoDoc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch((fsErr) => {
              if (!savedViaExpress) throw fsErr;
            });
          } else if (!savedViaExpress) {
            throw new Error(
              'Please sign in with an authorized Mandir Gmail account to save photos.'
            );
          }
        } else {
          const videoDoc: GalleryVideo = {
            id: recordId,
            title: clampString(trimmedTitle.length >= 2 ? trimmedTitle : 'Temple Video', 120),
            album: safeAlbum,
            description: clampString(item.caption, 500),
            videoUrl: clampString(uploaded.url, 600),
            youtubeUrl: '',
            thumbnailUrl: clampString(
              uploaded.thumbUrl || websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE,
              600
            ),
            sortOrder: Math.min(100000, Math.max(0, assignedOrder)),
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || item.file.type || 'video/mp4', 80),
            loopPlayback: item.loopPlayback,
            status: item.status,
            uploadedBy: uid,
          };
          const savedViaExpress = await saveTempleMutation(
            'upsertGalleryVideo',
            recordId,
            videoDoc as unknown as Record<string, unknown>,
            true
          );
          if (canWriteFirestore) {
            await setDoc(doc(db, 'videos', recordId), {
              ...videoDoc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch((fsErr) => {
              if (!savedViaExpress) throw fsErr;
            });
          } else if (!savedViaExpress) {
            throw new Error(
              'Please sign in with an authorized Mandir Gmail account to save videos.'
            );
          }
        }

        successCount += 1;
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, uploadState: 'succeeded', progress: 100, error: undefined }
              : q
          )
        );
      } catch (err) {
        failCount += 1;
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, uploadState: 'failed', error: msg }
              : q
          )
        );
      }
    };

    const worker = async () => {
      while (cursor < targets.length) {
        const nextIdx = cursor;
        cursor += 1;
        const nextItem = targets[nextIdx];
        if (nextItem) {
          await processOne(nextItem);
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(workerCount, targets.length) },
      () => worker()
    );
    await Promise.all(workers);

    await refreshPublicData();
    batchAbortRef.current = null;
    setBatchRunning(false);

    if (failCount === 0) {
      onNotify(
        t(
          language,
          `Successfully uploaded and published ${successCount} media file(s).`,
          `${successCount} मीडिया फ़ाइलें सफलतापूर्वक अपलोड हो गईं।`
        )
      );
    } else {
      onError(
        t(
          language,
          `${successCount} uploaded, ${failCount} failed. Click "Retry Failed Uploads" to resume.`,
          `${successCount} अपलोड हुए, ${failCount} असफल। पुनः प्रयास बटन दबाएँ।`
        )
      );
    }
  };

  const handleBulkDelete = async () => {
    if (!isAdmin || selectedKeys.size === 0) return;
    setBulkDeleting(true);
    try {
      const selectedEntries = orderedList.filter((e) => selectedKeys.has(e.key));
      let anyExpressSaved = false;
      for (const entry of selectedEntries) {
        const ok = await saveTempleMutation(
          entry.kind === 'photo' ? 'deleteGalleryPhoto' : 'deleteGalleryVideo',
          entry.id,
          {},
          true
        );
        if (ok) anyExpressSaved = true;
      }

      if (isFirebaseAdmin) {
        const chunkSize = 400;
        for (let i = 0; i < selectedEntries.length; i += chunkSize) {
          const batch = writeBatch(db);
          const slice = selectedEntries.slice(i, i + chunkSize);
          for (const entry of slice) {
            batch.delete(
              doc(db, entry.kind === 'photo' ? 'gallery' : 'videos', entry.id)
            );
          }
          await batch.commit().catch((fsErr) => {
            if (!anyExpressSaved) throw fsErr;
          });
        }
      }

      for (const entry of selectedEntries) {
        await deleteRemoteMediaIfOwned(entry.fullUrl);
        if (entry.thumbUrl && entry.thumbUrl !== entry.fullUrl) {
          await deleteRemoteMediaIfOwned(entry.thumbUrl);
        }
      }

      setSelectedKeys(new Set());
      setConfirmBulkDelete(false);
      await refreshPublicData();
      onNotify(`Deleted ${selectedEntries.length} selected media item(s).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to delete selected media.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleSingleStatus = async (entry: UnifiedMediaEntry, status: MediaStatus) => {
    if (!isAdmin || !activeAdminProfile) return;
    const coll = entry.kind === 'photo' ? 'gallery' : 'videos';
    const ref = doc(db, coll, entry.id);
    try {
      const savedViaExpress = await saveTempleMutation(
        entry.kind === 'photo' ? 'upsertGalleryPhoto' : 'upsertGalleryVideo',
        entry.id,
        { status, isUpdateOnly: true },
        true
      );
      if (isFirebaseAdmin) {
        const snap = await getDoc(ref).catch(() => null);
        if (snap && snap.exists()) {
          await updateDoc(ref, { status, updatedAt: serverTimestamp() }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            ...entry.raw,
            status,
            uploadedBy: entry.raw.uploadedBy || activeAdminProfile.uid,
            createdAt: entry.raw.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      }
      await refreshPublicData();
      onNotify(`Updated status of "${entry.title}" to ${status}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update media status.');
    }
  };

  const handleToggleSlider = async (photo: GalleryPhoto) => {
    if (!isAdmin || !activeAdminProfile) return;
    const ref = doc(db, 'gallery', photo.id);
    try {
      const savedViaExpress = await saveTempleMutation(
        'upsertGalleryPhoto',
        photo.id,
        { isSliderFeatured: !photo.isSliderFeatured, isUpdateOnly: true },
        true
      );
      if (isFirebaseAdmin) {
        const snap = await getDoc(ref).catch(() => null);
        if (snap && snap.exists()) {
          await updateDoc(ref, {
            isSliderFeatured: !photo.isSliderFeatured,
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            ...photo,
            isSliderFeatured: !photo.isSliderFeatured,
            uploadedBy: photo.uploadedBy || activeAdminProfile.uid,
            createdAt: photo.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      }
      await refreshPublicData();
      onNotify(`Updated Home slider flag for "${photo.title}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to toggle home slider status.');
    }
  };

  const handleSaveCaptionAndTitle = async (entry: UnifiedMediaEntry) => {
    if (!isAdmin || !activeAdminProfile) return;
    const coll = entry.kind === 'photo' ? 'gallery' : 'videos';
    const ref = doc(db, coll, entry.id);
    const cleanTitle = clampString((titleDraft || entry.title || 'Temple Media').trim(), 120);
    const cleanText = clampString(captionDraft, entry.kind === 'photo' ? 400 : 500);
    try {
      const savedViaExpress = await saveTempleMutation(
        entry.kind === 'photo' ? 'upsertGalleryPhoto' : 'upsertGalleryVideo',
        entry.id,
        {
          title: cleanTitle,
          ...(entry.kind === 'photo' ? { caption: cleanText } : { description: cleanText }),
          isUpdateOnly: true,
        },
        true
      );
      if (isFirebaseAdmin) {
        const snap = await getDoc(ref).catch(() => null);
        if (snap && snap.exists()) {
          await updateDoc(
            ref,
            entry.kind === 'photo'
              ? { title: cleanTitle, caption: cleanText, updatedAt: serverTimestamp() }
              : { title: cleanTitle, description: cleanText, updatedAt: serverTimestamp() }
          ).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            ...entry.raw,
            title: cleanTitle,
            ...(entry.kind === 'photo' ? { caption: cleanText } : { description: cleanText }),
            uploadedBy: entry.raw.uploadedBy || activeAdminProfile.uid,
            createdAt: entry.raw.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      }
      setEditingCaptionKey(null);
      await refreshPublicData();
      onNotify(`Updated details for "${cleanTitle}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save title and caption.');
    }
  };

  const handleMoveItem = (indexInOrdered: number, direction: -1 | 1) => {
    const targetIdx = indexInOrdered + direction;
    if (targetIdx < 0 || targetIdx >= orderedList.length) return;
    const copy = [...orderedList];
    const [moved] = copy.splice(indexInOrdered, 1);
    copy.splice(targetIdx, 0, moved);
    setOrderedList(
      copy.map((item, idx) => ({ ...item, sortOrder: (idx + 1) * 10 }))
    );
    setOrderDirty(true);
  };

  const handleSaveOrder = async () => {
    if (!isAdmin || !activeAdminProfile || orderedList.length === 0) return;
    setSavingOrder(true);
    const uid = activeAdminProfile.uid;
    try {
      const normalized = orderedList.map((entry, idx) => ({
        ...entry,
        sortOrder: (idx + 1) * 10,
      }));

      let anyExpressSaved = false;
      for (const entry of normalized) {
        const ok = await saveTempleMutation(
          entry.kind === 'photo' ? 'upsertGalleryPhoto' : 'upsertGalleryVideo',
          entry.id,
          { sortOrder: entry.sortOrder, isUpdateOnly: true },
          true
        );
        if (ok) anyExpressSaved = true;
      }

      if (isFirebaseAdmin) {
        for (let i = 0; i < normalized.length; i += 400) {
          const batch = writeBatch(db);
          const slice = normalized.slice(i, i + 400);
          for (const entry of slice) {
            const coll = entry.kind === 'photo' ? 'gallery' : 'videos';
            const ref = doc(db, coll, entry.id);
            const snap = await getDoc(ref).catch(() => null);
            if (snap && snap.exists()) {
              batch.update(ref, {
                sortOrder: entry.sortOrder,
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(ref, {
                ...entry.raw,
                sortOrder: entry.sortOrder,
                uploadedBy: entry.raw.uploadedBy || uid,
                createdAt: entry.raw.createdAt || serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
          await batch.commit().catch((fsErr) => {
            if (!anyExpressSaved) throw fsErr;
          });
        }
      }

      setOrderDirty(false);
      await refreshPublicData();
      onNotify('Saved gallery slideshow order across all photos & videos.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to save media order.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleDurationSave = async (seconds: SlideDurationSeconds) => {
    if (!isAdmin) return;
    const validDuration: SlideDurationSeconds = SLIDE_DURATIONS.includes(seconds) ? seconds : 6;
    setSavingDuration(true);
    try {
      const savedViaExpress = await saveTempleMutation(
        'updateSettings',
        'main',
        { gallerySlideDuration: validDuration },
        true
      );
      if (isFirebaseAdmin) {
        await setDoc(doc(db, 'website_settings', 'main'), {
          ...buildWebsiteSettingsFirestorePayload(websiteSettings, {
            gallerySlideDuration: validDuration,
          }),
          updatedAt: serverTimestamp(),
        }).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      }
      await refreshPublicData();
      onNotify(`Gallery photo slideshow timing updated to ${validDuration} seconds.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update slide timing.');
    } finally {
      setSavingDuration(false);
    }
  };

  const handleReplaceCardVideoFile = async (file: File) => {
    const target = replaceTargetVideo;
    if (!target || !isAdmin || !activeAdminProfile) return;

    const check = validateMediaFile(file, 'video');
    if (!check.valid) {
      onError(check.error || 'Please select a valid MP4, MOV, or WEBM video.');
      return;
    }

    setReplacingVideoId(target.id);
    setReplaceVideoPct(5);
    const controller = new AbortController();
    replaceAbortRef.current = controller;
    try {
      const thumbFile = await generateVideoThumbnail(file, 480);
      const uploaded = await uploadMediaWithProgress(
        file,
        thumbFile,
        (pct) => setReplaceVideoPct(pct),
        'temple_media/videos',
        controller.signal
      );

      const nextVideoUrl = clampString(uploaded.url, 600);
      const nextThumbUrl = clampString(
        uploaded.thumbUrl || target.thumbnailUrl || EVENING_AARTI_IMAGE,
        600
      );
      const oldVideoUrl = target.videoUrl;

      const savedViaExpress = await saveTempleMutation(
        'upsertGalleryVideo',
        target.id,
        {
          videoUrl: nextVideoUrl,
          thumbnailUrl: nextThumbUrl,
          fileSize: uploaded.size,
          mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
          isUpdateOnly: true,
        },
        true
      );

      if (isFirebaseAdmin) {
        const ref = doc(db, 'videos', target.id);
        await updateDoc(ref, {
          videoUrl: nextVideoUrl,
          thumbnailUrl: nextThumbUrl,
          fileSize: uploaded.size,
          mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
          updatedAt: serverTimestamp(),
        }).catch(async () => {
          await setDoc(ref, {
            ...target,
            videoUrl: nextVideoUrl,
            thumbnailUrl: nextThumbUrl,
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
            uploadedBy: target.uploadedBy || activeAdminProfile.uid,
            createdAt: target.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (oldVideoUrl && oldVideoUrl !== nextVideoUrl) {
        await deleteRemoteMediaIfOwned(oldVideoUrl);
      }

      await refreshPublicData();
      onNotify(`Replaced video file for "${target.title}" (${formatFileSize(uploaded.size)}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to replace video.');
    } finally {
      replaceAbortRef.current = null;
      setReplacingVideoId(null);
      setReplaceTargetVideo(null);
      setReplaceVideoPct(0);
    }
  };

  const pendingCount = queue.filter((q) => q.uploadState === 'pending').length;
  const succeededCount = queue.filter((q) => q.uploadState === 'succeeded').length;
  const failedCount = queue.filter((q) => q.uploadState === 'failed').length;
  const currentSlideDuration = websiteSettings.gallerySlideDuration || 6;

  const filteredManageList = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    return orderedList.filter((item) => {
      if (libraryFilter !== 'all' && item.kind !== libraryFilter) return false;
      if (!qLower) return true;
      return (
        item.title.toLowerCase().includes(qLower) ||
        item.album.toLowerCase().includes(qLower) ||
        item.caption.toLowerCase().includes(qLower)
      );
    });
  }, [libraryFilter, orderedList, searchQuery]);

  const visibleManageList = filteredManageList.slice(0, manageLimit);

  return (
    <div className="space-y-8">
      {/* 1. Gallery Slideshow Timing Control */}
      <section className="bg-white border border-[#C59B38]/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#2A0A10]">
            {t(language, 'Gallery Photo Slideshow Interval', 'गैलरी फ़ोटो स्लाइडशो अवधि')}
          </h2>
          <p className="text-xs text-[#5C3A31] mt-0.5">
            {t(
              language,
              'Default 6 seconds per photo. Videos always play completely from start to finish before advancing.',
              'प्रत्येक फ़ोटो के लिए डिफ़ॉल्ट 6 सेकंड। वीडियो हमेशा प्रारंभ से अंत तक पूरा चलने के बाद ही आगे बढ़ते हैं।'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {SLIDE_DURATIONS.map((sec) => (
            <button
              key={sec}
              type="button"
              disabled={savingDuration}
              onClick={() => handleDurationSave(sec)}
              className={`px-3.5 py-2 text-xs font-mono-nums font-semibold border transition-colors ${
                currentSlideDuration === sec
                  ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                  : 'bg-[#FBF7EE] text-[#4A0E17] border-[#C59B38]/40 hover:bg-[#F3EAD8]'
              }`}
            >
              {sec}s
            </button>
          ))}
        </div>
      </section>

      {/* 2. Batch Upload System (10 to 500 Photos & Videos) */}
      <section className="bg-white border border-[#C59B38]/40 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#2A0A10]">
              {t(
                language,
                'Batch Upload Temple Photos & Videos (Up to 500 Files)',
                'मंदिर फ़ोटो एवं वीडियो बैच अपलोड (एक साथ 500 फ़ाइलें तक)'
              )}
            </h2>
            <p className="text-xs text-[#5C3A31] mt-1">
              {t(
                language,
                'Supports JPG, JPEG, PNG, WEBP, GIF, MP4, WEBM, MOV, M4V (up to 250 MB per file) from Windows/Mac PC, Android, or iPhone.',
                'कंप्यूटर, एंड्रॉइड या आईफ़ोन से JPG, PNG, WEBP, GIF व 250 MB तक के MP4, WEBM, MOV वीडियो चुनें।'
              )}
            </p>
            <p className="text-[11px] font-semibold text-[#4A0E17] mt-1">
              {t(language, 'Active Video Upload Mode', 'सक्रिय वीडियो अपलोड माध्यम')}: {hostingLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={photoBrowseRef}
              type="file"
              multiple
              accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
              onChange={(e) => handleFilesSelected(e.target.files, 'image')}
              className="hidden"
            />
            <button
              type="button"
              disabled={batchRunning}
              onClick={() => photoBrowseRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold disabled:opacity-60"
            >
              <ImageIcon className="w-4 h-4" />
              <span>{t(language, 'Add Photos', 'फ़ोटो जोड़ें')}</span>
            </button>

            <input
              ref={videoBrowseRef}
              type="file"
              multiple
              accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
              onChange={(e) => handleFilesSelected(e.target.files, 'video')}
              className="hidden"
            />
            <button
              type="button"
              disabled={batchRunning}
              onClick={() => videoBrowseRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-60"
            >
              <Film className="w-4 h-4" />
              <span>{t(language, 'Add Videos', 'वीडियो जोड़ें')}</span>
            </button>

            <input
              ref={allMediaBrowseRef}
              type="file"
              multiple
              accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
              onChange={(e) => handleFilesSelected(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              disabled={batchRunning}
              onClick={() => allMediaBrowseRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#4A0E17] bg-[#F3EAD8] hover:bg-[#e8dcc2] text-[#4A0E17] text-xs font-semibold disabled:opacity-60"
            >
              <FolderOpen className="w-4 h-4" />
              <span>{t(language, 'Browse Files', 'फ़ाइलें चुनें')}</span>
            </button>
          </div>
        </div>

        {/* Batch Default Settings Toolbar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#FBF7EE] border border-[#C59B38]/30 p-3.5 text-xs">
          <div>
            <label className="block font-semibold text-[#4A0E17] mb-1">
              {t(language, 'Default Album for Selected Files', 'नए मीडिया का एल्बम')}
            </label>
            <input
              type="text"
              value={defaultAlbum}
              onChange={(e) => setDefaultAlbum(e.target.value)}
              placeholder="e.g. Temple Architecture, Daily Aarti"
              className="w-full px-2.5 py-1.5 border border-[#C59B38]/40 bg-white"
            />
          </div>
          <div>
            <label className="block font-semibold text-[#4A0E17] mb-1">
              {t(language, 'Publishing Status', 'प्रकाशन स्थिति')}
            </label>
            <select
              value={defaultStatus}
              onChange={(e) => setDefaultStatus(e.target.value as MediaStatus)}
              className="w-full px-2.5 py-1.5 border border-[#C59B38]/40 bg-white"
            >
              <option value="approved">Publish Immediately (Approved)</option>
              <option value="pending">Save as Pending Review</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              disabled={queue.length === 0 || batchRunning}
              onClick={() =>
                setQueue((prev) =>
                  prev.map((q) =>
                    q.uploadState === 'pending'
                      ? { ...q, album: defaultAlbum || q.album, status: defaultStatus }
                      : q
                  )
                )
              }
              className="w-full px-3 py-1.5 border border-[#4A0E17]/40 bg-white hover:bg-[#F3EAD8] text-[#4A0E17] font-semibold disabled:opacity-50"
            >
              {t(language, 'Apply to Queued Items', 'कतार पर लागू करें')}
            </button>
          </div>
        </div>

        {/* Drag-and-Drop & Click-to-Browse Dropzone Trigger */}
        <div
          role="button"
          tabIndex={0}
          onDragOver={(e) => {
            e.preventDefault();
            if (!batchRunning) setBatchDropActive(true);
          }}
          onDragLeave={() => setBatchDropActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setBatchDropActive(false);
            if (!batchRunning && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              void handleFilesSelected(e.dataTransfer.files);
            }
          }}
          onClick={() => {
            if (!batchRunning) allMediaBrowseRef.current?.click();
          }}
          onKeyDown={(e) => {
            if (!batchRunning && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              allMediaBrowseRef.current?.click();
            }
          }}
          className={`w-full flex flex-col items-center justify-center border-2 border-dashed p-7 cursor-pointer transition-colors text-center ${
            batchRunning ? 'opacity-60 pointer-events-none' : ''
          } ${
            batchDropActive
              ? 'border-[#E66C14] bg-[#FEF3C7]/65'
              : 'border-[#C59B38]/65 bg-[#FBF7EE] hover:bg-[#F3EAD8]'
          }`}
        >
          <Upload className="w-8 h-8 text-[#4A0E17] mb-2" />
          <span className="text-sm font-semibold text-[#2A0A10]">
            {t(
              language,
              'Drag & Drop or Click to Browse Multiple Photos & Videos (up to 500 files)',
              'एक साथ कई फ़ोटो और वीडियो ड्रैग करें या चुनने के लिए क्लिक करें (अधिकतम 500 फ़ाइलें)'
            )}
          </span>
          <span className="text-xs text-[#6E493E] mt-1">
            JPG · JPEG · PNG · WEBP · GIF · MP4 · WEBM · MOV (max 250 MB per file)
          </span>
        </div>

        {/* Upload Queue Progress & Summary */}
        {queue.length > 0 && (
          <div className="space-y-4 pt-2 border-t border-[#C59B38]/30">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="font-bold text-[#4A0E17]">
                  Queue: {queue.length} / {MAX_BATCH_FILES}
                </span>
                <span className="px-2 py-0.5 bg-[#F3EAD8] text-[#4A0E17] font-mono-nums">
                  Pending: {pendingCount}
                </span>
                <span className="px-2 py-0.5 bg-[#DCFCE7] text-[#14532D] font-mono-nums">
                  Succeeded: {succeededCount}
                </span>
                {failedCount > 0 && (
                  <span className="px-2 py-0.5 bg-[#FEE2E2] text-[#991B1B] font-mono-nums font-semibold">
                    Failed: {failedCount}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {failedCount > 0 && (
                  <button
                    type="button"
                    disabled={batchRunning}
                    onClick={() => runBatchUpload(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#B45309] hover:bg-[#92400e] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Failed Uploads ({failedCount})</span>
                  </button>
                )}

                {succeededCount > 0 && (
                  <button
                    type="button"
                    disabled={batchRunning}
                    onClick={() => {
                      queue.forEach((q) => {
                        if (q.uploadState === 'succeeded') URL.revokeObjectURL(q.previewUrl);
                      });
                      setQueue((prev) => prev.filter((q) => q.uploadState !== 'succeeded'));
                    }}
                    className="px-3 py-2 border border-[#15803D]/40 text-[#15803D] text-xs font-semibold hover:bg-[#DCFCE7]/50"
                  >
                    Clear Completed
                  </button>
                )}

                {batchRunning ? (
                  <button
                    type="button"
                    onClick={() => batchAbortRef.current?.abort()}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#DC2626] text-white text-xs font-semibold"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{t(language, 'Cancel Batch', 'अपलोड रोकें')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pendingCount === 0 && failedCount === 0}
                    onClick={() => runBatchUpload(false)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {t(language, 'Upload & Publish Queue', 'कतार अपलोड एवं प्रकाशित करें')}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[480px] overflow-y-auto pr-1 space-y-2.5">
              {queue.map((item) => (
                <div
                  key={item.localId}
                  className="border border-[#C59B38]/35 bg-[#FBF7EE] p-3 flex flex-col md:flex-row md:items-center gap-3"
                >
                  {/* Thumbnail Preview */}
                  <div className="w-24 h-16 bg-black shrink-0 overflow-hidden border border-[#C59B38]/30">
                    {item.kind === 'video' ? (
                      <video
                        src={item.previewUrl}
                        muted
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        src={item.previewUrl}
                        alt={item.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>

                  {/* Metadata & Inputs */}
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5C3A31]">
                      <span className="font-semibold text-[#2A0A10] truncate max-w-[220px]">
                        {item.fileName}
                      </span>
                      <span className="px-1.5 py-0.5 bg-[#4A0E17] text-[#F6DF9B] font-mono-nums text-[10px]">
                        {item.fileTypeLabel}
                      </span>
                      <span className="font-mono-nums">{formatFileSize(item.fileSize)}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      <input
                        type="text"
                        value={item.title}
                        disabled={item.uploadState === 'uploading' || item.uploadState === 'succeeded'}
                        onChange={(e) =>
                          setQueue((prev) =>
                            prev.map((q) =>
                              q.localId === item.localId ? { ...q, title: e.target.value } : q
                            )
                          )
                        }
                        placeholder="Title"
                        className="px-2 py-1 border border-[#C59B38]/40 bg-white"
                      />
                      <input
                        type="text"
                        value={item.album}
                        disabled={item.uploadState === 'uploading' || item.uploadState === 'succeeded'}
                        onChange={(e) =>
                          setQueue((prev) =>
                            prev.map((q) =>
                              q.localId === item.localId ? { ...q, album: e.target.value } : q
                            )
                          )
                        }
                        placeholder="Album"
                        className="px-2 py-1 border border-[#C59B38]/40 bg-white"
                      />
                      <input
                        type="text"
                        value={item.caption}
                        disabled={item.uploadState === 'uploading' || item.uploadState === 'succeeded'}
                        onChange={(e) =>
                          setQueue((prev) =>
                            prev.map((q) =>
                              q.localId === item.localId ? { ...q, caption: e.target.value } : q
                            )
                          )
                        }
                        placeholder="Caption (optional)"
                        className="px-2 py-1 border border-[#C59B38]/40 bg-white"
                      />
                    </div>

                    {(item.uploadState === 'uploading' || item.progress > 0) && (
                      <div className="space-y-1">
                        <div className="w-full h-1.5 bg-[#E5DEC9]">
                          <div
                            className={`h-1.5 transition-all ${
                              item.uploadState === 'succeeded'
                                ? 'bg-[#16A34A]'
                                : item.uploadState === 'failed'
                                ? 'bg-[#DC2626]'
                                : 'bg-[#E66C14]'
                            }`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {item.error && (
                      <p className="text-[11px] text-[#991B1B] font-medium">{item.error}</p>
                    )}
                  </div>

                  {/* Status & Controls */}
                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {item.kind === 'image' && item.uploadState === 'pending' && (
                      <label className="flex items-center gap-1 text-[11px] text-[#4A0E17]">
                        <input
                          type="checkbox"
                          checked={item.isSliderFeatured}
                          onChange={(e) =>
                            setQueue((prev) =>
                              prev.map((q) =>
                                q.localId === item.localId
                                  ? { ...q, isSliderFeatured: e.target.checked }
                                  : q
                              )
                            )
                          }
                        />
                        <span>Slider</span>
                      </label>
                    )}

                    {item.uploadState === 'succeeded' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#DCFCE7] text-[#14532D] font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Done
                      </span>
                    ) : item.uploadState === 'failed' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#FEE2E2] text-[#991B1B] font-semibold">
                        <XCircle className="w-3.5 h-3.5" />
                        Failed
                      </span>
                    ) : item.uploadState === 'uploading' ? (
                      <span className="font-mono-nums font-semibold text-[#E66C14]">
                        {item.progress}%
                      </span>
                    ) : null}

                    {item.uploadState !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(item.previewUrl);
                          setQueue((prev) => prev.filter((q) => q.localId !== item.localId));
                        }}
                        className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                        aria-label="Remove from queue"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Manage Gallery, Reorder Playlist, Edit Captions & Delete Selected */}
      <section className="bg-white border border-[#C59B38]/40 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#C59B38]/25 pb-4">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-[#4A0E17]" />
            <div>
              <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                {t(
                  language,
                  `Manage & Reorder Gallery (${orderedList.length} items)`,
                  `गैलरी प्रबंधन एवं क्रम (${orderedList.length})`
                )}
              </h2>
              <p className="text-xs text-[#5C3A31]">
                {t(
                  language,
                  'Reorder photos and videos for the automatic slideshow, edit captions, replace images, or delete selected items.',
                  'स्लाइडशो के लिए फ़ोटो व वीडियो का क्रम बदलें, शीर्षक सुधारें, छवि बदलें अथवा चयनित मीडिया हटाएँ।'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {orderDirty && (
              <button
                type="button"
                disabled={savingOrder}
                onClick={handleSaveOrder}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingOrder ? 'Saving Order...' : 'Save Media Order'}</span>
              </button>
            )}

            {selectedKeys.size > 0 && !confirmBulkDelete && (
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#991B1B] hover:bg-[#7f1d1d] text-white text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Selected ({selectedKeys.size})</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Bulk Delete Confirmation Banner (never window.confirm/alert) */}
        {confirmBulkDelete && selectedKeys.size > 0 && (
          <div className="bg-[#FEF2F2] border border-[#DC2626] p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm font-semibold text-[#991B1B]">
              Permanently delete {selectedKeys.size} selected item(s) from the website and persistent media storage?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={handleBulkDelete}
                className="px-4 py-2 bg-[#DC2626] text-white text-xs font-semibold"
              >
                {bulkDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setConfirmBulkDelete(false)}
                className="px-4 py-2 border border-[#4A0E17]/30 bg-white text-[#4A0E17] text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Filter, Search & Select All Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'photo', 'video'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setLibraryFilter(tab);
                  setManageLimit(MANAGE_PAGE_SIZE);
                }}
                className={`px-3 py-1.5 text-xs font-semibold border transition-colors ${
                  libraryFilter === tab
                    ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                    : 'bg-[#FBF7EE] text-[#4A0E17] border-[#C59B38]/35'
                }`}
              >
                {tab === 'all'
                  ? `All (${orderedList.length})`
                  : tab === 'photo'
                  ? `Photos (${galleryPhotos.length})`
                  : `Videos (${galleryVideos.length})`}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                if (selectedKeys.size === visibleManageList.length && visibleManageList.length > 0) {
                  setSelectedKeys(new Set());
                } else {
                  setSelectedKeys(new Set(visibleManageList.map((i) => i.key)));
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold border border-[#C59B38]/40 bg-white text-[#4A0E17] hover:bg-[#F3EAD8]"
            >
              {selectedKeys.size === visibleManageList.length && visibleManageList.length > 0
                ? 'Unselect Visible'
                : 'Select Visible'}
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#6E493E] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title or album..."
              className="w-full pl-8 pr-3 py-1.5 border border-[#C59B38]/40 bg-[#FBF7EE] text-xs"
            />
          </div>
        </div>

        {/* Media Management Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleManageList.map((entry) => {
            const globalIndex = orderedList.findIndex((x) => x.key === entry.key);
            const isSelected = selectedKeys.has(entry.key);
            const isEditing = editingCaptionKey === entry.key;

            return (
              <div
                key={entry.key}
                className={`border bg-[#FBF7EE] flex flex-col overflow-hidden ${
                  isSelected ? 'border-2 border-[#E66C14]' : 'border-[#C59B38]/35'
                }`}
              >
                {/* Top Card Header Bar: Checkbox + Reorder Buttons */}
                <div className="px-3 py-2 bg-[#2B070D] text-[#FBF7EE] flex items-center justify-between gap-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(e) => {
                        const next = new Set(selectedKeys);
                        if (e.target.checked) next.add(entry.key);
                        else next.delete(entry.key);
                        setSelectedKeys(next);
                      }}
                    />
                    <span className="font-mono-nums text-[#F6DF9B]">
                      #{globalIndex + 1} · {entry.kind === 'photo' ? 'PHOTO' : 'VIDEO'}
                    </span>
                  </label>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={globalIndex <= 0}
                      onClick={() => handleMoveItem(globalIndex, -1)}
                      className="p-1 border border-[#C59B38]/40 hover:bg-[#4A0E17] disabled:opacity-35"
                      title="Move Earlier"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={globalIndex >= orderedList.length - 1}
                      onClick={() => handleMoveItem(globalIndex, 1)}
                      className="p-1 border border-[#C59B38]/40 hover:bg-[#4A0E17] disabled:opacity-35"
                      title="Move Later"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Image / Video Thumbnail */}
                <div className="aspect-[4/3] bg-[#1A0408] overflow-hidden relative">
                  {entry.kind === 'photo' ? (
                    <DeityArtwork
                      imageUrl={entry.thumbUrl}
                      name={entry.title}
                      hindiName={entry.title}
                      className="w-full h-full"
                    />
                  ) : (
                    <ResolvedImg
                      src={entry.thumbUrl}
                      fallbackSrc={EVENING_AARTI_IMAGE}
                      alt={entry.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  )}
                  {entry.kind === 'video' && (
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 bg-[#E66C14] text-white text-[10px] font-semibold">
                      {entry.fullUrl ? 'MP4/Video Ready' : 'Cover Only / Standby'}
                    </span>
                  )}
                </div>

                {/* Admin Image Control directly below thumbnail */}
                <AdminImageControl
                  slotId={
                    entry.kind === 'photo'
                      ? `gallery-${entry.id}`
                      : `video-thumb-${entry.id}`
                  }
                  targetType={entry.kind === 'photo' ? 'gallery' : 'video'}
                  targetId={entry.id}
                  label={entry.title}
                  buttonLabel={
                    entry.kind === 'video'
                      ? t(language, 'Cover Photo Only', 'कवर फ़ोटो बदलें')
                      : undefined
                  }
                  currentUrl={entry.kind === 'photo' ? entry.fullUrl : entry.thumbUrl}
                  compact
                />

                {entry.kind === 'video' && (
                  <div className="bg-[#3B0A12] border-t border-[#C59B38]/30 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      disabled={replacingVideoId === entry.id}
                      onClick={() => {
                        setReplaceTargetVideo(entry.raw);
                        replaceVideoInputRef.current?.click();
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-60"
                    >
                      <Film className="w-3 h-3" />
                      <span>
                        {replacingVideoId === entry.id
                          ? `${t(language, 'Uploading Video...', 'अपलोड...')} ${replaceVideoPct}%`
                          : entry.fullUrl
                          ? t(language, 'Replace Video (250 MB)', 'वीडियो बदलें (250 MB)')
                          : t(language, 'Upload Video (MP4/MOV)', 'वीडियो फ़ाइल अपलोड करें')}
                      </span>
                    </button>
                    {replacingVideoId === entry.id && (
                      <button
                        type="button"
                        onClick={() => replaceAbortRef.current?.abort()}
                        className="px-2 py-1 bg-[#DC2626] text-white font-semibold"
                      >
                        {t(language, 'Cancel', 'रोकें')}
                      </button>
                    )}
                  </div>
                )}

                {/* Details, Caption Edit & Moderation */}
                <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                  {isEditing ? (
                    <div className="space-y-2 text-xs">
                      <input
                        type="text"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        className="w-full px-2 py-1 border border-[#C59B38]/50 bg-white font-semibold"
                        placeholder="Title"
                      />
                      <textarea
                        rows={2}
                        value={captionDraft}
                        onChange={(e) => setCaptionDraft(e.target.value)}
                        className="w-full px-2 py-1 border border-[#C59B38]/50 bg-white"
                        placeholder="Caption / description"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveCaptionAndTitle(entry)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#15803D] text-white font-semibold"
                        >
                          <Check className="w-3 h-3" />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCaptionKey(null)}
                          className="px-2.5 py-1 border border-[#C59B38]/50 bg-white text-[#4B2A23]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-xs font-bold text-[#2A0A10] truncate">{entry.title}</p>
                      <p className="text-[11px] text-[#6E493E]">
                        {entry.album} · <strong className="uppercase">{entry.status}</strong>
                      </p>
                      {entry.caption && (
                        <p className="text-[11px] text-[#4B2A23] line-clamp-2 mt-1">
                          {entry.caption}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1 border-t border-[#C59B38]/20">
                    <button
                      type="button"
                      onClick={() => handleSingleStatus(entry, 'approved')}
                      className="px-2 py-1 bg-[#15803D] text-white"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSingleStatus(entry, 'rejected')}
                      className="px-2 py-1 bg-[#B45309] text-white"
                    >
                      Reject
                    </button>
                    {entry.kind === 'photo' && (
                      <button
                        type="button"
                        onClick={() => handleToggleSlider(entry.raw)}
                        className="px-2 py-1 border border-[#4A0E17]/40 bg-white text-[#4A0E17]"
                      >
                        {entry.raw.isSliderFeatured ? 'Unfeature Slider' : 'Add Slider'}
                      </button>
                    )}
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCaptionKey(entry.key);
                          setTitleDraft(entry.title);
                          setCaptionDraft(entry.caption);
                        }}
                        className="px-2 py-1 border border-[#C59B38] bg-white text-[#4A0E17]"
                      >
                        Edit Text
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <input
          ref={replaceVideoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleReplaceCardVideoFile(file);
          }}
          className="hidden"
        />

        {filteredManageList.length > manageLimit && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setManageLimit((prev) => prev + MANAGE_PAGE_SIZE)}
              className="px-6 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold"
            >
              Show More ({filteredManageList.length - manageLimit} remaining)
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

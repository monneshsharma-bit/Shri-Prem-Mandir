import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Check,
  Edit3,
  Film,
  FolderOpen,
  Link as LinkIcon,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { auth, db, isAuthorizedAdminEmail } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from '../components/AdminImageControl';
import { GalleryVideo } from '../types';
import {
  clampString,
  generateRecordId,
  isValidSafeUrl,
  toYoutubeEmbedUrl,
} from '../utils/templeUtils';
import {
  computeFileFingerprint,
  deleteRemoteMediaIfOwned,
  formatFileSize,
  generateVideoThumbnail,
  isCloudinaryConfigured,
  isExpressUploadAvailable,
  uploadMediaWithProgress,
  validateMediaFile,
} from '../utils/mediaUpload';
import { ResolvedImg, ResolvedVideo } from '../utils/mediaAssets';
import { EVENING_AARTI_IMAGE } from '../data/templeDefaults';
import { t } from '../data/translations';

const STANDARD_VIDEO_ALBUMS = [
  'Daily Aarti',
  'Temple Festivals',
  'Bhajan Sandhya',
  'Sanctum Highlights',
];

interface StagedVideoUpload {
  localId: string;
  file: File;
  previewUrl: string;
  fileHash: string;
  title: string;
  album: string;
  description: string;
  loopPlayback: boolean;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
}

export function VideoGalleryPage() {
  const {
    language,
    galleryVideos,
    isAdmin,
    activeAdminProfile,
    websiteSettings,
    saveTempleMutation,
    refreshPublicData,
  } = useTemple();

  const isFirebaseAdmin = Boolean(
    auth.currentUser &&
      isAuthorizedAdminEmail(auth.currentUser.email) &&
      auth.currentUser.emailVerified
  );

  const approvedVideos = useMemo(
    () => galleryVideos.filter((v) => v.status === 'approved'),
    [galleryVideos]
  );

  const albums = useMemo(() => {
    const set = new Set<string>(approvedVideos.map((v) => v.album).filter(Boolean));
    return ['All Albums', ...Array.from(set)];
  }, [approvedVideos]);

  const [selectedAlbum, setSelectedAlbum] = useState('All Albums');
  const [globalLoop, setGlobalLoop] = useState(false);

  // Dedicated Video Upload Panel State (Admin Only)
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [uploadMode, setUploadMode] = useState<'file' | 'youtube'>('file');
  const [uploadAlbumSelect, setUploadAlbumSelect] = useState('Daily Aarti');
  const [customAlbumInput, setCustomAlbumInput] = useState('');
  const [stagedVideos, setStagedVideos] = useState<StagedVideoUpload[]>([]);
  const stagedRef = useRef<StagedVideoUpload[]>([]);
  stagedRef.current = stagedVideos;
  const [dragOverPanel, setDragOverPanel] = useState(false);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [hostingLabel, setHostingLabel] = useState('Resumable Video Upload (up to 250 MB)');

  // Standalone YouTube link form inside upload panel
  const [ytFormTitle, setYtFormTitle] = useState('');
  const [ytFormUrl, setYtFormUrl] = useState('');
  const [ytFormDescription, setYtFormDescription] = useState('');
  const [ytFormLoop, setYtFormLoop] = useState(false);

  // Per-card Edit / Replace Video Modal State
  const [editingVideo, setEditingVideo] = useState<GalleryVideo | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAlbum, setEditAlbum] = useState('Daily Aarti');
  const [editDescription, setEditDescription] = useState('');
  const [editYoutubeUrl, setEditYoutubeUrl] = useState('');
  const [editLoopPlayback, setEditLoopPlayback] = useState(true);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [replacePreviewUrl, setReplacePreviewUrl] = useState<string | null>(null);
  const [replaceDragOver, setReplaceDragOver] = useState(false);
  const [replaceProgress, setReplaceProgress] = useState(0);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceAbortRef = useRef<AbortController | null>(null);

  // 2-step inline delete confirmation (never window.confirm)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      stagedRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      uploadAbortRef.current?.abort();
      replaceAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (replacePreviewUrl) URL.revokeObjectURL(replacePreviewUrl);
    };
  }, [replacePreviewUrl]);

  useEffect(() => {
    if (!uploadPanelOpen && !editingVideo) return;
    isExpressUploadAvailable().then((expressOk) => {
      if (expressOk) {
        setHostingLabel('Resumable Media Server (up to 250 MB)');
      } else if (isCloudinaryConfigured()) {
        setHostingLabel('Cloudinary Free Video CDN (up to 250 MB)');
      } else {
        setHostingLabel('Free Built-in Video Hosting (up to 25 MB) / YouTube Link');
      }
    });
  }, [uploadPanelOpen, editingVideo]);

  const resolvedUploadAlbum = useMemo(() => {
    if (uploadAlbumSelect === '__custom__') {
      const cleaned = customAlbumInput.trim();
      return cleaned.length >= 2 ? clampString(cleaned, 80) : 'Temple Festivals';
    }
    return clampString(uploadAlbumSelect || 'Daily Aarti', 80);
  }, [customAlbumInput, uploadAlbumSelect]);

  const visibleVideos = useMemo(() => {
    if (selectedAlbum === 'All Albums') return approvedVideos;
    return approvedVideos.filter((v) => v.album === selectedAlbum);
  }, [approvedVideos, selectedAlbum]);

  const stageVideoFiles = async (filesList: FileList | File[]) => {
    if (!isAdmin) return;
    setUploadError('');
    setUploadStatus('');
    const incoming = Array.from(filesList).slice(0, 20);
    if (incoming.length === 0) return;

    const currentHashes = new Set(stagedRef.current.map((s) => s.fileHash));
    const currentNames = new Set(
      stagedRef.current.map((s) => `${s.file.name.toLowerCase()}:${s.file.size}`)
    );

    const added: StagedVideoUpload[] = [];
    const warnings: string[] = [];

    for (const file of incoming) {
      const check = validateMediaFile(file, 'video');
      if (!check.valid) {
        warnings.push(check.error || `${file.name}: unsupported video format.`);
        continue;
      }

      const nameKey = `${file.name.toLowerCase()}:${file.size}`;
      const hash = await computeFileFingerprint(file);
      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        warnings.push(
          t(language, `Duplicate skipped: ${file.name}`, `डुप्लीकेट वीडियो छोड़ा गया: ${file.name}`)
        );
        continue;
      }

      currentHashes.add(hash);
      currentNames.add(nameKey);

      const baseTitle = file.name
        .replace(/\.[^/.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim()
        .slice(0, 100);

      added.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        fileHash: hash,
        title: baseTitle.length >= 2 ? baseTitle : 'Temple Aarti Video',
        album: resolvedUploadAlbum,
        description: '',
        loopPlayback: false,
        progress: 0,
        status: 'pending',
      });
    }

    if (warnings.length > 0) {
      setUploadError(warnings.slice(0, 3).join(' '));
    }
    if (added.length > 0) {
      setUploadPanelOpen(true);
      setUploadMode('file');
      setStagedVideos((prev) => [...prev, ...added]);
    }
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const removeStagedVideo = (localId: string) => {
    if (uploadingVideo) return;
    setStagedVideos((prev) => {
      const target = prev.find((v) => v.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((v) => v.localId !== localId);
    });
  };

  const clearAllStaged = () => {
    if (uploadingVideo) return;
    stagedRef.current.forEach((v) => URL.revokeObjectURL(v.previewUrl));
    setStagedVideos([]);
    setUploadError('');
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const persistVideoRecord = async (videoDoc: GalleryVideo, isUpdate = false) => {
    const savedViaExpress = await saveTempleMutation(
      'upsertGalleryVideo',
      videoDoc.id,
      { ...videoDoc, ...(isUpdate ? { isUpdateOnly: true } : {}) } as unknown as Record<string, unknown>,
      true
    );

    const canWriteFirestore = Boolean(
      isFirebaseAdmin ||
        (auth.currentUser &&
          auth.currentUser.emailVerified &&
          isAuthorizedAdminEmail(auth.currentUser.email))
    );

    if (canWriteFirestore) {
      try {
        const ref = doc(db, 'videos', videoDoc.id);
        if (isUpdate) {
          await updateDoc(ref, {
            title: videoDoc.title,
            album: videoDoc.album,
            description: videoDoc.description,
            videoUrl: videoDoc.videoUrl,
            youtubeUrl: videoDoc.youtubeUrl,
            thumbnailUrl: videoDoc.thumbnailUrl,
            ...(typeof videoDoc.sortOrder === 'number' ? { sortOrder: videoDoc.sortOrder } : {}),
            ...(typeof videoDoc.fileSize === 'number' ? { fileSize: videoDoc.fileSize } : {}),
            ...(videoDoc.mimeType ? { mimeType: videoDoc.mimeType } : {}),
            loopPlayback: videoDoc.loopPlayback,
            status: videoDoc.status,
            updatedAt: serverTimestamp(),
          }).catch(async () => {
            await setDoc(ref, {
              ...videoDoc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });
        } else {
          await setDoc(ref, {
            ...videoDoc,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (fsErr) {
        if (!savedViaExpress) {
          throw fsErr instanceof Error ? fsErr : new Error('Unable to save video record.');
        }
      }
    } else if (!savedViaExpress) {
      throw new Error('Authorized Mandir Admin sign-in required.');
    }
  };

  const handleUploadQueuedVideos = async (onlyFailed = false) => {
    if (!isAdmin || !activeAdminProfile) return;
    const targets = stagedVideos.filter((v) =>
      onlyFailed ? v.status === 'error' : v.status === 'pending' || v.status === 'error'
    );
    if (targets.length === 0) return;

    setUploadError('');
    setUploadStatus('');
    setUploadingVideo(true);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    let successCount = 0;
    let failCount = 0;
    let maxOrder = approvedVideos.reduce(
      (max, v) => Math.max(max, typeof v.sortOrder === 'number' ? v.sortOrder : 100),
      100
    );

    try {
      const uid = activeAdminProfile.uid;

      for (const item of targets) {
        if (controller.signal.aborted) break;

        setStagedVideos((prev) =>
          prev.map((s) =>
            s.localId === item.localId
              ? { ...s, status: 'uploading', progress: 4, error: undefined }
              : s
          )
        );

        try {
          const thumbFile = await generateVideoThumbnail(item.file, 480);
          const uploaded = await uploadMediaWithProgress(
            item.file,
            thumbFile,
            (pct) => {
              setStagedVideos((prev) =>
                prev.map((s) => (s.localId === item.localId ? { ...s, progress: pct } : s))
              );
            },
            'temple_media/videos',
            controller.signal
          );

          maxOrder += 10;
          const recordId = generateRecordId('VID');
          const safeAlbum =
            item.album.trim().length >= 2 ? clampString(item.album.trim(), 80) : resolvedUploadAlbum;
          const cleanItemTitle = item.title.trim();
          const videoDoc: GalleryVideo = {
            id: recordId,
            title: clampString(cleanItemTitle.length >= 2 ? cleanItemTitle : 'Temple Video', 120),
            album: safeAlbum,
            description: clampString(item.description.trim(), 500),
            videoUrl: clampString(uploaded.url, 600),
            youtubeUrl: '',
            thumbnailUrl: clampString(
              uploaded.thumbUrl || websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE,
              600
            ),
            sortOrder: Math.min(100000, maxOrder),
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
            loopPlayback: item.loopPlayback,
            status: 'approved',
            uploadedBy: uid,
          };

          await persistVideoRecord(videoDoc, false);

          setStagedVideos((prev) =>
            prev.map((s) =>
              s.localId === item.localId
                ? { ...s, status: 'done', progress: 100, error: undefined }
                : s
            )
          );
          successCount += 1;
        } catch (itemErr) {
          failCount += 1;
          const msg = itemErr instanceof Error ? itemErr.message : 'Video upload failed.';
          setStagedVideos((prev) =>
            prev.map((s) =>
              s.localId === item.localId ? { ...s, status: 'error', error: msg } : s
            )
          );
          setUploadError(msg);
          if (controller.signal.aborted) break;
        }
      }

      if (successCount > 0) {
        await refreshPublicData();
        setUploadStatus(
          t(
            language,
            `${successCount} video(s) uploaded and saved permanently to Video Gallery.`,
            `${successCount} वीडियो सफलतापूर्वक वीडियो गैलरी में सहेजे गए।`
          )
        );
        if (failCount === 0) {
          stagedRef.current.forEach((v) => URL.revokeObjectURL(v.previewUrl));
          setStagedVideos([]);
          setUploadPanelOpen(false);
        }
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadingVideo(false);
    }
  };

  const handleSaveYoutubeVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !activeAdminProfile) return;
    setUploadError('');
    setUploadStatus('');

    const cleanUrl = clampString(ytFormUrl.trim(), 600);
    if (!toYoutubeEmbedUrl(cleanUrl)) {
      setUploadError(
        t(
          language,
          'Please enter a valid YouTube video URL (youtube.com/watch?v=..., youtu.be/..., or YouTube Shorts/Live).',
          'कृपया मान्य यूट्यूब वीडियो लिंक दर्ज करें (youtube.com / youtu.be)।'
        )
      );
      return;
    }

    setUploadingVideo(true);
    try {
      const recordId = generateRecordId('VID');
      const maxOrder = approvedVideos.reduce(
        (max, v) => Math.max(max, typeof v.sortOrder === 'number' ? v.sortOrder : 100),
        100
      );
      const cleanYtTitle = ytFormTitle.trim();
      const videoDoc: GalleryVideo = {
        id: recordId,
        title: clampString(cleanYtTitle.length >= 2 ? cleanYtTitle : 'Temple YouTube Video', 120),
        album: resolvedUploadAlbum,
        description: clampString(ytFormDescription.trim(), 500),
        videoUrl: '',
        youtubeUrl: cleanUrl,
        thumbnailUrl: clampString(websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE, 600),
        sortOrder: Math.min(100000, maxOrder + 10),
        loopPlayback: ytFormLoop,
        status: 'approved',
        uploadedBy: activeAdminProfile.uid,
      };

      await persistVideoRecord(videoDoc, false);
      await refreshPublicData();

      setYtFormTitle('');
      setYtFormUrl('');
      setYtFormDescription('');
      setYtFormLoop(false);
      setUploadPanelOpen(false);
      setUploadStatus(
        t(
          language,
          'YouTube video saved and published to Video Gallery.',
          'यूट्यूब वीडियो सफलतापूर्वक वीडियो गैलरी में प्रकाशित हुआ।'
        )
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to save YouTube video.');
    } finally {
      setUploadingVideo(false);
    }
  };

  const openEditModal = (vid: GalleryVideo) => {
    if (replacePreviewUrl) URL.revokeObjectURL(replacePreviewUrl);
    setReplaceFile(null);
    setReplacePreviewUrl(null);
    setReplaceProgress(0);
    setEditError('');
    setEditTitle(vid.title);
    setEditAlbum(vid.album || 'Daily Aarti');
    setEditDescription(vid.description || '');
    setEditYoutubeUrl(vid.youtubeUrl || '');
    setEditLoopPlayback(Boolean(vid.loopPlayback));
    setEditingVideo(vid);
  };

  const closeEditModal = () => {
    if (savingEdit) return;
    if (replacePreviewUrl) URL.revokeObjectURL(replacePreviewUrl);
    setReplaceFile(null);
    setReplacePreviewUrl(null);
    setEditError('');
    setEditingVideo(null);
  };

  const acceptReplacementFile = (file: File) => {
    setEditError('');
    const check = validateMediaFile(file, 'video');
    if (!check.valid) {
      setEditError(check.error || 'Unsupported video format.');
      return;
    }
    if (replacePreviewUrl) URL.revokeObjectURL(replacePreviewUrl);
    setReplaceFile(file);
    setReplacePreviewUrl(URL.createObjectURL(file));
  };

  const handleSaveEditedVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVideo || !isAdmin || !activeAdminProfile) return;
    setEditError('');

    const cleanTitle = clampString(editTitle.trim() || editingVideo.title, 120);
    const cleanAlbum = clampString(
      editAlbum.trim().length >= 2 ? editAlbum.trim() : editingVideo.album || 'Daily Aarti',
      80
    );
    const cleanDesc = clampString(editDescription.trim(), 500);
    const cleanYt = clampString(editYoutubeUrl.trim(), 600);

    if (cleanYt && !toYoutubeEmbedUrl(cleanYt)) {
      setEditError(
        t(language, 'Invalid YouTube link format.', 'अमान्य यूट्यूब वीडियो लिंक।')
      );
      return;
    }

    setSavingEdit(true);
    setReplaceProgress(replaceFile ? 5 : 0);
    const controller = new AbortController();
    replaceAbortRef.current = controller;

    try {
      let nextVideoUrl = editingVideo.videoUrl || '';
      let nextThumbUrl = editingVideo.thumbnailUrl || EVENING_AARTI_IMAGE;
      let nextFileSize = editingVideo.fileSize;
      let nextMimeType = editingVideo.mimeType;
      const oldVideoUrl = editingVideo.videoUrl;

      if (replaceFile) {
        const thumbFile = await generateVideoThumbnail(replaceFile, 480);
        const uploaded = await uploadMediaWithProgress(
          replaceFile,
          thumbFile,
          (pct) => setReplaceProgress(pct),
          'temple_media/videos',
          controller.signal
        );
        nextVideoUrl = clampString(uploaded.url, 600);
        if (uploaded.thumbUrl) {
          nextThumbUrl = clampString(uploaded.thumbUrl, 600);
        }
        nextFileSize = uploaded.size;
        nextMimeType = clampString(uploaded.mimeType || 'video/mp4', 80);
      }

      const savedViaExpress = await saveTempleMutation(
        'upsertGalleryVideo',
        editingVideo.id,
        {
          title: cleanTitle,
          album: cleanAlbum,
          description: cleanDesc,
          videoUrl: nextVideoUrl,
          youtubeUrl: cleanYt,
          thumbnailUrl: nextThumbUrl,
          ...(typeof nextFileSize === 'number' ? { fileSize: nextFileSize } : {}),
          ...(nextMimeType ? { mimeType: nextMimeType } : {}),
          loopPlayback: editLoopPlayback,
          isUpdateOnly: true,
        },
        true
      );

      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            auth.currentUser.emailVerified &&
            isAuthorizedAdminEmail(auth.currentUser.email))
      );

      if (canWriteFirestore) {
        const ref = doc(db, 'videos', editingVideo.id);
        await updateDoc(ref, {
          title: cleanTitle,
          album: cleanAlbum,
          description: cleanDesc,
          videoUrl: nextVideoUrl,
          youtubeUrl: cleanYt,
          thumbnailUrl: nextThumbUrl,
          ...(typeof nextFileSize === 'number' ? { fileSize: nextFileSize } : {}),
          ...(nextMimeType ? { mimeType: nextMimeType } : {}),
          loopPlayback: editLoopPlayback,
          updatedAt: serverTimestamp(),
        }).catch(async () => {
          await setDoc(ref, {
            id: editingVideo.id,
            title: cleanTitle,
            album: cleanAlbum,
            description: cleanDesc,
            videoUrl: nextVideoUrl,
            youtubeUrl: cleanYt,
            thumbnailUrl: nextThumbUrl,
            sortOrder: editingVideo.sortOrder || 100,
            ...(typeof nextFileSize === 'number' ? { fileSize: nextFileSize } : {}),
            ...(nextMimeType ? { mimeType: nextMimeType } : {}),
            loopPlayback: editLoopPlayback,
            status: editingVideo.status || 'approved',
            uploadedBy: editingVideo.uploadedBy || activeAdminProfile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (replaceFile && oldVideoUrl && oldVideoUrl !== nextVideoUrl) {
        await deleteRemoteMediaIfOwned(oldVideoUrl);
      }

      await refreshPublicData();
      setUploadStatus(
        t(
          language,
          `Video "${cleanTitle}" updated and saved permanently.`,
          `वीडियो "${cleanTitle}" सफलतापूर्वक अपडेट व सहेजा गया।`
        )
      );
      closeEditModal();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update video.');
    } finally {
      replaceAbortRef.current = null;
      setSavingEdit(false);
    }
  };

  const handleDeleteVideo = async (vid: GalleryVideo) => {
    if (!isAdmin) return;
    setDeletingId(vid.id);
    setUploadError('');
    setUploadStatus('');
    try {
      const savedViaExpress = await saveTempleMutation('deleteGalleryVideo', vid.id, {}, true);
      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            auth.currentUser.emailVerified &&
            isAuthorizedAdminEmail(auth.currentUser.email))
      );
      if (canWriteFirestore) {
        await deleteDoc(doc(db, 'videos', vid.id)).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (vid.videoUrl) await deleteRemoteMediaIfOwned(vid.videoUrl);
      if (vid.thumbnailUrl) await deleteRemoteMediaIfOwned(vid.thumbnailUrl);

      setConfirmDeleteId(null);
      await refreshPublicData();
      setUploadStatus(
        t(
          language,
          `Video "${vid.title}" permanently removed.`,
          `वीडियो "${vid.title}" सफलतापूर्वक हटाया गया।`
        )
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to delete video.');
    } finally {
      setDeletingId(null);
    }
  };

  const failedQueuedCount = stagedVideos.filter((v) => v.status === 'error').length;
  const readyQueuedCount = stagedVideos.filter((v) => v.status === 'pending' || v.status === 'error').length;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="border-b border-[#C59B38]/35 pb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {t(language, 'Aarti & Utsav Recordings', 'आरती एवं उत्सव वीडियो संग्रह')}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
            {t(language, 'Video Gallery', 'वीडियो गैलरी')}
          </h1>
          <p className="mt-2 text-base text-[#4B2A23]">
            {t(
              language,
              'Watch temple Aarti ceremonies, bhajan sandhyas, and festive highlights directly with responsive playback.',
              'मंदिर आरती, भजन संध्या और पर्व महोत्सव के वीडियो सीधे वेबसाइट पर देखें।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setGlobalLoop((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-4 py-2 border text-xs font-semibold transition-colors ${
              globalLoop
                ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                : 'bg-white text-[#4A0E17] border-[#C59B38]/40'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>
              {t(language, 'Loop Playback', 'लूप प्लेबैक')}:{' '}
              {globalLoop ? t(language, 'ON', 'चालू') : t(language, 'OFF', 'बंद')}
            </span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setUploadPanelOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {uploadPanelOpen
                    ? t(language, 'Hide Video Uploader', 'अपलोडर छुपाएँ')
                    : t(language, 'Upload Video (MP4/MOV/WEBM)', 'वीडियो अपलोड करें')}
                </span>
              </button>
              <Link
                to="/admin?tab=media"
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#4A0E17] text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{t(language, 'Batch Manager', 'बैच प्रबंधन')}</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {uploadStatus && (
        <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-4 py-3 text-sm font-medium flex items-center justify-between gap-2">
          <span>{uploadStatus}</span>
          <button type="button" onClick={() => setUploadStatus('')} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {uploadError && (
        <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-4 py-3 text-sm font-medium flex items-center justify-between gap-2">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError('')} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Dedicated Admin Video Upload & Publishing Studio */}
      {isAdmin && uploadPanelOpen && (
        <section className="bg-white border-2 border-[#C59B38] p-5 sm:p-6 space-y-5 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#C59B38]/30 pb-4">
            <div>
              <p className="text-[11px] uppercase tracking-widest font-bold text-[#8C2D19]">
                {t(language, 'Dedicated Video Upload Studio', 'समर्पित वीडियो अपलोड केंद्र')}
              </p>
              <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                {t(
                  language,
                  'Upload Temple Videos (MP4, MOV, WEBM up to 250 MB) or Add YouTube Link',
                  'मंदिर वीडियो अपलोड करें (MP4, MOV, WEBM 250 MB तक) या यूट्यूब लिंक जोड़ें'
                )}
              </h2>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F3EAD8] border border-[#C59B38]/40 text-xs">
              <button
                type="button"
                onClick={() => setUploadMode('file')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold ${
                  uploadMode === 'file' ? 'bg-[#4A0E17] text-[#F6DF9B]' : 'text-[#4A0E17]'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>{t(language, 'Upload Video File', 'वीडियो फ़ाइल अपलोड')}</span>
              </button>
              <button
                type="button"
                onClick={() => setUploadMode('youtube')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold ${
                  uploadMode === 'youtube' ? 'bg-[#4A0E17] text-[#F6DF9B]' : 'text-[#4A0E17]'
                }`}
              >
                <LinkIcon className="w-3.5 h-3.5" />
                <span>{t(language, 'YouTube Video Link', 'यूट्यूब वीडियो लिंक')}</span>
              </button>
            </div>
          </div>

          <div className="bg-[#F3EAD8] border border-[#C59B38]/40 px-3.5 py-2 text-[11px] text-[#4A0E17] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              {t(language, 'Active Video Upload Mode', 'सक्रिय वीडियो अपलोड माध्यम')}:
            </span>
            <span className="font-medium">{hostingLabel}</span>
          </div>

          {/* Album Organizer Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#FBF7EE] border border-[#C59B38]/35 p-3.5 text-xs">
            <div>
              <label className="block font-semibold text-[#4A0E17] mb-1">
                {t(language, 'Target Album Category', 'वीडियो एल्बम श्रेणी')}
              </label>
              <select
                value={uploadAlbumSelect}
                onChange={(e) => setUploadAlbumSelect(e.target.value)}
                disabled={uploadingVideo}
                className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white font-medium"
              >
                {STANDARD_VIDEO_ALBUMS.map((alb) => (
                  <option key={alb} value={alb}>
                    {alb}
                  </option>
                ))}
                <option value="__custom__">
                  {t(language, 'Other / Custom Album...', 'अन्य / कस्टम एल्बम...')}
                </option>
              </select>
            </div>
            {uploadAlbumSelect === '__custom__' && (
              <div>
                <label className="block font-semibold text-[#4A0E17] mb-1">
                  {t(language, 'Custom Album Name', 'कस्टम एल्बम का नाम')}
                </label>
                <input
                  type="text"
                  value={customAlbumInput}
                  onChange={(e) => setCustomAlbumInput(e.target.value)}
                  placeholder="e.g. Janmashtami Utsav"
                  className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                />
              </div>
            )}
          </div>

          {uploadMode === 'file' ? (
            <div className="space-y-4">
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
                multiple
                onChange={(e) => {
                  if (e.target.files) void stageVideoFiles(e.target.files);
                }}
                className="hidden"
              />

              {/* Drag & Drop + Browse Zone */}
              <div
                role="button"
                tabIndex={0}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!uploadingVideo) setDragOverPanel(true);
                }}
                onDragLeave={() => setDragOverPanel(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverPanel(false);
                  if (!uploadingVideo && e.dataTransfer.files?.length) {
                    void stageVideoFiles(e.dataTransfer.files);
                  }
                }}
                onClick={() => !uploadingVideo && videoInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (!uploadingVideo && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    videoInputRef.current?.click();
                  }
                }}
                className={`border-2 border-dashed p-7 text-center cursor-pointer transition-colors ${
                  uploadingVideo ? 'opacity-60 pointer-events-none' : ''
                } ${
                  dragOverPanel
                    ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                    : 'border-[#C59B38]/70 bg-[#FBF7EE] hover:bg-[#F3EAD8]'
                }`}
              >
                <Film className="w-9 h-9 text-[#E66C14] mx-auto mb-2" />
                <p className="text-sm font-bold text-[#2A0A10]">
                  {t(
                    language,
                    'Browse MP4 / MOV / WEBM Videos or Drag & Drop Multiple Videos Here',
                    'कंप्यूटर / मोबाइल से MP4, MOV, WEBM वीडियो चुनें या यहाँ ड्रैग एवं ड्रॉप करें'
                  )}
                </p>
                <p className="text-xs text-[#6E493E] mt-1">
                  {t(
                    language,
                    'Resumable chunked uploads up to 250 MB per video with automatic network retry and video preview before saving.',
                    'प्रति वीडियो 250 MB तक सुरक्षित रिज्यूमेबल अपलोड — सहेजने से पहले वीडियो पूर्वावलोकन एवं नेटवर्क पुनः प्रयास सहित।'
                  )}
                </p>
                <span className="mt-3 inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold">
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{t(language, 'Select Video Files', 'वीडियो फ़ाइलें चुनें')}</span>
                </span>
              </div>

              {/* Staged Video Queue with Preview, Size, Editable Title/Album, Progress & Remove */}
              {stagedVideos.length > 0 && (
                <div className="space-y-3 border border-[#C59B38]/40 bg-[#FBF7EE] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#4A0E17]">
                      {t(
                        language,
                        `Selected Videos Ready (${stagedVideos.length})`,
                        `अपलोड हेतु तैयार वीडियो (${stagedVideos.length})`
                      )}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {!uploadingVideo && (
                        <button
                          type="button"
                          onClick={clearAllStaged}
                          className="text-xs font-semibold text-[#991B1B] hover:underline"
                        >
                          {t(language, 'Clear All', 'सभी हटाएँ')}
                        </button>
                      )}
                      {failedQueuedCount > 0 && !uploadingVideo && (
                        <button
                          type="button"
                          onClick={() => void handleUploadQueuedVideos(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#B45309] hover:bg-[#92400e] text-white text-xs font-semibold"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>
                            {t(language, 'Retry Failed', 'असफल पुनः अपलोड')} ({failedQueuedCount})
                          </span>
                        </button>
                      )}
                      {uploadingVideo ? (
                        <button
                          type="button"
                          onClick={() => uploadAbortRef.current?.abort()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#DC2626] text-white text-xs font-semibold"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{t(language, 'Cancel Upload', 'अपलोड रोकें')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={readyQueuedCount === 0}
                          onClick={() => void handleUploadQueuedVideos(false)}
                          className="inline-flex items-center gap-2 px-5 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] disabled:opacity-50 text-white text-xs font-semibold"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{t(language, 'Upload & Publish Videos', 'वीडियो अपलोड एवं प्रकाशित करें')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3">
                    {stagedVideos.map((item) => (
                      <div
                        key={item.localId}
                        className="bg-white border border-[#C59B38]/40 p-3 grid grid-cols-1 md:grid-cols-12 gap-4 items-center"
                      >
                        <div className="md:col-span-4 aspect-video bg-black overflow-hidden border border-[#C59B38]/30">
                          <video
                            src={item.previewUrl}
                            controls
                            muted
                            playsInline
                            className="w-full h-full object-contain"
                          />
                        </div>

                        <div className="md:col-span-8 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#2A0A10] truncate max-w-xs">
                              {item.file.name}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono-nums px-2 py-0.5 bg-[#F3EAD8] text-[#4A0E17] font-semibold">
                                {formatFileSize(item.file.size)}
                              </span>
                              {item.status !== 'uploading' && (
                                <button
                                  type="button"
                                  onClick={() => removeStagedVideo(item.localId)}
                                  className="p-1 text-[#991B1B] hover:bg-[#FEE2E2]"
                                  aria-label={t(language, 'Remove staged video', 'वीडियो हटाएँ')}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              disabled={item.status === 'uploading' || item.status === 'done'}
                              value={item.title}
                              onChange={(e) =>
                                setStagedVideos((prev) =>
                                  prev.map((s) =>
                                    s.localId === item.localId ? { ...s, title: e.target.value } : s
                                  )
                                )
                              }
                              placeholder={t(language, 'Video Title', 'वीडियो शीर्षक')}
                              className="px-2.5 py-1.5 border border-[#C59B38]/40 bg-[#FBF7EE]"
                            />
                            <input
                              type="text"
                              disabled={item.status === 'uploading' || item.status === 'done'}
                              value={item.album}
                              onChange={(e) =>
                                setStagedVideos((prev) =>
                                  prev.map((s) =>
                                    s.localId === item.localId ? { ...s, album: e.target.value } : s
                                  )
                                )
                              }
                              placeholder={t(language, 'Album (Daily Aarti / Temple Festivals)', 'एल्बम')}
                              className="px-2.5 py-1.5 border border-[#C59B38]/40 bg-[#FBF7EE]"
                            />
                          </div>

                          <input
                            type="text"
                            disabled={item.status === 'uploading' || item.status === 'done'}
                            value={item.description}
                            onChange={(e) =>
                              setStagedVideos((prev) =>
                                prev.map((s) =>
                                  s.localId === item.localId
                                    ? { ...s, description: e.target.value }
                                    : s
                                )
                              )
                            }
                            placeholder={t(language, 'Brief description (optional)', 'संक्षिप्त विवरण (वैकल्पिक)')}
                            className="w-full px-2.5 py-1.5 border border-[#C59B38]/40 bg-[#FBF7EE]"
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-1.5 text-[#4A0E17] font-medium">
                              <input
                                type="checkbox"
                                disabled={item.status === 'uploading' || item.status === 'done'}
                                checked={item.loopPlayback}
                                onChange={(e) =>
                                  setStagedVideos((prev) =>
                                    prev.map((s) =>
                                      s.localId === item.localId
                                        ? { ...s, loopPlayback: e.target.checked }
                                        : s
                                    )
                                  )
                                }
                              />
                              <span>{t(language, 'Loop playback', 'लूप प्लेबैक')}</span>
                            </label>

                            <span className="font-mono-nums font-semibold text-[#4A0E17]">
                              {item.status === 'done'
                                ? t(language, 'Uploaded 100%', 'अपलोड पूर्ण 100%')
                                : item.status === 'uploading'
                                ? `${t(language, 'Uploading', 'अपलोड')}: ${item.progress}%`
                                : item.status === 'error'
                                ? t(language, 'Failed', 'असफल')
                                : t(language, 'Ready to upload', 'तैयार')}
                            </span>
                          </div>

                          {(item.status === 'uploading' || item.progress > 0) && (
                            <div className="w-full h-2 bg-[#E5DEC9]">
                              <div
                                className={`h-2 transition-all ${
                                  item.status === 'error'
                                    ? 'bg-[#DC2626]'
                                    : item.status === 'done'
                                    ? 'bg-[#16A34A]'
                                    : 'bg-[#E66C14]'
                                }`}
                                style={{ width: `${item.progress}%` }}
                              />
                            </div>
                          )}

                          {item.error && (
                            <p className="text-[11px] text-[#991B1B] font-medium">{item.error}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSaveYoutubeVideo} className="space-y-3 text-xs bg-[#FBF7EE] border border-[#C59B38]/35 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Video Title', 'वीडियो शीर्षक')}
                  </label>
                  <input
                    type="text"
                    required
                    value={ytFormTitle}
                    onChange={(e) => setYtFormTitle(e.target.value)}
                    placeholder="e.g. Sandhya Maha Aarti Highlights"
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'YouTube Video Link', 'यूट्यूब वीडियो लिंक')}
                  </label>
                  <input
                    type="url"
                    required
                    value={ytFormUrl}
                    onChange={(e) => setYtFormUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                </div>
              </div>
              <input
                type="text"
                value={ytFormDescription}
                onChange={(e) => setYtFormDescription(e.target.value)}
                placeholder={t(language, 'Description (optional)', 'विवरण (वैकल्पिक)')}
                className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 font-medium text-[#4A0E17]">
                  <input
                    type="checkbox"
                    checked={ytFormLoop}
                    onChange={(e) => setYtFormLoop(e.target.checked)}
                  />
                  <span>{t(language, 'Enable loop playback', 'लूप प्लेबैक चालू रखें')}</span>
                </label>
                <button
                  type="submit"
                  disabled={uploadingVideo}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold"
                >
                  <Check className="w-4 h-4" />
                  <span>{t(language, 'Publish YouTube Video', 'यूट्यूब वीडियो प्रकाशित करें')}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Album Filter Bar */}
      <div className="flex flex-wrap gap-2">
        {albums.map((album) => (
          <button
            key={album}
            type="button"
            onClick={() => setSelectedAlbum(album)}
            className={`px-4 py-2 text-xs font-semibold border transition-colors ${
              selectedAlbum === album
                ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                : 'bg-white text-[#4A0E17] border-[#C59B38]/35 hover:bg-[#F3EAD8]'
            }`}
          >
            {album === 'All Albums' ? t(language, 'All Albums', 'सभी एल्बम') : album}
          </button>
        ))}
      </div>

      {/* Video Grid */}
      {visibleVideos.length === 0 ? (
        <div className="bg-white border border-[#C59B38]/30 p-10 text-center text-sm text-[#5C3A31]">
          {t(language, 'No approved videos in this album yet.', 'इस एल्बम में अभी कोई वीडियो नहीं है।')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {visibleVideos.map((vid) => {
            const ytEmbed = toYoutubeEmbedUrl(vid.youtubeUrl);
            const hasUploadedFile = Boolean(vid.videoUrl && isValidSafeUrl(vid.videoUrl));
            const shouldLoop = globalLoop || vid.loopPlayback;

            return (
              <article
                key={vid.id}
                className="bg-white border border-[#C59B38]/40 overflow-hidden flex flex-col"
              >
                <div className="aspect-video bg-[#1A0408] relative">
                  {ytEmbed ? (
                    <iframe
                      src={ytEmbed}
                      title={vid.title}
                      className="w-full h-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : hasUploadedFile ? (
                    <ResolvedVideo
                      src={vid.videoUrl}
                      poster={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                      controls
                      loop={shouldLoop}
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <div className="relative w-full h-full">
                      <ResolvedImg
                        src={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                        fallbackSrc={EVENING_AARTI_IMAGE}
                        alt={vid.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-70"
                      />
                      <div className="absolute inset-0 bg-[#1A0408]/55 flex flex-col items-center justify-center p-6 text-center text-[#FBF7EE]">
                        <Video className="w-8 h-8 text-[#F6DF9B] mb-2" />
                        <p className="text-xs text-[#E8D5A7] max-w-sm">
                          {isAdmin
                            ? t(
                                language,
                                'Use "Replace / Upload Video" below to upload an MP4, MOV, or WEBM video or add a YouTube link.',
                                'MP4, MOV या WEBM वीडियो अपलोड करने अथवा यूट्यूब लिंक जोड़ने हेतु नीचे "वीडियो बदलें / अपलोड करें" पर क्लिक करें।'
                              )
                            : t(
                                language,
                                'Sacred video recording will be available for darshan playback soon.',
                                'पावन वीडियो दर्शन शीघ्र ही यहाँ उपलब्ध होगा।'
                              )}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Admin Dedicated Video Controls + Separate Cover Photo Picker */}
                {isAdmin && (
                  <div className="bg-[#3B0A12] border-t border-[#C59B38]/40 px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => openEditModal(vid)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>
                        {hasUploadedFile || ytEmbed
                          ? t(language, 'Replace / Edit Video', 'वीडियो बदलें / संपादित करें')
                          : t(language, 'Upload Video (MP4/MOV)', 'वीडियो अपलोड करें')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(vid)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#C59B38]/60 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] font-semibold"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{t(language, 'Details', 'विवरण')}</span>
                    </button>

                    {confirmDeleteId === vid.id ? (
                      <div className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingId === vid.id}
                          onClick={() => void handleDeleteVideo(vid)}
                          className="px-2.5 py-1.5 bg-[#DC2626] text-white font-semibold"
                        >
                          {deletingId === vid.id
                            ? t(language, 'Deleting...', 'हटा...')
                            : t(language, 'Confirm Delete', 'हटाएँ')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 border border-[#C59B38]/50 text-[#E8D5A7]"
                        >
                          {t(language, 'Cancel', 'रद्द')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(vid.id)}
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#DC2626]/60 bg-[#4A0E17] hover:bg-[#DC2626] text-[#F6DF9B] hover:text-white font-semibold"
                        title={t(language, 'Delete Video', 'वीडियो हटाएँ')}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t(language, 'Delete', 'हटाएँ')}</span>
                      </button>
                    )}
                  </div>
                )}

                <AdminImageControl
                  slotId={`video-thumb-${vid.id}`}
                  targetType="video"
                  targetId={vid.id}
                  label={`${t(language, 'Video Cover Photo', 'वीडियो कवर फ़ोटो')}: ${vid.title}`}
                  buttonLabel={t(language, 'Video Cover Photo Only', 'केवल कवर फ़ोटो बदलें')}
                  currentUrl={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                  compact
                />

                <div className="p-6 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8C2D19] font-medium">
                    <span>{vid.album}</span>
                    <div className="flex items-center gap-3">
                      {typeof vid.fileSize === 'number' && vid.fileSize > 0 && (
                        <span className="font-mono-nums text-[#6E493E]">
                          {formatFileSize(vid.fileSize)}
                        </span>
                      )}
                      {shouldLoop && <span>{t(language, 'Loop Enabled', 'लूप चालू')}</span>}
                    </div>
                  </div>
                  <h2 className="font-display text-xl font-bold text-[#2A0A10]">{vid.title}</h2>
                  <p className="text-sm text-[#4B2A23] leading-relaxed">{vid.description}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Per-Card Replace Video & Edit Metadata Modal (Admin Only) */}
      {isAdmin && editingVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t(language, 'Replace or Edit Video', 'वीडियो बदलें या संपादित करें')}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
        >
          <div className="bg-[#FBF7EE] text-[#2A0A10] border-2 border-[#C59B38] w-full max-w-2xl shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 flex items-center justify-between gap-4 border-b border-[#C59B38]/40 sticky top-0 z-10">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-[#F6DF9B]">
                  {t(language, 'Replace Video & Edit Details', 'वीडियो प्रतिस्थापन एवं विवरण संपादन')}
                </p>
                <h2 className="font-display text-lg font-bold">{editingVideo.title}</h2>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={closeEditModal}
                className="p-1.5 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17]"
                aria-label={t(language, 'Close', 'बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditedVideo} className="p-5 sm:p-6 space-y-5 text-xs">
              {editError && (
                <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 font-medium">
                  {editError}
                </div>
              )}

              {/* Replacement Video Dropzone & Preview */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setReplaceDragOver(true);
                }}
                onDragLeave={() => setReplaceDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setReplaceDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) acceptReplacementFile(file);
                }}
                className={`border-2 border-dashed p-5 text-center transition-colors ${
                  replaceDragOver
                    ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                    : 'border-[#C59B38]/65 bg-white'
                }`}
              >
                <input
                  ref={replaceInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) acceptReplacementFile(file);
                  }}
                  className="hidden"
                />

                {replacePreviewUrl && replaceFile ? (
                  <div className="space-y-3">
                    <video
                      src={replacePreviewUrl}
                      controls
                      playsInline
                      className="w-full max-h-60 bg-black mx-auto"
                    />
                    <p className="font-mono-nums font-semibold text-[#4A0E17]">
                      {replaceFile.name} ({formatFileSize(replaceFile.size)})
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => replaceInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4A0E17] text-[#F6DF9B] font-semibold"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{t(language, 'Choose Different Video', 'दूसरा वीडियो चुनें')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => {
                          if (replacePreviewUrl) URL.revokeObjectURL(replacePreviewUrl);
                          setReplaceFile(null);
                          setReplacePreviewUrl(null);
                          if (replaceInputRef.current) replaceInputRef.current.value = '';
                        }}
                        className="px-3.5 py-2 border border-[#991B1B]/40 text-[#991B1B] font-semibold"
                      >
                        {t(language, 'Remove Selection', 'चयन हटाएँ')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => replaceInputRef.current?.click()}
                    className="cursor-pointer py-2 space-y-2"
                  >
                    <Film className="w-8 h-8 text-[#E66C14] mx-auto" />
                    <p className="text-sm font-semibold text-[#2A0A10]">
                      {t(
                        language,
                        'Browse Replacement Video or Drag & Drop (MP4, MOV, WEBM up to 250 MB)',
                        'नया वीडियो चुनें या यहाँ ड्रैग करें (MP4, MOV, WEBM अधिकतम 250 MB)'
                      )}
                    </p>
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] text-[#F6DF9B] font-semibold"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t(language, 'Browse Video File', 'वीडियो फ़ाइल चुनें')}</span>
                    </button>
                  </div>
                )}
              </div>

              {savingEdit && replaceFile && (
                <div className="space-y-1">
                  <div className="w-full h-2.5 bg-[#E5DEC9]">
                    <div
                      className="h-2.5 bg-[#E66C14] transition-all"
                      style={{ width: `${replaceProgress}%` }}
                    />
                  </div>
                  <p className="font-mono-nums text-[#4A0E17] font-semibold">
                    {t(language, 'Uploading replacement video...', 'नया वीडियो अपलोड हो रहा है...')}{' '}
                    {replaceProgress}%
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white border border-[#C59B38]/35 p-4">
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Video Title', 'वीडियो शीर्षक')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Album', 'एल्बम')}
                  </label>
                  <input
                    type="text"
                    required
                    list="spm-video-albums"
                    value={editAlbum}
                    onChange={(e) => setEditAlbum(e.target.value)}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                  <datalist id="spm-video-albums">
                    {STANDARD_VIDEO_ALBUMS.map((alb) => (
                      <option key={alb} value={alb} />
                    ))}
                  </datalist>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Description', 'विवरण')}
                  </label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(
                      language,
                      'Or YouTube Video URL (Optional — plays when set)',
                      'या यूट्यूब वीडियो लिंक (वैकल्पिक)'
                    )}
                  </label>
                  <input
                    type="url"
                    value={editYoutubeUrl}
                    onChange={(e) => setEditYoutubeUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                </div>
                <label className="sm:col-span-2 inline-flex items-center gap-2 font-medium text-[#4A0E17]">
                  <input
                    type="checkbox"
                    checked={editLoopPlayback}
                    onChange={(e) => setEditLoopPlayback(e.target.checked)}
                  />
                  <span>{t(language, 'Loop playback automatically', 'लूप प्लेबैक चालू रखें')}</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#C59B38]/30">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {savingEdit
                      ? t(language, 'Saving...', 'सहेजा जा रहा है...')
                      : t(language, 'Save / Update Video', 'वीडियो सहेजें / अपडेट करें')}
                  </span>
                </button>
                {savingEdit && (
                  <button
                    type="button"
                    onClick={() => replaceAbortRef.current?.abort()}
                    className="px-4 py-2.5 bg-[#DC2626] text-white font-semibold"
                  >
                    {t(language, 'Cancel Upload', 'अपलोड रोकें')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={closeEditModal}
                  className="ml-auto px-4 py-2.5 border border-[#C59B38]/50 text-[#4B2A23] hover:bg-[#F3EAD8] font-semibold"
                >
                  {t(language, 'Cancel', 'रद्द करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

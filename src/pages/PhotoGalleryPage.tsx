import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Settings,
  Shuffle,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  isAuthorizedAdminEmail,
} from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminLoginBox } from '../components/AdminLoginBox';
import { AdminImageControl } from '../components/AdminImageControl';
import { DeityArtwork } from '../components/DeityArtwork';
import { EVENING_AARTI_IMAGE } from '../data/templeDefaults';
import { GalleryPhoto, GalleryVideo, SlideDurationSeconds } from '../types';
import {
  buildWebsiteSettingsFirestorePayload,
  clampString,
  detectDeviceSource,
  generateRecordId,
  isValidSafeUrl,
  toYoutubeEmbedUrl,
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
import { ResolvedImg, ResolvedVideo } from '../utils/mediaAssets';
import { t } from '../data/translations';

type MediaFilterTab = 'all' | 'photos' | 'videos';

type PlaylistItem =
  | {
      kind: 'photo';
      id: string;
      title: string;
      album: string;
      caption: string;
      imageUrl: string;
      thumbnailUrl: string;
      sortOrder: number;
    }
  | {
      kind: 'video';
      id: string;
      title: string;
      album: string;
      caption: string;
      videoUrl: string;
      youtubeUrl: string;
      thumbnailUrl: string;
      sortOrder: number;
    };

const SLIDE_DURATIONS: SlideDurationSeconds[] = [3, 5, 6, 10, 15];
const GRID_PAGE_SIZE = 24;

export function PhotoGalleryPage() {
  const {
    language,
    galleryPhotos,
    galleryVideos,
    websiteSettings,
    isAdmin,
    activeAdminProfile,
    saveTempleMutation,
    refreshPublicData,
  } = useTemple();

  const isFirebaseAdmin = Boolean(
    auth.currentUser &&
      auth.currentUser.emailVerified &&
      isAuthorizedAdminEmail(auth.currentUser.email)
  );

  const slideDurationSec: SlideDurationSeconds = websiteSettings.gallerySlideDuration || 6;

  const approvedPhotos = useMemo(
    () => galleryPhotos.filter((p) => p.status === 'approved'),
    [galleryPhotos]
  );
  const approvedVideos = useMemo(
    () => galleryVideos.filter((v) => v.status === 'approved'),
    [galleryVideos]
  );

  // Unified ordered playlist of Photos + Playable Videos
  const masterPlaylist = useMemo<PlaylistItem[]>(() => {
    const items: PlaylistItem[] = [];

    approvedPhotos.forEach((p, idx) => {
      items.push({
        kind: 'photo',
        id: p.id,
        title: p.title,
        album: p.album,
        caption: p.caption || '',
        imageUrl: p.imageUrl,
        thumbnailUrl: p.thumbnailUrl || p.imageUrl,
        sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : (idx + 1) * 10,
      });
    });

    approvedVideos.forEach((v, idx) => {
      const hasUploaded = Boolean(v.videoUrl && isValidSafeUrl(v.videoUrl));
      const hasYoutube = Boolean(toYoutubeEmbedUrl(v.youtubeUrl));
      if (!hasUploaded && !hasYoutube) return;
      items.push({
        kind: 'video',
        id: v.id,
        title: v.title,
        album: v.album,
        caption: v.description || '',
        videoUrl: v.videoUrl || '',
        youtubeUrl: v.youtubeUrl || '',
        thumbnailUrl: v.thumbnailUrl || EVENING_AARTI_IMAGE,
        sortOrder:
          typeof v.sortOrder === 'number'
            ? v.sortOrder
            : (approvedPhotos.length + idx + 1) * 10,
      });
    });

    return items.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [approvedPhotos, approvedVideos]);

  const albums = useMemo(() => {
    const set = new Set<string>();
    approvedPhotos.forEach((p) => set.add(p.album));
    approvedVideos.forEach((v) => set.add(v.album));
    return ['All Albums', ...Array.from(set)];
  }, [approvedPhotos, approvedVideos]);

  const [mediaTab, setMediaTab] = useState<MediaFilterTab>('all');
  const [selectedAlbum, setSelectedAlbum] = useState('All Albums');
  const [visibleLimit, setVisibleLimit] = useState(GRID_PAGE_SIZE);

  // Slideshow & Video Playback State
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [isRepeat, setIsRepeat] = useState(true);
  const [isShuffle, setIsShuffle] = useState(false);
  const [autoplayMutedNotice, setAutoplayMutedNotice] = useState(false);

  // Fullscreen State (Native Fullscreen API + CSS viewport fallback for iOS Safari)
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytIframeRef = useRef<HTMLIFrameElement>(null);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);
  const [savingDuration, setSavingDuration] = useState(false);

  // Direct Gallery Uploader (Always Visible Block, Admin Sign-In Enforced)
  const galleryUploadRef = useRef<HTMLInputElement>(null);
  const photoOnlyInputRef = useRef<HTMLInputElement>(null);
  const videoOnlyInputRef = useRef<HTMLInputElement>(null);
  const replaceVideoInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const replaceAbortRef = useRef<AbortController | null>(null);
  const [uploadPanelOpen, setUploadPanelOpen] = useState(true);
  const [uploadAlbum, setUploadAlbum] = useState('Temple Chronicles');
  const [uploadDragActive, setUploadDragActive] = useState(false);
  const [stagedMedia, setStagedMedia] = useState<
    Array<{
      id: string;
      file: File;
      kind: 'image' | 'video';
      previewUrl: string;
      fileHash: string;
      progress: number;
      status: 'pending' | 'uploading' | 'done' | 'error';
      error?: string;
    }>
  >([]);
  const stagedMediaRef = useRef(stagedMedia);
  stagedMediaRef.current = stagedMedia;
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [galleryUploadMsg, setGalleryUploadMsg] = useState('');
  const [galleryUploadErr, setGalleryUploadErr] = useState('');
  const [hostingLabel, setHostingLabel] = useState('Resumable Video Upload (up to 250 MB)');
  const [expressAvailable, setExpressAvailable] = useState(true);
  const [replaceTargetVideo, setReplaceTargetVideo] = useState<GalleryVideo | null>(null);
  const [replacingVideoId, setReplacingVideoId] = useState<string | null>(null);
  const [replaceVideoPct, setReplaceVideoPct] = useState(0);

  useEffect(() => {
    return () => {
      stagedMediaRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      uploadAbortRef.current?.abort();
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
  }, [isAdmin, uploadPanelOpen]);

  const existingPhotoHashes = useMemo(() => {
    const set = new Set<string>();
    galleryPhotos.forEach((p) => {
      if (!p.fileHash) return;
      if (!expressAvailable && p.imageUrl && p.imageUrl.startsWith('/uploads/media/')) return;
      set.add(p.fileHash);
    });
    return set;
  }, [expressAvailable, galleryPhotos]);

  const stageGalleryFiles = async (
    filesList: FileList | null,
    expectedKind?: 'image' | 'video'
  ) => {
    if (!filesList || filesList.length === 0) return;
    setGalleryUploadErr('');
    setGalleryUploadMsg('');

    const currentHashes = new Set(stagedMediaRef.current.map((s) => s.fileHash));
    const currentNames = new Set(
      stagedMediaRef.current.map((s) => `${s.file.name.toLowerCase()}:${s.file.size}`)
    );

    const next: typeof stagedMedia = [];
    const warnings: string[] = [];

    for (const file of Array.from(filesList).slice(0, 50)) {
      const check = validateMediaFile(file, expectedKind);
      if (!check.valid || !check.kind) {
        warnings.push(check.error || file.name);
        continue;
      }

      const nameKey = `${file.name.toLowerCase()}:${file.size}`;
      const hash = await computeFileFingerprint(file);

      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        warnings.push(
          t(language, `Skipped duplicate in queue: ${file.name}`, `डुप्लीकेट फ़ाइल छोड़ी गई: ${file.name}`)
        );
        continue;
      }

      if (check.kind === 'image' && existingPhotoHashes.has(hash)) {
        warnings.push(
          t(
            language,
            `Photo already exists in Temple Gallery: ${file.name}`,
            `यह फ़ोटो पहले से मंदिर गैलरी में मौजूद है: ${file.name}`
          )
        );
        continue;
      }

      currentHashes.add(hash);
      currentNames.add(nameKey);
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        kind: check.kind,
        previewUrl: URL.createObjectURL(file),
        fileHash: hash,
        progress: 0,
        status: 'pending',
      });
    }

    if (warnings.length > 0) {
      setGalleryUploadErr(warnings.slice(0, 3).join(' '));
    }

    if (next.length > 0) {
      setStagedMedia((prev) => [...prev, ...next]);
    }

    if (galleryUploadRef.current) galleryUploadRef.current.value = '';
    if (photoOnlyInputRef.current) photoOnlyInputRef.current.value = '';
    if (videoOnlyInputRef.current) videoOnlyInputRef.current.value = '';
  };

  const removeStagedMediaItem = (id: string) => {
    if (galleryUploading) return;
    setStagedMedia((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((s) => s.id !== id);
    });
  };

  const clearStagedMedia = () => {
    if (galleryUploading) return;
    stagedMediaRef.current.forEach((s) => URL.revokeObjectURL(s.previewUrl));
    setStagedMedia([]);
  };

  const handleGalleryDirectUpload = async (onlyFailed = false) => {
    if (!isAdmin || !activeAdminProfile) {
      setGalleryUploadErr(
        t(
          language,
          'Please sign in with an authorized Mandir Admin account first.',
          'फ़ोटो व वीडियो अपलोड करने के लिए पहले अधिकृत मंदिर एडमिन खाते से साइन इन करें।'
        )
      );
      return;
    }

    const targets = stagedMedia.filter((s) =>
      onlyFailed ? s.status === 'error' : s.status === 'pending' || s.status === 'error'
    );
    if (targets.length === 0) return;

    setGalleryUploadErr('');
    setGalleryUploadMsg('');
    setGalleryUploading(true);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    const uid = activeAdminProfile.uid;
    const device = detectDeviceSource();
    let maxOrder = masterPlaylist.reduce((m, item) => Math.max(m, item.sortOrder), 0);
    let success = 0;
    let failCount = 0;

    try {
      for (const item of targets) {
        if (controller.signal.aborted) break;

        setStagedMedia((prev) =>
          prev.map((s) =>
            s.id === item.id ? { ...s, status: 'uploading', progress: 6, error: undefined } : s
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
              setStagedMedia((prev) =>
                prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s))
              );
            },
            item.kind === 'video' ? 'temple_media/videos' : 'temple_media/photos',
            controller.signal
          );

          maxOrder += 10;
          const baseTitle = item.file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .trim()
            .slice(0, 80);
          const id = generateRecordId(uploaded.kind === 'video' ? 'VID' : 'PHO');
          const canWriteFirestore = Boolean(
            isFirebaseAdmin ||
              (auth.currentUser &&
                auth.currentUser.emailVerified &&
                isAuthorizedAdminEmail(auth.currentUser.email))
          );

          const safeAlbumRaw = (uploadAlbum || 'Temple Chronicles').trim();
          const safeAlbum = clampString(
            safeAlbumRaw.length >= 2 ? safeAlbumRaw : 'Temple Chronicles',
            80
          );

          if (uploaded.kind === 'image') {
            const docData: GalleryPhoto = {
              id,
              title: clampString(baseTitle.length >= 2 ? baseTitle : 'Temple Photograph', 120),
              album: safeAlbum,
              caption: '',
              imageUrl: clampString(uploaded.url, 600),
              thumbnailUrl: clampString(uploaded.thumbUrl || uploaded.url, 600),
              fileHash: clampString(uploaded.fileHash || item.fileHash, 80),
              sortOrder: Math.min(100000, Math.max(0, maxOrder)),
              fileSize: uploaded.size,
              mimeType: clampString(uploaded.mimeType || item.file.type || 'image/webp', 80),
              sourceDevice: clampString(device, 40),
              status: 'approved',
              isSliderFeatured: false,
              uploadedBy: uid,
            };
            const savedViaExpress = await saveTempleMutation(
              'upsertGalleryPhoto',
              id,
              docData as unknown as Record<string, unknown>,
              true
            );
            if (canWriteFirestore) {
              await setDoc(doc(db, 'gallery', id), {
                ...docData,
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
            const docData: GalleryVideo = {
              id,
              title: clampString(baseTitle.length >= 2 ? baseTitle : 'Temple Video', 120),
              album: safeAlbum,
              description: '',
              videoUrl: clampString(uploaded.url, 600),
              youtubeUrl: '',
              thumbnailUrl: clampString(uploaded.thumbUrl || EVENING_AARTI_IMAGE, 600),
              sortOrder: Math.min(100000, Math.max(0, maxOrder)),
              fileSize: uploaded.size,
              mimeType: clampString(uploaded.mimeType || item.file.type || 'video/mp4', 80),
              loopPlayback: true,
              status: 'approved',
              uploadedBy: uid,
            };
            const savedViaExpress = await saveTempleMutation(
              'upsertGalleryVideo',
              id,
              docData as unknown as Record<string, unknown>,
              true
            );
            if (canWriteFirestore) {
              await setDoc(doc(db, 'videos', id), {
                ...docData,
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

          setStagedMedia((prev) =>
            prev.map((s) =>
              s.id === item.id ? { ...s, status: 'done', progress: 100, error: undefined } : s
            )
          );
          success += 1;
        } catch (itemErr) {
          failCount += 1;
          const msg = itemErr instanceof Error ? itemErr.message : 'Upload failed.';
          setStagedMedia((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'error', error: msg } : s))
          );
          setGalleryUploadErr(msg);
          if (controller.signal.aborted) break;
        }
      }

      if (success > 0) {
        await refreshPublicData();
        setGalleryUploadMsg(
          t(
            language,
            `Uploaded and saved ${success} file(s) permanently to Temple Gallery.`,
            `${success} फ़ाइलें सफलतापूर्वक मंदिर गैलरी में सहेजी गईं।`
          )
        );
        if (failCount === 0) {
          stagedMediaRef.current.forEach((s) => URL.revokeObjectURL(s.previewUrl));
          setStagedMedia([]);
        } else {
          setStagedMedia((prev) => {
            prev.filter((s) => s.status === 'done').forEach((s) => URL.revokeObjectURL(s.previewUrl));
            return prev.filter((s) => s.status !== 'done');
          });
        }
      }
    } finally {
      uploadAbortRef.current = null;
      setGalleryUploading(false);
    }
  };

  const handleReplaceGridVideoFile = async (file: File) => {
    const target = replaceTargetVideo;
    if (!target || !isAdmin || !activeAdminProfile) return;

    const check = validateMediaFile(file, 'video');
    if (!check.valid) {
      setGalleryUploadErr(check.error || 'Please select a valid MP4, MOV, or WEBM video.');
      return;
    }

    setGalleryUploadErr('');
    setGalleryUploadMsg('');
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

      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            auth.currentUser.emailVerified &&
            isAuthorizedAdminEmail(auth.currentUser.email))
      );

      if (canWriteFirestore) {
        const ref = doc(db, 'videos', target.id);
        await updateDoc(ref, {
          videoUrl: nextVideoUrl,
          thumbnailUrl: nextThumbUrl,
          fileSize: uploaded.size,
          mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
          updatedAt: serverTimestamp(),
        })
          .catch(async () => {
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
          })
          .catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (oldVideoUrl && oldVideoUrl !== nextVideoUrl) {
        await deleteRemoteMediaIfOwned(oldVideoUrl);
      }

      await refreshPublicData();
      setGalleryUploadMsg(
        t(
          language,
          `Video "${target.title}" replaced (${formatFileSize(uploaded.size)}).`,
          `वीडियो "${target.title}" सफलतापूर्वक बदला गया (${formatFileSize(uploaded.size)})।`
        )
      );
    } catch (err) {
      setGalleryUploadErr(err instanceof Error ? err.message : 'Unable to replace video.');
    } finally {
      replaceAbortRef.current = null;
      setReplacingVideoId(null);
      setReplaceTargetVideo(null);
      setReplaceVideoPct(0);
    }
  };

  const isFullscreen = isNativeFullscreen || isCssFullscreen;

  const filteredPlaylist = useMemo(() => {
    if (selectedAlbum === 'All Albums') return masterPlaylist;
    const byAlbum = masterPlaylist.filter((m) => m.album === selectedAlbum);
    return byAlbum.length > 0 ? byAlbum : masterPlaylist;
  }, [masterPlaylist, selectedAlbum]);

  useEffect(() => {
    if (activeIndex >= filteredPlaylist.length) {
      setActiveIndex(0);
    }
  }, [filteredPlaylist.length, activeIndex]);

  const currentItem = filteredPlaylist[activeIndex] || null;

  const advanceNext = useCallback(() => {
    if (filteredPlaylist.length === 0) return;

    if (filteredPlaylist.length === 1) {
      if (currentItem?.kind === 'video' && videoRef.current) {
        if (isRepeat && isPlaying) {
          videoRef.current.currentTime = 0;
          videoRef.current.play().catch(() => {});
        } else {
          setIsPlaying(false);
        }
      }
      return;
    }

    if (isShuffle) {
      let nextIdx = activeIndex;
      while (nextIdx === activeIndex) {
        nextIdx = Math.floor(Math.random() * filteredPlaylist.length);
      }
      setActiveIndex(nextIdx);
      return;
    }

    if (activeIndex + 1 < filteredPlaylist.length) {
      setActiveIndex(activeIndex + 1);
    } else if (isRepeat) {
      setActiveIndex(0);
    } else {
      setIsPlaying(false);
    }
  }, [activeIndex, currentItem?.kind, filteredPlaylist.length, isPlaying, isRepeat, isShuffle]);

  const goPrevious = useCallback(() => {
    if (filteredPlaylist.length <= 1) return;
    setActiveIndex(
      (prev) => (prev - 1 + filteredPlaylist.length) % filteredPlaylist.length
    );
  }, [filteredPlaylist.length]);

  // PHOTO-ONLY timer: NEVER fires while a video is active
  useEffect(() => {
    if (!isPlaying || !currentItem || currentItem.kind !== 'photo') {
      return;
    }
    if (filteredPlaylist.length <= 1) return;

    const timer = window.setTimeout(() => {
      advanceNext();
    }, slideDurationSec * 1000);

    return () => window.clearTimeout(timer);
  }, [advanceNext, currentItem, filteredPlaylist.length, isPlaying, slideDurationSec]);

  // Native <video> playback & autoplay restriction handling
  useEffect(() => {
    if (!currentItem || currentItem.kind !== 'video' || !currentItem.videoUrl) return;
    const vidEl = videoRef.current;
    if (!vidEl) return;

    vidEl.muted = isMuted;

    if (isPlaying) {
      const playPromise = vidEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          // Browser blocked unmuted autoplay -> fallback cleanly to muted autoplay
          if (err instanceof Error && err.name === 'NotAllowedError') {
            vidEl.muted = true;
            setIsMuted(true);
            setAutoplayMutedNotice(true);
            vidEl.play().catch(() => {
              setIsPlaying(false);
            });
          }
        });
      }
    } else {
      vidEl.pause();
    }
  }, [currentItem, isMuted, isPlaying]);

  // Listen for YouTube embed completion (`playerState === 0`) when a YouTube video finishes
  useEffect(() => {
    if (!currentItem || currentItem.kind !== 'video' || !currentItem.youtubeUrl || currentItem.videoUrl) {
      return;
    }

    const handleYtMessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          info?: { playerState?: number };
        };
        if (parsed.event === 'infoDelivery' && parsed.info?.playerState === 0) {
          advanceNext();
        }
      } catch {
        // Ignore non-JSON postMessages
      }
    };

    window.addEventListener('message', handleYtMessage);
    return () => window.removeEventListener('message', handleYtMessage);
  }, [advanceNext, currentItem]);

  // Fullscreenchange listener & Escape handler
  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isCssFullscreen) {
        setIsCssFullscreen(false);
      } else if (e.key === 'ArrowRight') {
        advanceNext();
      } else if (e.key === 'ArrowLeft') {
        goPrevious();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [advanceNext, goPrevious, isCssFullscreen]);

  const toggleFullscreen = async () => {
    if (isFullscreen) {
      setIsCssFullscreen(false);
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      return;
    }

    const el = stageRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Fallback to CSS fixed-viewport full-screen (e.g. mobile Safari)
      }
    }
    setIsCssFullscreen(true);
  };

  const handleDurationChange = async (seconds: SlideDurationSeconds) => {
    if (!isAdmin) return;
    const validDuration: SlideDurationSeconds = SLIDE_DURATIONS.includes(seconds) ? seconds : 6;
    setSavingDuration(true);
    setGalleryUploadErr('');
    try {
      const savedViaExpress = await saveTempleMutation(
        'updateSettings',
        'main',
        { gallerySlideDuration: validDuration },
        true
      );
      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            auth.currentUser.emailVerified &&
            isAuthorizedAdminEmail(auth.currentUser.email))
      );
      if (canWriteFirestore) {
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
    } catch (err) {
      setGalleryUploadErr(err instanceof Error ? err.message : 'Unable to save delay timing.');
    } finally {
      setSavingDuration(false);
    }
  };

  // Filtered Grid Items (shows all approved photos + all approved videos matching filter)
  const gridItems = useMemo(() => {
    const combined: Array<
      | { kind: 'photo'; sortOrder: number; id: string; title: string; album: string; caption: string; imageUrl: string; thumbnailUrl: string }
      | { kind: 'video'; sortOrder: number; id: string; title: string; album: string; caption: string; videoUrl: string; youtubeUrl: string; thumbnailUrl: string }
    > = [];

    if (mediaTab === 'all' || mediaTab === 'photos') {
      approvedPhotos.forEach((p, idx) => {
        if (selectedAlbum !== 'All Albums' && p.album !== selectedAlbum) return;
        combined.push({
          kind: 'photo',
          id: p.id,
          title: p.title,
          album: p.album,
          caption: p.caption || '',
          imageUrl: p.imageUrl,
          thumbnailUrl: p.thumbnailUrl || p.imageUrl,
          sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : (idx + 1) * 10,
        });
      });
    }

    if (mediaTab === 'all' || mediaTab === 'videos') {
      approvedVideos.forEach((v, idx) => {
        if (selectedAlbum !== 'All Albums' && v.album !== selectedAlbum) return;
        combined.push({
          kind: 'video',
          id: v.id,
          title: v.title,
          album: v.album,
          caption: v.description || '',
          videoUrl: v.videoUrl || '',
          youtubeUrl: v.youtubeUrl || '',
          thumbnailUrl: v.thumbnailUrl || EVENING_AARTI_IMAGE,
          sortOrder:
            typeof v.sortOrder === 'number'
              ? v.sortOrder
              : (approvedPhotos.length + idx + 1) * 10,
        });
      });
    }

    return combined.sort((a, b) => a.sortOrder - b.sortOrder);
  }, [approvedPhotos, approvedVideos, mediaTab, selectedAlbum]);

  const visibleGridItems = useMemo(
    () => gridItems.slice(0, visibleLimit),
    [gridItems, visibleLimit]
  );

  const ytEmbedUrl = useMemo(() => {
    if (!currentItem || currentItem.kind !== 'video' || currentItem.videoUrl) return null;
    const base = toYoutubeEmbedUrl(currentItem.youtubeUrl);
    if (!base) return null;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}enablejsapi=1&autoplay=${isPlaying ? 1 : 0}&mute=${isMuted ? 1 : 0}`;
  }, [currentItem, isMuted, isPlaying]);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-10">
      {/* Header Section */}
      <div className="border-b border-[#C59B38]/35 pb-7 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {t(
              language,
              'Shri Prem Mandir · Photo & Video Archive',
              'श्री प्रेम मंदिर · फ़ोटो एवं वीडियो संग्रह'
            )}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
            {t(language, 'Temple Photo & Video Gallery', 'मंदिर फ़ोटो एवं वीडियो गैलरी')}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#4B2A23] max-w-3xl">
            {t(
              language,
              'Automatic mixed slideshow of temple darshan photographs and complete Aarti & festival videos. Click Full Screen for uninterrupted theater viewing.',
              'मंदिर दर्शन के चित्रों एवं संपूर्ण आरती व उत्सव वीडियो का स्वचालित स्लाइडशो। निरंतर दर्शन के लिए फ़ुल-स्क्रीन मोड का उपयोग करें।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
            <span>{t(language, 'Open Full-Screen Gallery', 'फ़ुल-स्क्रीन गैलरी खोलें')}</span>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setUploadPanelOpen((o) => !o)}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>{t(language, 'Photo & Video Upload Block', 'फ़ोटो व वीडियो अपलोड ब्लॉक')}</span>
              </button>

              <Link
                to="/admin?tab=media"
                className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#4A0E17] bg-[#F3EAD8] hover:bg-[#e5d8bc] text-[#4A0E17] text-xs font-semibold transition-colors"
              >
                <Settings className="w-4 h-4" />
                <span>{t(language, 'Batch Upload (Up to 500) & Reorder', 'बैच अपलोड (500 तक) एवं क्रम')}</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Dedicated Photo & Video Upload Option Block (Admin Only) */}
      {isAdmin && uploadPanelOpen && (
        <section className="bg-white border-2 border-[#C59B38] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-widest text-[#8C2D19] font-semibold">
                {t(language, 'Photo & Video Upload Option Block', 'फ़ोटो एवं वीडियो अपलोड विकल्प ब्लॉक')}
              </p>
              <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                {t(language, 'Upload Photos & Videos to Gallery', 'गैलरी में फ़ोटो एवं वीडियो अपलोड करें')}
              </h2>
              <p className="text-xs text-[#5C3A31] mt-0.5">
                {t(
                  language,
                  'Choose Photos or Videos (MP4, MOV, WEBM up to 250 MB) from PC/Mobile, or drag & drop files below.',
                  'कंप्यूटर/मोबाइल से फ़ोटो या 250 MB तक के MP4, MOV, WEBM वीडियो चुनें या नीचे फ़ाइलें ड्रैग व ड्रॉप करें।'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setUploadPanelOpen(false)}
              className="p-1.5 border border-[#C59B38]/40 text-[#4A0E17] hover:bg-[#F3EAD8]"
              aria-label={t(language, 'Minimize uploader', 'छुपाएँ')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-[#F3EAD8] border border-[#C59B38]/40 px-3 py-2 text-[11px] text-[#4A0E17] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              {t(language, 'Active Video Upload Mode', 'सक्रिय वीडियो अपलोड माध्यम')}:
            </span>
            <span className="font-medium">{hostingLabel}</span>
          </div>

          {!isAdmin && <AdminLoginBox compact />}

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-2">
              <label className="font-semibold text-[#4A0E17]">
                {t(language, 'Album Name:', 'एल्बम नाम:')}
              </label>
              <input
                type="text"
                value={uploadAlbum}
                onChange={(e) => setUploadAlbum(e.target.value)}
                className="px-3 py-1.5 border border-[#C59B38]/50 bg-[#FBF7EE] sm:w-52"
              />
            </div>

            <input
              ref={photoOnlyInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
              onChange={(e) => {
                void stageGalleryFiles(e.target.files, 'image');
              }}
              className="hidden"
            />
            <input
              ref={videoOnlyInputRef}
              type="file"
              multiple
              accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
              onChange={(e) => {
                void stageGalleryFiles(e.target.files, 'video');
              }}
              className="hidden"
            />
            <input
              ref={galleryUploadRef}
              type="file"
              multiple
              accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
              onChange={(e) => {
                void stageGalleryFiles(e.target.files);
              }}
              className="hidden"
            />

            <button
              type="button"
              disabled={galleryUploading}
              onClick={() => photoOnlyInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-60"
            >
              <ImageIcon className="w-4 h-4" />
              <span>{t(language, 'Select Multiple Photos', 'कई फ़ोटो चुनें')}</span>
            </button>

            <button
              type="button"
              disabled={galleryUploading}
              onClick={() => videoOnlyInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] font-semibold disabled:opacity-60"
            >
              <Film className="w-4 h-4" />
              <span>{t(language, 'Select Videos', 'वीडियो चुनें')}</span>
            </button>

            <button
              type="button"
              disabled={galleryUploading}
              onClick={() => galleryUploadRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 border border-[#4A0E17]/40 bg-[#F3EAD8] hover:bg-[#e5d8bc] text-[#4A0E17] font-semibold disabled:opacity-60"
            >
              <FolderOpen className="w-4 h-4" />
              <span>{t(language, 'Browse Both (PC / Mobile)', 'दोनों चुनें (PC / मोबाइल)')}</span>
            </button>
          </div>

          {galleryUploadErr && (
            <p className="text-xs bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3 py-2">
              {galleryUploadErr}
            </p>
          )}
          {galleryUploadMsg && (
            <p className="text-xs bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3 py-2 flex items-center gap-1.5">
              <Check className="w-4 h-4" />
              <span>{galleryUploadMsg}</span>
            </p>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setUploadDragActive(true);
            }}
            onDragLeave={() => setUploadDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setUploadDragActive(false);
              void stageGalleryFiles(e.dataTransfer.files);
            }}
            onClick={() => !galleryUploading && galleryUploadRef.current?.click()}
            className={`border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
              uploadDragActive
                ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                : 'border-[#C59B38]/65 bg-[#FBF7EE] hover:bg-[#F3EAD8]'
            }`}
          >
            <Upload className="w-7 h-7 text-[#4A0E17] mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#2A0A10]">
              {t(
                language,
                'Click to Browse or Drag & Drop Multiple Photos & Videos (up to 250 MB) Here to Preview Before Upload',
                'एक साथ कई फ़ोटो और 250 MB तक के वीडियो यहाँ क्लिक करके चुनें या ड्रैग करके छोड़ें (अपलोड से पहले प्रीव्यू देखें)'
              )}
            </p>
          </div>

          {/* Staged Preview Cards + Remove + Per-File Progress */}
          {stagedMedia.length > 0 && (
            <div className="border border-[#C59B38]/45 bg-[#FBF7EE] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#4A0E17]">
                  {t(
                    language,
                    `Selected Files Ready (${stagedMedia.length})`,
                    `अपलोड हेतु चयनित फ़ाइलें (${stagedMedia.length})`
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {!galleryUploading && (
                    <button
                      type="button"
                      onClick={clearStagedMedia}
                      className="px-3 py-1.5 border border-[#C59B38]/50 bg-white text-[#991B1B] font-semibold"
                    >
                      {t(language, 'Clear All', 'सभी हटाएँ')}
                    </button>
                  )}
                  {!galleryUploading && stagedMedia.some((s) => s.status === 'error') && (
                    <button
                      type="button"
                      onClick={() => void handleGalleryDirectUpload(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#B45309] hover:bg-[#92400e] text-white font-semibold"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t(language, 'Retry Failed', 'असफल पुनः प्रयास')}</span>
                    </button>
                  )}
                  {galleryUploading ? (
                    <button
                      type="button"
                      onClick={() => uploadAbortRef.current?.abort()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#DC2626] text-white font-semibold"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t(language, 'Cancel Upload', 'अपलोड रोकें')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!isAdmin || stagedMedia.every((s) => s.status === 'done')}
                      onClick={() => void handleGalleryDirectUpload(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t(language, 'Upload & Publish Selected Files', 'चयनित फ़ाइलें अपलोड करें')}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                {stagedMedia.map((item) => (
                  <div
                    key={item.id}
                    className="border border-[#C59B38]/45 bg-white overflow-hidden flex flex-col"
                  >
                    <div className="relative aspect-[4/3] bg-[#2B070D] flex items-center justify-center">
                      {item.kind === 'image' ? (
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <video
                          src={item.previewUrl}
                          muted
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      )}
                      <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-[#2B070D]/85 text-[#F6DF9B] text-[9px] font-semibold uppercase">
                        {item.kind}
                      </span>
                      {!galleryUploading && (
                        <button
                          type="button"
                          onClick={() => removeStagedMediaItem(item.id)}
                          className="absolute top-1 right-1 p-0.5 bg-[#DC2626] text-white"
                          aria-label={t(language, 'Remove file', 'हटाएँ')}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <div className="p-1.5 space-y-1">
                      <p className="text-[10px] font-semibold text-[#2A0A10] truncate">
                        {item.file.name}
                      </p>
                      <div className="w-full h-1.5 bg-[#E5DEC9]">
                        <div
                          className={`h-1.5 transition-all ${
                            item.status === 'error'
                              ? 'bg-[#DC2626]'
                              : item.status === 'done'
                              ? 'bg-[#16A34A]'
                              : 'bg-[#E66C14]'
                          }`}
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                      <p className="text-[9px] font-mono-nums text-[#5C3A31] flex justify-between">
                        <span>{formatFileSize(item.file.size)}</span>
                        <span>
                          {item.status === 'done'
                            ? '100%'
                            : item.status === 'uploading'
                            ? `${item.progress}%`
                            : item.status === 'error'
                            ? 'Error'
                            : 'Ready'}
                        </span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Unified Full-Screen Theater Slideshow Stage */}
      {currentItem && (
        <section
          ref={stageRef}
          className={
            isCssFullscreen
              ? 'fixed inset-0 z-50 bg-[#120306] text-[#FBF7EE] flex flex-col justify-between'
              : `bg-[#1B0509] text-[#FBF7EE] border-2 border-[#C59B38]/60 shadow-2xl flex flex-col ${
                  isNativeFullscreen ? 'h-screen w-screen justify-between' : ''
                }`
          }
          aria-label={t(language, 'Temple Gallery Slideshow Player', 'मंदिर गैलरी स्लाइडशो')}
        >
          {/* Top Stage Info Bar */}
          <div className="px-4 sm:px-6 py-3 bg-[#2B070D]/95 border-b border-[#C59B38]/30 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-[#F6DF9B]">
                <span className="px-2 py-0.5 bg-[#4A0E17] border border-[#C59B38]/40 font-semibold">
                  {currentItem.kind === 'photo'
                    ? t(language, `Photo · ${slideDurationSec}s`, `फ़ोटो · ${slideDurationSec} सेकंड`)
                    : t(language, 'Video · Full Playback', 'वीडियो · पूर्ण प्लेबैक')}
                </span>
                <span className="text-[#E8D5A7]/80 truncate">{currentItem.album}</span>
                <span className="font-mono-nums text-[#E8D5A7]/70">
                  {activeIndex + 1} / {filteredPlaylist.length}
                </span>
              </div>
              <h2 className="font-display text-base sm:text-xl font-bold text-[#FBF7EE] truncate mt-0.5">
                {currentItem.title}
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isAdmin && (
                <div className="hidden sm:flex items-center gap-1.5 bg-[#1B0509] border border-[#C59B38]/35 px-2.5 py-1 text-[11px]">
                  <span className="text-[#E8D5A7]">
                    {t(language, 'Photo Delay:', 'फ़ोटो समय:')}
                  </span>
                  {SLIDE_DURATIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      disabled={savingDuration}
                      onClick={() => handleDurationChange(sec)}
                      className={`px-1.5 py-0.5 font-mono-nums transition-colors ${
                        slideDurationSec === sec
                          ? 'bg-[#E66C14] text-white font-bold'
                          : 'text-[#F6DF9B]/80 hover:bg-[#4A0E17]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#C59B38]/50 bg-[#3B0A12] hover:bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{t(language, 'Exit Full Screen', 'फ़ुल-स्क्रीन बंद करें')}</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>{t(language, 'Full Screen', 'फ़ुल-स्क्रीन')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Center Display Viewport */}
          <div
            className={`relative flex items-center justify-center bg-black overflow-hidden ${
              isFullscreen ? 'flex-1 min-h-0' : 'h-[360px] sm:h-[480px] lg:h-[560px]'
            }`}
          >
            {currentItem.kind === 'photo' ? (
              <ResolvedImg
                key={currentItem.id}
                src={currentItem.imageUrl}
                alt={currentItem.title}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full w-auto h-auto object-contain transition-opacity duration-700"
              />
            ) : currentItem.videoUrl ? (
              <div className="relative w-full h-full flex items-center justify-center">
                <ResolvedVideo
                  ref={videoRef}
                  key={currentItem.id}
                  src={currentItem.videoUrl}
                  poster={currentItem.thumbnailUrl || undefined}
                  controls
                  playsInline
                  muted={isMuted}
                  autoPlay={isPlaying}
                  onEnded={advanceNext}
                  className="max-h-full max-w-full w-full h-full object-contain bg-black"
                />
                {autoplayMutedNotice && isMuted && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMuted(false);
                      setAutoplayMutedNotice(false);
                      if (videoRef.current) {
                        videoRef.current.muted = false;
                      }
                    }}
                    className="absolute top-4 right-4 z-20 inline-flex items-center gap-2 px-3.5 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold shadow-lg"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>{t(language, 'Tap to Unmute Audio', 'ध्वनि चालू करें')}</span>
                  </button>
                )}
              </div>
            ) : ytEmbedUrl ? (
              <iframe
                ref={ytIframeRef}
                key={currentItem.id}
                src={ytEmbedUrl}
                title={currentItem.title}
                onLoad={() => {
                  ytIframeRef.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: 'listening' }),
                    '*'
                  );
                }}
                className="w-full h-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : null}

            {/* Previous & Next Overlay Arrows */}
            {filteredPlaylist.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrevious}
                  className="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-2.5 sm:p-3 bg-[#2B070D]/80 hover:bg-[#4A0E17] border border-[#C59B38]/50 text-[#F6DF9B]"
                  aria-label={t(language, 'Previous item', 'पिछला')}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={advanceNext}
                  className="absolute right-3 top-1/2 -translate-y-1/2 z-10 p-2.5 sm:p-3 bg-[#2B070D]/80 hover:bg-[#4A0E17] border border-[#C59B38]/50 text-[#F6DF9B]"
                  aria-label={t(language, 'Next item', 'अगला')}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          {/* Bottom Controls Toolbar */}
          <div className="px-4 sm:px-6 py-3 bg-[#2B070D] border-t border-[#C59B38]/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {isPlaying ? t(language, 'Pause', 'रोकें') : t(language, 'Play', 'चलाएँ')}
                </span>
              </button>

              <button
                type="button"
                onClick={goPrevious}
                className="inline-flex items-center gap-1 px-3 py-2 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17] text-xs font-semibold"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>{t(language, 'Previous', 'पिछला')}</span>
              </button>

              <button
                type="button"
                onClick={advanceNext}
                className="inline-flex items-center gap-1 px-3 py-2 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17] text-xs font-semibold"
              >
                <span>{t(language, 'Next', 'अगला')}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMute = !isMuted;
                  setIsMuted(nextMute);
                  setAutoplayMutedNotice(false);
                  if (videoRef.current) videoRef.current.muted = nextMute;
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17] text-xs font-semibold"
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{isMuted ? t(language, 'Unmute', 'ध्वनि चालू') : t(language, 'Mute', 'म्यूट')}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsRepeat((r) => !r)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-semibold transition-colors ${
                  isRepeat
                    ? 'bg-[#4A0E17] border-[#C59B38] text-[#F6DF9B]'
                    : 'border-[#C59B38]/30 text-[#E8D5A7]/70 hover:bg-[#4A0E17]/50'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>{t(language, 'Repeat Playlist', 'दोहराएँ')}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsShuffle((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 border text-xs font-semibold transition-colors ${
                  isShuffle
                    ? 'bg-[#4A0E17] border-[#C59B38] text-[#F6DF9B]'
                    : 'border-[#C59B38]/30 text-[#E8D5A7]/70 hover:bg-[#4A0E17]/50'
                }`}
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>{t(language, 'Shuffle', 'शफ़ल')}</span>
              </button>
            </div>

            {currentItem.caption && (
              <p className="text-xs text-[#E8D5A7]/90 max-w-md truncate">{currentItem.caption}</p>
            )}
          </div>
        </section>
      )}

      {/* Filter Bar: Media Type Tabs + Album Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#C59B38]/25 pb-5">
        <div className="flex flex-wrap gap-1.5 p-1 bg-[#F3EAD8] border border-[#C59B38]/35 w-fit">
          <button
            type="button"
            onClick={() => {
              setMediaTab('all');
              setVisibleLimit(GRID_PAGE_SIZE);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition-colors ${
              mediaTab === 'all' ? 'bg-[#4A0E17] text-[#F6DF9B]' : 'text-[#4A0E17] hover:bg-white/60'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {t(language, 'All Media', 'सभी मीडिया')} ({approvedPhotos.length + approvedVideos.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMediaTab('photos');
              setVisibleLimit(GRID_PAGE_SIZE);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition-colors ${
              mediaTab === 'photos'
                ? 'bg-[#4A0E17] text-[#F6DF9B]'
                : 'text-[#4A0E17] hover:bg-white/60'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>
              {t(language, 'Photos', 'फ़ोटो')} ({approvedPhotos.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMediaTab('videos');
              setVisibleLimit(GRID_PAGE_SIZE);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold transition-colors ${
              mediaTab === 'videos'
                ? 'bg-[#4A0E17] text-[#F6DF9B]'
                : 'text-[#4A0E17] hover:bg-white/60'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>
              {t(language, 'Videos', 'वीडियो')} ({approvedVideos.length})
            </span>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {albums.map((album) => (
            <button
              key={album}
              type="button"
              onClick={() => {
                setSelectedAlbum(album);
                setVisibleLimit(GRID_PAGE_SIZE);
                setActiveIndex(0);
              }}
              className={`px-3.5 py-2 text-xs font-semibold border transition-colors ${
                selectedAlbum === album
                  ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                  : 'bg-white text-[#4A0E17] border-[#C59B38]/35 hover:bg-[#F3EAD8]'
              }`}
            >
              {album === 'All Albums' ? t(language, 'All Albums', 'सभी एल्बम') : album}
            </button>
          ))}
        </div>
      </div>

      {/* Progressive Lazy-Loaded Gallery Grid */}
      {visibleGridItems.length === 0 ? (
        <div className="bg-white border border-[#C59B38]/30 p-10 text-center text-sm text-[#5C3A31]">
          {t(language, 'No published media found in this selection.', 'इस श्रेणी में अभी कोई मीडिया उपलब्ध नहीं है।')}
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {visibleGridItems.map((item) => {
              const playlistIdx = filteredPlaylist.findIndex(
                (p) => p.kind === item.kind && p.id === item.id
              );

              const handleSelectForStage = () => {
                if (playlistIdx >= 0) {
                  setActiveIndex(playlistIdx);
                  setIsPlaying(true);
                  stageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              };

              return (
                <article
                  key={`${item.kind}-${item.id}`}
                  className="bg-white border border-[#C59B38]/35 overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={handleSelectForStage}
                    className="group relative aspect-[4/3] w-full bg-[#2B070D] overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-[#4A0E17]"
                  >
                    {item.kind === 'photo' ? (
                      <DeityArtwork
                        imageUrl={item.thumbnailUrl}
                        name={item.title}
                        hindiName={item.title}
                        className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <ResolvedImg
                        src={item.thumbnailUrl}
                        fallbackSrc={EVENING_AARTI_IMAGE}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    )}
                    <span className="absolute top-3 left-3 px-2 py-0.5 bg-[#2B070D]/85 border border-[#C59B38]/50 text-[#F6DF9B] text-[10px] font-semibold uppercase tracking-wider">
                      {item.kind === 'photo'
                        ? t(language, 'Photo', 'फ़ोटो')
                        : t(language, 'Video', 'वीडियो')}
                    </span>
                    {item.kind === 'video' ? (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/15 transition-colors">
                        <div className="w-12 h-12 bg-[#E66C14] text-white flex items-center justify-center shadow-lg">
                          <Play className="w-5 h-5 fill-current" />
                        </div>
                      </div>
                    ) : (
                      <div className="absolute top-3 right-3 p-2 bg-[#2B070D]/80 text-[#F6DF9B] opacity-0 group-hover:opacity-100 transition-opacity">
                        <Maximize2 className="w-4 h-4" />
                      </div>
                    )}
                  </button>

                  {isAdmin && (
                    <>
                      <AdminImageControl
                        slotId={
                          item.kind === 'photo' ? `gallery-${item.id}` : `video-thumb-${item.id}`
                        }
                        targetType={item.kind === 'photo' ? 'gallery' : 'video'}
                        targetId={item.id}
                        label={item.title}
                        buttonLabel={
                          item.kind === 'video'
                            ? t(language, 'Cover Photo Only', 'कवर फ़ोटो बदलें')
                            : undefined
                        }
                        currentUrl={item.kind === 'photo' ? item.imageUrl : item.thumbnailUrl}
                        compact
                      />
                      {item.kind === 'video' && (
                        <div className="bg-[#3B0A12] border-t border-[#C59B38]/30 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
                          <button
                            type="button"
                            disabled={replacingVideoId === item.id}
                            onClick={() => {
                              const rawVid = approvedVideos.find((v) => v.id === item.id);
                              if (!rawVid) return;
                              setReplaceTargetVideo(rawVid);
                              replaceVideoInputRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-60"
                          >
                            <Film className="w-3 h-3" />
                            <span>
                              {replacingVideoId === item.id
                                ? `${t(language, 'Uploading...', 'अपलोड...')} ${replaceVideoPct}%`
                                : item.videoUrl
                                ? t(language, 'Replace Video (250 MB)', 'वीडियो बदलें (250 MB)')
                                : t(language, 'Upload Video (MP4/MOV)', 'वीडियो अपलोड करें')}
                            </span>
                          </button>
                          {replacingVideoId === item.id && (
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
                    </>
                  )}

                  <div className="p-4 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-xs text-[#8C2D19] font-medium">{item.album}</p>
                      <h3 className="font-display text-base font-bold text-[#2A0A10] mt-0.5">
                        {item.title}
                      </h3>
                      {item.caption && (
                        <p className="mt-1 text-xs text-[#5C3A31] line-clamp-2">{item.caption}</p>
                      )}
                    </div>
                  </div>
                </article>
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
              if (file) void handleReplaceGridVideoFile(file);
            }}
            className="hidden"
          />

          {gridItems.length > visibleLimit && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + GRID_PAGE_SIZE)}
                className="px-6 py-3 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold tracking-wider uppercase transition-colors"
              >
                {t(
                  language,
                  `Load More (${gridItems.length - visibleLimit} remaining)`,
                  `और देखें (${gridItems.length - visibleLimit} शेष)`
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

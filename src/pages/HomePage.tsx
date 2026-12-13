import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  Bell,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Film,
  Flame,
  FolderOpen,
  HeartHandshake,
  Images,
  MapPin,
  Pause,
  Phone,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  isAuthorizedAdminEmail,
} from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminLoginBox } from '../components/AdminLoginBox';
import { AdminImageControl } from '../components/AdminImageControl';
import { DeityArtwork } from '../components/DeityArtwork';
import { LedFootfallCounter } from '../components/LedFootfallCounter';
import {
  DEFAULT_GALLERY_PHOTOS,
  DEFAULT_WEBSITE_SETTINGS,
  EVENING_AARTI_IMAGE,
  HERO_BANNER_IMAGE,
} from '../data/templeDefaults';
import {
  AARTI_HI_MAP,
  DEFAULT_SETTINGS_HI,
  DEITY_HI_MAP,
  FESTIVAL_HI_MAP,
  t,
} from '../data/translations';
import {
  FestivalEvent,
  GalleryPhoto,
  SlideDurationSeconds,
  TempleNotification,
} from '../types';
import { clampString, detectDeviceSource, generateRecordId, sanitizeId } from '../utils/templeUtils';
import {
  computeFileFingerprint,
  formatFileSize,
  generateImageThumbnail,
  uploadMediaWithProgress,
  validateMediaFile,
} from '../utils/mediaUpload';
import { ResolvedImg } from '../utils/mediaAssets';

const futureDate = (daysAhead: number) =>
  new Date(Date.now() + daysAhead * 86400000).toISOString().slice(0, 10);

export function HomePage() {
  const {
    language,
    websiteSettings,
    deities,
    festivals,
    galleryPhotos,
    galleryVideos,
    aartiList,
    notifications,
    visitorSummary,
    isAdmin,
    activeAdminProfile,
    openDonationModal,
    refreshPublicData,
    replaceWebsiteImage,
    saveTempleMutation,
  } = useTemple();

  const isFirebaseAdmin = Boolean(
    auth.currentUser &&
      auth.currentUser.emailVerified &&
      isAuthorizedAdminEmail(auth.currentUser.email)
  );

  const [showOldNotifications, setShowOldNotifications] = useState(false);

  // Latest Photos Browse + Drag & Drop / Gallery Drop State (Admin only)
  const latestPhotoInputRef = useRef<HTMLInputElement>(null);
  const wallpaperMultiInputRef = useRef<HTMLInputElement>(null);
  const [stagedLatestFiles, setStagedLatestFiles] = useState<
    Array<{
      id: string;
      file: File;
      previewUrl: string;
      fileHash: string;
      progress: number;
      status: 'pending' | 'uploading' | 'done' | 'error';
      error?: string;
    }>
  >([]);
  const stagedLatestRef = useRef(stagedLatestFiles);
  stagedLatestRef.current = stagedLatestFiles;
  const [latestUploading, setLatestUploading] = useState(false);
  const [latestFeedback, setLatestFeedback] = useState('');
  const [latestError, setLatestError] = useState('');
  const [latestDropActive, setLatestDropActive] = useState(false);
  const [heroDropActive, setHeroDropActive] = useState(false);
  const [dragDeityId, setDragDeityId] = useState<string | null>(null);
  const [deityDropError, setDeityDropError] = useState('');

  // Multi-Photo Wallpaper Slideshow Modal State
  const [wallpaperModalOpen, setWallpaperModalOpen] = useState(false);
  const [selectedSlideIds, setSelectedSlideIds] = useState<string[]>([]);
  const [stagedWallpaperFiles, setStagedWallpaperFiles] = useState<
    Array<{
      id: string;
      file: File;
      previewUrl: string;
      fileHash: string;
      progress: number;
      status: 'pending' | 'uploading' | 'done' | 'error';
      error?: string;
    }>
  >([]);
  const stagedWallpaperRef = useRef(stagedWallpaperFiles);
  stagedWallpaperRef.current = stagedWallpaperFiles;
  const [slideSpeedSec, setSlideSpeedSec] = useState<SlideDurationSeconds>(
    websiteSettings.gallerySlideDuration || 5
  );
  const [wallpaperSaving, setWallpaperSaving] = useState(false);
  const [wallpaperUploadPct, setWallpaperUploadPct] = useState(0);
  const [wallpaperErr, setWallpaperErr] = useState('');
  const [wallpaperSuccess, setWallpaperSuccess] = useState('');
  const [wallpaperDragOver, setWallpaperDragOver] = useState(false);

  useEffect(() => {
    return () => {
      stagedLatestRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      stagedWallpaperRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  // Inline Festival Manager State (Admin only)
  const [festivalEditorOpen, setFestivalEditorOpen] = useState(false);
  const [festivalForm, setFestivalForm] = useState<FestivalEvent>({
    id: '',
    title: '',
    hindiTitle: '',
    date: new Date().toISOString().slice(0, 10),
    time: '06:00 AM – 09:00 PM',
    category: 'Temple Utsav',
    description: '',
    imageUrl: '',
    isFeatured: true,
  });
  const [festivalSaving, setFestivalSaving] = useState(false);
  const [confirmDeleteFestId, setConfirmDeleteFestId] = useState<string | null>(null);

  // Inline Notification Manager State (Admin only)
  const [notifEditorOpen, setNotifEditorOpen] = useState(false);
  const [notifForm, setNotifForm] = useState<TempleNotification>({
    id: '',
    title: '',
    hindiTitle: '',
    programDate: futureDate(10),
    message: '',
    isArchived: false,
  });
  const [notifSaving, setNotifSaving] = useState(false);
  const [confirmDeleteNotifId, setConfirmDeleteNotifId] = useState<string | null>(null);

  const sliderSlides = useMemo(() => {
    const featured = galleryPhotos.filter((p) => p.status === 'approved' && p.isSliderFeatured);
    if (featured.length > 0) return featured;
    return [
      {
        id: 'hero-default',
        title: websiteSettings.templeName,
        caption: websiteSettings.tagline,
        imageUrl: websiteSettings.heroImageUrl,
      },
    ];
  }, [galleryPhotos, websiteSettings]);

  const [slideIndex, setSlideIndex] = useState(0);
  const [sliderPaused, setSliderPaused] = useState(false);
  const activeSlideDurationMs = (websiteSettings.gallerySlideDuration || 5) * 1000;

  useEffect(() => {
    if (sliderPaused || sliderSlides.length <= 1) return;
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % sliderSlides.length);
    }, activeSlideDurationMs);
    return () => window.clearInterval(timer);
  }, [activeSlideDurationMs, sliderPaused, sliderSlides.length]);

  const activeSlide = sliderSlides[slideIndex % sliderSlides.length];
  const approvedPhotos = useMemo(
    () => galleryPhotos.filter((p) => p.status === 'approved'),
    [galleryPhotos]
  );
  const latestHomePhotos = approvedPhotos.slice(0, 3);
  const approvedVideos = galleryVideos.filter((v) => v.status === 'approved').slice(0, 2);
  const activeNotifications = useMemo(
    () => notifications.filter((n) => !n.isArchived),
    [notifications]
  );
  const oldNotifications = useMemo(
    () => notifications.filter((n) => n.isArchived).slice(0, 25),
    [notifications]
  );

  const totalVisitors = visitorSummary.baseCount + visitorSummary.uniqueVisitors;
  const formattedTotalVisits = String(totalVisitors).padStart(6, '0');
  const cleanPhone = (websiteSettings.mobile || '+91 9935418739').replace(/\s+/g, '');
  const waDigits = (websiteSettings.whatsapp || '919935418739').replace(/[^0-9]/g, '');
  const waUrl = `https://wa.me/${waDigits.startsWith('91') ? waDigits : `91${waDigits}`}`;

  const isHi = language === 'hi';
  const heroTitle = isHi ? websiteSettings.hindiName : websiteSettings.templeName;
  const heroLocation =
    isHi && websiteSettings.location === DEFAULT_WEBSITE_SETTINGS.location
      ? DEFAULT_SETTINGS_HI.location
      : websiteSettings.location;
  const heroTagline =
    isHi && websiteSettings.tagline === DEFAULT_WEBSITE_SETTINGS.tagline
      ? DEFAULT_SETTINGS_HI.tagline
      : websiteSettings.tagline;
  const displayDarshanHours =
    isHi && websiteSettings.darshanHours === DEFAULT_WEBSITE_SETTINGS.darshanHours
      ? DEFAULT_SETTINGS_HI.darshanHours
      : websiteSettings.darshanHours;
  const displayWelcomeTitle =
    isHi && websiteSettings.welcomeTitle === DEFAULT_WEBSITE_SETTINGS.welcomeTitle
      ? DEFAULT_SETTINGS_HI.welcomeTitle
      : websiteSettings.welcomeTitle;
  const displayWelcomeMessage =
    isHi && websiteSettings.welcomeMessage === DEFAULT_WEBSITE_SETTINGS.welcomeMessage
      ? DEFAULT_SETTINGS_HI.welcomeMessage
      : websiteSettings.welcomeMessage;
  const displayContactPerson =
    isHi && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson;

  const existingPhotoHashes = useMemo(() => {
    const set = new Set<string>();
    galleryPhotos.forEach((p) => {
      if (p.fileHash) set.add(p.fileHash);
    });
    return set;
  }, [galleryPhotos]);

  // Open Multi-Photo Wallpaper & Slideshow Modal
  const openWallpaperSlideshowModal = () => {
    const currentlyFeaturedIds = approvedPhotos
      .filter((p) => p.isSliderFeatured)
      .map((p) => p.id);
    setSelectedSlideIds(currentlyFeaturedIds);
    stagedWallpaperRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setStagedWallpaperFiles([]);
    setSlideSpeedSec(websiteSettings.gallerySlideDuration || 5);
    setWallpaperErr('');
    setWallpaperSuccess('');
    setWallpaperUploadPct(0);
    setWallpaperModalOpen(true);
    if (wallpaperMultiInputRef.current) wallpaperMultiInputRef.current.value = '';
  };

  const closeWallpaperModal = () => {
    if (wallpaperSaving) return;
    stagedWallpaperRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setStagedWallpaperFiles([]);
    setWallpaperErr('');
    setWallpaperSuccess('');
    setWallpaperModalOpen(false);
  };

  const toggleGallerySlideSelection = (photoId: string) => {
    setWallpaperErr('');
    setSelectedSlideIds((prev) =>
      prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]
    );
  };

  const addStagedWallpaperFiles = async (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return;
    setWallpaperErr('');
    const currentHashes = new Set(stagedWallpaperRef.current.map((s) => s.fileHash));
    const currentNames = new Set(
      stagedWallpaperRef.current.map((s) => `${s.file.name.toLowerCase()}:${s.file.size}`)
    );

    const next: Array<{
      id: string;
      file: File;
      previewUrl: string;
      fileHash: string;
      progress: number;
      status: 'pending' | 'uploading' | 'done' | 'error';
      error?: string;
    }> = [];
    const warnings: string[] = [];

    for (const f of Array.from(filesList).slice(0, 25)) {
      const check = validateMediaFile(f, 'image');
      if (!check.valid) {
        warnings.push(check.error || f.name);
        continue;
      }
      const nameKey = `${f.name.toLowerCase()}:${f.size}`;
      const hash = await computeFileFingerprint(f);
      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        warnings.push(
          t(language, `Skipped duplicate in queue: ${f.name}`, `डुप्लीकेट फ़ोटो छोड़ी गई: ${f.name}`)
        );
        continue;
      }
      if (existingPhotoHashes.has(hash)) {
        warnings.push(
          t(
            language,
            `Already in Temple Gallery (select from Step 1 above): ${f.name}`,
            `यह फ़ोटो पहले से गैलरी में मौजूद है: ${f.name}`
          )
        );
        continue;
      }
      currentHashes.add(hash);
      currentNames.add(nameKey);
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        previewUrl: URL.createObjectURL(f),
        fileHash: hash,
        progress: 0,
        status: 'pending',
      });
    }

    if (warnings.length > 0) {
      setWallpaperErr(warnings.slice(0, 3).join(' '));
    }
    if (next.length > 0) {
      setStagedWallpaperFiles((prev) => [...prev, ...next]);
    }
    if (wallpaperMultiInputRef.current) wallpaperMultiInputRef.current.value = '';
  };

  const removeStagedWallpaperFile = (id: string) => {
    if (wallpaperSaving) return;
    setStagedWallpaperFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  // Save multi-selected Gallery photos + newly uploaded files into Hero Slideshow
  const handleSaveWallpaperSlideshow = async () => {
    if (!isAdmin || !activeAdminProfile) {
      setWallpaperErr(
        t(
          language,
          'Please sign in with an authorized Mandir Admin account first.',
          'स्लाइडशो सहेजने के लिए पहले अधिकृत मंदिर एडमिन खाते से साइन इन करें।'
        )
      );
      return;
    }
    if (selectedSlideIds.length === 0 && stagedWallpaperFiles.length === 0) {
      setWallpaperErr(
        t(
          language,
          'Please select at least 1 photo from the Gallery or browse photos from your device.',
          'कृपया गैलरी से कम से कम 1 फ़ोटो चुनें या अपने डिवाइस से फ़ोटो अपलोड करें।'
        )
      );
      return;
    }

    setWallpaperSaving(true);
    setWallpaperErr('');
    setWallpaperSuccess('');
    setWallpaperUploadPct(5);

    const uid = activeAdminProfile.uid;
    const device = detectDeviceSource();

    try {
      // 1. Upload any newly selected PC/Mobile photos first with per-photo progress
      const uploadedNewPhotos: GalleryPhoto[] = [];
      for (let i = 0; i < stagedWallpaperFiles.length; i++) {
        const item = stagedWallpaperFiles[i];
        setStagedWallpaperFiles((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'uploading', progress: 8 } : s))
        );
        try {
          const thumbFile = await generateImageThumbnail(item.file, 480);
          const uploaded = await uploadMediaWithProgress(item.file, thumbFile, (pct) => {
            setStagedWallpaperFiles((prev) =>
              prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s))
            );
            setWallpaperUploadPct(
              Math.round(((i + pct / 100) / Math.max(1, stagedWallpaperFiles.length)) * 85)
            );
          });
          setStagedWallpaperFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'done', progress: 100 } : s))
          );

          const newId = generateRecordId('PHO');
          const baseTitle = item.file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .slice(0, 80);
          uploadedNewPhotos.push({
            id: newId,
            title: clampString(baseTitle || 'Temple Wallpaper Slide', 120),
            album: 'Temple Chronicles',
            caption: 'Hero Wallpaper Slideshow',
            imageUrl: clampString(uploaded.url, 600),
            thumbnailUrl: clampString(uploaded.thumbUrl || uploaded.url, 600),
            fileHash: clampString(uploaded.fileHash || item.fileHash, 80),
            sortOrder: Math.min(100000, Math.max(0, selectedSlideIds.length + i + 1)),
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || item.file.type || 'image/webp', 80),
            sourceDevice: clampString(device, 40),
            status: 'approved',
            isSliderFeatured: true,
            uploadedBy: uid,
          });
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : 'Upload failed';
          setStagedWallpaperFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'error', error: msg } : s))
          );
          throw itemErr;
        }
      }

      // 2. Always persist across BOTH Admin 1 and OTP Admin 2 via backend temple state
      const validDuration: SlideDurationSeconds = ([3, 5, 6, 10, 15] as SlideDurationSeconds[]).includes(
        slideSpeedSec
      )
        ? slideSpeedSec
        : 6;
      const selectedSet = new Set(selectedSlideIds);
      let nonFeaturedCursor = selectedSlideIds.length + uploadedNewPhotos.length + 1;
      let anyExpressSaved = false;

      for (const photo of approvedPhotos) {
        const isSel = selectedSet.has(photo.id);
        const nextOrder = isSel ? selectedSlideIds.indexOf(photo.id) + 1 : nonFeaturedCursor++;
        const ok = await saveTempleMutation(
          'upsertGalleryPhoto',
          photo.id,
          {
            isSliderFeatured: isSel,
            sortOrder: Math.min(100000, Math.max(0, nextOrder)),
            status: isSel ? 'approved' : photo.status || 'approved',
            isUpdateOnly: true,
          },
          true
        );
        if (ok) anyExpressSaved = true;
      }
      for (const photo of uploadedNewPhotos) {
        const ok = await saveTempleMutation(
          'upsertGalleryPhoto',
          photo.id,
          photo as unknown as Record<string, unknown>,
          true
        );
        if (ok) anyExpressSaved = true;
      }

      const firstSelectedPhoto =
        selectedSlideIds.length > 0
          ? approvedPhotos.find((p) => p.id === selectedSlideIds[0])
          : uploadedNewPhotos[0];
      const primaryHeroUrl = clampString(
        firstSelectedPhoto?.imageUrl || websiteSettings.heroImageUrl || HERO_BANNER_IMAGE,
        500
      );

      const settingsSavedExpress = await saveTempleMutation(
        'updateSettings',
        'main',
        { heroImageUrl: primaryHeroUrl, gallerySlideDuration: validDuration },
        true
      );
      if (settingsSavedExpress) anyExpressSaved = true;

      // 3. Also sync Firestore when signed in as verified Firebase Admin
      if (isFirebaseAdmin) {
        try {
          const existingSnap = await getDocs(collection(db, 'gallery'));
          const existingIds = new Set(existingSnap.docs.map((d) => d.id));
          const existingMap = new Map(
            existingSnap.docs.map((d) => [d.id, d.data() as GalleryPhoto])
          );
          const batch = writeBatch(db);

          if (existingSnap.empty) {
            DEFAULT_GALLERY_PHOTOS.forEach((def, idx) => {
              const isSel = selectedSet.has(def.id);
              const slideOrder = isSel
                ? selectedSlideIds.indexOf(def.id) + 1
                : selectedSlideIds.length + uploadedNewPhotos.length + idx + 1;
              batch.set(doc(db, 'gallery', def.id), {
                id: def.id,
                title: clampString(def.title || 'Temple Photograph', 120),
                album: clampString(def.album || 'Temple Chronicles', 80),
                caption: clampString(def.caption || '', 400),
                imageUrl: clampString(def.imageUrl, 600),
                thumbnailUrl: clampString(def.thumbnailUrl || def.imageUrl, 600),
                sortOrder: Math.min(100000, Math.max(0, slideOrder)),
                sourceDevice: clampString(def.sourceDevice || 'Temple Archive', 40),
                status: 'approved',
                isSliderFeatured: isSel,
                uploadedBy: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            });
          } else {
            let cursorFs = selectedSlideIds.length + uploadedNewPhotos.length + 1;
            existingIds.forEach((docId) => {
              const isSel = selectedSet.has(docId);
              const nextOrder = isSel
                ? selectedSlideIds.indexOf(docId) + 1
                : cursorFs++;
              const prevDoc = existingMap.get(docId);
              batch.update(doc(db, 'gallery', docId), {
                isSliderFeatured: isSel,
                sortOrder: Math.min(100000, Math.max(0, nextOrder)),
                status: isSel ? 'approved' : prevDoc?.status || 'approved',
                updatedAt: serverTimestamp(),
              });
            });

            selectedSlideIds.forEach((id, idx) => {
              if (!existingIds.has(id)) {
                const fallback =
                  approvedPhotos.find((p) => p.id === id) ||
                  DEFAULT_GALLERY_PHOTOS.find((p) => p.id === id);
                if (fallback) {
                  batch.set(doc(db, 'gallery', fallback.id), {
                    id: fallback.id,
                    title: clampString(fallback.title || 'Temple Photograph', 120),
                    album: clampString(fallback.album || 'Temple Chronicles', 80),
                    caption: clampString(fallback.caption || '', 400),
                    imageUrl: clampString(fallback.imageUrl, 600),
                    thumbnailUrl: clampString(fallback.thumbnailUrl || fallback.imageUrl, 600),
                    sortOrder: idx + 1,
                    sourceDevice: clampString(fallback.sourceDevice || 'Temple Archive', 40),
                    status: 'approved',
                    isSliderFeatured: true,
                    uploadedBy: uid,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              }
            });
          }

          uploadedNewPhotos.forEach((photo) => {
            batch.set(doc(db, 'gallery', photo.id), {
              ...photo,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });

          batch.set(doc(db, 'website_settings', 'main'), {
            templeName: clampString(websiteSettings.templeName || 'Shri Prem Mandir', 120),
            hindiName: clampString(websiteSettings.hindiName || 'श्री प्रेम मंदिर', 120),
            tagline: clampString(websiteSettings.tagline, 200),
            location: clampString(websiteSettings.location || 'Mataji Park Dabouli', 200),
            welcomeTitle: clampString(websiteSettings.welcomeTitle, 180),
            welcomeMessage: clampString(websiteSettings.welcomeMessage, 2000),
            aboutHistory: clampString(websiteSettings.aboutHistory, 4000),
            darshanHours: clampString(websiteSettings.darshanHours, 200),
            contactPerson: clampString(websiteSettings.contactPerson || 'Manish Sharma', 100),
            mobile: clampString(websiteSettings.mobile || '9935418739', 30),
            whatsapp: clampString(websiteSettings.whatsapp, 30),
            liveDarshanYoutubeUrl: clampString(websiteSettings.liveDarshanYoutubeUrl, 500),
            liveDarshanActive: Boolean(websiteSettings.liveDarshanActive),
            heroImageUrl: primaryHeroUrl,
            aartiBannerUrl: clampString(websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE, 500),
            gallerySlideDuration: validDuration,
            updatedAt: serverTimestamp(),
          });

          await batch.commit();
        } catch (fsErr) {
          if (!anyExpressSaved) throw fsErr;
        }
      } else if (!anyExpressSaved) {
        throw new Error(
          'Please sign in with an authorized Mandir Gmail account to save wallpaper slides.'
        );
      }
      setWallpaperUploadPct(100);
      await refreshPublicData();
      setSlideIndex(0);
      setSliderPaused(false);

      const totalCount = selectedSlideIds.length + uploadedNewPhotos.length;
      setWallpaperSuccess(
        t(
          language,
          `${totalCount} wallpaper photo(s) activated in Hero Slideshow (${slideSpeedSec}s per slide).`,
          `${totalCount} वॉलपेपर फ़ोटो होम स्लाइडशो में सक्रिय हो गईं (${slideSpeedSec} सेकंड प्रति फ़ोटो)।`
        )
      );
      window.setTimeout(() => {
        closeWallpaperModal();
      }, 950);
    } catch (err) {
      setWallpaperErr(
        err instanceof Error ? err.message : 'Unable to save wallpaper slideshow.'
      );
    } finally {
      setWallpaperSaving(false);
    }
  };

  // Quick drop files directly onto Hero banner opens Multi-Photo Slideshow Modal with staged previews
  const handleHeroFileDirect = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    openWallpaperSlideshowModal();
    void addStagedWallpaperFiles(files);
  };

  // Stage multiple photos for Home Latest Photos with preview, remove, & duplicate detection
  const stageLatestPhotoFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLatestError('');
    setLatestFeedback('');

    const currentHashes = new Set(stagedLatestRef.current.map((s) => s.fileHash));
    const currentNames = new Set(
      stagedLatestRef.current.map((s) => `${s.file.name.toLowerCase()}:${s.file.size}`)
    );

    const added: typeof stagedLatestFiles = [];
    const warnings: string[] = [];

    for (const f of Array.from(files).slice(0, 20)) {
      const check = validateMediaFile(f, 'image');
      if (!check.valid) {
        warnings.push(check.error || f.name);
        continue;
      }
      const nameKey = `${f.name.toLowerCase()}:${f.size}`;
      const hash = await computeFileFingerprint(f);
      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        warnings.push(
          t(language, `Skipped duplicate in queue: ${f.name}`, `डुप्लीकेट फ़ोटो छोड़ी गई: ${f.name}`)
        );
        continue;
      }
      if (existingPhotoHashes.has(hash)) {
        warnings.push(
          t(
            language,
            `Already in Temple Gallery (click "+ Feature" below instead): ${f.name}`,
            `यह फ़ोटो पहले से गैलरी में मौजूद है: ${f.name}`
          )
        );
        continue;
      }
      currentHashes.add(hash);
      currentNames.add(nameKey);
      added.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        previewUrl: URL.createObjectURL(f),
        fileHash: hash,
        progress: 0,
        status: 'pending',
      });
    }

    if (warnings.length > 0) {
      setLatestError(warnings.slice(0, 3).join(' '));
    }
    if (added.length > 0) {
      setStagedLatestFiles((prev) => [...prev, ...added]);
    }
    if (latestPhotoInputRef.current) latestPhotoInputRef.current.value = '';
  };

  const removeStagedLatestFile = (id: string) => {
    if (latestUploading) return;
    setStagedLatestFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  // Upload staged Latest Photos with individual progress bars and publish permanently
  const handleUploadStagedLatestPhotos = async () => {
    if (!isAdmin || !activeAdminProfile) return;
    const targets = stagedLatestFiles.filter((s) => s.status === 'pending' || s.status === 'error');
    if (targets.length === 0) return;

    setLatestError('');
    setLatestFeedback('');
    setLatestUploading(true);

    const uid = activeAdminProfile.uid;
    const device = detectDeviceSource();
    const minOrder = galleryPhotos.reduce(
      (min, p) => Math.min(min, typeof p.sortOrder === 'number' ? p.sortOrder : 10),
      10
    );

    let uploadedCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        const item = targets[i];
        setStagedLatestFiles((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'uploading', progress: 8 } : s))
        );
        try {
          const thumbFile = await generateImageThumbnail(item.file, 480);
          const uploaded = await uploadMediaWithProgress(item.file, thumbFile, (pct) => {
            setStagedLatestFiles((prev) =>
              prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s))
            );
          });

          const photoId = generateRecordId('PHO');
          const baseTitle = item.file.name
            .replace(/\.[^/.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .slice(0, 80);
          const newPhoto: GalleryPhoto = {
            id: photoId,
            title: clampString(baseTitle || 'Temple Photograph', 120),
            album: 'Temple Chronicles',
            caption: 'Published to Latest Photos & Temple Gallery',
            imageUrl: clampString(uploaded.url, 600),
            thumbnailUrl: clampString(uploaded.thumbUrl || uploaded.url, 600),
            fileHash: clampString(uploaded.fileHash || item.fileHash, 80),
            sortOrder: Math.min(100000, Math.max(0, minOrder - (targets.length - i))),
            fileSize: uploaded.size,
            mimeType: clampString(uploaded.mimeType || item.file.type || 'image/webp', 80),
            sourceDevice: clampString(device, 40),
            status: 'approved',
            isSliderFeatured: false,
            uploadedBy: uid,
          };
          const savedViaExpress = await saveTempleMutation(
            'upsertGalleryPhoto',
            photoId,
            newPhoto as unknown as Record<string, unknown>,
            true
          );
          if (isFirebaseAdmin) {
            await setDoc(doc(db, 'gallery', photoId), {
              ...newPhoto,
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

          setStagedLatestFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'done', progress: 100 } : s))
          );
          uploadedCount += 1;
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : 'Upload failed.';
          setStagedLatestFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'error', error: msg } : s))
          );
          throw itemErr;
        }
      }

      await refreshPublicData();
      setStagedLatestFiles((prev) => {
        prev.forEach((s) => URL.revokeObjectURL(s.previewUrl));
        return [];
      });
      setLatestFeedback(
        t(
          language,
          `Uploaded ${uploadedCount} photo(s) permanently to Latest Photos & Gallery.`,
          `${uploadedCount} फ़ोटो सफलतापूर्वक नवीनतम फ़ोटो एवं गैलरी में सहेजी गईं।`
        )
      );
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setLatestUploading(false);
      if (latestPhotoInputRef.current) latestPhotoInputRef.current.value = '';
    }
  };

  // Promote an existing Gallery photo into Latest Photos on Home (via drag & drop or click)
  const handlePromoteGalleryPhoto = async (photoId: string) => {
    if (!isAdmin || !activeAdminProfile) return;
    setLatestError('');
    setLatestFeedback('');
    const target = galleryPhotos.find((p) => p.id === photoId);
    if (!target) return;

    const minOrder = galleryPhotos.reduce(
      (min, p) => Math.min(min, typeof p.sortOrder === 'number' ? p.sortOrder : 10),
      10
    );

    const nextOrder = Math.max(0, minOrder - 1);
    try {
      const savedViaExpress = await saveTempleMutation(
        'upsertGalleryPhoto',
        photoId,
        { sortOrder: nextOrder, status: 'approved', isUpdateOnly: true },
        true
      );
      if (isFirebaseAdmin) {
        const ref = doc(db, 'gallery', photoId);
        const snap = await getDoc(ref).catch(() => null);
        if (snap && snap.exists()) {
          await updateDoc(ref, {
            sortOrder: nextOrder,
            status: 'approved',
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            id: target.id,
            title: clampString(target.title || 'Temple Photograph', 120),
            album: clampString(target.album || 'Temple Chronicles', 80),
            caption: clampString(target.caption || '', 400),
            imageUrl: clampString(target.imageUrl, 600),
            thumbnailUrl: clampString(target.thumbnailUrl || target.imageUrl, 600),
            sortOrder: nextOrder,
            sourceDevice: clampString(target.sourceDevice || 'Temple Archive', 40),
            status: 'approved',
            isSliderFeatured: Boolean(target.isSliderFeatured),
            uploadedBy: target.uploadedBy || activeAdminProfile.uid,
            createdAt: target.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      }
      await refreshPublicData();
      setLatestFeedback(
        t(
          language,
          `"${target.title}" brought from Gallery to Latest Photos.`,
          `"${target.title}" को गैलरी से नवीनतम फ़ोटो में लाया गया।`
        )
      );
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to promote gallery photo.');
    }
  };

  // Festival Add/Edit/Delete Handlers (Inline Home Admin)
  const handleSaveFestival = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const cleanTitle = clampString(festivalForm.title.trim(), 140);
    if (cleanTitle.length < 2) return;

    setFestivalSaving(true);
    const id = festivalForm.id ? sanitizeId(festivalForm.id) : generateRecordId('FEST');
    const festPayload = {
      id,
      title: cleanTitle,
      hindiTitle: clampString(festivalForm.hindiTitle, 140),
      date: clampString(festivalForm.date || new Date().toISOString().slice(0, 10), 40),
      time: clampString(festivalForm.time || '06:00 AM – 09:00 PM', 60),
      category: clampString(festivalForm.category || 'Temple Utsav', 60),
      description: clampString(festivalForm.description, 1000),
      imageUrl: clampString(festivalForm.imageUrl || HERO_BANNER_IMAGE, 500),
      isFeatured: Boolean(festivalForm.isFeatured),
    };
    try {
      const savedViaExpress = await saveTempleMutation('upsertFestival', id, festPayload, true);
      if (isFirebaseAdmin) {
        const ref = doc(db, 'festivals', id);
        const existingSnap = await getDoc(ref).catch(() => null);
        if (existingSnap && existingSnap.exists()) {
          await updateDoc(ref, {
            title: festPayload.title,
            hindiTitle: festPayload.hindiTitle,
            date: festPayload.date,
            time: festPayload.time,
            category: festPayload.category,
            description: festPayload.description,
            imageUrl: festPayload.imageUrl,
            isFeatured: festPayload.isFeatured,
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            ...festPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      } else if (!savedViaExpress) {
        throw new Error('Please sign in with an authorized Mandir Gmail account to save festivals.');
      }
      setFestivalForm({
        id: '',
        title: '',
        hindiTitle: '',
        date: new Date().toISOString().slice(0, 10),
        time: '06:00 AM – 09:00 PM',
        category: 'Temple Utsav',
        description: '',
        imageUrl: '',
        isFeatured: true,
      });
      setFestivalEditorOpen(false);
      await refreshPublicData();
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to save festival.');
    } finally {
      setFestivalSaving(false);
    }
  };

  const handleDeleteFestival = async (id: string) => {
    if (!isAdmin) return;
    try {
      const savedViaExpress = await saveTempleMutation('deleteFestival', id, {}, true);
      if (isFirebaseAdmin) {
        await deleteDoc(doc(db, 'festivals', id)).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      }
      setConfirmDeleteFestId(null);
      await refreshPublicData();
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to delete festival.');
    }
  };

  // Notification Add/Edit/Archive/Delete Handlers (Inline Home Admin)
  const handleSaveNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const cleanTitle = clampString(notifForm.title.trim(), 140);
    const cleanMessage = clampString(notifForm.message.trim(), 600);
    if (cleanTitle.length < 2 || cleanMessage.length < 2) return;

    setNotifSaving(true);
    const id = notifForm.id ? sanitizeId(notifForm.id) : generateRecordId('NOTIF');
    const notifPayload = {
      id,
      title: cleanTitle,
      hindiTitle: clampString(notifForm.hindiTitle, 140),
      programDate: clampString(notifForm.programDate || futureDate(10), 40),
      message: cleanMessage,
      isArchived: Boolean(notifForm.isArchived),
    };
    try {
      const savedViaExpress = await saveTempleMutation('upsertNotification', id, notifPayload, true);
      if (isFirebaseAdmin) {
        const ref = doc(db, 'notifications', id);
        const existingSnap = await getDoc(ref).catch(() => null);
        if (existingSnap && existingSnap.exists()) {
          await updateDoc(ref, {
            title: notifPayload.title,
            hindiTitle: notifPayload.hindiTitle,
            programDate: notifPayload.programDate,
            message: notifPayload.message,
            isArchived: notifPayload.isArchived,
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            ...notifPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      } else if (!savedViaExpress) {
        throw new Error(
          'Please sign in with an authorized Mandir Gmail account to save notifications.'
        );
      }
      setNotifForm({
        id: '',
        title: '',
        hindiTitle: '',
        programDate: futureDate(10),
        message: '',
        isArchived: false,
      });
      setNotifEditorOpen(false);
      await refreshPublicData();
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to save notification.');
    } finally {
      setNotifSaving(false);
    }
  };

  const handleToggleNotifArchive = async (n: TempleNotification) => {
    if (!isAdmin) return;
    try {
      const savedViaExpress = await saveTempleMutation(
        'upsertNotification',
        n.id,
        { ...n, isArchived: !n.isArchived },
        true
      );
      if (isFirebaseAdmin) {
        const ref = doc(db, 'notifications', n.id);
        const existingSnap = await getDoc(ref).catch(() => null);
        if (existingSnap && existingSnap.exists()) {
          await updateDoc(ref, {
            isArchived: !n.isArchived,
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        } else {
          await setDoc(ref, {
            id: n.id,
            title: clampString(n.title, 140),
            hindiTitle: clampString(n.hindiTitle || '', 140),
            programDate: clampString(n.programDate || futureDate(10), 40),
            message: clampString(n.message, 600),
            isArchived: !n.isArchived,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((fsErr) => {
            if (!savedViaExpress) throw fsErr;
          });
        }
      }
      await refreshPublicData();
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to archive notification.');
    }
  };

  const handleDeleteNotification = async (id: string) => {
    if (!isAdmin) return;
    try {
      const savedViaExpress = await saveTempleMutation('deleteNotification', id, {}, true);
      if (isFirebaseAdmin) {
        await deleteDoc(doc(db, 'notifications', id)).catch((fsErr) => {
          if (!savedViaExpress) throw fsErr;
        });
      }
      setConfirmDeleteNotifId(null);
      await refreshPublicData();
    } catch (err) {
      setLatestError(err instanceof Error ? err.message : 'Unable to delete notification.');
    }
  };

  return (
    <div>
      {/* 1. Temple Hero Banner & Automatic Image Slider */}
      <section
        className={`relative bg-[#2B070D] text-[#FBF7EE] overflow-hidden ${
          heroDropActive ? 'ring-4 ring-[#E66C14] ring-inset' : ''
        }`}
        onDragOver={(e) => {
          if (!isAdmin) return;
          e.preventDefault();
          setHeroDropActive(true);
        }}
        onDragLeave={() => setHeroDropActive(false)}
        onDrop={(e) => {
          if (!isAdmin) return;
          e.preventDefault();
          setHeroDropActive(false);
          if (e.dataTransfer.files?.length) {
            handleHeroFileDirect(e.dataTransfer.files);
          } else {
            const galleryUrl = e.dataTransfer.getData('text/spm-gallery-url');
            if (galleryUrl) {
              const isDefaultSlide = !activeSlide || activeSlide.id === 'hero-default';
              void replaceWebsiteImage({
                slotId: isDefaultSlide ? 'setting-heroImageUrl' : `gallery-${activeSlide.id}`,
                targetType: isDefaultSlide ? 'setting' : 'gallery',
                targetId: isDefaultSlide ? 'heroImageUrl' : activeSlide.id,
                label: isDefaultSlide ? 'Home Hero Banner' : `Hero Slide: ${activeSlide.title}`,
                previousUrlFallback:
                  activeSlide?.imageUrl || websiteSettings.heroImageUrl || HERO_BANNER_IMAGE,
                newUrl: galleryUrl,
                thumbnailUrl:
                  e.dataTransfer.getData('text/spm-gallery-thumb') || galleryUrl,
              }).catch((dropErr) => {
                setLatestError(
                  dropErr instanceof Error ? dropErr.message : 'Unable to update hero slide.'
                );
              });
            }
          }
        }}
      >
        <div className="relative min-h-[540px] lg:min-h-[620px] flex items-end overflow-hidden">
          {sliderSlides.map((slide, idx) => {
            const isCurrent = idx === slideIndex % sliderSlides.length;
            return (
              <ResolvedImg
                key={slide.id}
                src={slide.imageUrl}
                fallbackSrc={HERO_BANNER_IMAGE}
                alt={slide.title}
                referrerPolicy="no-referrer"
                className={`absolute inset-0 w-full h-full object-cover transition-all ease-out ${
                  isCurrent
                    ? `opacity-100 ${
                        sliderSlides.length > 1 && !sliderPaused ? 'scale-105' : 'scale-100'
                      }`
                    : 'opacity-0 scale-100 pointer-events-none'
                }`}
                style={{
                  transitionDuration: isCurrent ? `${activeSlideDurationMs}ms, 1000ms` : '1000ms',
                  transitionProperty: 'transform, opacity',
                }}
              />
            );
          })}

          <div className="absolute inset-0 bg-gradient-to-t from-[#210509] via-[#2B070D]/70 to-[#2B070D]/30" />

          {/* Multi-Photo Wallpaper & Slideshow Trigger (Admin Only — Top Right) */}
          {isAdmin && (
            <div className="absolute top-4 right-4 z-20 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openWallpaperSlideshowModal}
                className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#2B070D]/90 hover:bg-[#E66C14] border border-[#C59B38] text-[#F6DF9B] hover:text-white text-xs font-semibold shadow-lg transition-colors"
              >
                <Images className="w-3.5 h-3.5" />
                <span>
                  {t(
                    language,
                    'Upload Wallpaper Photo (Multi / Slideshow)',
                    'वॉलपेपर फ़ोटो चुनें (एक से अधिक / स्लाइडशो)'
                  )}
                </span>
              </button>
            </div>
          )}

          <div className="relative z-10 w-full max-w-[1280px] mx-auto px-4 sm:px-6 py-12 lg:py-16">
            <div className="max-w-3xl">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 border border-[#C59B38] bg-[#3B0A12]/90 flex items-center justify-center shrink-0">
                  <span className="font-hindi text-2xl text-[#F6DF9B]">ॐ</span>
                </div>
                <div>
                  <p className="font-hindi text-lg sm:text-xl text-[#F6DF9B] font-semibold">
                    {isHi ? websiteSettings.templeName : websiteSettings.hindiName}
                  </p>
                  <p className="text-xs tracking-widest uppercase text-[#E8D5A7]/85">
                    {heroLocation}
                  </p>
                </div>
              </div>

              <h1
                className={`font-bold text-[#FBF7EE] leading-tight ${
                  isHi ? 'font-hindi' : 'font-display'
                }`}
                style={{ fontSize: 'clamp(2.25rem, 4.2vw, 3.75rem)', textWrap: 'balance' }}
              >
                {heroTitle}
              </h1>

              <p className="mt-4 text-base sm:text-lg text-[#F3EAD8] leading-relaxed max-w-2xl">
                {heroTagline}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  to="/pooja"
                  className="px-6 py-3 bg-[#E66C14] hover:bg-[#cf5c0c] text-[#FBF7EE] text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
                >
                  {t(language, 'Book Online Pooja', 'ऑनलाइन पूजा बुक करें')}
                </Link>
                <button
                  type="button"
                  onClick={() => openDonationModal()}
                  className="px-6 py-3 bg-[#4A0E17]/90 hover:bg-[#5F1320] border border-[#C59B38]/70 text-[#F6DF9B] text-sm font-semibold tracking-wide transition-colors whitespace-nowrap"
                >
                  {t(language, 'Offer Donation', 'ऑनलाइन दान करें')}
                </button>
              </div>
            </div>

            {sliderSlides.length > 1 && (
              <div className="mt-8 pt-5 border-t border-[#C59B38]/25 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#E8D5A7]">
                  <span className="px-2 py-0.5 bg-[#E66C14]/90 text-white font-mono-nums font-bold text-[11px]">
                    {(slideIndex % sliderSlides.length) + 1} / {sliderSlides.length}
                  </span>
                  <span className="font-semibold text-[#F6DF9B]">{activeSlide?.title}</span>
                  <div className="flex items-center gap-1.5" role="tablist" aria-label="Wallpaper Slides">
                    {sliderSlides.map((s, idx) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSlideIndex(idx)}
                        aria-label={`Slide ${idx + 1}`}
                        className={`h-2 transition-all ${
                          idx === slideIndex % sliderSlides.length
                            ? 'w-6 bg-[#E66C14]'
                            : 'w-2 bg-[#F6DF9B]/45 hover:bg-[#F6DF9B]'
                        }`}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIndex((prev) => (prev - 1 + sliderSlides.length) % sliderSlides.length)
                    }
                    className="p-2 border border-[#C59B38]/40 bg-[#2B070D]/80 text-[#F6DF9B] hover:bg-[#4A0E17]"
                    aria-label={t(language, 'Previous temple slide', 'पिछली छवि')}
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSliderPaused((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#C59B38]/40 bg-[#2B070D]/80 text-xs text-[#F6DF9B] hover:bg-[#4A0E17]"
                  >
                    {sliderPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>
                      {sliderPaused ? t(language, 'Play Slideshow', 'चलाएँ') : t(language, 'Pause', 'रोकें')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSlideIndex((prev) => (prev + 1) % sliderSlides.length)}
                    className="p-2 border border-[#C59B38]/40 bg-[#2B070D]/80 text-[#F6DF9B] hover:bg-[#4A0E17]"
                    aria-label={t(language, 'Next temple slide', 'अगली छवि')}
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        {activeSlide && (
          <AdminImageControl
            slotId={
              activeSlide.id === 'hero-default'
                ? 'setting-heroImageUrl'
                : `gallery-${activeSlide.id}`
            }
            targetType={activeSlide.id === 'hero-default' ? 'setting' : 'gallery'}
            targetId={activeSlide.id === 'hero-default' ? 'heroImageUrl' : activeSlide.id}
            label={
              activeSlide.id === 'hero-default'
                ? t(language, 'Shri Prem Mandir · First Photo Upload', 'श्री प्रेम मंदिर · प्रथम वॉलपेपर फ़ोटो')
                : `${t(language, 'Hero Slide', 'मुख्य स्लाइड')}: ${activeSlide.title}`
            }
            buttonLabel={t(
              language,
              'Photo Upload Option · Change First Wallpaper',
              'फ़ोटो अपलोड विकल्प · प्रथम वॉलपेपर बदलें'
            )}
            currentUrl={activeSlide.imageUrl || websiteSettings.heroImageUrl || HERO_BANNER_IMAGE}
          />
        )}
      </section>

      {/* 2. Operational Darshan Utility Ribbon (Zero-Overlap Responsive Layout) */}
      <section className="bg-[#4A0E17] text-[#FBF7EE] border-y border-[#C59B38]/35">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-5 lg:gap-6 text-sm">
          <div className="lg:col-span-4 flex items-start gap-3 min-w-0">
            <Clock className="w-4 h-4 text-[#C59B38] shrink-0 mt-1" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-[#E8D5A7]/75">
                {t(language, 'Darshan Timings', 'दर्शन समय')}
              </p>
              <p className="font-medium text-[#FBF7EE] leading-snug break-words">
                {displayDarshanHours}
              </p>
            </div>
          </div>
          <div className="lg:col-span-3 flex items-start gap-3 min-w-0">
            <MapPin className="w-4 h-4 text-[#C59B38] shrink-0 mt-1" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-[#E8D5A7]/75">
                {t(language, 'Temple Location', 'मंदिर स्थान')}
              </p>
              <p className="font-medium text-[#FBF7EE] leading-snug break-words">
                {heroLocation}
              </p>
            </div>
          </div>
          <div className="lg:col-span-2 flex items-start gap-3 min-w-0">
            <Users className="w-4 h-4 text-[#C59B38] shrink-0 mt-1" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-[#E8D5A7]/75">
                {t(language, 'Total Visits', 'कुल दर्शन')}
              </p>
              <p className="font-mono-nums font-semibold text-[#F6DF9B]">
                {formattedTotalVisits}
              </p>
            </div>
          </div>
          <div className="lg:col-span-3 flex items-start gap-3 min-w-0">
            <Phone className="w-4 h-4 text-[#C59B38] shrink-0 mt-1" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] uppercase tracking-wider text-[#E8D5A7]/75">
                {t(language, 'Temple Helpline', 'मंदिर हेल्पलाइन')}
              </p>
              <a
                href={`tel:${cleanPhone}`}
                className="font-mono-nums font-semibold text-[#F6DF9B] hover:underline break-all block"
              >
                {websiteSettings.mobile}
              </a>
              <a
                href="mailto:maneshsharma934@gmail.com"
                className="text-xs text-[#E8D5A7] hover:text-[#F6DF9B] hover:underline break-all block mt-0.5"
              >
                maneshsharma934@gmail.com
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Welcome Message & Sacred Heritage (Clean prose without Heritage / Live Darshan buttons) */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center">
            <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
              {t(
                language,
                'Sanatan Vedic Sanctum · Dabouli, Uttar Pradesh',
                'सनातन वैदिक धाम · दबौली, उत्तर प्रदेश'
              )}
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#2A0A10] mt-2">
              {displayWelcomeTitle}
            </h2>
            <div className="w-20 h-0.5 bg-[#C59B38] my-5" />
            <p className="text-base text-[#4B2A23] leading-relaxed">{displayWelcomeMessage}</p>
          </div>
          <div className="lg:col-span-5 flex flex-col">
            <div className="flex-1 min-h-[280px] border border-[#C59B38]/40 bg-[#2B070D] p-2">
              <ResolvedImg
                src={websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE}
                fallbackSrc={EVENING_AARTI_IMAGE}
                alt={t(
                  language,
                  'Evening Sandhya Aarti at Shri Prem Mandir',
                  'श्री प्रेम मंदिर संध्या आरती'
                )}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <AdminImageControl
              slotId="setting-aartiBannerUrl"
              targetType="setting"
              targetId="aartiBannerUrl"
              label={t(language, 'Home Welcome Aarti Photo', 'स्वागत संध्या आरती छवि')}
              currentUrl={websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE}
              compact
            />
          </div>
        </div>
      </section>

      {/* 4. Nine Sacred Sanctums — Deities Darshan (Change from Gallery / Upload, No Booking/Details Links) */}
      <section className="bg-[#F3EAD8] border-y border-[#C59B38]/30 py-16">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
                {t(language, 'Nine Sacred Sanctums', 'नौ पावन गर्भगृह')}
              </p>
              <h2 className="font-display text-3xl font-bold text-[#2A0A10] mt-1">
                {t(language, 'Deities Darshan', 'देवी-देवता दर्शन')}
              </h2>
            </div>
            <Link
              to="/deities"
              className="text-sm font-semibold text-[#4A0E17] hover:text-[#E66C14] transition-colors whitespace-nowrap"
            >
              {t(language, 'View All 9 Deities & Mantras →', 'सभी 9 देवताओं के दर्शन एवं मंत्र →')}
            </Link>
          </div>

          {isAdmin && deityDropError && (
            <div className="mb-6 bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2">
              <span>{deityDropError}</span>
              <button
                type="button"
                onClick={() => setDeityDropError('')}
                className="font-bold hover:underline"
              >
                ×
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7">
            {deities.map((deity) => {
              const hiDeity = DEITY_HI_MAP[deity.id];
              const primaryName = isHi ? deity.hindiName : deity.name;
              const secondaryName = isHi ? deity.name : deity.hindiName;
              const specialDay = isHi && hiDeity ? hiDeity.specialDay : deity.specialDay;
              const aartiTiming = isHi && hiDeity ? hiDeity.aartiTiming : deity.aartiTiming;
              const desc = isHi && hiDeity ? hiDeity.description : deity.description;
              const isDropTarget = dragDeityId === deity.id;

              return (
                <article
                  key={deity.id}
                  onDragOver={(e) => {
                    if (!isAdmin) return;
                    e.preventDefault();
                    setDragDeityId(deity.id);
                  }}
                  onDragLeave={() => setDragDeityId(null)}
                  onDrop={async (e) => {
                    if (!isAdmin) return;
                    e.preventDefault();
                    setDragDeityId(null);
                    setDeityDropError('');
                    try {
                      const file = e.dataTransfer.files?.[0];
                      if (file) {
                        const check = validateMediaFile(file, 'image');
                        if (!check.valid) {
                          setDeityDropError(check.error || 'Unsupported image format.');
                          return;
                        }
                        const thumbFile = await generateImageThumbnail(file, 480);
                        const uploaded = await uploadMediaWithProgress(file, thumbFile, () => {});
                        await replaceWebsiteImage({
                          slotId: `deity-${deity.id}`,
                          targetType: 'deity',
                          targetId: deity.id,
                          label: primaryName,
                          previousUrlFallback: deity.imageUrl,
                          newUrl: uploaded.url,
                          thumbnailUrl: uploaded.thumbUrl || uploaded.url,
                        });
                        return;
                      }
                      const gUrl = e.dataTransfer.getData('text/spm-gallery-url');
                      if (gUrl) {
                        await replaceWebsiteImage({
                          slotId: `deity-${deity.id}`,
                          targetType: 'deity',
                          targetId: deity.id,
                          label: primaryName,
                          previousUrlFallback: deity.imageUrl,
                          newUrl: gUrl,
                          thumbnailUrl:
                            e.dataTransfer.getData('text/spm-gallery-thumb') || gUrl,
                        });
                      }
                    } catch (err) {
                      setDeityDropError(
                        err instanceof Error ? err.message : 'Unable to replace deity photo.'
                      );
                    }
                  }}
                  className={`bg-white border flex flex-col overflow-hidden transition-all ${
                    isDropTarget
                      ? 'border-[#E66C14] ring-2 ring-[#E66C14]'
                      : 'border-[#C59B38]/35'
                  }`}
                >
                  <div className="aspect-[3/4] max-h-[340px] w-full bg-[#2B070D] overflow-hidden">
                    <DeityArtwork
                      imageUrl={deity.imageUrl}
                      name={primaryName}
                      hindiName={secondaryName}
                      mantra={deity.mantra}
                      className="w-full h-full"
                    />
                  </div>
                  <AdminImageControl
                    slotId={`deity-${deity.id}`}
                    targetType="deity"
                    targetId={deity.id}
                    label={primaryName}
                    buttonLabel={t(language, 'Change Photo (Gallery / Upload)', 'गैलरी / फ़ोटो बदलें')}
                    currentUrl={deity.imageUrl}
                    compact
                  />
                  <div className="p-6 flex-1 flex flex-col">
                    <p className="font-hindi text-sm text-[#8C2D19] font-semibold">
                      {secondaryName}
                    </p>
                    <h3 className="font-display text-xl font-bold text-[#2A0A10] mt-0.5">
                      {primaryName}
                    </h3>
                    <div className="mt-2 flex items-center gap-2 text-xs text-[#6E493E]">
                      <span>{specialDay}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t(language, 'Aarti', 'आरती')} {aartiTiming}
                      </span>
                    </div>
                    <p className="mt-3 text-sm text-[#4B2A23] leading-relaxed line-clamp-3">
                      {desc}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. Live Darshan & Daily Aarti Schedule (Online Aarti & Watch Buttons Removed; Sandhya 07:00-08:45 PM; Shayan Removed) */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 py-16">
        <div className="bg-[#3B0A12] text-[#FBF7EE] border border-[#C59B38]/40 p-8 lg:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#F6DF9B]">
                <Flame className="w-4 h-4 text-[#E66C14]" />
                <span>
                  {t(language, 'Garbhagriha Broadcast & Daily Aarti', 'गर्भगृह प्रसारण एवं दैनिक आरती')}
                </span>
              </div>
              <h2 className="font-display text-3xl font-bold text-[#FBF7EE]">
                {t(language, 'Live Darshan', 'लाइव दर्शन')}
              </h2>
              <p className="text-sm text-[#E8D5A7]/90 leading-relaxed">
                {t(
                  language,
                  'Join morning Mangala Aarti, evening Sandhya Maha Aarti, and special festival celebrations from the sacred sanctum sanctorum at Shri Prem Mandir, Dabouli.',
                  'श्री प्रेम मंदिर, दबौली के पावन गर्भगृह से प्रातः मंगला आरती, संध्या महा आरती एवं विशेष उत्सवों के दर्शन प्राप्त करें।'
                )}
              </p>
            </div>

            <div className="lg:col-span-6 divide-y divide-[#C59B38]/20 border border-[#C59B38]/25 bg-[#2B070D]">
              {aartiList.map((item) => {
                const hiItem = AARTI_HI_MAP[item.id];
                const displayTiming = isHi && hiItem ? hiItem.timing : item.timing;
                return (
                  <div key={item.id} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-[#F6DF9B] text-sm">
                        {isHi ? item.hindiName || item.name : item.name}
                      </p>
                      <p className="font-hindi text-xs text-[#E8D5A7]/80">
                        {isHi ? item.name : item.hindiName}
                      </p>
                    </div>
                    <span className="font-mono-nums text-xs text-[#FBF7EE] whitespace-nowrap">
                      {displayTiming}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 6. Latest Photos & Videos (Includes Photo Browse Upload + Drag from Gallery Block) */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pb-16 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
              {t(language, 'Temple Chronicles', 'मंदिर झलकियाँ')}
            </p>
            <h2 className="font-display text-3xl font-bold text-[#2A0A10] mt-1">
              {t(language, 'Latest Photos & Videos', 'नवीनतम फोटो एवं वीडियो')}
            </h2>
          </div>
          <div className="flex items-center gap-5 text-sm font-semibold">
            <Link to="/gallery" className="text-[#4A0E17] hover:text-[#E66C14]">
              {t(language, 'Photo Gallery →', 'फोटो गैलरी →')}
            </Link>
            <Link to="/videos" className="text-[#4A0E17] hover:text-[#E66C14]">
              {t(language, 'Video Gallery →', 'वीडियो गैलरी →')}
            </Link>
          </div>
        </div>

        {/* Admin Photo Upload + Drag From Gallery Drop Block */}
        {isAdmin && (
          <div className="bg-white border border-[#C59B38]/55 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wider font-bold text-[#4A0E17] flex items-center gap-1.5">
                  <Images className="w-4 h-4 text-[#E66C14]" />
                  <span>
                    {t(
                      language,
                      'Quick Photo Updater: Browse Device or Drag from Temple Gallery',
                      'त्वरित फ़ोटो अपडेट: डिवाइस से अपलोड करें या गैलरी से खींचकर लाएँ'
                    )}
                  </span>
                </p>
                <p className="text-xs text-[#5C3A31] mt-0.5">
                  {t(
                    language,
                    'Upload new photos directly from your PC/Mobile, or drag any Gallery photo below into the drop box to display it in Latest Photos.',
                    'कंप्यूटर/मोबाइल से नई फ़ोटो अपलोड करें, या नीचे दी गई गैलरी फ़ोटो को ड्रैग करके ड्रॉप बॉक्स में लाएँ।'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={latestPhotoInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
                  onChange={(e) => {
                    void stageLatestPhotoFiles(e.target.files);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={latestUploading}
                  onClick={() => latestPhotoInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-60"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>{t(language, 'Browse Multiple Photos', 'कई फ़ोटो चुनें')}</span>
                </button>
              </div>
            </div>

            {latestError && (
              <p className="text-xs bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3 py-2">
                {latestError}
              </p>
            )}
            {latestFeedback && (
              <p className="text-xs bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3 py-2 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                <span>{latestFeedback}</span>
              </p>
            )}

            {/* Drag & Drop Target Box (Accepts both OS files & dragged Gallery thumbnails) */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setLatestDropActive(true);
              }}
              onDragLeave={() => setLatestDropActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setLatestDropActive(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  void stageLatestPhotoFiles(e.dataTransfer.files);
                  return;
                }
                const draggedId = e.dataTransfer.getData('text/spm-gallery-id');
                if (draggedId) {
                  void handlePromoteGalleryPhoto(draggedId);
                }
              }}
              className={`border-2 border-dashed p-5 text-center transition-colors ${
                latestDropActive
                  ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                  : 'border-[#C59B38]/60 bg-[#FBF7EE]'
              }`}
            >
              <Upload className="w-6 h-6 text-[#4A0E17] mx-auto mb-1.5" />
              <p className="text-xs font-semibold text-[#2A0A10]">
                {t(
                  language,
                  'Drag & Drop multiple photos here to preview before uploading — OR drag any Gallery photo below onto this box',
                  'एक साथ कई फ़ोटो यहाँ ड्रैग करके प्रीव्यू देखें — या नीचे की गैलरी फ़ोटो को खींचकर यहाँ छोड़ें'
                )}
              </p>
            </div>

            {/* Staged Previews + Remove + Individual Progress for Latest Photos */}
            {stagedLatestFiles.length > 0 && (
              <div className="border border-[#C59B38]/45 bg-[#FBF7EE] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#4A0E17]">
                    {t(
                      language,
                      `Ready to Upload (${stagedLatestFiles.length} photo(s))`,
                      `अपलोड हेतु तैयार (${stagedLatestFiles.length} फ़ोटो)`
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    {!latestUploading && (
                      <button
                        type="button"
                        onClick={() => {
                          stagedLatestRef.current.forEach((s) => URL.revokeObjectURL(s.previewUrl));
                          setStagedLatestFiles([]);
                        }}
                        className="px-3 py-1.5 border border-[#C59B38]/50 bg-white text-[#991B1B] font-semibold"
                      >
                        {t(language, 'Clear All', 'सभी हटाएँ')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={latestUploading}
                      onClick={handleUploadStagedLatestPhotos}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {latestUploading
                          ? t(language, 'Uploading...', 'अपलोड हो रहा है...')
                          : t(language, 'Upload & Publish Selected Photos', 'चयनित फ़ोटो अपलोड करें')}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                  {stagedLatestFiles.map((item) => (
                    <div
                      key={item.id}
                      className="border border-[#C59B38]/40 bg-white overflow-hidden flex flex-col"
                    >
                      <div className="relative aspect-[4/3] bg-[#2B070D]">
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="w-full h-full object-cover"
                        />
                        {!latestUploading && (
                          <button
                            type="button"
                            onClick={() => removeStagedLatestFile(item.id)}
                            className="absolute top-1 right-1 p-0.5 bg-[#DC2626] text-white"
                            aria-label={t(language, 'Remove photo', 'हटाएँ')}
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

            {/* Draggable Gallery Strip to Drag onto Website Slots or Click */}
            {approvedPhotos.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6E493E]">
                  {t(
                    language,
                    'Drag from Temple Gallery (or tap + to bring to Latest Photos):',
                    'गैलरी से खींचें (या होम पर लाने हेतु + दबाएँ):'
                  )}
                </p>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {approvedPhotos.slice(0, 20).map((g) => (
                    <div
                      key={g.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/spm-gallery-id', g.id);
                        e.dataTransfer.setData('text/spm-gallery-url', g.imageUrl);
                        e.dataTransfer.setData(
                          'text/spm-gallery-thumb',
                          g.thumbnailUrl || g.imageUrl
                        );
                      }}
                      className="group relative w-24 shrink-0 border border-[#C59B38]/45 bg-[#2B070D] cursor-grab active:cursor-grabbing"
                      title={t(language, `Drag "${g.title}" to drop box, Hero, or any Deity`, `"${g.title}" को ड्रैग करें`)}
                    >
                      <div className="aspect-[4/3] overflow-hidden">
                        <DeityArtwork
                          imageUrl={g.thumbnailUrl || g.imageUrl}
                          name={g.title}
                          hindiName={g.title}
                          className="w-full h-full"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePromoteGalleryPhoto(g.id)}
                        className="w-full py-1 bg-[#4A0E17] hover:bg-[#E66C14] text-[#F6DF9B] hover:text-white text-[10px] font-semibold truncate px-1 transition-colors"
                      >
                        + {t(language, 'Feature', 'लाएँ')}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {latestHomePhotos.map((photo) => (
            <article
              key={photo.id}
              className="group bg-white border border-[#C59B38]/30 overflow-hidden flex flex-col"
            >
              <Link to="/gallery" className="block aspect-[4/3] overflow-hidden bg-[#2B070D]">
                <DeityArtwork
                  imageUrl={photo.thumbnailUrl || photo.imageUrl}
                  name={photo.title}
                  hindiName={photo.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </Link>
              <AdminImageControl
                slotId={`gallery-${photo.id}`}
                targetType="gallery"
                targetId={photo.id}
                label={photo.title}
                currentUrl={photo.imageUrl}
                compact
              />
              <Link to="/gallery" className="p-4 block flex-1">
                <p className="text-xs text-[#8C2D19] font-medium">{photo.album}</p>
                <h3 className="font-display text-base font-bold text-[#2A0A10] mt-0.5">
                  {photo.title}
                </h3>
              </Link>
            </article>
          ))}
        </div>

        {approvedVideos.length > 0 && (
          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            {approvedVideos.map((vid) => (
              <div
                key={vid.id}
                className="flex flex-col bg-white border border-[#C59B38]/30 overflow-hidden hover:border-[#C59B38] transition-colors"
              >
                <div className="flex flex-col sm:flex-row flex-1">
                  <Link
                    to="/videos"
                    className="sm:w-48 aspect-video sm:aspect-auto bg-[#2B070D] relative shrink-0 block overflow-hidden"
                  >
                    <DeityArtwork
                      imageUrl={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                      name={vid.title}
                      hindiName={vid.title}
                      className="w-full h-full object-cover opacity-85"
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div className="w-10 h-10 bg-[#E66C14] text-white flex items-center justify-center">
                        <Play className="w-4 h-4 fill-current" />
                      </div>
                    </div>
                  </Link>
                  <Link to="/videos" className="p-5 flex flex-col justify-center flex-1">
                    <p className="text-xs text-[#8C2D19] font-medium">{vid.album}</p>
                    <h3 className="font-display text-lg font-bold text-[#2A0A10] mt-0.5">
                      {vid.title}
                    </h3>
                    <p className="mt-1.5 text-xs text-[#5C3A31] line-clamp-2">{vid.description}</p>
                  </Link>
                </div>
                <AdminImageControl
                  slotId={`video-thumb-${vid.id}`}
                  targetType="video"
                  targetId={vid.id}
                  label={`${t(language, 'Video Cover', 'वीडियो थंबनेल')}: ${vid.title}`}
                  currentUrl={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                  compact
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 7. Upcoming Festivals (with Admin Add/Edit/Delete), Seva QR, Footfall Counter & Notifications (with Add/Edit/Delete) */}
      <section className="bg-[#F3EAD8] border-y border-[#C59B38]/30 py-16">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-7 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
                  {t(language, 'Panchang & Utsav Calendar', 'पंचांग एवं उत्सव कैलेंडर')}
                </p>
                <h2 className="font-display text-3xl font-bold text-[#2A0A10] mt-1">
                  {t(language, 'Upcoming Festivals', 'आगामी पर्व एवं उत्सव')}
                </h2>
              </div>
              <div className="flex items-center gap-3">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setFestivalForm({
                        id: '',
                        title: '',
                        hindiTitle: '',
                        date: new Date().toISOString().slice(0, 10),
                        time: '06:00 AM – 09:00 PM',
                        category: 'Temple Utsav',
                        description: '',
                        imageUrl: '',
                        isFeatured: true,
                      });
                      setFestivalEditorOpen((o) => !o);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t(language, 'Add Event', 'उत्सव जोड़ें')}</span>
                  </button>
                )}
                <Link to="/festivals" className="text-sm font-semibold text-[#4A0E17] hover:text-[#E66C14]">
                  {t(language, 'Full Calendar →', 'संपूर्ण कैलेंडर →')}
                </Link>
              </div>
            </div>

            {isAdmin && festivalEditorOpen && (
              <form
                onSubmit={handleSaveFestival}
                className="bg-white border border-[#C59B38] p-5 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-[#2A0A10]">
                    {festivalForm.id
                      ? t(language, 'Update Upcoming Event', 'उत्सव विवरण अपडेट करें')
                      : t(language, 'Add Upcoming Festival / Event', 'नया आगामी उत्सव जोड़ें')}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setFestivalEditorOpen(false)}
                    className="text-[#6E493E] hover:text-[#2A0A10]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder={t(language, 'Event Title (English)', 'उत्सव नाम (अंग्रेज़ी)')}
                    value={festivalForm.title}
                    onChange={(e) => setFestivalForm((f) => ({ ...f, title: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                  <input
                    type="text"
                    placeholder={t(language, 'Hindi Title (Optional)', 'हिंदी शीर्षक')}
                    value={festivalForm.hindiTitle}
                    onChange={(e) => setFestivalForm((f) => ({ ...f, hindiTitle: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                  <input
                    type="date"
                    required
                    value={festivalForm.date}
                    onChange={(e) => setFestivalForm((f) => ({ ...f, date: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                  <input
                    type="text"
                    placeholder={t(language, 'Timing (e.g. 06:00 PM – 09:00 PM)', 'समय')}
                    value={festivalForm.time}
                    onChange={(e) => setFestivalForm((f) => ({ ...f, time: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                </div>
                <textarea
                  rows={2}
                  required
                  placeholder={t(language, 'Event description...', 'उत्सव विवरण...')}
                  value={festivalForm.description}
                  onChange={(e) => setFestivalForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={festivalSaving}
                    className="px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold"
                  >
                    {festivalSaving
                      ? t(language, 'Saving...', 'सहेजा जा रहा है...')
                      : t(language, 'Save Event', 'उत्सव सहेजें')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFestivalEditorOpen(false)}
                    className="px-4 py-2 border border-[#C59B38]/45 text-[#4A0E17] font-semibold"
                  >
                    {t(language, 'Cancel', 'रद्द करें')}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-4">
              {festivals.slice(0, 4).map((fest) => {
                const hiFest = FESTIVAL_HI_MAP[fest.id];
                const title = isHi ? fest.hindiTitle || fest.title : fest.title;
                const category = isHi && hiFest ? hiFest.category : fest.category;
                const desc = isHi && hiFest ? hiFest.description : fest.description;
                return (
                  <div
                    key={fest.id}
                    className="bg-white border border-[#C59B38]/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-[#8C2D19]">
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-mono-nums font-semibold">{fest.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{category}</span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#2A0A10] mt-1">
                        {title}
                      </h3>
                      <p className="text-sm text-[#4B2A23] mt-1">{desc}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setFestivalForm(fest);
                              setFestivalEditorOpen(true);
                            }}
                            className="p-2 border border-[#C59B38]/45 text-[#4A0E17] hover:bg-[#F3EAD8]"
                            title={t(language, 'Edit Event', 'संपादित करें')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteFestId === fest.id ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteFestival(fest.id)}
                              className="px-2.5 py-1.5 bg-[#DC2626] text-white text-[11px] font-semibold"
                            >
                              {t(language, 'Confirm', 'हटाएँ')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFestId(fest.id)}
                              className="p-2 border border-[#DC2626]/35 text-[#991B1B] hover:bg-[#FEE2E2]"
                              title={t(language, 'Delete Event', 'हटाएँ')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      <Link
                        to="/festivals"
                        className="px-4 py-2 border border-[#4A0E17]/30 text-xs font-semibold text-[#4A0E17] hover:bg-[#4A0E17] hover:text-[#FBF7EE] transition-colors whitespace-nowrap"
                      >
                        {t(language, 'Utsav Details', 'उत्सव विवरण')}
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-6">
            <div className="bg-[#4A0E17] text-[#FBF7EE] border border-[#C59B38]/40 p-7 space-y-4">
              <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#F6DF9B]">
                <HeartHandshake className="w-4 h-4 text-[#E66C14]" />
                <span>{t(language, 'Mandir Nidhi & Annadaan Seva', 'मंदिर निधि एवं अन्नदान सेवा')}</span>
              </div>
              <h3 className="font-display text-2xl font-bold">
                {t(language, 'Support Temple Seva & Annadaan', 'मंदिर सेवा एवं अन्नदान में सहयोग करें')}
              </h3>
              <p className="text-sm text-[#E8D5A7]/90 leading-relaxed">
                {t(
                  language,
                  'Contribute toward daily deity Bhog, Gaushala care, Vedic pathshala, and Mandir upkeep via Manish Sharma UPI QR.',
                  'नित्य देव भोग, गौशाला सेवा, वैदिक पाठशाला एवं मंदिर रखरखाव हेतु श्री मनीष शर्मा जी के UPI QR द्वारा भेंट अर्पित करें।'
                )}
              </p>
              <button
                type="button"
                onClick={() => openDonationModal()}
                className="inline-block px-6 py-3 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-sm font-semibold transition-colors"
              >
                {t(language, 'Proceed to Online Donation', 'ऑनलाइन दान के लिए आगे बढ़ें')}
              </button>
            </div>

            <div className="bg-white border border-[#C59B38]/35 p-6 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
                  <Sparkles className="w-4 h-4 text-[#C59B38]" />
                  <span>{t(language, 'Live Devotee Footfall', 'भक्त दर्शन गणना')}</span>
                </div>
                <span className="text-[11px] uppercase tracking-wider text-[#6E493E] font-medium">
                  {t(language, 'Live Counter', 'लाइव काउंटर')}
                </span>
              </div>

              <div className="bg-[#FBF7EE] border border-[#C59B38]/30 p-5 flex flex-col items-center text-center gap-3">
                <p className="text-xs uppercase tracking-widest text-[#4A0E17] font-semibold">
                  {t(language, 'Total Visits', 'कुल दर्शन')}
                </p>
                <LedFootfallCounter targetCount={totalVisitors} />
                <p className="text-[11px] text-[#6E493E]">
                  {t(
                    language,
                    'Updates automatically with every unique devotee visit',
                    'प्रत्येक नए दर्शनार्थी के साथ स्वतः अपडेट होता है'
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Temple Notifications & Past Programs Archive (With Inline Admin Add / Edit / Delete) */}
          <div className="lg:col-span-12 bg-white border border-[#C59B38]/35 p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#C59B38]/25">
              <div>
                <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
                  <Bell className="w-4 h-4 text-[#E66C14]" />
                  <span>
                    {t(
                      language,
                      'Mandir Announcements & Upcoming Programs',
                      'मंदिर सूचना एवं आगामी कार्यक्रम'
                    )}
                  </span>
                </div>
                <h3 className="font-display text-2xl font-bold text-[#2A0A10] mt-1">
                  {t(language, 'Temple Notifications', 'मंदिर सूचना पट्ट')}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowOldNotifications((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-4 py-2 border border-[#4A0E17]/35 text-[#4A0E17] hover:bg-[#F3EAD8] text-xs font-semibold transition-colors"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>
                    {showOldNotifications
                      ? t(language, 'Hide Old Notifications', 'पुरानी सूचनाएँ छुपाएँ')
                      : t(
                          language,
                          `Show Old Notifications (${oldNotifications.length})`,
                          `पुरानी सूचनाएँ देखें (${oldNotifications.length})`
                        )}
                  </span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setNotifForm({
                        id: '',
                        title: '',
                        hindiTitle: '',
                        programDate: futureDate(10),
                        message: '',
                        isArchived: false,
                      });
                      setNotifEditorOpen((o) => !o);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t(language, 'Add Notification', 'सूचना जोड़ें')}</span>
                  </button>
                )}
                {isAdmin && (
                  <Link
                    to="/admin?tab=notifications"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{t(language, 'Manage All in Admin', 'एडमिन में प्रबंधन')}</span>
                  </Link>
                )}
              </div>
            </div>

            {isAdmin && notifEditorOpen && (
              <form
                onSubmit={handleSaveNotification}
                className="bg-[#FBF7EE] border border-[#C59B38] p-5 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold text-[#2A0A10]">
                    {notifForm.id
                      ? t(language, 'Update Temple Notification', 'सूचना अपडेट करें')
                      : t(language, 'Add New Program Notification', 'नई कार्यक्रम सूचना जोड़ें')}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setNotifEditorOpen(false)}
                    className="text-[#6E493E] hover:text-[#2A0A10]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    placeholder={t(language, 'Notification Title (English)', 'सूचना शीर्षक (अंग्रेज़ी)')}
                    value={notifForm.title}
                    onChange={(e) => setNotifForm((n) => ({ ...n, title: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                  <input
                    type="text"
                    placeholder={t(language, 'Hindi Title (Optional)', 'हिंदी शीर्षक')}
                    value={notifForm.hindiTitle}
                    onChange={(e) => setNotifForm((n) => ({ ...n, hindiTitle: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                  <input
                    type="date"
                    required
                    value={notifForm.programDate}
                    onChange={(e) => setNotifForm((n) => ({ ...n, programDate: e.target.value }))}
                    className="px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                </div>
                <textarea
                  rows={2}
                  required
                  placeholder={t(
                    language,
                    'Program details, timing, Prasad/Bhandara message...',
                    'कार्यक्रम विवरण, समय व प्रसाद जानकारी...'
                  )}
                  value={notifForm.message}
                  onChange={(e) => setNotifForm((n) => ({ ...n, message: e.target.value }))}
                  className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-[#4A0E17] font-medium">
                    <input
                      type="checkbox"
                      checked={notifForm.isArchived}
                      onChange={(e) =>
                        setNotifForm((n) => ({ ...n, isArchived: e.target.checked }))
                      }
                    />
                    <span>
                      {t(
                        language,
                        'Save in Old Notifications Archive',
                        'पुरानी सूचनाओं में सहेजें'
                      )}
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={notifSaving}
                      className="px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold"
                    >
                      {notifSaving
                        ? t(language, 'Saving...', 'सहेजा जा रहा है...')
                        : t(language, 'Save Notification', 'सूचना सहेजें')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotifEditorOpen(false)}
                      className="px-4 py-2 border border-[#C59B38]/45 text-[#4A0E17] font-semibold"
                    >
                      {t(language, 'Cancel', 'रद्द करें')}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {activeNotifications.length === 0 ? (
              <p className="text-sm text-[#5C3A31]">
                {t(
                  language,
                  'No upcoming program notifications scheduled right now.',
                  'अभी कोई आगामी कार्यक्रम सूचना दर्ज नहीं है।'
                )}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeNotifications.map((notif) => (
                  <div
                    key={notif.id}
                    className="p-5 bg-[#FBF7EE] border border-[#C59B38]/40 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono-nums font-semibold text-[#8C2D19]">
                        {t(language, 'Program Date', 'कार्यक्रम तिथि')}: {notif.programDate}
                      </span>
                      <span className="text-[#8C2D19] font-semibold uppercase tracking-wider text-[10px]">
                        {t(language, 'Upcoming', 'आगामी')}
                      </span>
                    </div>
                    <h4 className="font-display text-lg font-bold text-[#2A0A10]">
                      {isHi ? notif.hindiTitle || notif.title : notif.title}
                    </h4>
                    {(isHi ? notif.title : notif.hindiTitle) && (
                      <p className="font-hindi text-sm text-[#4A0E17] font-medium">
                        {isHi ? notif.title : notif.hindiTitle}
                      </p>
                    )}
                    <p className="text-sm text-[#4B2A23] leading-relaxed">{notif.message}</p>

                    {isAdmin && (
                      <div className="pt-2 border-t border-[#C59B38]/25 flex flex-wrap items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setNotifForm(notif);
                            setNotifEditorOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#4A0E17]/30 bg-white text-[#4A0E17] font-semibold hover:bg-[#F3EAD8]"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>{t(language, 'Edit', 'संपादित')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleNotifArchive(notif)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#C59B38]/45 bg-white text-[#6E493E] font-semibold hover:bg-[#F3EAD8]"
                        >
                          <Archive className="w-3 h-3" />
                          <span>{t(language, 'Move to Old', 'पुरानी में भेजें')}</span>
                        </button>
                        {confirmDeleteNotifId === notif.id ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteNotification(notif.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#DC2626] text-white font-semibold"
                          >
                            {t(language, 'Confirm Delete', 'हटाना पक्का करें')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteNotifId(notif.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#DC2626]/35 bg-white text-[#991B1B] font-semibold hover:bg-[#FEE2E2]"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{t(language, 'Delete', 'हटाएँ')}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {showOldNotifications && (
              <div className="pt-4 border-t border-[#C59B38]/25 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold text-[#4A0E17]">
                    {t(
                      language,
                      'Old Notifications Archive (Showing up to 25)',
                      'पुरानी सूचनाओं का संग्रह (अधिकतम 25)'
                    )}
                  </h4>
                  <span className="font-mono-nums text-xs text-[#6E493E]">
                    {oldNotifications.length} / 25 {t(language, 'records', 'अभिलेख')}
                  </span>
                </div>
                {oldNotifications.length === 0 ? (
                  <p className="text-xs text-[#5C3A31]">
                    {t(language, 'No archived notifications yet.', 'अभी कोई पुरानी सूचना नहीं है।')}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[380px] overflow-y-auto pr-1">
                    {oldNotifications.map((old) => (
                      <div
                        key={old.id}
                        className="p-4 bg-[#F3EAD8]/55 border border-[#C59B38]/25 space-y-1.5"
                      >
                        <p className="font-mono-nums text-[11px] text-[#6E493E] font-semibold">
                          {old.programDate}
                        </p>
                        <p className="font-display text-sm font-bold text-[#2A0A10]">
                          {isHi ? old.hindiTitle || old.title : old.title}
                        </p>
                        {(isHi ? old.title : old.hindiTitle) && (
                          <p className="font-hindi text-xs text-[#5C3A31]">
                            {isHi ? old.title : old.hindiTitle}
                          </p>
                        )}
                        <p className="text-xs text-[#4B2A23]">{old.message}</p>

                        {isAdmin && (
                          <div className="pt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                            <button
                              type="button"
                              onClick={() => handleToggleNotifArchive(old)}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-[#4A0E17]/30 bg-white text-[#4A0E17] font-semibold"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{t(language, 'Restore', 'सक्रिय करें')}</span>
                            </button>
                            {confirmDeleteNotifId === old.id ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteNotification(old.id)}
                                className="px-2 py-1 bg-[#DC2626] text-white font-semibold"
                              >
                                {t(language, 'Confirm', 'हटाएँ')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteNotifId(old.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 border border-[#DC2626]/35 bg-white text-[#991B1B] font-semibold"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{t(language, 'Delete', 'हटाएँ')}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 8. Contact Section */}
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-16">
        <div className="bg-white border border-[#C59B38]/40 p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
              {t(language, 'Temple Administration & Seva Desk', 'मंदिर प्रशासन एवं सेवा डेस्क')}
            </p>
            <h2 className="font-display text-2xl font-bold text-[#2A0A10] mt-1">
              {displayContactPerson} · {heroLocation}
            </h2>
            <p className="mt-2 text-sm text-[#4B2A23]">
              {t(
                language,
                'For offline Pooja arrangements, temple visits, or festival sponsorships, contact our mandir desk directly.',
                'ऑफ़लाइन पूजा व्यवस्था, मंदिर दर्शन या उत्सव सहयोग के लिए हमारे मंदिर कार्यालय से सीधे संपर्क करें।'
              )}
            </p>
            <p className="mt-2 text-sm text-[#4A0E17] font-medium">
              {t(language, 'Email', 'ईमेल')}:{' '}
              <a
                href="mailto:maneshsharma934@gmail.com"
                className="text-[#8C2D19] hover:text-[#E66C14] underline break-all"
              >
                maneshsharma934@gmail.com
              </a>
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <a
              href={`tel:${cleanPhone}`}
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold hover:bg-[#611420]"
            >
              <Phone className="w-4 h-4" />
              <span>
                {t(language, 'Call Now', 'अभी कॉल करें')} ({websiteSettings.mobile})
              </span>
            </a>
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#16A34A] text-white text-sm font-semibold hover:bg-[#15803D]"
            >
              <span>{t(language, 'WhatsApp Desk', 'व्हाट्सएप डेस्क')}</span>
            </a>
          </div>
        </div>
      </section>
      {/* Multi-Photo Wallpaper & Automatic Slideshow Modal (Admin Only) */}
      {isAdmin && wallpaperModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t(language, 'Wallpaper Multi-Photo Slideshow Manager', 'वॉलपेपर मल्टी-फ़ोटो स्लाइडशो')}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeWallpaperModal();
          }}
        >
          <div className="bg-[#FBF7EE] text-[#2A0A10] border-2 border-[#C59B38] w-full max-w-4xl shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 flex items-center justify-between gap-4 border-b border-[#C59B38]/40 sticky top-0 z-10">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-[#F6DF9B]">
                  {t(
                    language,
                    'Multi-Photo Wallpaper & Video-Style Slideshow',
                    'मल्टी-फ़ोटो वॉलपेपर एवं वीडियो-शैली स्लाइडशो'
                  )}
                </p>
                <h2 className="font-display text-lg font-bold">
                  {t(
                    language,
                    'Select Multiple Gallery Photos or Upload Photos to Play Automatically',
                    'गैलरी से एक साथ कई फ़ोटो चुनें या नई फ़ोटो अपलोड करें (स्वचालित स्लाइडशो)'
                  )}
                </h2>
              </div>
              <button
                type="button"
                disabled={wallpaperSaving}
                onClick={closeWallpaperModal}
                className="p-1.5 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17]"
                aria-label={t(language, 'Close', 'बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              {!isAdmin && <AdminLoginBox compact />}

              {wallpaperErr && (
                <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
                  {wallpaperErr}
                </div>
              )}
              {wallpaperSuccess && (
                <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
                  <Check className="w-4 h-4" />
                  <span>{wallpaperSuccess}</span>
                </div>
              )}

              {/* Step 1: Select Multiple Photos From Gallery */}
              <div className="bg-white border border-[#C59B38]/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#4A0E17] flex items-center gap-1.5">
                      <Images className="w-4 h-4 text-[#E66C14]" />
                      <span>
                        {t(
                          language,
                          `1. Select Multiple Photos from Temple Gallery (${selectedSlideIds.length} selected)`,
                          `1. मंदिर गैलरी से एक साथ कई फ़ोटो चुनें (${selectedSlideIds.length} चयनित)`
                        )}
                      </span>
                    </p>
                    <p className="text-[11px] text-[#5C3A31] mt-0.5">
                      {t(
                        language,
                        'Click as many photos as you want — they will play automatically one after another like a video slideshow.',
                        'आप जितनी चाहें उतनी फ़ोटो पर क्लिक करके चुनें — वे वीडियो स्लाइडशो की तरह एक के बाद एक चलेंगी।'
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelectedSlideIds(approvedPhotos.map((p) => p.id))}
                      className="px-3 py-1.5 bg-[#F3EAD8] hover:bg-[#e5d8bc] text-[#4A0E17] font-semibold border border-[#C59B38]/40"
                    >
                      {t(language, 'Select All', 'सभी चुनें')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSlideIds([])}
                      className="px-3 py-1.5 bg-white hover:bg-[#FBF7EE] text-[#6E493E] font-semibold border border-[#C59B38]/40"
                    >
                      {t(language, 'Clear', 'साफ़ करें')}
                    </button>
                  </div>
                </div>

                {approvedPhotos.length === 0 ? (
                  <p className="text-xs text-[#5C3A31]">
                    {t(language, 'No gallery photos available yet.', 'गैलरी में अभी कोई फ़ोटो नहीं है।')}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5 max-h-64 overflow-y-auto p-1">
                    {approvedPhotos.map((photo) => {
                      const orderIdx = selectedSlideIds.indexOf(photo.id);
                      const isPicked = orderIdx >= 0;
                      return (
                        <button
                          key={photo.id}
                          type="button"
                          onClick={() => toggleGallerySlideSelection(photo.id)}
                          className={`group relative aspect-[4/3] bg-[#2B070D] overflow-hidden border-2 text-left transition-all ${
                            isPicked
                              ? 'border-[#E66C14] ring-2 ring-[#E66C14]/45'
                              : 'border-[#C59B38]/25 hover:border-[#C59B38]'
                          }`}
                        >
                          <DeityArtwork
                            imageUrl={photo.thumbnailUrl || photo.imageUrl}
                            name={photo.title}
                            hindiName={photo.title}
                            className="w-full h-full"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 py-1">
                            <p className="text-[10px] text-[#FBF7EE] truncate">{photo.title}</p>
                          </div>
                          {isPicked ? (
                            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 bg-[#E66C14] text-white text-[10px] font-bold flex items-center gap-1 shadow">
                              <Check className="w-3 h-3" />
                              <span>#{orderIdx + 1}</span>
                            </span>
                          ) : (
                            <span className="absolute top-1.5 right-1.5 w-5 h-5 bg-black/55 border border-white/60 text-white/80 text-[10px] flex items-center justify-center opacity-0 group-hover:opacity-100">
                              +
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Also Upload Multiple New Photos from PC / Mobile */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setWallpaperDragOver(true);
                }}
                onDragLeave={() => setWallpaperDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setWallpaperDragOver(false);
                  void addStagedWallpaperFiles(e.dataTransfer.files);
                }}
                className={`border-2 border-dashed p-4 space-y-3 transition-colors ${
                  wallpaperDragOver
                    ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                    : 'border-[#C59B38]/60 bg-white'
                }`}
              >
                <input
                  ref={wallpaperMultiInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
                  onChange={(e) => {
                    void addStagedWallpaperFiles(e.target.files);
                  }}
                  className="hidden"
                />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#8C2D19] flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5 text-[#E66C14]" />
                      <span>
                        {t(
                          language,
                          '2. Or Upload Multiple New Photos from PC / Mobile',
                          '2. या कंप्यूटर / मोबाइल से एक साथ कई नई फ़ोटो अपलोड करें'
                        )}
                      </span>
                    </p>
                    <p className="text-[11px] text-[#5C3A31] mt-0.5">
                      {t(
                        language,
                        'Browse multiple JPG/PNG/WEBP photos or drag & drop them here to include in the slideshow.',
                        'एक से अधिक फ़ोटो चुनें या यहाँ ड्रैग करके छोड़ें।'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={wallpaperSaving}
                    onClick={() => wallpaperMultiInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold shrink-0"
                  >
                    <FolderOpen className="w-4 h-4" />
                    <span>{t(language, 'Browse Multiple Photos', 'कई फ़ोटो चुनें')}</span>
                  </button>
                </div>

                {stagedWallpaperFiles.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5 pt-2 border-t border-[#C59B38]/25">
                    {stagedWallpaperFiles.map((item) => (
                      <div
                        key={item.id}
                        className="border border-[#E66C14] bg-[#FBF7EE] overflow-hidden flex flex-col"
                      >
                        <div className="relative aspect-[4/3] bg-[#2B070D]">
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="w-full h-full object-cover"
                          />
                          {!wallpaperSaving && (
                            <button
                              type="button"
                              onClick={() => removeStagedWallpaperFile(item.id)}
                              className="absolute top-1 right-1 p-0.5 bg-[#DC2626] text-white"
                              title={t(language, 'Remove', 'हटाएँ')}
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
                )}
              </div>

              {/* Step 3: Slideshow / Video Transition Timing */}
              <div className="bg-white border border-[#C59B38]/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 font-bold text-[#4A0E17]">
                  <Film className="w-4 h-4 text-[#E66C14]" />
                  <span>
                    {t(
                      language,
                      '3. Slideshow / Video Motion Speed (Seconds per Photo):',
                      '3. स्लाइडशो / वीडियो चलने की गति (प्रत्येक फ़ोटो का समय):'
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {([3, 5, 6, 10, 15] as SlideDurationSeconds[]).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setSlideSpeedSec(sec)}
                      className={`px-3 py-1.5 font-mono-nums font-semibold border transition-colors ${
                        slideSpeedSec === sec
                          ? 'bg-[#E66C14] border-[#E66C14] text-white'
                          : 'bg-[#FBF7EE] border-[#C59B38]/50 text-[#4A0E17] hover:bg-[#F3EAD8]'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              {wallpaperSaving && stagedWallpaperFiles.length > 0 && (
                <div className="space-y-1">
                  <div className="w-full h-2.5 bg-[#E5DEC9]">
                    <div
                      className="h-2.5 bg-[#E66C14] transition-all"
                      style={{ width: `${wallpaperUploadPct}%` }}
                    />
                  </div>
                  <p className="text-xs font-mono-nums text-[#4A0E17]">
                    {t(language, 'Uploading & activating slideshow...', 'फ़ोटो अपलोड व स्लाइडशो सक्रिय हो रहा है...')}{' '}
                    {wallpaperUploadPct}%
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#C59B38]/30">
                <p className="text-xs font-semibold text-[#4A0E17]">
                  {t(
                    language,
                    `Total Slideshow Photos Ready: ${selectedSlideIds.length + stagedWallpaperFiles.length}`,
                    `स्लाइडशो हेतु कुल फ़ोटो: ${selectedSlideIds.length + stagedWallpaperFiles.length}`
                  )}
                </p>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={
                      !isAdmin ||
                      wallpaperSaving ||
                      (selectedSlideIds.length === 0 && stagedWallpaperFiles.length === 0)
                    }
                    onClick={handleSaveWallpaperSlideshow}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-45"
                  >
                    <Play className="w-4 h-4" />
                    <span>
                      {wallpaperSaving
                        ? t(language, 'Updating Slideshow...', 'स्लाइडशो अपडेट हो रहा है...')
                        : t(language, 'Save & Play Wallpaper Slideshow', 'सहेजें व स्लाइडशो चलाएँ')}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={wallpaperSaving}
                    onClick={closeWallpaperModal}
                    className="px-4 py-2.5 border border-[#C59B38]/50 text-[#4B2A23] hover:bg-[#F3EAD8] text-xs font-semibold"
                  >
                    {t(language, 'Cancel', 'रद्द करें')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
  testConnection,
} from '../firebase';
import {
  DEFAULT_AARTI_LIST,
  DEFAULT_DEITIES,
  DEFAULT_FESTIVALS,
  DEFAULT_GALLERY_PHOTOS,
  DEFAULT_GALLERY_VIDEOS,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_WEBSITE_SETTINGS,
  EVENING_AARTI_IMAGE,
  HERO_BANNER_IMAGE,
} from '../data/templeDefaults';
import {
  AartiItem,
  AdminRole,
  DeityProfile,
  FestivalEvent,
  GalleryPhoto,
  GalleryVideo,
  ImageSlotRecord,
  ImageTargetType,
  TempleNotification,
  VisitorSummary,
  WebsiteSettings,
} from '../types';
import { AppLanguage } from '../data/translations';
import { clampString } from '../utils/templeUtils';

export interface ReplaceWebsiteImageInput {
  slotId: string;
  targetType: ImageTargetType;
  targetId: string;
  label: string;
  previousUrlFallback: string;
  newUrl: string;
  thumbnailUrl?: string;
}

interface TempleContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  authReady: boolean;
  user: User | null;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  isSuperAdmin: boolean;
  loadingData: boolean;
  websiteSettings: WebsiteSettings;
  deities: DeityProfile[];
  aartiList: AartiItem[];
  festivals: FestivalEvent[];
  galleryPhotos: GalleryPhoto[];
  galleryVideos: GalleryVideo[];
  notifications: TempleNotification[];
  imageSlots: Record<string, ImageSlotRecord>;
  visitorSummary: VisitorSummary;
  donationModalOpen: boolean;
  donationModalNote: string;
  openDonationModal: (note?: string) => void;
  closeDonationModal: () => void;
  refreshAdminStatus: () => Promise<void>;
  refreshPublicData: () => Promise<void>;
  seedInitialTempleContent: () => Promise<void>;
  replaceWebsiteImage: (input: ReplaceWebsiteImageInput) => Promise<void>;
  restorePreviousWebsiteImage: (slotId: string, overrideUrl?: string) => Promise<void>;
}

const DEFAULT_VISITOR_BASE = 10828;

const initialVisitorSummary: VisitorSummary = {
  baseCount: DEFAULT_VISITOR_BASE,
  uniqueVisitors: 1,
  dailyDate: new Date().toISOString().slice(0, 10),
  dailyCount: 1,
  monthlyKey: new Date().toISOString().slice(0, 7),
  monthlyCount: 1,
};

function sortByMediaOrder<T extends { sortOrder?: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const ao = typeof a.sortOrder === 'number' ? a.sortOrder : 999999;
    const bo = typeof b.sortOrder === 'number' ? b.sortOrder : 999999;
    return ao - bo;
  });
}

const TempleContext = createContext<TempleContextValue | null>(null);

export function TempleProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(() => {
    try {
      const saved = localStorage.getItem('spm_language');
      return saved === 'hi' ? 'hi' : 'en';
    } catch {
      return 'en';
    }
  });
  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    try {
      localStorage.setItem('spm_language', lang);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [loadingData, setLoadingData] = useState(true);

  const [websiteSettings, setWebsiteSettings] =
    useState<WebsiteSettings>(DEFAULT_WEBSITE_SETTINGS);
  const [deities, setDeities] = useState<DeityProfile[]>(DEFAULT_DEITIES);
  const [aartiList, setAartiList] = useState<AartiItem[]>(DEFAULT_AARTI_LIST);
  const [festivals, setFestivals] = useState<FestivalEvent[]>(DEFAULT_FESTIVALS);
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryPhoto[]>(DEFAULT_GALLERY_PHOTOS);
  const [galleryVideos, setGalleryVideos] = useState<GalleryVideo[]>(DEFAULT_GALLERY_VIDEOS);
  const [notifications, setNotifications] = useState<TempleNotification[]>(DEFAULT_NOTIFICATIONS);
  const [imageSlots, setImageSlots] = useState<Record<string, ImageSlotRecord>>({});
  const [visitorSummary, setVisitorSummary] = useState<VisitorSummary>(initialVisitorSummary);
  const [donationModalOpen, setDonationModalOpen] = useState(false);
  const [donationModalNote, setDonationModalNote] = useState('');

  const openDonationModal = useCallback((note?: string) => {
    setDonationModalNote(note || '');
    setDonationModalOpen(true);
  }, []);

  const closeDonationModal = useCallback(() => {
    setDonationModalOpen(false);
    setDonationModalNote('');
  }, []);

  const resolveUserAuthorization = useCallback(async (currentUser: User | null) => {
    if (!currentUser || !currentUser.emailVerified || !currentUser.email) {
      setIsAdmin(false);
      setAdminRole(null);
      return;
    }

    const emailLower = currentUser.email.toLowerCase().trim();
    if (emailLower === PRIMARY_ADMIN_EMAIL.toLowerCase()) {
      setIsAdmin(true);
      setAdminRole('primary_admin');
      return;
    }

    try {
      const [emailSnap, uidSnap] = await Promise.all([
        getDoc(doc(db, 'admin_emails', emailLower)).catch(() => null),
        getDoc(doc(db, 'admins', currentUser.uid)).catch(() => null),
      ]);

      if (emailSnap && emailSnap.exists()) {
        const data = emailSnap.data() as { role?: AdminRole };
        setIsAdmin(true);
        setAdminRole(data?.role || 'media_uploader');
        return;
      }

      if (uidSnap && uidSnap.exists()) {
        setIsAdmin(true);
        setAdminRole('secondary_admin');
        return;
      }

      setIsAdmin(false);
      setAdminRole(null);
    } catch {
      setIsAdmin(false);
      setAdminRole(null);
    }
  }, []);

  const refreshAdminStatus = useCallback(async () => {
    await resolveUserAuthorization(auth.currentUser);
  }, [resolveUserAuthorization]);

  useEffect(() => {
    testConnection();
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      await resolveUserAuthorization(currentUser);
      setAuthReady(true);
    });
    return unsub;
  }, [resolveUserAuthorization]);

  const trackUniqueVisitor = useCallback(async () => {
    const todayKey = new Date().toISOString().slice(0, 10);
    const monthKey = todayKey.slice(0, 7);
    const summaryRef = doc(db, 'visitors', 'summary');

    let summaryData: VisitorSummary = {
      baseCount: DEFAULT_VISITOR_BASE,
      uniqueVisitors: 1,
      dailyDate: todayKey,
      dailyCount: 1,
      monthlyKey: monthKey,
      monthlyCount: 1,
    };

    try {
      const snap = await getDoc(summaryRef);
      if (snap.exists()) {
        const d = snap.data() as VisitorSummary;
        summaryData = {
          baseCount: typeof d.baseCount === 'number' ? d.baseCount : DEFAULT_VISITOR_BASE,
          uniqueVisitors: typeof d.uniqueVisitors === 'number' ? d.uniqueVisitors : 0,
          dailyDate: d.dailyDate || todayKey,
          dailyCount: typeof d.dailyCount === 'number' ? d.dailyCount : 0,
          monthlyKey: d.monthlyKey || monthKey,
          monthlyCount: typeof d.monthlyCount === 'number' ? d.monthlyCount : 0,
        };
      }

      const alreadyCounted = localStorage.getItem('spm_visitor_counted') === 'true';
      let visitorId = localStorage.getItem('spm_visitor_id');
      if (!visitorId || !/^[a-zA-Z0-9_-]{8,80}$/.test(visitorId)) {
        visitorId = `spm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem('spm_visitor_id', visitorId);
      }

      if (!alreadyCounted) {
        const batch = writeBatch(db);
        const sessionRef = doc(db, 'visitor_sessions', visitorId);
        const nextDailyCount = summaryData.dailyDate === todayKey ? summaryData.dailyCount + 1 : 1;
        const nextMonthlyCount =
          summaryData.monthlyKey === monthKey ? summaryData.monthlyCount + 1 : 1;

        batch.set(sessionRef, {
          visitorId,
          dateKey: todayKey,
          createdAt: serverTimestamp(),
        });

        if (!snap.exists()) {
          batch.set(summaryRef, {
            baseCount: DEFAULT_VISITOR_BASE,
            uniqueVisitors: 1,
            dailyDate: todayKey,
            dailyCount: 1,
            monthlyKey: monthKey,
            monthlyCount: 1,
            updatedAt: serverTimestamp(),
          });
          summaryData = {
            baseCount: DEFAULT_VISITOR_BASE,
            uniqueVisitors: 1,
            dailyDate: todayKey,
            dailyCount: 1,
            monthlyKey: monthKey,
            monthlyCount: 1,
          };
        } else {
          batch.update(summaryRef, {
            uniqueVisitors: increment(1),
            dailyDate: todayKey,
            dailyCount: nextDailyCount,
            monthlyKey: monthKey,
            monthlyCount: nextMonthlyCount,
            updatedAt: serverTimestamp(),
          });
          summaryData = {
            ...summaryData,
            uniqueVisitors: summaryData.uniqueVisitors + 1,
            dailyDate: todayKey,
            dailyCount: nextDailyCount,
            monthlyKey: monthKey,
            monthlyCount: nextMonthlyCount,
          };
        }

        await batch.commit();
        localStorage.setItem('spm_visitor_counted', 'true');
      }

      setVisitorSummary(summaryData);
    } catch (err) {
      console.warn('Visitor counter sync note:', err);
      setVisitorSummary(summaryData);
    }
  }, []);

  const refreshPublicData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [
        settingsSnap,
        deitiesSnap,
        aartiSnap,
        festivalsSnap,
        gallerySnap,
        videosSnap,
        notifSnap,
        slotsSnap,
      ] = await Promise.all([
        getDoc(doc(db, 'website_settings', 'main')),
        getDocs(query(collection(db, 'deities'), orderBy('order', 'asc'), limit(30))),
        getDocs(query(collection(db, 'aarti'), orderBy('order', 'asc'), limit(30))),
        getDocs(query(collection(db, 'festivals'), orderBy('date', 'asc'), limit(50))),
        getDocs(
          isAdmin
            ? query(collection(db, 'gallery'), limit(500))
            : query(collection(db, 'gallery'), where('status', '==', 'approved'), limit(500))
        ),
        getDocs(
          isAdmin
            ? query(collection(db, 'videos'), limit(500))
            : query(collection(db, 'videos'), where('status', '==', 'approved'), limit(500))
        ),
        getDocs(query(collection(db, 'notifications'), orderBy('programDate', 'desc'), limit(35))),
        getDocs(query(collection(db, 'image_slots'), limit(150))),
      ]);

      if (settingsSnap.exists()) {
        setWebsiteSettings({
          ...DEFAULT_WEBSITE_SETTINGS,
          ...(settingsSnap.data() as WebsiteSettings),
        });
      }

      if (!deitiesSnap.empty) {
        setDeities(deitiesSnap.docs.map((d) => d.data() as DeityProfile));
      } else {
        setDeities(DEFAULT_DEITIES);
      }

      if (!aartiSnap.empty) {
        const cleanedAarti = aartiSnap.docs
          .map((d) => d.data() as AartiItem)
          .filter((item) => item.id !== 'shayan-aarti')
          .map((item) =>
            item.id === 'sandhya-aarti' && item.timing === '07:00 PM – 07:45 PM'
              ? { ...item, timing: '07:00 PM – 08:45 PM' }
              : item
          );
        setAartiList(cleanedAarti.length > 0 ? cleanedAarti : DEFAULT_AARTI_LIST);
      } else {
        setAartiList(DEFAULT_AARTI_LIST);
      }

      if (!festivalsSnap.empty) {
        setFestivals(festivalsSnap.docs.map((d) => d.data() as FestivalEvent));
      } else {
        setFestivals(DEFAULT_FESTIVALS);
      }

      if (!gallerySnap.empty) {
        setGalleryPhotos(sortByMediaOrder(gallerySnap.docs.map((d) => d.data() as GalleryPhoto)));
      } else {
        setGalleryPhotos(DEFAULT_GALLERY_PHOTOS);
      }

      if (!videosSnap.empty) {
        setGalleryVideos(sortByMediaOrder(videosSnap.docs.map((d) => d.data() as GalleryVideo)));
      } else {
        setGalleryVideos(DEFAULT_GALLERY_VIDEOS);
      }

      if (!notifSnap.empty) {
        setNotifications(notifSnap.docs.map((d) => d.data() as TempleNotification));
      } else {
        setNotifications(DEFAULT_NOTIFICATIONS);
      }

      const slotMap: Record<string, ImageSlotRecord> = {};
      slotsSnap.docs.forEach((d) => {
        const data = d.data() as ImageSlotRecord;
        slotMap[data.slotId || d.id] = data;
      });
      setImageSlots(slotMap);
    } catch (error) {
      console.warn('Loading default temple catalog:', error);
    } finally {
      setLoadingData(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!authReady) return;
    refreshPublicData();
  }, [authReady, refreshPublicData]);

  useEffect(() => {
    trackUniqueVisitor();
    const unsubVisitors = onSnapshot(
      doc(db, 'visitors', 'summary'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as VisitorSummary;
          setVisitorSummary({
            baseCount: typeof d.baseCount === 'number' ? d.baseCount : DEFAULT_VISITOR_BASE,
            uniqueVisitors: typeof d.uniqueVisitors === 'number' ? d.uniqueVisitors : 1,
            dailyDate: d.dailyDate || new Date().toISOString().slice(0, 10),
            dailyCount: typeof d.dailyCount === 'number' ? d.dailyCount : 1,
            monthlyKey: d.monthlyKey || new Date().toISOString().slice(0, 7),
            monthlyCount: typeof d.monthlyCount === 'number' ? d.monthlyCount : 1,
          });
        }
      },
      (err) => {
        console.warn('Live visitor listener note:', err);
      }
    );
    return unsubVisitors;
  }, [trackUniqueVisitor]);

  const seedInitialTempleContent = useCallback(async () => {
    if (!isAdmin || !auth.currentUser) {
      throw new Error('Administrator sign-in required.');
    }
    const uid = auth.currentUser.uid;
    const batch = writeBatch(db);

    batch.set(doc(db, 'website_settings', 'main'), {
      ...DEFAULT_WEBSITE_SETTINGS,
      gallerySlideDuration: websiteSettings.gallerySlideDuration || 6,
      updatedAt: serverTimestamp(),
    });

    for (const deity of DEFAULT_DEITIES) {
      batch.set(doc(db, 'deities', deity.id), {
        ...deity,
        updatedAt: serverTimestamp(),
      });
    }

    for (const aarti of DEFAULT_AARTI_LIST) {
      batch.set(doc(db, 'aarti', aarti.id), {
        ...aarti,
        updatedAt: serverTimestamp(),
      });
    }

    for (const fest of DEFAULT_FESTIVALS) {
      batch.set(doc(db, 'festivals', fest.id), {
        ...fest,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    DEFAULT_GALLERY_PHOTOS.forEach((photo, idx) => {
      batch.set(doc(db, 'gallery', photo.id), {
        ...photo,
        thumbnailUrl: photo.thumbnailUrl || photo.imageUrl,
        sortOrder: idx + 1,
        uploadedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    DEFAULT_GALLERY_VIDEOS.forEach((video, idx) => {
      batch.set(doc(db, 'videos', video.id), {
        ...video,
        sortOrder: idx + 100,
        uploadedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    for (const notif of DEFAULT_NOTIFICATIONS) {
      batch.set(doc(db, 'notifications', notif.id), {
        ...notif,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      await refreshPublicData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'seedInitialTempleContent');
    }
  }, [isAdmin, refreshPublicData, websiteSettings.gallerySlideDuration]);

  const replaceWebsiteImage = useCallback(
    async ({
      slotId,
      targetType,
      targetId,
      label,
      previousUrlFallback,
      newUrl,
      thumbnailUrl,
    }: ReplaceWebsiteImageInput) => {
      if (!isAdmin || !auth.currentUser) {
        throw new Error('Administrator sign-in required.');
      }

      const uid = auth.currentUser.uid;
      const cleanNewUrl = clampString(newUrl, 600);
      const cleanThumbUrl = clampString(thumbnailUrl || cleanNewUrl, 600);

      const slotRef = doc(db, 'image_slots', slotId);
      const existingSlotSnap = await getDoc(slotRef);
      const existingSlot = existingSlotSnap.exists()
        ? (existingSlotSnap.data() as ImageSlotRecord)
        : imageSlots[slotId];

      const oldUrl = clampString(
        existingSlot?.currentUrl || previousUrlFallback || '',
        600
      );

      const prevHistory = Array.isArray(existingSlot?.historyUrls)
        ? existingSlot.historyUrls.filter((u) => typeof u === 'string' && u.length > 0)
        : [];

      const nextHistory =
        oldUrl && oldUrl !== cleanNewUrl
          ? [oldUrl, ...prevHistory.filter((u) => u !== oldUrl && u !== cleanNewUrl)].slice(0, 10)
          : prevHistory.slice(0, 10);

      // Update underlying target collection record atomically/independently
      try {
        if (targetType === 'deity') {
          const d =
            deities.find((x) => x.id === targetId) ||
            DEFAULT_DEITIES.find((x) => x.id === targetId);
          if (d) {
            await setDoc(doc(db, 'deities', targetId), {
              id: d.id,
              name: clampString(d.name, 120),
              hindiName: clampString(d.hindiName, 120),
              title: clampString(d.title, 140),
              description: clampString(d.description, 1200),
              mantra: clampString(d.mantra, 300),
              aartiTiming: clampString(d.aartiTiming, 120),
              specialDay: clampString(d.specialDay, 80),
              imageUrl: clampString(cleanNewUrl, 500),
              order: Number(d.order) || 1,
              updatedAt: serverTimestamp(),
            });
          }
        } else if (targetType === 'setting') {
          const nextHero =
            targetId === 'heroImageUrl'
              ? clampString(cleanNewUrl, 500)
              : clampString(websiteSettings.heroImageUrl || HERO_BANNER_IMAGE, 500);
          const nextAarti =
            targetId === 'aartiBannerUrl'
              ? clampString(cleanNewUrl, 500)
              : clampString(websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE, 500);

          await setDoc(doc(db, 'website_settings', 'main'), {
            templeName: clampString(websiteSettings.templeName, 120),
            hindiName: clampString(websiteSettings.hindiName, 120),
            tagline: clampString(websiteSettings.tagline, 200),
            location: clampString(websiteSettings.location, 200),
            welcomeTitle: clampString(websiteSettings.welcomeTitle, 180),
            welcomeMessage: clampString(websiteSettings.welcomeMessage, 2000),
            aboutHistory: clampString(websiteSettings.aboutHistory, 4000),
            darshanHours: clampString(websiteSettings.darshanHours, 200),
            contactPerson: clampString(websiteSettings.contactPerson, 100),
            mobile: clampString(websiteSettings.mobile, 30),
            whatsapp: clampString(websiteSettings.whatsapp, 30),
            liveDarshanYoutubeUrl: clampString(websiteSettings.liveDarshanYoutubeUrl, 500),
            liveDarshanActive: Boolean(websiteSettings.liveDarshanActive),
            heroImageUrl: nextHero,
            aartiBannerUrl: nextAarti,
            gallerySlideDuration: websiteSettings.gallerySlideDuration || 6,
            updatedAt: serverTimestamp(),
          });
        } else if (targetType === 'festival') {
          const festRef = doc(db, 'festivals', targetId);
          const festSnap = await getDoc(festRef);
          if (festSnap.exists()) {
            await updateDoc(festRef, {
              imageUrl: clampString(cleanNewUrl, 500),
              updatedAt: serverTimestamp(),
            });
          } else {
            const f =
              festivals.find((x) => x.id === targetId) ||
              DEFAULT_FESTIVALS.find((x) => x.id === targetId);
            if (f) {
              await setDoc(festRef, {
                id: f.id,
                title: clampString(f.title, 140),
                hindiTitle: clampString(f.hindiTitle, 140),
                date: clampString(f.date, 40),
                time: clampString(f.time, 60),
                category: clampString(f.category, 60),
                description: clampString(f.description, 1000),
                imageUrl: clampString(cleanNewUrl, 500),
                isFeatured: Boolean(f.isFeatured),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        } else if (targetType === 'gallery') {
          const photoRef = doc(db, 'gallery', targetId);
          const photoSnap = await getDoc(photoRef);
          if (photoSnap.exists()) {
            await updateDoc(photoRef, {
              imageUrl: cleanNewUrl,
              thumbnailUrl: cleanThumbUrl,
              updatedAt: serverTimestamp(),
            });
          } else {
            const p =
              galleryPhotos.find((x) => x.id === targetId) ||
              DEFAULT_GALLERY_PHOTOS.find((x) => x.id === targetId);
            if (p) {
              await setDoc(photoRef, {
                id: p.id,
                title: clampString(p.title, 120),
                album: clampString(p.album, 80),
                caption: clampString(p.caption, 400),
                imageUrl: cleanNewUrl,
                thumbnailUrl: cleanThumbUrl,
                sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : 1,
                sourceDevice: clampString(p.sourceDevice || 'Temple Archive', 40),
                status: p.status,
                isSliderFeatured: Boolean(p.isSliderFeatured),
                uploadedBy: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        } else if (targetType === 'video') {
          const vidRef = doc(db, 'videos', targetId);
          const vidSnap = await getDoc(vidRef);
          if (vidSnap.exists()) {
            await updateDoc(vidRef, {
              thumbnailUrl: cleanNewUrl,
              updatedAt: serverTimestamp(),
            });
          } else {
            const v =
              galleryVideos.find((x) => x.id === targetId) ||
              DEFAULT_GALLERY_VIDEOS.find((x) => x.id === targetId);
            if (v) {
              await setDoc(vidRef, {
                id: v.id,
                title: clampString(v.title, 120),
                album: clampString(v.album, 80),
                description: clampString(v.description, 500),
                videoUrl: clampString(v.videoUrl, 600),
                youtubeUrl: clampString(v.youtubeUrl, 600),
                thumbnailUrl: cleanNewUrl,
                sortOrder: typeof v.sortOrder === 'number' ? v.sortOrder : 100,
                loopPlayback: Boolean(v.loopPlayback),
                status: v.status,
                uploadedBy: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        }

        // Persist image_slots record for Restore Previous Image & Page Banner slots
        await setDoc(slotRef, {
          slotId,
          targetType,
          targetId,
          label: clampString(label, 140),
          currentUrl: cleanNewUrl,
          previousUrl: oldUrl,
          historyUrls: nextHistory,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });

        await refreshPublicData();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `image_slots/${slotId}`);
      }
    },
    [
      deities,
      festivals,
      galleryPhotos,
      galleryVideos,
      imageSlots,
      isAdmin,
      refreshPublicData,
      websiteSettings,
    ]
  );

  const restorePreviousWebsiteImage = useCallback(
    async (slotId: string, overrideUrl?: string) => {
      if (!isAdmin || !auth.currentUser) {
        throw new Error('Administrator sign-in required.');
      }
      const slotSnap = await getDoc(doc(db, 'image_slots', slotId));
      const slot = slotSnap.exists() ? (slotSnap.data() as ImageSlotRecord) : imageSlots[slotId];
      if (!slot) {
        throw new Error('No previous image version retained for this slot.');
      }
      const urlToRestore = overrideUrl || slot.previousUrl || slot.historyUrls?.[0];
      if (!urlToRestore) {
        throw new Error('No previous image URL found to restore.');
      }

      await replaceWebsiteImage({
        slotId: slot.slotId,
        targetType: slot.targetType,
        targetId: slot.targetId,
        label: slot.label,
        previousUrlFallback: slot.currentUrl,
        newUrl: urlToRestore,
        thumbnailUrl: urlToRestore,
      });
    },
    [imageSlots, isAdmin, replaceWebsiteImage]
  );

  const isSuperAdmin = adminRole === 'primary_admin' || adminRole === 'secondary_admin';

  return (
    <TempleContext.Provider
      value={{
        language,
        setLanguage,
        authReady,
        user,
        isAdmin,
        adminRole,
        isSuperAdmin,
        loadingData,
        websiteSettings,
        deities,
        aartiList,
        festivals,
        galleryPhotos,
        galleryVideos,
        notifications,
        imageSlots,
        visitorSummary,
        donationModalOpen,
        donationModalNote,
        openDonationModal,
        closeDonationModal,
        refreshAdminStatus,
        refreshPublicData,
        seedInitialTempleContent,
        replaceWebsiteImage,
        restorePreviousWebsiteImage,
      }}
    >
      {children}
    </TempleContext.Provider>
  );
}

export function useTemple() {
  const ctx = useContext(TempleContext);
  if (!ctx) throw new Error('useTemple must be used inside TempleProvider');
  return ctx;
}

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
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
  ADMIN_1_EMAIL,
  ADMIN_2_EMAIL,
  ADMIN_2_MOBILE_DISPLAY,
  auth,
  db,
  handleFirestoreError,
  isAuthorizedAdminEmail,
  isPrimaryAdminEmail,
  isSecondaryAdminEmail,
  OperationType,
  signOutUser,
  testConnection,
  updateAuthorizedProfile,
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
  AdminProfileSession,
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
import { isExpressUploadAvailable, setMediaAuthTokenProvider } from '../utils/mediaUpload';

const VALID_SLIDE_DURATIONS = new Set([3, 5, 6, 10, 15]);
function normalizeSlideDuration(val: unknown): 3 | 5 | 6 | 10 | 15 {
  const num = Number(val);
  return VALID_SLIDE_DURATIONS.has(num) ? (num as 3 | 5 | 6 | 10 | 15) : 6;
}

export interface ReplaceWebsiteImageInput {
  slotId: string;
  targetType: ImageTargetType;
  targetId: string;
  label: string;
  previousUrlFallback: string;
  newUrl: string;
  thumbnailUrl?: string;
}

export type TempleMutationAction =
  | 'setImageSlot'
  | 'restoreImageSlot'
  | 'deleteImageSlot'
  | 'upsertDeity'
  | 'upsertGalleryPhoto'
  | 'deleteGalleryPhoto'
  | 'upsertGalleryVideo'
  | 'deleteGalleryVideo'
  | 'upsertFestival'
  | 'deleteFestival'
  | 'upsertNotification'
  | 'deleteNotification'
  | 'upsertAarti'
  | 'updateSettings';

interface TempleStateOverlay {
  imageSlots?: Record<string, ImageSlotRecord>;
  deityOverrides?: Record<string, Partial<DeityProfile>>;
  galleryAdded?: GalleryPhoto[];
  galleryUpdated?: Record<string, Partial<GalleryPhoto>>;
  galleryDeletedIds?: string[];
  videosAdded?: GalleryVideo[];
  videosUpdated?: Record<string, Partial<GalleryVideo>>;
  videosDeletedIds?: string[];
  festivalsAdded?: FestivalEvent[];
  festivalsUpdated?: Record<string, Partial<FestivalEvent>>;
  festivalsDeletedIds?: string[];
  notificationsAdded?: TempleNotification[];
  notificationsUpdated?: Record<string, Partial<TempleNotification>>;
  notificationsDeletedIds?: string[];
  aartiUpdated?: Record<string, Partial<AartiItem>>;
  settingsOverride?: Partial<WebsiteSettings>;
}

interface TempleContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  authReady: boolean;
  user: User | null;
  otpAdmin: AdminProfileSession | null;
  activeAdminProfile: AdminProfileSession | null;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  isSuperAdmin: boolean;
  isDevoteeUser: boolean;
  authRejectionError: string;
  clearAuthRejectionError: () => void;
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
  loginWithOtpSession: (token: string, admin: {
    uid: string;
    email: string;
    displayName: string;
    photoURL: string;
    mobile: string;
  }) => Promise<void>;
  logoutAll: () => Promise<void>;
  updateAdminAccountProfile: (updates: { displayName?: string; photoURL?: string }) => Promise<void>;
  saveTempleMutation: (
    action: TempleMutationAction,
    id?: string,
    payload?: Record<string, unknown>,
    skipRefresh?: boolean
  ) => Promise<boolean>;
  getAdminRequestHeaders: () => Promise<Record<string, string>>;
  refreshPublicData: () => Promise<void>;
  seedInitialTempleContent: () => Promise<void>;
  replaceWebsiteImage: (input: ReplaceWebsiteImageInput) => Promise<void>;
  restorePreviousWebsiteImage: (slotId: string, overrideUrl?: string) => Promise<void>;
  deleteWebsiteImageSlot: (slotId: string) => Promise<void>;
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

  const [firebaseReady, setFirebaseReady] = useState(false);
  const [otpSessionChecked, setOtpSessionChecked] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [otpAdmin, setOtpAdmin] = useState<AdminProfileSession | null>(null);
  const otpTokenRef = useRef<string | null>(null);

  const [authRejectionError, setAuthRejectionError] = useState('');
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

  // Keep media upload pipeline synced with in-memory OTP token (never localStorage)
  useEffect(() => {
    setMediaAuthTokenProvider(() => otpTokenRef.current);
  }, []);

  const clearAuthRejectionError = useCallback(() => {
    setAuthRejectionError('');
  }, []);

  const openDonationModal = useCallback((note?: string) => {
    setDonationModalNote(note || '');
    setDonationModalOpen(true);
  }, []);

  const closeDonationModal = useCallback(() => {
    setDonationModalOpen(false);
    setDonationModalNote('');
  }, []);

  // Derived authorization across BOTH Admin 1 & Admin 2 (Firebase Auth + optional OTP session)
  const isFirebasePrimaryAdmin = Boolean(
    user && isAuthorizedAdminEmail(user.email) && user.emailVerified
  );
  const isOtpSecondaryAdmin = Boolean(otpAdmin && isSecondaryAdminEmail(otpAdmin.email));
  const isAdmin = isFirebasePrimaryAdmin || isOtpSecondaryAdmin;
  const adminRole: AdminRole | null =
    isFirebasePrimaryAdmin && user
      ? isPrimaryAdminEmail(user.email)
        ? 'primary_admin'
        : 'secondary_admin'
      : isOtpSecondaryAdmin
      ? 'secondary_admin'
      : null;
  const isSuperAdmin = isAdmin;
  const isDevoteeUser = Boolean(user && !isAdmin);
  const authReady = firebaseReady && otpSessionChecked;

  const activeAdminProfile: AdminProfileSession | null = useMemo(() => {
    if (isFirebasePrimaryAdmin && user) {
      const isSecond = isSecondaryAdminEmail(user.email);
      return {
        uid: user.uid,
        email: user.email || (isSecond ? ADMIN_2_EMAIL : ADMIN_1_EMAIL),
        displayName: user.displayName || (isSecond ? 'Mr. Manish Sharma' : 'Mr. Monesh Sharma'),
        photoURL: user.photoURL || '',
        mobile: isSecond ? ADMIN_2_MOBILE_DISPLAY : '',
        role: isSecond ? 'secondary_admin' : 'primary_admin',
        authMethod: 'firebase',
        hasPasswordProvider: Boolean(user.providerData?.some((p) => p.providerId === 'password')),
        hasGoogleProvider: Boolean(user.providerData?.some((p) => p.providerId === 'google.com')),
      };
    }
    if (isOtpSecondaryAdmin && otpAdmin) {
      return otpAdmin;
    }
    return null;
  }, [isFirebasePrimaryAdmin, isOtpSecondaryAdmin, otpAdmin, user]);

  const resolveFirebaseUser = useCallback(async (currentUser: User | null) => {
    if (!currentUser) {
      setUser(null);
      return;
    }

    setAuthRejectionError('');
    setUser(currentUser);
  }, []);

  const refreshOtpSession = useCallback(async () => {
    try {
      const expressUp = await isExpressUploadAvailable();
      if (!expressUp) {
        otpTokenRef.current = null;
        setOtpAdmin(null);
        return;
      }
      const headers: Record<string, string> = {};
      if (otpTokenRef.current) {
        headers.Authorization = `Bearer ${otpTokenRef.current}`;
      }
      const res = await fetch('/api/auth/session', {
        credentials: 'include',
        headers,
      });
      const ctype = res.headers.get('content-type') || '';
      if (res.ok && ctype.includes('application/json')) {
        const data = (await res.json()) as {
          authenticated?: boolean;
          token?: string;
          admin?: {
            uid: string;
            email: string;
            displayName: string;
            photoURL: string;
            mobile: string;
          };
        };
        if (data.authenticated && data.admin && isSecondaryAdminEmail(data.admin.email)) {
          if (data.token) otpTokenRef.current = data.token;
          setOtpAdmin({
            uid: data.admin.uid,
            email: data.admin.email,
            displayName: data.admin.displayName || 'Mr. Manish Sharma',
            photoURL: data.admin.photoURL || '',
            mobile: data.admin.mobile || ADMIN_2_MOBILE_DISPLAY,
            role: 'secondary_admin',
            authMethod: 'mobile_otp',
          });
        } else {
          otpTokenRef.current = null;
          setOtpAdmin(null);
        }
      }
    } catch {
      // Ignore if backend unavailable
    } finally {
      setOtpSessionChecked(true);
    }
  }, []);

  const refreshAdminStatus = useCallback(async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload().catch(() => {});
    }
    await resolveFirebaseUser(auth.currentUser);
    await refreshOtpSession();
  }, [refreshOtpSession, resolveFirebaseUser]);

  const loginWithOtpSession = useCallback(
    async (
      token: string,
      admin: {
        uid: string;
        email: string;
        displayName: string;
        photoURL: string;
        mobile: string;
      }
    ) => {
      if (!isSecondaryAdminEmail(admin.email)) {
        throw new Error('Unauthorized OTP account.');
      }
      // Clear any previous Firebase visitor/other session cleanly
      if (auth.currentUser) {
        await signOutUser().catch(() => {});
      }
      otpTokenRef.current = token;
      setOtpAdmin({
        uid: admin.uid,
        email: admin.email,
        displayName: admin.displayName || 'Mr. Manish Sharma',
        photoURL: admin.photoURL || '',
        mobile: admin.mobile || ADMIN_2_MOBILE_DISPLAY,
        role: 'secondary_admin',
        authMethod: 'mobile_otp',
      });
      setAuthRejectionError('');
    },
    []
  );

  const logoutAll = useCallback(async () => {
    const hadOtp = Boolean(otpTokenRef.current || otpAdmin);
    otpTokenRef.current = null;
    setOtpAdmin(null);
    if (hadOtp || (await isExpressUploadAvailable())) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'ShriPremMandir' },
      }).catch(() => {});
    }
    if (auth.currentUser) {
      await signOutUser().catch(() => {});
    }
    setUser(null);
  }, [otpAdmin]);

  const getAdminRequestHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ShriPremMandir',
    };
    if (otpTokenRef.current) {
      headers.Authorization = `Bearer ${otpTokenRef.current}`;
      return headers;
    }
    if (auth.currentUser && isAuthorizedAdminEmail(auth.currentUser.email)) {
      const idToken = await auth.currentUser.getIdToken(true);
      headers.Authorization = `Bearer ${idToken}`;
    }
    return headers;
  }, []);

  const updateAdminAccountProfile = useCallback(
    async (updates: { displayName?: string; photoURL?: string }) => {
      if (!isAdmin || !activeAdminProfile) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (activeAdminProfile.authMethod === 'firebase' && auth.currentUser) {
        await updateAuthorizedProfile(updates);
      }

      const expressUp = await isExpressUploadAvailable();
      if (expressUp) {
        const headers = await getAdminRequestHeaders();
        const res = await fetch('/api/admin/account', {
          method: 'PATCH',
          credentials: 'include',
          headers,
          body: JSON.stringify(updates),
        });

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || 'Failed to save administrator profile.');
        }
      }

      await refreshAdminStatus();
    },
    [activeAdminProfile, getAdminRequestHeaders, isAdmin, refreshAdminStatus]
  );

  useEffect(() => {
    testConnection();
    refreshOtpSession();
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      await resolveFirebaseUser(currentUser);
      setFirebaseReady(true);
    });
    return unsub;
  }, [refreshOtpSession, resolveFirebaseUser]);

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
      const canQueryFirestoreAdmin = isFirebasePrimaryAdmin;

      const expressUp = await isExpressUploadAvailable();

      const [
        settingsSnap,
        deitiesSnap,
        aartiSnap,
        festivalsSnap,
        gallerySnap,
        videosSnap,
        notifSnap,
        slotsSnap,
        overlayRes,
      ] = await Promise.all([
        getDoc(doc(db, 'website_settings', 'main')).catch(() => null),
        getDocs(query(collection(db, 'deities'), orderBy('order', 'asc'), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'aarti'), orderBy('order', 'asc'), limit(30))).catch(() => null),
        getDocs(query(collection(db, 'festivals'), orderBy('date', 'asc'), limit(50))).catch(() => null),
        getDocs(
          canQueryFirestoreAdmin
            ? query(collection(db, 'gallery'), limit(500))
            : query(collection(db, 'gallery'), where('status', '==', 'approved'), limit(500))
        ).catch(() => null),
        getDocs(
          canQueryFirestoreAdmin
            ? query(collection(db, 'videos'), limit(500))
            : query(collection(db, 'videos'), where('status', '==', 'approved'), limit(500))
        ).catch(() => null),
        getDocs(query(collection(db, 'notifications'), orderBy('programDate', 'desc'), limit(35))).catch(() => null),
        getDocs(query(collection(db, 'image_slots'), limit(150))).catch(() => null),
        expressUp
          ? fetch('/api/temple-state')
              .then((r) => {
                const ct = r.headers.get('content-type') || '';
                return r.ok && ct.includes('application/json') ? r.json() : null;
              })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      const overlay = (overlayRes || {}) as TempleStateOverlay;

      // 1. Settings
      const baseSettings =
        settingsSnap && settingsSnap.exists()
          ? { ...DEFAULT_WEBSITE_SETTINGS, ...(settingsSnap.data() as WebsiteSettings) }
          : { ...DEFAULT_WEBSITE_SETTINGS };
      setWebsiteSettings({
        ...baseSettings,
        ...(overlay.settingsOverride || {}),
      });

      // 2. Deities
      const baseDeities =
        deitiesSnap && !deitiesSnap.empty
          ? deitiesSnap.docs.map((d) => d.data() as DeityProfile)
          : DEFAULT_DEITIES;
      const deityOverrides = overlay.deityOverrides || {};
      setDeities(
        baseDeities.map((d) => (deityOverrides[d.id] ? { ...d, ...deityOverrides[d.id] } : d))
      );

      // 3. Aarti
      let baseAarti =
        aartiSnap && !aartiSnap.empty
          ? aartiSnap.docs
              .map((d) => d.data() as AartiItem)
              .filter((item) => item.id !== 'shayan-aarti')
              .map((item) =>
                item.id === 'sandhya-aarti' && item.timing === '07:00 PM – 07:45 PM'
                  ? { ...item, timing: '07:00 PM – 08:45 PM' }
                  : item
              )
          : DEFAULT_AARTI_LIST;
      if (baseAarti.length === 0) baseAarti = DEFAULT_AARTI_LIST;
      const aartiUpdated = overlay.aartiUpdated || {};
      setAartiList(
        baseAarti.map((item) => (aartiUpdated[item.id] ? { ...item, ...aartiUpdated[item.id] } : item))
      );

      // 4. Festivals
      const baseFestivals =
        festivalsSnap && !festivalsSnap.empty
          ? festivalsSnap.docs.map((d) => d.data() as FestivalEvent)
          : DEFAULT_FESTIVALS;
      const festDeleted = new Set(overlay.festivalsDeletedIds || []);
      const festMap = new Map<string, FestivalEvent>();
      for (const f of baseFestivals) {
        if (!festDeleted.has(f.id)) {
          festMap.set(f.id, { ...f, ...(overlay.festivalsUpdated?.[f.id] || {}) });
        }
      }
      for (const added of overlay.festivalsAdded || []) {
        if (!festDeleted.has(added.id)) {
          festMap.set(added.id, added);
        }
      }
      setFestivals(Array.from(festMap.values()));

      // 5. Gallery Photos
      const basePhotos =
        gallerySnap && !gallerySnap.empty
          ? gallerySnap.docs.map((d) => d.data() as GalleryPhoto)
          : DEFAULT_GALLERY_PHOTOS;
      const photoDeleted = new Set(overlay.galleryDeletedIds || []);
      const photoMap = new Map<string, GalleryPhoto>();
      for (const p of basePhotos) {
        if (!photoDeleted.has(p.id)) {
          photoMap.set(p.id, { ...p, ...(overlay.galleryUpdated?.[p.id] || {}) });
        }
      }
      for (const added of overlay.galleryAdded || []) {
        if (!photoDeleted.has(added.id) && (added.status === 'approved' || isAdmin)) {
          photoMap.set(added.id, added);
        }
      }
      setGalleryPhotos(sortByMediaOrder(Array.from(photoMap.values())));

      // 6. Gallery Videos
      const baseVideos =
        videosSnap && !videosSnap.empty
          ? videosSnap.docs.map((d) => d.data() as GalleryVideo)
          : DEFAULT_GALLERY_VIDEOS;
      const videoDeleted = new Set(overlay.videosDeletedIds || []);
      const videoMap = new Map<string, GalleryVideo>();
      for (const v of baseVideos) {
        if (!videoDeleted.has(v.id)) {
          videoMap.set(v.id, { ...v, ...(overlay.videosUpdated?.[v.id] || {}) });
        }
      }
      for (const added of overlay.videosAdded || []) {
        if (!videoDeleted.has(added.id) && (added.status === 'approved' || isAdmin)) {
          videoMap.set(added.id, added);
        }
      }
      setGalleryVideos(sortByMediaOrder(Array.from(videoMap.values())));

      // 7. Notifications
      const baseNotifs =
        notifSnap && !notifSnap.empty
          ? notifSnap.docs.map((d) => d.data() as TempleNotification)
          : DEFAULT_NOTIFICATIONS;
      const notifDeleted = new Set(overlay.notificationsDeletedIds || []);
      const notifMap = new Map<string, TempleNotification>();
      for (const n of baseNotifs) {
        if (!notifDeleted.has(n.id)) {
          notifMap.set(n.id, { ...n, ...(overlay.notificationsUpdated?.[n.id] || {}) });
        }
      }
      for (const added of overlay.notificationsAdded || []) {
        if (!notifDeleted.has(added.id)) {
          notifMap.set(added.id, added);
        }
      }
      setNotifications(Array.from(notifMap.values()));

      // 8. Image Slots
      const slotMap: Record<string, ImageSlotRecord> = {};
      if (slotsSnap) {
        slotsSnap.docs.forEach((d) => {
          const data = d.data() as ImageSlotRecord;
          slotMap[data.slotId || d.id] = data;
        });
      }
      if (overlay.imageSlots) {
        Object.entries(overlay.imageSlots).forEach(([slotId, slotRec]) => {
          slotMap[slotId] = slotRec;
        });
      }
      setImageSlots(slotMap);
    } catch (error) {
      console.warn('Loading temple catalog fallback:', error);
    } finally {
      setLoadingData(false);
    }
  }, [isAdmin, isFirebasePrimaryAdmin]);

  const saveTempleMutation = useCallback(
    async (
      action: TempleMutationAction,
      id?: string,
      payload?: Record<string, unknown>,
      skipRefresh = false
    ): Promise<boolean> => {
      if (!isAdmin) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      const expressUp = await isExpressUploadAvailable();
      if (!expressUp) {
        // Static hosting (Netlify): persistence happens directly in Firebase Firestore
        return false;
      }

      const headers = await getAdminRequestHeaders();
      const res = await fetch('/api/admin/temple-mutation', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ action, id, payload }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Failed to save temple update (${res.status}).`);
      }

      if (!skipRefresh) {
        await refreshPublicData();
      }
      return true;
    },
    [getAdminRequestHeaders, isAdmin, refreshPublicData]
  );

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
    if (!isAdmin) {
      throw new Error('Administrator sign-in required.');
    }
    if (!isFirebasePrimaryAdmin || !auth.currentUser) {
      // Admin 2 uses server-persisted defaults; refresh is sufficient
      await refreshPublicData();
      return;
    }

    const uid = auth.currentUser.uid;
    const batch = writeBatch(db);

    batch.set(doc(db, 'website_settings', 'main'), {
      ...DEFAULT_WEBSITE_SETTINGS,
      gallerySlideDuration: normalizeSlideDuration(websiteSettings.gallerySlideDuration),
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
  }, [isAdmin, isFirebasePrimaryAdmin, refreshPublicData, websiteSettings.gallerySlideDuration]);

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
      if (!isAdmin || !activeAdminProfile) {
        throw new Error('Administrator sign-in required.');
      }

      const uid = activeAdminProfile.uid;
      const cleanNewUrl = clampString(newUrl, 600);
      const cleanThumbUrl = clampString(thumbnailUrl || cleanNewUrl, 600);

      const existingSlot = imageSlots[slotId];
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

      // 1. Sync to Express backend state overlay if Express server is running
      let savedViaExpress = false;
      if (targetType === 'deity') {
        savedViaExpress = await saveTempleMutation(
          'upsertDeity',
          targetId,
          { imageUrl: clampString(cleanNewUrl, 500) },
          true
        );
      } else if (targetType === 'setting') {
        const key = targetId === 'aartiBannerUrl' ? 'aartiBannerUrl' : 'heroImageUrl';
        savedViaExpress = await saveTempleMutation(
          'updateSettings',
          'main',
          { [key]: clampString(cleanNewUrl, 500) },
          true
        );
      } else if (targetType === 'festival') {
        const existingFest = festivals.find((x) => x.id === targetId);
        savedViaExpress = await saveTempleMutation(
          'upsertFestival',
          targetId,
          existingFest
            ? { ...existingFest, imageUrl: clampString(cleanNewUrl, 500), isUpdateOnly: true }
            : { imageUrl: clampString(cleanNewUrl, 500), isUpdateOnly: true },
          true
        );
      } else if (targetType === 'gallery') {
        savedViaExpress = await saveTempleMutation(
          'upsertGalleryPhoto',
          targetId,
          { imageUrl: cleanNewUrl, thumbnailUrl: cleanThumbUrl, isUpdateOnly: true },
          true
        );
      } else if (targetType === 'video') {
        savedViaExpress = await saveTempleMutation(
          'upsertGalleryVideo',
          targetId,
          { thumbnailUrl: cleanNewUrl, isUpdateOnly: true },
          true
        );
      }

      const slotSavedExpress = await saveTempleMutation(
        'setImageSlot',
        slotId,
        {
          slotId,
          targetType,
          targetId,
          label: clampString(label, 140),
          currentUrl: cleanNewUrl,
          previousUrl: oldUrl,
          historyUrls: nextHistory,
          updatedBy: uid,
        },
        true
      );
      savedViaExpress = savedViaExpress || slotSavedExpress;

      // 2. Sync permanently to Firebase Firestore (primary database on static Netlify & cross-device sync)
      if (isFirebasePrimaryAdmin && auth.currentUser) {
        try {
          const slotRef = doc(db, 'image_slots', slotId);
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
              gallerySlideDuration: normalizeSlideDuration(websiteSettings.gallerySlideDuration),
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
              const festBase =
                festivals.find((x) => x.id === targetId) ||
                DEFAULT_FESTIVALS.find((x) => x.id === targetId);
              if (festBase) {
                await setDoc(festRef, {
                  id: festBase.id,
                  title: clampString(festBase.title, 140),
                  hindiTitle: clampString(festBase.hindiTitle || '', 140),
                  date: clampString(festBase.date, 40),
                  time: clampString(festBase.time || '06:00 AM – 09:00 PM', 60),
                  category: clampString(festBase.category || 'Temple Utsav', 60),
                  description: clampString(festBase.description || '', 1000),
                  imageUrl: clampString(cleanNewUrl, 500),
                  isFeatured: Boolean(festBase.isFeatured),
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
              const photoBase =
                galleryPhotos.find((x) => x.id === targetId) ||
                DEFAULT_GALLERY_PHOTOS.find((x) => x.id === targetId);
              if (photoBase) {
                await setDoc(photoRef, {
                  id: photoBase.id,
                  title: clampString(photoBase.title || label, 120),
                  album: clampString(photoBase.album || 'Temple Chronicles', 80),
                  caption: clampString(photoBase.caption || '', 400),
                  imageUrl: cleanNewUrl,
                  thumbnailUrl: cleanThumbUrl,
                  sortOrder: typeof photoBase.sortOrder === 'number' ? photoBase.sortOrder : 10,
                  sourceDevice: clampString(photoBase.sourceDevice || 'Web Browser', 40),
                  status: photoBase.status || 'approved',
                  isSliderFeatured: Boolean(photoBase.isSliderFeatured),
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
              const vidBase =
                galleryVideos.find((x) => x.id === targetId) ||
                DEFAULT_GALLERY_VIDEOS.find((x) => x.id === targetId);
              if (vidBase) {
                await setDoc(vidRef, {
                  id: vidBase.id,
                  title: clampString(vidBase.title || label, 120),
                  album: clampString(vidBase.album || 'Daily Aarti', 80),
                  description: clampString(vidBase.description || '', 500),
                  videoUrl: clampString(vidBase.videoUrl || '', 600),
                  youtubeUrl: clampString(vidBase.youtubeUrl || '', 600),
                  thumbnailUrl: clampString(cleanNewUrl, 600),
                  sortOrder: typeof vidBase.sortOrder === 'number' ? vidBase.sortOrder : 10,
                  loopPlayback: Boolean(vidBase.loopPlayback),
                  status: vidBase.status || 'approved',
                  uploadedBy: uid,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }
          }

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
        } catch (fsErr) {
          if (!savedViaExpress) {
            throw fsErr instanceof Error
              ? fsErr
              : new Error('Unable to save image update to temple database.');
          }
        }
      } else if (!savedViaExpress) {
        throw new Error(
          'Please sign in with an authorized Mandir Admin Gmail account (verified email) to save photo changes.'
        );
      }

      await refreshPublicData();
    },
    [
      activeAdminProfile,
      deities,
      festivals,
      galleryPhotos,
      galleryVideos,
      imageSlots,
      isAdmin,
      isFirebasePrimaryAdmin,
      refreshPublicData,
      saveTempleMutation,
      websiteSettings,
    ]
  );

  const restorePreviousWebsiteImage = useCallback(
    async (slotId: string, overrideUrl?: string) => {
      if (!isAdmin) {
        throw new Error('Administrator sign-in required.');
      }
      const slot = imageSlots[slotId];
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

  const deleteWebsiteImageSlot = useCallback(
    async (slotId: string) => {
      if (!isAdmin) {
        throw new Error('Administrator sign-in required.');
      }
      const savedViaExpress = await saveTempleMutation('deleteImageSlot', slotId, {}, true);
      if (isFirebasePrimaryAdmin && auth.currentUser) {
        try {
          await deleteDoc(doc(db, 'image_slots', slotId));
        } catch (fsErr) {
          if (!savedViaExpress) {
            throw fsErr instanceof Error ? fsErr : new Error('Unable to remove custom image slot.');
          }
        }
      } else if (!savedViaExpress) {
        throw new Error('Please sign in with an authorized Mandir Admin Gmail account.');
      }
      await refreshPublicData();
    },
    [isAdmin, isFirebasePrimaryAdmin, refreshPublicData, saveTempleMutation]
  );

  return (
    <TempleContext.Provider
      value={{
        language,
        setLanguage,
        authReady,
        user,
        otpAdmin,
        activeAdminProfile,
        isAdmin,
        adminRole,
        isSuperAdmin,
        isDevoteeUser,
        authRejectionError,
        clearAuthRejectionError,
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
        loginWithOtpSession,
        logoutAll,
        updateAdminAccountProfile,
        saveTempleMutation,
        getAdminRequestHeaders,
        refreshPublicData,
        seedInitialTempleContent,
        replaceWebsiteImage,
        restorePreviousWebsiteImage,
        deleteWebsiteImageSlot,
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

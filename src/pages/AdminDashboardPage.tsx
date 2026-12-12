import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Archive,
  Bell,
  Check,
  Database,
  Edit3,
  FolderOpen,
  Lock,
  LogOut,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  db,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
  signOutUser,
} from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminAccessRequestBox } from '../components/AdminAccessRequestBox';
import { AdminBatchMediaManager } from '../components/AdminBatchMediaManager';
import { AdminImageControl } from '../components/AdminImageControl';
import { EVENING_AARTI_IMAGE, HERO_BANNER_IMAGE } from '../data/templeDefaults';
import {
  AartiItem,
  AdminAccessRequest,
  AdminEmailRecord,
  BookingStatus,
  DeityProfile,
  DonationRecord,
  FestivalEvent,
  PaymentStatus,
  PoojaBooking,
  TempleNotification,
  WebsiteSettings,
} from '../types';
import {
  clampString,
  formatINR,
  sanitizeId,
} from '../utils/templeUtils';
import { uploadMediaWithProgress } from '../utils/mediaUpload';
import { DeityArtwork } from '../components/DeityArtwork';
import { t } from '../data/translations';

type AdminTab =
  | 'bookings'
  | 'donations'
  | 'media'
  | 'deities'
  | 'aarti'
  | 'festivals'
  | 'notifications'
  | 'permissions'
  | 'settings';

const getFutureDate = (daysAhead: number) =>
  new Date(Date.now() + daysAhead * 86400000).toISOString().slice(0, 10);

interface ContactInquiryRow {
  id: string;
  name: string;
  mobile: string;
  subject: string;
  message: string;
}

export function AdminDashboardPage() {
  const {
    language,
    authReady,
    user,
    isAdmin,
    adminRole,
    isSuperAdmin,
    websiteSettings,
    deities,
    aartiList,
    festivals,
    galleryPhotos,
    galleryVideos,
    notifications,
    imageSlots,
    visitorSummary,
    refreshPublicData,
    seedInitialTempleContent,
  } = useTemple();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab') as AdminTab | null;
  const validTabs: AdminTab[] = [
    'bookings',
    'donations',
    'media',
    'deities',
    'aarti',
    'festivals',
    'notifications',
    'permissions',
    'settings',
  ];
  const [activeTab, setActiveTab] = useState<AdminTab>(
    initialTabParam && validTabs.includes(initialTabParam) ? initialTabParam : 'bookings'
  );
  const [bookings, setBookings] = useState<PoojaBooking[]>([]);
  const [donations, setDonations] = useState<DonationRecord[]>([]);
  const [inquiries, setInquiries] = useState<ContactInquiryRow[]>([]);
  const [accessRequests, setAccessRequests] = useState<AdminAccessRequest[]>([]);
  const [authorizedEmails, setAuthorizedEmails] = useState<AdminEmailRecord[]>([]);
  const [secondaryAdminInput, setSecondaryAdminInput] = useState('');
  const [savingAccessAction, setSavingAccessAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [seeding, setSeeding] = useState(false);

  useEffect(() => {
    const paramTab = searchParams.get('tab') as AdminTab | null;
    if (paramTab && validTabs.includes(paramTab)) {
      setActiveTab(paramTab);
    }
  }, [searchParams]);

  // Approved Uploaders land directly on Media tab instead of Super-Admin tabs
  useEffect(() => {
    if (isAdmin && !isSuperAdmin) {
      const uploaderTabs: AdminTab[] = ['media', 'deities', 'aarti', 'festivals', 'notifications'];
      if (!uploaderTabs.includes(activeTab)) {
        setActiveTab('media');
      }
    }
  }, [activeTab, isAdmin, isSuperAdmin]);

  // Media & Aarti Upload Refs
  const [aartiVideoUploading, setAartiVideoUploading] = useState(false);

  // Deity Edit Modal/Form State
  const [editingDeity, setEditingDeity] = useState<DeityProfile | null>(null);
  const [deityUploading, setDeityUploading] = useState(false);

  // Website Settings Form State
  const [settingsForm, setSettingsForm] = useState<WebsiteSettings>(websiteSettings);
  const [visitorBaseInput, setVisitorBaseInput] = useState<number>(visitorSummary.baseCount);

  // Aarti Add/Edit State
  const [aartiForm, setAartiForm] = useState<AartiItem>({
    id: '',
    name: '',
    hindiName: '',
    period: 'morning',
    timing: '',
    description: '',
    streamType: 'youtube_live',
    youtubeUrl: '',
    recordedVideoUrl: '',
    isLiveNow: false,
    order: aartiList.length + 1,
  });

  // Festival Add/Edit State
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

  // Notification Add/Edit State
  const [notificationForm, setNotificationForm] = useState<TempleNotification>({
    id: '',
    title: '',
    hindiTitle: '',
    programDate: getFutureDate(10),
    message: '',
    isArchived: false,
  });

  useEffect(() => {
    setSettingsForm(websiteSettings);
  }, [websiteSettings]);

  useEffect(() => {
    setVisitorBaseInput(visitorSummary.baseCount);
  }, [visitorSummary.baseCount]);

  const loadAdminRecords = useCallback(async () => {
    if (!isAdmin || !isSuperAdmin) return;
    try {
      const [bookSnap, donSnap, inqSnap, reqSnap, emailSnap] = await Promise.all([
        getDocs(query(collection(db, 'bookings'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'donations'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(
          query(collection(db, 'contact_inquiries'), orderBy('createdAt', 'desc'), limit(50))
        ),
        getDocs(
          query(collection(db, 'admin_access_requests'), orderBy('createdAt', 'desc'), limit(50))
        ),
        getDocs(query(collection(db, 'admin_emails'), limit(100))),
      ]);
      setBookings(bookSnap.docs.map((d) => d.data() as PoojaBooking));
      setDonations(donSnap.docs.map((d) => d.data() as DonationRecord));
      setInquiries(inqSnap.docs.map((d) => d.data() as ContactInquiryRow));

      const reqList = reqSnap.docs.map((d) => d.data() as AdminAccessRequest);
      const emailList = emailSnap.docs.map((d) => d.data() as AdminEmailRecord);
      setAccessRequests(reqList);
      setAuthorizedEmails(emailList);
      const currentSecond = emailList.find((item) => item.role === 'secondary_admin');
      setSecondaryAdminInput(currentSecond?.email || '');
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'admin_records');
    }
  }, [isAdmin, isSuperAdmin]);

  useEffect(() => {
    if (authReady && isAdmin) {
      loadAdminRecords();
    }
  }, [authReady, isAdmin, loadAdminRecords]);

  const notify = (msg: string) => {
    setErrorMessage('');
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage(''), 4500);
  };

  const uploadSingleFileToServer = async (
    file: File,
    onProgress: (pct: number) => void
  ): Promise<{ url: string; kind: 'image' | 'video' }> => {
    const res = await uploadMediaWithProgress(file, null, onProgress);
    return { url: res.url, kind: res.kind };
  };

  const handleSetSecondaryAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !user?.email) return;
    const targetEmail = secondaryAdminInput.trim().toLowerCase();
    if (!/^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$/.test(targetEmail)) {
      setErrorMessage('Please enter a valid 2nd Admin Gmail address.');
      return;
    }
    if (targetEmail === PRIMARY_ADMIN_EMAIL.toLowerCase()) {
      setErrorMessage(`${PRIMARY_ADMIN_EMAIL} is already Primary Admin #1.`);
      return;
    }

    setSavingAccessAction('secondary');
    try {
      const existingSecondary = authorizedEmails.filter(
        (rec) => rec.role === 'secondary_admin' && rec.emailKey !== targetEmail
      );
      for (const oldRec of existingSecondary) {
        await deleteDoc(doc(db, 'admin_emails', oldRec.emailKey));
      }

      const existingSnap = await getDoc(doc(db, 'admin_emails', targetEmail));
      const createdAtVal = existingSnap.exists()
        ? existingSnap.data()?.createdAt || serverTimestamp()
        : serverTimestamp();

      await setDoc(doc(db, 'admin_emails', targetEmail), {
        emailKey: targetEmail,
        email: targetEmail,
        role: 'secondary_admin',
        displayName: 'Secondary Mandir Admin',
        grantedBy: user.email.toLowerCase(),
        createdAt: createdAtVal,
        updatedAt: serverTimestamp(),
      });

      await loadAdminRecords();
      notify(`Secondary Admin #2 set to ${targetEmail}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save 2nd Admin.');
    } finally {
      setSavingAccessAction(null);
    }
  };

  const handleReviewAccessRequest = async (
    reqItem: AdminAccessRequest,
    decision: 'approved_uploader' | 'approved_admin' | 'rejected'
  ) => {
    if (!isSuperAdmin || !user?.email) return;
    const emailLower = reqItem.email.trim().toLowerCase();
    setSavingAccessAction(reqItem.requestId);
    try {
      if (decision === 'rejected') {
        await updateDoc(doc(db, 'admin_access_requests', reqItem.requestId), {
          status: 'rejected',
          reviewedBy: user.email.toLowerCase(),
          updatedAt: serverTimestamp(),
        });
        if (emailLower !== PRIMARY_ADMIN_EMAIL.toLowerCase()) {
          await deleteDoc(doc(db, 'admin_emails', emailLower)).catch(() => {});
        }
        notify(`Declined / revoked access for ${emailLower}.`);
      } else {
        const targetRole = decision === 'approved_admin' ? 'secondary_admin' : 'media_uploader';
        if (targetRole === 'secondary_admin') {
          const prevSecond = authorizedEmails.filter(
            (rec) => rec.role === 'secondary_admin' && rec.emailKey !== emailLower
          );
          for (const oldRec of prevSecond) {
            await deleteDoc(doc(db, 'admin_emails', oldRec.emailKey));
          }
        }

        const existingSnap = await getDoc(doc(db, 'admin_emails', emailLower));
        const createdAtVal = existingSnap.exists()
          ? existingSnap.data()?.createdAt || serverTimestamp()
          : serverTimestamp();

        await setDoc(doc(db, 'admin_emails', emailLower), {
          emailKey: emailLower,
          email: emailLower,
          role: targetRole,
          displayName: clampString(reqItem.displayName || 'Authorized User', 100),
          grantedBy: user.email.toLowerCase(),
          createdAt: createdAtVal,
          updatedAt: serverTimestamp(),
        });

        await updateDoc(doc(db, 'admin_access_requests', reqItem.requestId), {
          status: 'approved',
          reviewedBy: user.email.toLowerCase(),
          updatedAt: serverTimestamp(),
        });
        notify(
          targetRole === 'secondary_admin'
            ? `Promoted ${emailLower} to 2nd Mandir Admin.`
            : `Approved photo & video upload access for ${emailLower}.`
        );
      }
      await loadAdminRecords();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to process access request.');
    } finally {
      setSavingAccessAction(null);
    }
  };

  const handleRevokeEmailAccess = async (emailKey: string) => {
    if (!isSuperAdmin) return;
    if (emailKey.toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase()) return;
    setSavingAccessAction(emailKey);
    try {
      await deleteDoc(doc(db, 'admin_emails', emailKey));
      await loadAdminRecords();
      notify(`Revoked access for ${emailKey}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to revoke access.');
    } finally {
      setSavingAccessAction(null);
    }
  };

  const handleUpdateBookingStatus = async (bookingId: string, status: BookingStatus) => {
    try {
      await updateDoc(doc(db, 'bookings', bookingId), {
        status,
        updatedAt: serverTimestamp(),
      });
      setBookings((prev) =>
        prev.map((b) => (b.bookingId === bookingId ? { ...b, status } : b))
      );
      notify(`Booking ${bookingId} updated to ${status}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bookings/${bookingId}`);
    }
  };

  const handleUpdateDonationStatus = async (donationId: string, paymentStatus: PaymentStatus) => {
    try {
      await updateDoc(doc(db, 'donations', donationId), {
        paymentStatus,
        updatedAt: serverTimestamp(),
      });
      setDonations((prev) =>
        prev.map((d) => (d.donationId === donationId ? { ...d, paymentStatus } : d))
      );
      notify(`Donation ${donationId} marked as ${paymentStatus}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `donations/${donationId}`);
    }
  };

  const handleSaveDeity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDeity) return;
    try {
      await setDoc(doc(db, 'deities', editingDeity.id), {
        id: editingDeity.id,
        name: clampString(editingDeity.name, 120),
        hindiName: clampString(editingDeity.hindiName, 120),
        title: clampString(editingDeity.title, 140),
        description: clampString(editingDeity.description, 1200),
        mantra: clampString(editingDeity.mantra, 300),
        aartiTiming: clampString(editingDeity.aartiTiming, 120),
        specialDay: clampString(editingDeity.specialDay, 80),
        imageUrl: clampString(editingDeity.imageUrl, 500),
        order: Number(editingDeity.order) || 1,
        updatedAt: serverTimestamp(),
      });
      await refreshPublicData();
      setEditingDeity(null);
      notify(`Saved deity profile for ${editingDeity.name}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `deities/${editingDeity.id}`);
    }
  };

  const handleSaveAarti = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = aartiForm.id || sanitizeId(aartiForm.name, 'aarti');
    try {
      await setDoc(doc(db, 'aarti', id), {
        ...aartiForm,
        id,
        name: clampString(aartiForm.name, 120),
        hindiName: clampString(aartiForm.hindiName, 120),
        timing: clampString(aartiForm.timing, 80),
        description: clampString(aartiForm.description, 600),
        youtubeUrl: clampString(aartiForm.youtubeUrl, 500),
        recordedVideoUrl: clampString(aartiForm.recordedVideoUrl, 500),
        order: Number(aartiForm.order) || 1,
        updatedAt: serverTimestamp(),
      });
      await refreshPublicData();
      setAartiForm({
        id: '',
        name: '',
        hindiName: '',
        period: 'morning',
        timing: '',
        description: '',
        streamType: 'youtube_live',
        youtubeUrl: '',
        recordedVideoUrl: '',
        isLiveNow: false,
        order: aartiList.length + 1,
      });
      notify('Aarti schedule updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `aarti/${id}`);
    }
  };

  const handleDeleteAarti = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'aarti', id));
      await refreshPublicData();
      notify('Aarti item deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `aarti/${id}`);
    }
  };

  const handleSaveFestival = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = festivalForm.id || sanitizeId(festivalForm.title, 'fest');
    try {
      await setDoc(doc(db, 'festivals', id), {
        ...festivalForm,
        id,
        title: clampString(festivalForm.title, 140),
        hindiTitle: clampString(festivalForm.hindiTitle, 140),
        date: clampString(festivalForm.date, 40),
        time: clampString(festivalForm.time, 60),
        category: clampString(festivalForm.category, 60),
        description: clampString(festivalForm.description, 1000),
        imageUrl: clampString(festivalForm.imageUrl, 500),
        createdAt: festivalForm.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await refreshPublicData();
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
      notify('Festival calendar updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `festivals/${id}`);
    }
  };

  const handleDeleteFestival = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'festivals', id));
      await refreshPublicData();
      notify('Festival entry removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `festivals/${id}`);
    }
  };

  const handleSaveNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = notificationForm.id || sanitizeId(notificationForm.title, 'notif');
    const title = clampString(notificationForm.title, 140);
    const hindiTitle = clampString(notificationForm.hindiTitle, 140);
    const programDate = clampString(notificationForm.programDate || getFutureDate(10), 40);
    const message = clampString(notificationForm.message, 600);
    const isArchived = Boolean(notificationForm.isArchived);

    try {
      const ref = doc(db, 'notifications', id);
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          title,
          hindiTitle,
          programDate,
          message,
          isArchived,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id,
          title,
          hindiTitle,
          programDate,
          message,
          isArchived,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await refreshPublicData();
      setNotificationForm({
        id: '',
        title: '',
        hindiTitle: '',
        programDate: getFutureDate(10),
        message: '',
        isArchived: false,
      });
      notify('Temple notification saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `notifications/${id}`);
    }
  };

  const handleToggleArchiveNotification = async (notif: TempleNotification) => {
    try {
      const ref = doc(db, 'notifications', notif.id);
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          isArchived: !notif.isArchived,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id: notif.id,
          title: clampString(notif.title, 140),
          hindiTitle: clampString(notif.hindiTitle || '', 140),
          programDate: clampString(notif.programDate, 40),
          message: clampString(notif.message, 600),
          isArchived: !notif.isArchived,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await refreshPublicData();
      notify(notif.isArchived ? 'Notification restored to active.' : 'Moved notification to old archive.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notif.id}`);
    }
  };

  const handleDeleteNotification = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'notifications', id));
      await refreshPublicData();
      notify('Notification deleted.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notifications/${id}`);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'website_settings', 'main'), {
        templeName: clampString(settingsForm.templeName, 120),
        hindiName: clampString(settingsForm.hindiName, 120),
        tagline: clampString(settingsForm.tagline, 200),
        location: clampString(settingsForm.location, 200),
        welcomeTitle: clampString(settingsForm.welcomeTitle, 180),
        welcomeMessage: clampString(settingsForm.welcomeMessage, 2000),
        aboutHistory: clampString(settingsForm.aboutHistory, 4000),
        darshanHours: clampString(settingsForm.darshanHours, 200),
        contactPerson: clampString(settingsForm.contactPerson, 100),
        mobile: clampString(settingsForm.mobile, 30),
        whatsapp: clampString(settingsForm.whatsapp, 30),
        liveDarshanYoutubeUrl: clampString(settingsForm.liveDarshanYoutubeUrl, 500),
        liveDarshanActive: Boolean(settingsForm.liveDarshanActive),
        heroImageUrl: clampString(settingsForm.heroImageUrl, 500),
        aartiBannerUrl: clampString(settingsForm.aartiBannerUrl, 500),
        gallerySlideDuration: websiteSettings.gallerySlideDuration || 6,
        updatedAt: serverTimestamp(),
      });

      const parsedBase = Number(visitorBaseInput);
      await setDoc(
        doc(db, 'visitors', 'summary'),
        {
          baseCount: Number.isFinite(parsedBase) ? Math.max(0, parsedBase) : 10828,
          uniqueVisitors: visitorSummary.uniqueVisitors,
          dailyDate: visitorSummary.dailyDate,
          dailyCount: visitorSummary.dailyCount,
          monthlyKey: visitorSummary.monthlyKey,
          monthlyCount: visitorSummary.monthlyCount,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      await refreshPublicData();
      notify('Website content and visitor counter settings saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'website_settings/main');
    }
  };

  // Auth Gate
  if (!authReady) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-20 text-center text-sm text-[#5C3A31]">
        {t(language, 'Verifying administrator session...', 'प्रशासक सत्र सत्यापित किया जा रहा है...')}
      </div>
    );
  }

  if (!user || !isAdmin) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 mx-auto bg-[#3B0A12] text-[#F6DF9B] flex items-center justify-center">
            {user ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#2A0A10]">
            {t(language, 'Temple Admin & Media Portal', 'मंदिर एडमिन एवं मीडिया पोर्टल')}
          </h1>
          <p className="text-xs sm:text-sm text-[#4B2A23]">
            {t(
              language,
              'Restricted to 2 Authorized Mandir Admins and explicitly approved uploaders.',
              'केवल 2 अधिकृत मंदिर एडमिन और एडमिन द्वारा अनुमोदित उपयोगकर्ताओं के लिए सुरक्षित लॉगिन।'
            )}
          </p>
        </div>

        <AdminAccessRequestBox />
      </div>
    );
  }

  // Computed Admin KPIs
  const totalVisitors = visitorSummary.baseCount + visitorSummary.uniqueVisitors;
  const pendingBookings = bookings.filter((b) => b.status === 'pending').length;
  const pendingAccessCount = accessRequests.filter((r) => r.status === 'pending').length;
  const verifiedDonations = donations.filter((d) => d.paymentStatus === 'verified');
  const totalVerifiedDonationINR = verifiedDonations.reduce((acc, d) => acc + d.amount, 0);

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#C59B38]/35 pb-6">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {adminRole === 'primary_admin'
              ? t(language, 'Primary Mandir Admin (#1)', 'मुख्य मंदिर एडमिन (#1)')
              : adminRole === 'secondary_admin'
              ? t(language, 'Secondary Mandir Admin (#2)', 'द्वितीय मंदिर एडमिन (#2)')
              : t(language, 'Approved Photo & Video Uploader', 'अनुमोदित फ़ोटो व वीडियो अपलोडर')}
          </p>
          <h1 className="font-display text-3xl font-bold text-[#2A0A10] mt-1">
            {t(language, 'Shri Prem Mandir Admin Dashboard', 'श्री प्रेम मंदिर एडमिन डैशबोर्ड')}
          </h1>
          <p className="text-xs text-[#5C3A31] mt-1">
            {t(language, 'Signed in as', 'लॉगिन खाता')}: {user.email}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={seeding}
            onClick={async () => {
              setSeeding(true);
              try {
                await seedInitialTempleContent();
                notify(
                  t(
                    language,
                    'Default temple content synced to Firestore database.',
                    'मंदिर की प्रारंभिक सामग्री डेटाबेस में सिंक हो गई।'
                  )
                );
              } catch (err) {
                setErrorMessage(err instanceof Error ? err.message : 'Seed failed.');
              } finally {
                setSeeding(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 border border-[#C59B38] bg-[#F3EAD8] text-[#4A0E17] text-xs font-semibold hover:bg-[#e9dcc4]"
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              {seeding
                ? t(language, 'Syncing...', 'सिंक हो रहा है...')
                : t(language, 'Sync Default Content to DB', 'प्रारंभिक सामग्री डेटाबेस में सिंक करें')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => signOutUser()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4A0E17] text-[#FBF7EE] text-xs font-semibold hover:bg-[#611420]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t(language, 'Sign Out', 'साइन आउट')}</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-4 py-3 text-sm font-medium">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-4 py-3 text-sm font-medium">
          {errorMessage}
        </div>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Total Visits', 'कुल दर्शन')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#4A0E17] mt-1">
            {String(totalVisitors).padStart(6, '0')}
          </p>
        </div>
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Verified Donations', 'सत्यापित दान')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#4A0E17] mt-1">
            {formatINR(totalVerifiedDonationINR)}
          </p>
        </div>
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Pooja Bookings', 'पूजा बुकिंग')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#2A0A10] mt-1">{bookings.length}</p>
        </div>
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Pending Bookings', 'लंबित बुकिंग')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#E66C14] mt-1">{pendingBookings}</p>
        </div>
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Successful Payments', 'सफल भुगतान')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#15803D] mt-1">
            {verifiedDonations.length}
          </p>
        </div>
        <div className="bg-white border border-[#C59B38]/35 p-4">
          <p className="text-xs text-[#6E493E]">{t(language, 'Photos / Videos', 'फ़ोटो / वीडियो')}</p>
          <p className="font-mono-nums text-xl font-bold text-[#2A0A10] mt-1">
            {galleryPhotos.length} / {galleryVideos.length}
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#F3EAD8] border border-[#C59B38]/35">
        {(
          isSuperAdmin
            ? ([
                { id: 'bookings', label: t(language, 'Pooja Bookings', 'पूजा बुकिंग') },
                { id: 'donations', label: t(language, 'Donations', 'दान रिकॉर्ड') },
                { id: 'media', label: t(language, 'Photos & Videos', 'फ़ोटो एवं वीडियो') },
                { id: 'deities', label: t(language, 'Deities (9)', 'देवी-देवता (9)') },
                { id: 'aarti', label: t(language, 'Aarti & Live', 'आरती एवं लाइव') },
                { id: 'festivals', label: t(language, 'Festivals', 'पर्व एवं उत्सव') },
                { id: 'notifications', label: t(language, 'Notifications', 'सूचना पट्ट') },
                {
                  id: 'permissions',
                  label:
                    pendingAccessCount > 0
                      ? t(
                          language,
                          `Admins & Permissions (${pendingAccessCount})`,
                          `एडमिन व अनुमति (${pendingAccessCount})`
                        )
                      : t(language, 'Admins & Permissions', 'एडमिन व अनुमति'),
                },
                { id: 'settings', label: t(language, 'Website Content', 'वेबसाइट सामग्री') },
              ] as { id: AdminTab; label: string }[])
            : ([
                { id: 'media', label: t(language, 'Photos & Videos', 'फ़ोटो एवं वीडियो') },
                { id: 'deities', label: t(language, 'Deities (9)', 'देवी-देवता (9)') },
                { id: 'aarti', label: t(language, 'Aarti & Live', 'आरती एवं लाइव') },
                { id: 'festivals', label: t(language, 'Festivals', 'पर्व एवं उत्सव') },
                { id: 'notifications', label: t(language, 'Notifications', 'सूचना पट्ट') },
              ] as { id: AdminTab; label: string }[])
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              setSearchParams({ tab: tab.id });
            }}
            className={`px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-[#4A0E17] text-[#F6DF9B]'
                : 'text-[#4A0E17] hover:bg-white/70'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: POOJA BOOKINGS */}
      {activeTab === 'bookings' && (
        <section className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
          <h2 className="font-display text-xl font-bold text-[#2A0A10]">
            Online Pooja Bookings ({bookings.length})
          </h2>
          {bookings.length === 0 ? (
            <p className="text-sm text-[#5C3A31]">No Pooja bookings recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#C59B38]/35 text-[#6E493E] uppercase">
                    <th className="py-3 pr-4">Booking ID</th>
                    <th className="py-3 pr-4">Devotee</th>
                    <th className="py-3 pr-4">Deity & Pooja</th>
                    <th className="py-3 pr-4">Date & Gotra</th>
                    <th className="py-3 pr-4">Amount</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#C59B38]/20">
                  {bookings.map((b) => (
                    <tr key={b.bookingId}>
                      <td className="py-3 pr-4 font-mono-nums font-semibold text-[#4A0E17]">
                        {b.bookingId}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-[#2A0A10]">{b.devoteeName}</p>
                        <p className="font-mono-nums text-[#5C3A31]">{b.mobile}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-medium text-[#2A0A10]">{b.deityName}</p>
                        <p className="text-[#5C3A31]">{b.poojaType}</p>
                      </td>
                      <td className="py-3 pr-4 font-mono-nums">
                        <p>{b.poojaDate}</p>
                        <p className="text-[#6E493E]">{b.gotra || '-'}</p>
                      </td>
                      <td className="py-3 pr-4 font-mono-nums font-semibold">
                        {formatINR(b.amount)}
                      </td>
                      <td className="py-3 pr-4">
                        <select
                          value={b.status}
                          onChange={(e) =>
                            handleUpdateBookingStatus(b.bookingId, e.target.value as BookingStatus)
                          }
                          className="border border-[#C59B38]/45 px-2 py-1 bg-[#FBF7EE] font-semibold"
                        >
                          <option value="pending">Pending</option>
                          <option value="confirmed">Confirmed</option>
                          <option value="completed">Completed</option>
                          <option value="cancelled">Cancelled</option>
                        </select>
                      </td>
                      <td className="py-3">
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteDoc(doc(db, 'bookings', b.bookingId));
                            setBookings((prev) => prev.filter((x) => x.bookingId !== b.bookingId));
                            notify(`Removed booking ${b.bookingId}`);
                          }}
                          className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                          aria-label="Delete booking"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: DONATIONS */}
      {activeTab === 'donations' && (
        <section className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
          <h2 className="font-display text-xl font-bold text-[#2A0A10]">
            Donation & Seva Records ({donations.length})
          </h2>
          {donations.length === 0 ? (
            <p className="text-sm text-[#5C3A31]">No donation records submitted yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#C59B38]/35 text-[#6E493E] uppercase">
                    <th className="py-3 pr-4">ID</th>
                    <th className="py-3 pr-4">Donor</th>
                    <th className="py-3 pr-4">Purpose & Channel</th>
                    <th className="py-3 pr-4">Amount</th>
                    <th className="py-3 pr-4">Payment Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#C59B38]/20">
                  {donations.map((d) => (
                    <tr key={d.donationId}>
                      <td className="py-3 pr-4 font-mono-nums font-semibold text-[#4A0E17]">
                        {d.donationId}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-semibold">{d.donorName}</p>
                        <p className="font-mono-nums text-[#5C3A31]">{d.mobile}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p className="font-medium">{d.purpose}</p>
                        <p className="text-[#5C3A31]">{d.paymentMethod}</p>
                      </td>
                      <td className="py-3 pr-4 font-mono-nums font-bold">
                        {formatINR(d.amount)}
                      </td>
                      <td className="py-3 pr-4">
                        <select
                          value={d.paymentStatus}
                          onChange={(e) =>
                            handleUpdateDonationStatus(
                              d.donationId,
                              e.target.value as PaymentStatus
                            )
                          }
                          className="border border-[#C59B38]/45 px-2 py-1 bg-[#FBF7EE] font-semibold"
                        >
                          <option value="gateway_unconfigured">Gateway Unconfigured</option>
                          <option value="pending_verification">Pending Verification</option>
                          <option value="verified">Verified</option>
                          <option value="failed">Failed</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PHOTO & VIDEO BATCH UPLOADER, REORDER & GALLERY MANAGER */}
      {activeTab === 'media' && (
        <AdminBatchMediaManager onNotify={notify} onError={setErrorMessage} />
      )}

      {/* TAB 4: DEITIES MANAGEMENT (Replaceable Images) */}
      {activeTab === 'deities' && (
        <div className="space-y-6">
          {editingDeity && (
            <form
              onSubmit={handleSaveDeity}
              className="bg-white border-2 border-[#E66C14] p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xl font-bold text-[#2A0A10]">
                  Edit Deity: {editingDeity.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingDeity(null)}
                  className="text-xs font-semibold text-[#6E493E]"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    Deity Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editingDeity.name}
                    onChange={(e) => setEditingDeity({ ...editingDeity, name: e.target.value })}
                    className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    Hindi Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editingDeity.hindiName}
                    onChange={(e) =>
                      setEditingDeity({ ...editingDeity, hindiName: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    Mantra
                  </label>
                  <input
                    type="text"
                    value={editingDeity.mantra}
                    onChange={(e) => setEditingDeity({ ...editingDeity, mantra: e.target.value })}
                    className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    Aarti Timing & Special Day
                  </label>
                  <input
                    type="text"
                    value={editingDeity.aartiTiming}
                    onChange={(e) =>
                      setEditingDeity({ ...editingDeity, aartiTiming: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#4A0E17]">
                  Replace Deity Photograph (Paste URL or Upload from Device)
                </label>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={editingDeity.imageUrl}
                    onChange={(e) =>
                      setEditingDeity({ ...editingDeity, imageUrl: e.target.value })
                    }
                    placeholder="/uploads/media/... or https://..."
                    className="flex-1 px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
                  />
                  <label className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold cursor-pointer shrink-0">
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>
                      {deityUploading
                        ? t(language, 'Uploading...', 'अपलोड हो रहा है...')
                        : t(language, 'Browse Photo', 'फ़ोटो ब्राउज़ करें')}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setDeityUploading(true);
                        try {
                          const res = await uploadSingleFileToServer(file, () => {});
                          setEditingDeity({ ...editingDeity, imageUrl: res.url });
                        } catch (err) {
                          setErrorMessage(
                            err instanceof Error ? err.message : 'Deity photo upload failed.'
                          );
                        } finally {
                          setDeityUploading(false);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={editingDeity.description}
                  onChange={(e) =>
                    setEditingDeity({ ...editingDeity, description: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
                />
              </div>

              <button
                type="submit"
                className="px-6 py-2.5 bg-[#E66C14] text-white text-sm font-semibold"
              >
                Save Deity Changes
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {deities.map((d) => (
              <div key={d.id} className="bg-white border border-[#C59B38]/35 p-4 flex flex-col gap-3">
                <div className="aspect-[4/3] bg-[#2B070D] overflow-hidden">
                  <DeityArtwork
                    imageUrl={d.imageUrl}
                    name={d.name}
                    hindiName={d.hindiName}
                    mantra={d.mantra}
                  />
                </div>
                <AdminImageControl
                  slotId={`deity-${d.id}`}
                  targetType="deity"
                  targetId={d.id}
                  label={d.name}
                  currentUrl={d.imageUrl}
                  compact
                />
                <div className="flex-1">
                  <h3 className="font-display text-base font-bold text-[#2A0A10]">{d.name}</h3>
                  <p className="font-hindi text-xs text-[#4A0E17]">{d.hindiName}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingDeity(d)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 border border-[#4A0E17] text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Deity Details</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: AARTI & LIVE STREAMING MANAGEMENT */}
      {activeTab === 'aarti' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <form
            onSubmit={handleSaveAarti}
            className="lg:col-span-5 bg-white border border-[#C59B38]/40 p-6 space-y-4 h-fit"
          >
            <h2 className="font-display text-xl font-bold text-[#2A0A10] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#E66C14]" />
              <span>{aartiForm.id ? 'Edit Aarti Slot' : 'Add / Update Aarti Stream'}</span>
            </h2>
            <input
              type="text"
              required
              value={aartiForm.name}
              onChange={(e) => setAartiForm({ ...aartiForm, name: e.target.value })}
              placeholder="Aarti Name (e.g. Sandhya Maha Aarti)"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <input
              type="text"
              value={aartiForm.hindiName}
              onChange={(e) => setAartiForm({ ...aartiForm, hindiName: e.target.value })}
              placeholder="Hindi Name (संध्या महा आरती)"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={aartiForm.period}
                onChange={(e) =>
                  setAartiForm({
                    ...aartiForm,
                    period: e.target.value as 'morning' | 'evening' | 'special',
                  })
                }
                className="px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              >
                <option value="morning">Morning Aarti</option>
                <option value="evening">Evening Aarti</option>
                <option value="special">Special Festival Aarti</option>
              </select>
              <input
                type="text"
                required
                value={aartiForm.timing}
                onChange={(e) => setAartiForm({ ...aartiForm, timing: e.target.value })}
                placeholder="07:00 PM – 07:45 PM"
                className="px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>
            <input
              type="text"
              value={aartiForm.youtubeUrl}
              onChange={(e) => setAartiForm({ ...aartiForm, youtubeUrl: e.target.value })}
              placeholder="YouTube Live / Video URL (https://youtube.com/...)"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={aartiForm.recordedVideoUrl}
                onChange={(e) => setAartiForm({ ...aartiForm, recordedVideoUrl: e.target.value })}
                placeholder="Recorded MP4 URL (/uploads/media/...)"
                className="flex-1 px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
              <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold cursor-pointer shrink-0">
                <FolderOpen className="w-3.5 h-3.5" />
                <span>
                  {aartiVideoUploading
                    ? t(language, 'Uploading...', 'अपलोड...')
                    : t(language, 'Browse Video', 'वीडियो ब्राउज़ करें')}
                </span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setAartiVideoUploading(true);
                    try {
                      const res = await uploadSingleFileToServer(file, () => {});
                      setAartiForm({ ...aartiForm, recordedVideoUrl: res.url });
                    } catch (err) {
                      setErrorMessage(
                        err instanceof Error ? err.message : 'Aarti video upload failed.'
                      );
                    } finally {
                      setAartiVideoUploading(false);
                    }
                  }}
                />
              </label>
            </div>
            <textarea
              rows={2}
              value={aartiForm.description}
              onChange={(e) => setAartiForm({ ...aartiForm, description: e.target.value })}
              placeholder="Brief ritual description..."
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-[#4A0E17]">
              <input
                type="checkbox"
                checked={aartiForm.isLiveNow}
                onChange={(e) => setAartiForm({ ...aartiForm, isLiveNow: e.target.checked })}
              />
              <span>Mark as Live Broadcast Now</span>
            </label>
            <button
              type="submit"
              className="w-full py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold"
            >
              Save Aarti Schedule
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {aartiList.map((a) => (
              <div
                key={a.id}
                className="bg-white border border-[#C59B38]/35 p-4 flex items-center justify-between gap-4"
              >
                <div>
                  <p className="text-xs uppercase text-[#8C2D19] font-semibold">
                    {a.period} · {a.timing}
                  </p>
                  <h3 className="font-display text-lg font-bold text-[#2A0A10]">{a.name}</h3>
                  <p className="text-xs text-[#5C3A31]">
                    {a.youtubeUrl ? `YouTube: ${a.youtubeUrl}` : 'No stream URL set yet'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAartiForm(a)}
                    className="px-3 py-1.5 border border-[#4A0E17] text-xs font-semibold text-[#4A0E17]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteAarti(a.id)}
                    className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                    aria-label="Delete aarti"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6: FESTIVALS MANAGEMENT */}
      {activeTab === 'festivals' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <form
            onSubmit={handleSaveFestival}
            className="lg:col-span-5 bg-white border border-[#C59B38]/40 p-6 space-y-4 h-fit"
          >
            <h2 className="font-display text-xl font-bold text-[#2A0A10]">
              {festivalForm.id ? 'Edit Festival' : 'Add Upcoming Festival'}
            </h2>
            <input
              type="text"
              required
              value={festivalForm.title}
              onChange={(e) => setFestivalForm({ ...festivalForm, title: e.target.value })}
              placeholder="Festival Title"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <input
              type="text"
              value={festivalForm.hindiTitle}
              onChange={(e) => setFestivalForm({ ...festivalForm, hindiTitle: e.target.value })}
              placeholder="Hindi Title"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                required
                value={festivalForm.date}
                onChange={(e) => setFestivalForm({ ...festivalForm, date: e.target.value })}
                className="px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
              <input
                type="text"
                value={festivalForm.time}
                onChange={(e) => setFestivalForm({ ...festivalForm, time: e.target.value })}
                placeholder="Time"
                className="px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>
            <input
              type="text"
              value={festivalForm.category}
              onChange={(e) => setFestivalForm({ ...festivalForm, category: e.target.value })}
              placeholder="Category (e.g. Major Utsav)"
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <textarea
              rows={3}
              required
              value={festivalForm.description}
              onChange={(e) => setFestivalForm({ ...festivalForm, description: e.target.value })}
              placeholder="Festival program details..."
              className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
            />
            <button
              type="submit"
              className="w-full py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold"
            >
              Save Festival
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            {festivals.map((f) => (
              <div
                key={f.id}
                className="bg-white border border-[#C59B38]/35 overflow-hidden"
              >
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-24 h-16 bg-[#2B070D] overflow-hidden shrink-0 border border-[#C59B38]/30">
                      <img
                        src={f.imageUrl || HERO_BANNER_IMAGE}
                        alt={f.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div>
                      <p className="font-mono-nums text-xs text-[#8C2D19]">
                        {f.date} · {f.category}
                      </p>
                      <h3 className="font-display text-lg font-bold text-[#2A0A10]">{f.title}</h3>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFestivalForm(f)}
                      className="px-3 py-1.5 border border-[#4A0E17] text-xs font-semibold text-[#4A0E17]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFestival(f.id)}
                      className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                      aria-label="Delete festival"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <AdminImageControl
                  slotId={`festival-${f.id}`}
                  targetType="festival"
                  targetId={f.id}
                  label={f.title}
                  currentUrl={f.imageUrl || HERO_BANNER_IMAGE}
                  compact
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 6B: TEMPLE NOTIFICATIONS & ARCHIVE (~25 OLD ITEMS) */}
      {activeTab === 'notifications' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <form
            onSubmit={handleSaveNotification}
            className="lg:col-span-5 bg-white border border-[#C59B38]/40 p-6 space-y-4 h-fit"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-[#2A0A10] flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#E66C14]" />
                <span>
                  {notificationForm.id ? 'Edit Notification' : 'Add / Update Program Notification'}
                </span>
              </h2>
              {notificationForm.id && (
                <button
                  type="button"
                  onClick={() =>
                    setNotificationForm({
                      id: '',
                      title: '',
                      hindiTitle: '',
                      programDate: getFutureDate(10),
                      message: '',
                      isArchived: false,
                    })
                  }
                  className="text-xs font-semibold text-[#6E493E] hover:text-[#2A0A10]"
                >
                  New Entry
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                Notification / Program Title
              </label>
              <input
                type="text"
                required
                value={notificationForm.title}
                onChange={(e) =>
                  setNotificationForm({ ...notificationForm, title: e.target.value })
                }
                placeholder="e.g. Sundarkand Path & Bhandara (10 Days Ahead)"
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                Hindi Title (Optional)
              </label>
              <input
                type="text"
                value={notificationForm.hindiTitle}
                onChange={(e) =>
                  setNotificationForm({ ...notificationForm, hindiTitle: e.target.value })
                }
                placeholder="आगामी विशेष कार्यक्रम सूचना"
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-[#4A0E17]">Program Date</label>
                <button
                  type="button"
                  onClick={() =>
                    setNotificationForm({
                      ...notificationForm,
                      programDate: getFutureDate(10),
                    })
                  }
                  className="text-[11px] font-semibold text-[#E66C14] hover:underline"
                >
                  Set 10 Days Ahead (+10d)
                </button>
              </div>
              <input
                type="date"
                required
                value={notificationForm.programDate}
                onChange={(e) =>
                  setNotificationForm({ ...notificationForm, programDate: e.target.value })
                }
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm font-mono-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                Notification Message & Timings
              </label>
              <textarea
                rows={3}
                required
                value={notificationForm.message}
                onChange={(e) =>
                  setNotificationForm({ ...notificationForm, message: e.target.value })
                }
                placeholder="Write timing, venue at Mataji Park Dabouli, and prasad details..."
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-[#4A0E17]">
              <input
                type="checkbox"
                checked={notificationForm.isArchived}
                onChange={(e) =>
                  setNotificationForm({ ...notificationForm, isArchived: e.target.checked })
                }
              />
              <span>Save in Old Notifications Archive</span>
            </label>

            <button
              type="submit"
              className="w-full py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#FBF7EE] text-sm font-semibold"
            >
              {notificationForm.id ? 'Update Notification' : 'Publish Notification'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-6">
            {/* Active Upcoming Notifications */}
            <div className="space-y-3">
              <h3 className="font-display text-lg font-bold text-[#2A0A10]">
                Active Upcoming Notifications ({notifications.filter((n) => !n.isArchived).length})
              </h3>
              {notifications.filter((n) => !n.isArchived).length === 0 ? (
                <p className="text-xs text-[#5C3A31]">No active upcoming notifications.</p>
              ) : (
                notifications
                  .filter((n) => !n.isArchived)
                  .map((n) => (
                    <div
                      key={n.id}
                      className="bg-white border border-[#C59B38]/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <p className="font-mono-nums text-xs text-[#8C2D19] font-semibold">
                          Program Date: {n.programDate}
                        </p>
                        <h4 className="font-display text-base font-bold text-[#2A0A10]">
                          {n.title}
                        </h4>
                        <p className="text-xs text-[#4B2A23]">{n.message}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setNotificationForm(n)}
                          className="px-3 py-1.5 border border-[#4A0E17] text-xs font-semibold text-[#4A0E17] hover:bg-[#F3EAD8]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchiveNotification(n)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#C59B38] text-xs font-semibold text-[#6E493E] hover:bg-[#F3EAD8]"
                          title="Move to Old Notifications"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>Old</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteNotification(n.id)}
                          className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                          aria-label="Delete notification"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>

            {/* Old / Archived Notifications (Latest 25) */}
            <div className="space-y-3 pt-4 border-t border-[#C59B38]/30">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#4A0E17]">
                  Old Notifications Archive (Latest 25)
                </h3>
                <span className="font-mono-nums text-xs text-[#6E493E]">
                  {notifications.filter((n) => n.isArchived).slice(0, 25).length} / 25
                </span>
              </div>
              {notifications.filter((n) => n.isArchived).length === 0 ? (
                <p className="text-xs text-[#5C3A31]">No old notifications archived yet.</p>
              ) : (
                notifications
                  .filter((n) => n.isArchived)
                  .slice(0, 25)
                  .map((n) => (
                    <div
                      key={n.id}
                      className="bg-[#FBF7EE] border border-[#C59B38]/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <p className="font-mono-nums text-xs text-[#6E493E]">{n.programDate}</p>
                        <h4 className="font-display text-sm font-bold text-[#2A0A10]">
                          {n.title}
                        </h4>
                        <p className="text-xs text-[#5C3A31]">{n.message}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setNotificationForm(n)}
                          className="px-2.5 py-1 border border-[#4A0E17]/40 text-xs font-semibold text-[#4A0E17]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleArchiveNotification(n)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#15803D]/40 text-xs font-semibold text-[#15803D]"
                          title="Restore to Active"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteNotification(n.id)}
                          className="p-1.5 text-[#991B1B] hover:bg-[#FEE2E2]"
                          aria-label="Delete archived notification"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: PARTICULAR TWO ADMINS & USER PERMISSION REQUESTS */}
      {activeTab === 'permissions' && isSuperAdmin && (
        <div className="space-y-6">
          {/* 1. Designated Two Admin Gmail Accounts */}
          <section className="bg-white border border-[#C59B38]/45 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-[#3B0A12] text-[#F6DF9B] flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                  {t(
                    language,
                    'Two Authorized Mandir Admin Gmail Accounts',
                    'दो अधिकृत मंदिर एडमिन जीमेल खाते'
                  )}
                </h2>
                <p className="text-xs text-[#5C3A31] mt-0.5">
                  {t(
                    language,
                    'Only these two Admin Gmail accounts have full administrative control. Other Gmail users cannot log in unless approved below.',
                    'केवल ये दो एडमिन जीमेल खाते पूर्ण नियंत्रण रखते हैं। अन्य कोई भी जीमेल बिना आपकी अनुमति के लॉगिन या अपलोड नहीं कर सकता।'
                  )}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-[#FBF7EE] border border-[#C59B38]/40 p-4 space-y-1">
                <p className="text-[11px] uppercase tracking-wider font-bold text-[#8C2D19]">
                  {t(language, 'Admin #1 (Primary · Locked)', 'एडमिन #1 (मुख्य · स्थायी)')}
                </p>
                <p className="font-mono-nums text-sm font-bold text-[#2A0A10]">
                  {PRIMARY_ADMIN_EMAIL}
                </p>
                <p className="text-xs text-[#5C3A31]">
                  {t(language, 'Full admin + media + permission control', 'पूर्ण एडमिन, मीडिया व अनुमति नियंत्रण')}
                </p>
              </div>

              <form
                onSubmit={handleSetSecondaryAdmin}
                className="bg-[#FBF7EE] border border-[#C59B38]/40 p-4 space-y-2.5"
              >
                <label className="block text-[11px] uppercase tracking-wider font-bold text-[#4A0E17]">
                  {t(language, 'Admin #2 (Secondary Admin Gmail ID)', 'एडमिन #2 (दूसरा एडमिन जीमेल खाता)')}
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    required
                    value={secondaryAdminInput}
                    onChange={(e) => setSecondaryAdminInput(e.target.value)}
                    placeholder="second.admin@gmail.com"
                    className="flex-1 min-w-[180px] px-3 py-2 border border-[#C59B38]/50 bg-white text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingAccessAction === 'secondary'}
                    className="px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold disabled:opacity-50"
                  >
                    {savingAccessAction === 'secondary'
                      ? t(language, 'Saving...', 'सहेजा जा रहा है...')
                      : t(language, 'Save Admin #2', 'एडमिन #2 सहेजें')}
                  </button>
                </div>
                <p className="text-[11px] text-[#6E493E]">
                  {t(
                    language,
                    'Setting a new Gmail here replaces the previous Admin #2 slot automatically.',
                    'यहाँ नया जीमेल सहेजने पर पिछला एडमिन #2 स्वतः बदल जाएगा।'
                  )}
                </p>
              </form>
            </div>
          </section>

          {/* 2. Incoming User Permission Requests Inbox */}
          <section className="bg-white border border-[#C59B38]/45 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                  {t(
                    language,
                    `User Permission Requests (${accessRequests.length})`,
                    `यूज़र अनुमति अनुरोध इनबॉक्स (${accessRequests.length})`
                  )}
                </h2>
                <p className="text-xs text-[#5C3A31] mt-0.5">
                  {t(
                    language,
                    'Requests submitted via the User Permission Box inside Sign-In. Approve to grant photo/video upload & remove access.',
                    'साइन-इन के अंदर यूज़र परमिशन बॉक्स से आए अनुरोध। स्वीकृत करने पर वे फ़ोटो/वीडियो अपलोड व हटा सकते हैं।'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadAdminRecords()}
                className="px-3 py-1.5 border border-[#C59B38]/50 bg-[#FBF7EE] text-xs font-semibold text-[#4A0E17] hover:bg-[#F3EAD8]"
              >
                {t(language, 'Refresh Inbox', 'रिफ्रेश करें')}
              </button>
            </div>

            {accessRequests.length === 0 ? (
              <p className="text-sm text-[#5C3A31]">
                {t(
                  language,
                  'No permission requests received yet.',
                  'अभी तक कोई अनुमति अनुरोध प्राप्त नहीं हुआ है।'
                )}
              </p>
            ) : (
              <div className="space-y-3">
                {accessRequests.map((reqItem) => (
                  <div
                    key={reqItem.requestId}
                    className="border border-[#C59B38]/35 bg-[#FBF7EE] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold text-[#2A0A10] text-sm">
                          {reqItem.displayName}
                        </span>
                        <span className="font-mono-nums px-2 py-0.5 bg-white border border-[#C59B38]/40 text-[#4A0E17]">
                          {reqItem.email}
                        </span>
                        <span
                          className={`px-2 py-0.5 font-semibold uppercase text-[10px] ${
                            reqItem.status === 'approved'
                              ? 'bg-[#DCFCE7] text-[#14532D]'
                              : reqItem.status === 'rejected'
                              ? 'bg-[#FEE2E2] text-[#991B1B]'
                              : 'bg-[#FEF3C7] text-[#78350F]'
                          }`}
                        >
                          {reqItem.status}
                        </span>
                      </div>
                      <p className="text-xs text-[#4B2A23]">&ldquo;{reqItem.message}&rdquo;</p>
                      <p className="text-[11px] text-[#6E493E]">
                        {t(language, 'Requested:', 'अनुरोधित अनुमति:')}{' '}
                        {reqItem.requestedRole === 'admin'
                          ? t(language, 'Admin Access', 'एडमिन एक्सेस')
                          : t(language, 'Upload & Remove Photos/Videos', 'फ़ोटो व वीडियो अपलोड/हटाने की अनुमति')}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={savingAccessAction === reqItem.requestId}
                        onClick={() => handleReviewAccessRequest(reqItem, 'approved_uploader')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{t(language, 'Approve Upload Access', 'अपलोड अनुमति दें')}</span>
                      </button>

                      {reqItem.requestedRole === 'admin' && (
                        <button
                          type="button"
                          disabled={savingAccessAction === reqItem.requestId}
                          onClick={() => handleReviewAccessRequest(reqItem, 'approved_admin')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>{t(language, 'Set as Admin #2', 'एडमिन #2 बनाएँ')}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={savingAccessAction === reqItem.requestId}
                        onClick={() => handleReviewAccessRequest(reqItem, 'rejected')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#DC2626] text-[#991B1B] hover:bg-[#FEE2E2] text-xs font-semibold disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{t(language, 'Reject / Revoke', 'अस्वीकार / हटाएँ')}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Active Authorized Gmail List */}
          <section className="bg-white border border-[#C59B38]/45 p-6 space-y-3">
            <h3 className="font-display text-lg font-bold text-[#2A0A10]">
              {t(
                language,
                `Currently Authorized Additional Gmail Accounts (${authorizedEmails.length})`,
                `वर्तमान अनुमोदित अतिरिक्त जीमेल खाते (${authorizedEmails.length})`
              )}
            </h3>
            {authorizedEmails.length === 0 ? (
              <p className="text-xs text-[#5C3A31]">
                {t(
                  language,
                  `Only ${PRIMARY_ADMIN_EMAIL} currently has access.`,
                  `वर्तमान में केवल ${PRIMARY_ADMIN_EMAIL} के पास एक्सेस है।`
                )}
              </p>
            ) : (
              <div className="divide-y divide-[#C59B38]/20 border border-[#C59B38]/30">
                {authorizedEmails.map((rec) => (
                  <div
                    key={rec.emailKey}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FBF7EE] text-xs"
                  >
                    <div>
                      <p className="font-mono-nums font-bold text-[#2A0A10]">{rec.email}</p>
                      <p className="text-[#5C3A31]">
                        {rec.displayName || 'Authorized User'} ·{' '}
                        {rec.role === 'secondary_admin'
                          ? t(language, 'Secondary Admin (#2)', 'द्वितीय एडमिन (#2)')
                          : t(language, 'Photo & Video Uploader', 'फ़ोटो व वीडियो अपलोडर')}
                      </p>
                    </div>
                    {rec.emailKey !== PRIMARY_ADMIN_EMAIL.toLowerCase() && (
                      <button
                        type="button"
                        disabled={savingAccessAction === rec.emailKey}
                        onClick={() => handleRevokeEmailAccess(rec.emailKey)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 border border-[#DC2626] text-[#991B1B] hover:bg-[#FEE2E2] font-semibold self-start sm:self-auto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t(language, 'Revoke Access', 'अनुमति हटाएँ')}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 7: WEBSITE CONTENT, ALL SITE BANNERS, LIVE DARSHAN URL & VISITOR BASE */}
      {activeTab === 'settings' && (
        <div className="space-y-8">
          {/* Central Website Page Banners & Section Images Inventory */}
          <section className="bg-white border border-[#C59B38]/40 p-6 space-y-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#2A0A10]">
                {t(
                  language,
                  'Website Page Banners & Section Photographs',
                  'वेबसाइट बैनर एवं मुख्य पृष्ठ छवियाँ'
                )}
              </h2>
              <p className="text-xs text-[#5C3A31] mt-1">
                {t(
                  language,
                  'Replace or restore any temple banner independently with preview and version history.',
                  'किसी भी मंदिर बैनर या पृष्ठ छवि को पूर्वावलोकन सहित स्वतंत्र रूप से बदलें या पिछली छवि वापस लाएँ।'
                )}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[
                {
                  slotId: 'setting-heroImageUrl',
                  targetType: 'setting' as const,
                  targetId: 'heroImageUrl',
                  label: t(language, 'Home Hero Banner', 'मुख्य पृष्ठ बैनर'),
                  url: websiteSettings.heroImageUrl || HERO_BANNER_IMAGE,
                },
                {
                  slotId: 'setting-aartiBannerUrl',
                  targetType: 'setting' as const,
                  targetId: 'aartiBannerUrl',
                  label: t(language, 'Home Welcome Aarti Photo', 'स्वागत संध्या आरती छवि'),
                  url: websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE,
                },
                {
                  slotId: 'page-about-temple',
                  targetType: 'page_banner' as const,
                  targetId: 'about-temple',
                  label: t(language, 'About Temple Photograph', 'मंदिर परिचय छायाचित्र'),
                  url:
                    imageSlots['page-about-temple']?.currentUrl ||
                    websiteSettings.heroImageUrl ||
                    HERO_BANNER_IMAGE,
                },
                {
                  slotId: 'page-aarti-banner',
                  targetType: 'page_banner' as const,
                  targetId: 'aarti-banner',
                  label: t(language, 'Online Aarti Standby Banner', 'ऑनलाइन आरती बैनर'),
                  url:
                    imageSlots['page-aarti-banner']?.currentUrl ||
                    websiteSettings.aartiBannerUrl ||
                    EVENING_AARTI_IMAGE,
                },
                {
                  slotId: 'page-live-darshan',
                  targetType: 'page_banner' as const,
                  targetId: 'live-darshan',
                  label: t(language, 'Live Darshan Standby Banner', 'लाइव दर्शन बैनर'),
                  url:
                    imageSlots['page-live-darshan']?.currentUrl ||
                    websiteSettings.heroImageUrl ||
                    HERO_BANNER_IMAGE,
                },
              ].map((banner) => (
                <div
                  key={banner.slotId}
                  className="border border-[#C59B38]/35 bg-[#FBF7EE] overflow-hidden flex flex-col"
                >
                  <div className="aspect-[16/9] bg-[#2B070D] overflow-hidden">
                    <img
                      src={banner.url}
                      alt={banner.label}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <AdminImageControl
                    slotId={banner.slotId}
                    targetType={banner.targetType}
                    targetId={banner.targetId}
                    label={banner.label}
                    currentUrl={banner.url}
                    compact
                  />
                  <div className="p-3">
                    <p className="text-xs font-bold text-[#2A0A10]">{banner.label}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-[#C59B38]/40 p-6 sm:p-8 space-y-5"
          >
            <h2 className="font-display text-2xl font-bold text-[#2A0A10]">
              Website Content, Live Darshan & Visitor Counter Settings
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Temple Name
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.templeName}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, templeName: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Hindi Name
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.hindiName}
                  onChange={(e) => setSettingsForm({ ...settingsForm, hindiName: e.target.value })}
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Tagline
                </label>
                <input
                  type="text"
                  value={settingsForm.tagline}
                  onChange={(e) => setSettingsForm({ ...settingsForm, tagline: e.target.value })}
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Location
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.location}
                  onChange={(e) => setSettingsForm({ ...settingsForm, location: e.target.value })}
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Contact Person
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.contactPerson}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, contactPerson: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Mobile & WhatsApp
                </label>
                <input
                  type="text"
                  required
                  value={settingsForm.mobile}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      mobile: e.target.value,
                      whatsapp: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Darshan Hours
                </label>
                <input
                  type="text"
                  value={settingsForm.darshanHours}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, darshanHours: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  Visitor Counter Base (e.g. 10828 + live visits = 010829)
                </label>
                <input
                  type="number"
                  min={0}
                  value={visitorBaseInput}
                  onChange={(e) => setVisitorBaseInput(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] font-mono-nums"
                />
              </div>
            </div>

            <div className="p-4 bg-[#FBF7EE] border border-[#C59B38]/30 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[#4A0E17]">
                Live Darshan YouTube Stream Control
              </p>
              <input
                type="text"
                value={settingsForm.liveDarshanYoutubeUrl}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, liveDarshanYoutubeUrl: e.target.value })
                }
                placeholder="https://www.youtube.com/watch?v=..."
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-white text-sm"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-[#2A0A10]">
                <input
                  type="checkbox"
                  checked={settingsForm.liveDarshanActive}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, liveDarshanActive: e.target.checked })
                  }
                />
                <span>Activate Live Darshan Stream on Public Website</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                Welcome Message
              </label>
              <textarea
                rows={3}
                value={settingsForm.welcomeMessage}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, welcomeMessage: e.target.value })
                }
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                Temple History (About Page)
              </label>
              <textarea
                rows={4}
                value={settingsForm.aboutHistory}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, aboutHistory: e.target.value })
                }
                className="w-full px-3 py-2 border border-[#C59B38]/40 bg-[#FBF7EE] text-sm"
              />
            </div>

            <button
              type="submit"
              className="px-7 py-3 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-sm font-semibold"
            >
              Save All Website Content
            </button>
          </form>

          {/* Devotee Contact Inquiries */}
          <div className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
            <h3 className="font-display text-xl font-bold text-[#2A0A10]">
              Recent Contact Us Inquiries ({inquiries.length})
            </h3>
            {inquiries.length === 0 ? (
              <p className="text-sm text-[#5C3A31]">No inquiries received yet.</p>
            ) : (
              <div className="space-y-3">
                {inquiries.map((inq) => (
                  <div key={inq.id} className="p-4 border border-[#C59B38]/25 bg-[#FBF7EE] text-sm">
                    <div className="flex justify-between font-semibold text-[#2A0A10]">
                      <span>{inq.subject}</span>
                      <span className="font-mono-nums text-xs text-[#4A0E17]">{inq.mobile}</span>
                    </div>
                    <p className="text-xs text-[#6E493E] mt-0.5">From: {inq.name}</p>
                    <p className="mt-2 text-[#4B2A23]">{inq.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

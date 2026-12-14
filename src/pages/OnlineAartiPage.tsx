import React, { useEffect, useRef, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  Check,
  Clock,
  Film,
  Flame,
  FolderOpen,
  Play,
  RotateCcw,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { auth, db, isAuthorizedAdminEmail } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminLoginBox } from '../components/AdminLoginBox';
import { AdminImageControl } from '../components/AdminImageControl';
import { AartiItem, AartiPeriod, StreamType } from '../types';
import { clampString, isValidSafeUrl, toYoutubeEmbedUrl } from '../utils/templeUtils';
import {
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
import { AARTI_HI_MAP, t } from '../data/translations';

export function OnlineAartiPage() {
  const {
    language,
    aartiList,
    websiteSettings,
    imageSlots,
    isAdmin,
    saveTempleMutation,
    refreshPublicData,
  } = useTemple();

  const isFirebaseAdmin = Boolean(
    auth.currentUser &&
      isAuthorizedAdminEmail(auth.currentUser.email) &&
      auth.currentUser.emailVerified
  );

  const aartiStandbyBanner =
    imageSlots['page-aarti-banner']?.currentUrl ||
    websiteSettings.aartiBannerUrl ||
    EVENING_AARTI_IMAGE;
  const isHi = language === 'hi';
  const [activePeriod, setActivePeriod] = useState<'all' | AartiPeriod>('all');
  const [selectedAarti, setSelectedAarti] = useState<AartiItem | null>(null);

  // Aarti Video Upload Modal State
  const videoInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [uploadTargetAarti, setUploadTargetAarti] = useState<AartiItem | null>(null);
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [youtubeInput, setYoutubeInput] = useState('');
  const [streamTypeInput, setStreamTypeInput] = useState<StreamType>('recorded_video');
  const [isLiveInput, setIsLiveInput] = useState(false);
  const [dragOverVideo, setDragOverVideo] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadErr, setUploadErr] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState('');
  const [confirmClearCardId, setConfirmClearCardId] = useState<string | null>(null);
  const [hostingLabel, setHostingLabel] = useState('YouTube / Cloud Video');

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  useEffect(() => {
    if (!uploadTargetAarti) return;
    isExpressUploadAvailable().then((expressOk) => {
      if (expressOk) {
        setHostingLabel('Resumable Media Server (up to 250 MB)');
      } else if (isCloudinaryConfigured()) {
        setHostingLabel('Cloudinary Free Video CDN (up to 250 MB)');
      } else {
        setHostingLabel('Free Built-in Video Hosting (up to 25 MB) / YouTube Link');
      }
    });
  }, [uploadTargetAarti]);

  const filtered =
    activePeriod === 'all' ? aartiList : aartiList.filter((a) => a.period === activePeriod);

  const featuredAarti = selectedAarti || aartiList.find((a) => a.isLiveNow) || aartiList[0];
  const ytEmbed =
    featuredAarti &&
    (featuredAarti.streamType === 'youtube_live' || !featuredAarti.recordedVideoUrl)
      ? toYoutubeEmbedUrl(featuredAarti.youtubeUrl)
      : null;
  const hasRecordedVideo = Boolean(
    featuredAarti?.recordedVideoUrl && isValidSafeUrl(featuredAarti.recordedVideoUrl)
  );

  const periodLabel = (p: 'all' | AartiPeriod) => {
    if (p === 'all') return t(language, 'All Aartis', 'सभी आरतियाँ');
    if (p === 'morning') return t(language, 'Morning Aarti', 'प्रातः आरती');
    if (p === 'evening') return t(language, 'Evening Aarti', 'संध्या आरती');
    return t(language, 'Special Aarti', 'विशेष आरती');
  };

  const featuredHi = featuredAarti ? AARTI_HI_MAP[featuredAarti.id] : undefined;

  const openVideoUploadModal = (item: AartiItem) => {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setSelectedVideoFile(null);
    setVideoPreviewUrl(null);
    setYoutubeInput(item.youtubeUrl || '');
    setStreamTypeInput(
      item.recordedVideoUrl ? 'recorded_video' : item.streamType || 'recorded_video'
    );
    setIsLiveInput(Boolean(item.isLiveNow));
    setUploadErr('');
    setUploadSuccess('');
    setUploadProgress(0);
    setUploadTargetAarti(item);
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const closeVideoUploadModal = () => {
    if (uploadingVideo) return;
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setSelectedVideoFile(null);
    setVideoPreviewUrl(null);
    setUploadErr('');
    setUploadSuccess('');
    setUploadTargetAarti(null);
  };

  const acceptPickedVideo = (file: File) => {
    setUploadErr('');
    setUploadSuccess('');
    const check = validateMediaFile(file, 'video');
    if (!check.valid) {
      setUploadErr(check.error || 'Unsupported video format.');
      return;
    }
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setSelectedVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setStreamTypeInput('recorded_video');
  };

  const handleSaveAartiVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadTargetAarti) return;
    if (!isAdmin) {
      setUploadErr(
        t(
          language,
          'Please sign in with an authorized Mandir Admin account first.',
          'आरती वीडियो सहेजने के लिए पहले अधिकृत मंदिर एडमिन खाते से साइन इन करें।'
        )
      );
      return;
    }

    const cleanYt = clampString(youtubeInput.trim(), 500);
    if (!selectedVideoFile && !cleanYt && !uploadTargetAarti.recordedVideoUrl) {
      setUploadErr(
        t(
          language,
          'Please select an MP4/WEBM/MOV video file from your device or enter a YouTube URL.',
          'कृपया अपने डिवाइस से वीडियो फ़ाइल (MP4/WEBM/MOV) चुनें या यूट्यूब लिंक दर्ज करें।'
        )
      );
      return;
    }

    setUploadingVideo(true);
    setUploadErr('');
    setUploadSuccess('');
    setUploadProgress(5);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      const oldVideoUrl = uploadTargetAarti.recordedVideoUrl || '';
      let nextRecordedUrl = oldVideoUrl;

      if (selectedVideoFile) {
        const thumbFile = await generateVideoThumbnail(selectedVideoFile, 480);
        const uploaded = await uploadMediaWithProgress(
          selectedVideoFile,
          thumbFile,
          (pct) => setUploadProgress(pct),
          'temple_media/aarti',
          controller.signal
        );
        nextRecordedUrl = uploaded.url;
      }

      const nextStreamType: StreamType = selectedVideoFile
        ? 'recorded_video'
        : cleanYt && streamTypeInput === 'youtube_live'
        ? 'youtube_live'
        : nextRecordedUrl
        ? 'recorded_video'
        : 'youtube_live';

      const safeName = clampString(uploadTargetAarti.name || 'Temple Aarti', 120);
      const safeTiming = clampString(uploadTargetAarti.timing || 'Daily Aarti', 80);
      const safePeriod: AartiPeriod =
        uploadTargetAarti.period === 'morning' ||
        uploadTargetAarti.period === 'evening' ||
        uploadTargetAarti.period === 'special'
          ? uploadTargetAarti.period
          : 'special';

      const updatedFields = {
        id: uploadTargetAarti.id,
        name: safeName.length >= 2 ? safeName : 'Temple Aarti',
        hindiName: clampString(uploadTargetAarti.hindiName || '', 120),
        period: safePeriod,
        timing: safeTiming.length >= 2 ? safeTiming : 'Daily Aarti',
        description: clampString(uploadTargetAarti.description || '', 600),
        streamType: nextStreamType,
        youtubeUrl: cleanYt,
        recordedVideoUrl: clampString(nextRecordedUrl, 500),
        isLiveNow: Boolean(isLiveInput),
        order:
          typeof uploadTargetAarti.order === 'number' && uploadTargetAarti.order >= 1
            ? Math.min(100, uploadTargetAarti.order)
            : 1,
      };

      const savedViaExpress = await saveTempleMutation(
        'upsertAarti',
        uploadTargetAarti.id,
        updatedFields,
        true
      );
      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            isAuthorizedAdminEmail(auth.currentUser.email) &&
            auth.currentUser.emailVerified)
      );
      if (canWriteFirestore) {
        try {
          await setDoc(doc(db, 'aarti', uploadTargetAarti.id), {
            ...updatedFields,
            updatedAt: serverTimestamp(),
          });
        } catch (fsErr) {
          if (!savedViaExpress) {
            throw fsErr instanceof Error
              ? fsErr
              : new Error('Unable to save Aarti video update.');
          }
        }
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }

      if (selectedVideoFile && oldVideoUrl && oldVideoUrl !== nextRecordedUrl) {
        await deleteRemoteMediaIfOwned(oldVideoUrl);
      }

      await refreshPublicData();

      setSelectedAarti({
        ...uploadTargetAarti,
        streamType: nextStreamType,
        youtubeUrl: cleanYt,
        recordedVideoUrl: clampString(nextRecordedUrl, 500),
        isLiveNow: Boolean(isLiveInput),
      });

      setUploadSuccess(
        t(
          language,
          'Aarti video uploaded and saved successfully.',
          'आरती वीडियो सफलतापूर्वक अपलोड व सहेजा गया।'
        )
      );
      window.setTimeout(() => {
        closeVideoUploadModal();
      }, 900);
    } catch (err) {
      setUploadErr(
        err instanceof Error
          ? err.message
          : t(language, 'Video upload failed. Please try again.', 'वीडियो अपलोड असफल रहा।')
      );
    } finally {
      uploadAbortRef.current = null;
      setUploadingVideo(false);
    }
  };

  const handleClearAartiVideo = async (targetItem: AartiItem = uploadTargetAarti!) => {
    if (!targetItem || !isAdmin) return;
    setUploadingVideo(true);
    setUploadErr('');
    try {
      const oldVideoUrl = targetItem.recordedVideoUrl || '';
      const safeName = clampString(targetItem.name || 'Temple Aarti', 120);
      const safeTiming = clampString(targetItem.timing || 'Daily Aarti', 80);
      const safePeriod: AartiPeriod =
        targetItem.period === 'morning' ||
        targetItem.period === 'evening' ||
        targetItem.period === 'special'
          ? targetItem.period
          : 'special';

      const clearedFields = {
        id: targetItem.id,
        name: safeName.length >= 2 ? safeName : 'Temple Aarti',
        hindiName: clampString(targetItem.hindiName || '', 120),
        period: safePeriod,
        timing: safeTiming.length >= 2 ? safeTiming : 'Daily Aarti',
        description: clampString(targetItem.description || '', 600),
        streamType: 'recorded_video' as StreamType,
        youtubeUrl: '',
        recordedVideoUrl: '',
        isLiveNow: false,
        order:
          typeof targetItem.order === 'number' && targetItem.order >= 1
            ? Math.min(100, targetItem.order)
            : 1,
      };
      const savedViaExpress = await saveTempleMutation(
        'upsertAarti',
        targetItem.id,
        clearedFields,
        true
      );
      const canWriteFirestore = Boolean(
        isFirebaseAdmin ||
          (auth.currentUser &&
            isAuthorizedAdminEmail(auth.currentUser.email) &&
            auth.currentUser.emailVerified)
      );
      if (canWriteFirestore) {
        try {
          await setDoc(doc(db, 'aarti', targetItem.id), {
            ...clearedFields,
            updatedAt: serverTimestamp(),
          });
        } catch (fsErr) {
          if (!savedViaExpress) {
            throw fsErr instanceof Error
              ? fsErr
              : new Error('Unable to remove attached Aarti video.');
          }
        }
      } else if (!savedViaExpress) {
        throw new Error('Authorized Mandir Admin sign-in required.');
      }
      if (oldVideoUrl) {
        await deleteRemoteMediaIfOwned(oldVideoUrl);
      }
      setConfirmClearCardId(null);
      if (selectedAarti?.id === targetItem.id) {
        setSelectedAarti({ ...targetItem, ...clearedFields });
      }
      await refreshPublicData();
      if (uploadTargetAarti?.id === targetItem.id) {
        setYoutubeInput('');
        setUploadSuccess(
          t(language, 'Attached video removed.', 'संलग्न आरती वीडियो हटाया गया।')
        );
        window.setTimeout(() => {
          closeVideoUploadModal();
        }, 700);
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Unable to clear video.');
    } finally {
      setUploadingVideo(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-12">
      <div className="border-b border-[#C59B38]/35 pb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {t(language, 'Sacred Hymns & Daily Schedule', 'पावन आरती एवं दैनिक समय-सारिणी')}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
            {t(language, 'Online Aarti', 'ऑनलाइन आरती')}
          </h1>
          <p className="mt-2 text-base text-[#4B2A23] max-w-2xl">
            {t(
              language,
              'Morning Mangala Aarti, Evening Sandhya Maha Aarti, and Special Festival Aarti streams and recordings managed by temple priests.',
              'प्रातः मंगला आरती, संध्या महा आरती एवं विशेष पर्व आरती के लाइव प्रसारण और रिकॉर्डिंग देखें।'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3EAD8] border border-[#C59B38]/30">
          {(['all', 'morning', 'evening', 'special'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActivePeriod(tab)}
              className={`px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                activePeriod === tab
                  ? 'bg-[#4A0E17] text-[#F6DF9B]'
                  : 'text-[#4A0E17] hover:bg-white/60'
              }`}
            >
              {periodLabel(tab)}
            </button>
          ))}
        </div>
      </div>

      {featuredAarti && (
        <section className="bg-[#2B070D] text-[#FBF7EE] border border-[#C59B38]/40 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          <div className="lg:col-span-8 flex flex-col bg-black">
            <div className="aspect-video flex items-center justify-center relative">
              {hasRecordedVideo && featuredAarti.streamType !== 'youtube_live' ? (
                <ResolvedVideo
                  key={featuredAarti.recordedVideoUrl}
                  src={featuredAarti.recordedVideoUrl}
                  controls
                  playsInline
                  poster={aartiStandbyBanner}
                  className="w-full h-full object-contain"
                />
              ) : ytEmbed ? (
                <iframe
                  src={ytEmbed}
                  title={featuredAarti.name}
                  className="w-full h-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : hasRecordedVideo ? (
                <ResolvedVideo
                  key={featuredAarti.recordedVideoUrl}
                  src={featuredAarti.recordedVideoUrl}
                  controls
                  playsInline
                  poster={aartiStandbyBanner}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="relative w-full h-full">
                  <ResolvedImg
                    src={aartiStandbyBanner}
                    fallbackSrc={EVENING_AARTI_IMAGE}
                    alt={featuredAarti.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-65"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A0408] via-[#1A0408]/45 to-transparent flex flex-col items-center justify-center p-6 text-center">
                    <div className="w-14 h-14 border border-[#C59B38] bg-[#4A0E17]/90 flex items-center justify-center mb-4">
                      <Flame className="w-7 h-7 text-[#E66C14]" />
                    </div>
                    <p className="font-hindi text-xl text-[#F6DF9B] font-semibold">
                      {isHi ? featuredAarti.name : featuredAarti.hindiName}
                    </p>
                    <h2 className="font-display text-2xl font-bold text-white mt-1">
                      {isHi ? featuredAarti.hindiName || featuredAarti.name : featuredAarti.name}
                    </h2>
                    <p className="mt-2 text-xs sm:text-sm text-[#E8D5A7] max-w-md">
                      {isAdmin
                        ? t(
                            language,
                            `Scheduled Daily: ${featuredAarti.timing}. Use the Video Upload Option Block below to upload an Aarti video or link YouTube Live.`,
                            `दैनिक समय: ${featuredHi?.timing || featuredAarti.timing}। नीचे वीडियो अपलोड विकल्प ब्लॉक से आरती वीडियो या यूट्यूब लाइव जोड़ें।`
                          )
                        : t(
                            language,
                            `Scheduled Daily: ${featuredAarti.timing}. Live Aarti stream and sacred recordings will appear here during darshan hours.`,
                            `दैनिक समय: ${featuredHi?.timing || featuredAarti.timing}। आरती प्रसारण एवं रिकॉर्डिंग दर्शन समय पर यहाँ उपलब्ध होंगी।`
                          )}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Player Photo + Video Upload Controls (Admin Only) */}
            {isAdmin && (
              <div className="bg-[#2B070D] border-t border-[#C59B38]/40 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openVideoUploadModal(featuredAarti)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {t(
                      language,
                      `Upload / Change Aarti Video (${featuredAarti.name})`,
                      `आरती वीडियो अपलोड / बदलें (${featuredAarti.hindiName || featuredAarti.name})`
                    )}
                  </span>
                </button>
                <span className="text-[11px] text-[#E8D5A7]/80">
                  {hasRecordedVideo
                    ? t(language, 'Uploaded Video Ready', 'अपलोड वीडियो उपलब्ध')
                    : ytEmbed
                    ? t(language, 'YouTube Stream Linked', 'यूट्यूब स्ट्रीम संलग्न')
                    : t(language, 'Standby Poster Active', 'स्टैंडबाय पोस्टर')}
                </span>
              </div>
            )}

            <AdminImageControl
              slotId="page-aarti-banner"
              targetType="page_banner"
              targetId="aarti-banner"
              label={t(language, 'Online Aarti Standby Banner Photo', 'ऑनलाइन आरती बैनर फ़ोटो')}
              buttonLabel={t(language, 'Upload / Change Aarti Banner Photo', 'आरती बैनर फ़ोटो बदलें')}
              currentUrl={aartiStandbyBanner}
            />
          </div>

          <div className="lg:col-span-4 p-7 flex flex-col justify-between bg-[#3B0A12]">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#F6DF9B]">
                <Video className="w-4 h-4 text-[#E66C14]" />
                <span>
                  {featuredAarti.isLiveNow
                    ? t(language, 'Active Live Broadcast', 'सक्रिय लाइव प्रसारण')
                    : featuredAarti.streamType === 'youtube_live'
                    ? t(language, 'YouTube Stream Channel', 'यूट्यूब स्ट्रीम चैनल')
                    : t(language, 'Recorded Aarti Archive', 'रिकॉर्ड की गई आरती')}
                </span>
              </div>
              <h2 className="font-display text-2xl font-bold text-white">
                {isHi ? featuredAarti.hindiName || featuredAarti.name : featuredAarti.name}
              </h2>
              <p className="font-hindi text-base text-[#F6DF9B]">
                {isHi ? featuredAarti.name : featuredAarti.hindiName}
              </p>
              <p className="text-sm text-[#E8D5A7]/90 leading-relaxed pt-2">
                {isHi && featuredHi ? featuredHi.description : featuredAarti.description}
              </p>
            </div>

            <div className="mt-6 pt-4 border-t border-[#C59B38]/25 text-xs text-[#E8D5A7] space-y-2">
              <p className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-[#C59B38]" />
                <span>
                  {t(language, 'Timing', 'समय')}:{' '}
                  {isHi && featuredHi ? featuredHi.timing : featuredAarti.timing}
                </span>
              </p>
              <p>
                {t(language, 'Section', 'विभाग')}: {periodLabel(featuredAarti.period)}
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => openVideoUploadModal(featuredAarti)}
                  className="mt-3 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>{t(language, 'Upload Video for This Aarti', 'इस आरती हेतु वीडियो अपलोड करें')}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Aarti Schedule Grid with Per-Card Video Upload Option Block */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#2A0A10]">
              {t(
                language,
                'Morning, Evening & Special Festival Aarti Schedule',
                'प्रातः, संध्या एवं विशेष पर्व आरती समय-सारिणी'
              )}
            </h2>
            <p className="text-xs text-[#6E493E] mt-1">
              {isAdmin
                  ? t(
                    language,
                    'Select any Aarti below to watch or upload an MP4, MOV, or WEBM Aarti video (up to 250 MB).',
                    'नीचे किसी भी आरती को देखने या 250 MB तक MP4, MOV, WEBM वीडियो अपलोड करने के लिए विकल्प चुनें।'
                  )
                : t(
                    language,
                    'Select any Aarti below to view timings and watch the Aarti player.',
                    'आरती का समय देखने एवं प्लेयर खोलने के लिए नीचे से आरती चुनें।'
                  )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((item) => {
            const isSelected = featuredAarti?.id === item.id;
            const hiItem = AARTI_HI_MAP[item.id];
            const itemHasVideo = Boolean(
              (item.recordedVideoUrl && isValidSafeUrl(item.recordedVideoUrl)) ||
                toYoutubeEmbedUrl(item.youtubeUrl)
            );
            return (
              <div
                key={item.id}
                className={`bg-white border p-6 flex flex-col justify-between transition-colors ${
                  isSelected ? 'border-[#E66C14]' : 'border-[#C59B38]/35'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-[#8C2D19] font-semibold uppercase tracking-wider">
                    <span>{periodLabel(item.period)}</span>
                    {item.isLiveNow && (
                      <span className="text-[#15803D]">{t(language, 'Live Now', 'अभी लाइव')}</span>
                    )}
                  </div>
                  <h3 className="font-display text-xl font-bold text-[#2A0A10] mt-2">
                    {isHi ? item.hindiName || item.name : item.name}
                  </h3>
                  <p className="font-hindi text-sm text-[#4A0E17] font-semibold">
                    {isHi ? item.name : item.hindiName}
                  </p>
                  <p className="font-mono-nums text-xs text-[#6E493E] mt-2">
                    {isHi && hiItem ? hiItem.timing : item.timing}
                  </p>
                  <p className="mt-3 text-sm text-[#4B2A23] leading-relaxed">
                    {isHi && hiItem ? hiItem.description : item.description}
                  </p>
                </div>

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setSelectedAarti(item)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#FBF7EE] text-xs font-semibold transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t(language, 'Open Aarti Player', 'आरती प्लेयर खोलें')}</span>
                  </button>

                  {/* Video Upload Option Block (Admin Only) */}
                  {isAdmin && (
                    <div className="bg-[#FBF7EE] border border-[#C59B38]/45 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#5C3A31]">
                        <span className="font-semibold uppercase tracking-wider text-[#8C2D19] flex items-center gap-1">
                          <Film className="w-3 h-3" />
                          <span>{t(language, 'Video Upload Option', 'वीडियो अपलोड विकल्प')}</span>
                        </span>
                        <span className="truncate">
                          {itemHasVideo
                            ? t(language, 'Video Linked', 'वीडियो संलग्न')
                            : t(language, 'No Video Yet', 'वीडियो उपलब्ध नहीं')}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openVideoUploadModal(item)}
                          className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {itemHasVideo
                              ? t(language, 'Replace / Edit Video', 'वीडियो बदलें / अपलोड करें')
                              : t(language, 'Browse & Upload Video', 'वीडियो चुनें / अपलोड करें')}
                          </span>
                        </button>
                        {itemHasVideo &&
                          (confirmClearCardId === item.id ? (
                            <button
                              type="button"
                              disabled={uploadingVideo}
                              onClick={() => void handleClearAartiVideo(item)}
                              className="px-2.5 py-2 bg-[#DC2626] text-white text-xs font-semibold"
                            >
                              {t(language, 'Confirm', 'हटाएँ')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmClearCardId(item.id)}
                              className="px-2.5 py-2 border border-[#DC2626]/50 text-[#991B1B] hover:bg-[#FEE2E2] text-xs font-semibold"
                              title={t(language, 'Delete Video', 'वीडियो हटाएँ')}
                            >
                              {t(language, 'Delete', 'हटाएँ')}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Inline Aarti Video Upload Modal (Admin Only) */}
      {isAdmin && uploadTargetAarti && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t(language, 'Upload Aarti Video', 'आरती वीडियो अपलोड')}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeVideoUploadModal();
          }}
        >
          <div className="bg-[#FBF7EE] text-[#2A0A10] border-2 border-[#C59B38] w-full max-w-2xl shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 flex items-center justify-between gap-4 border-b border-[#C59B38]/40 sticky top-0 z-10">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-[#F6DF9B]">
                  {t(language, 'Aarti Video Upload Manager', 'आरती वीडियो अपलोड प्रबंधन')}
                </p>
                <h2 className="font-display text-lg font-bold">
                  {isHi
                    ? uploadTargetAarti.hindiName || uploadTargetAarti.name
                    : uploadTargetAarti.name}
                </h2>
              </div>
              <button
                type="button"
                disabled={uploadingVideo}
                onClick={closeVideoUploadModal}
                className="p-1.5 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17]"
                aria-label={t(language, 'Close', 'बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAartiVideo} className="p-5 sm:p-6 space-y-5">
              {!isAdmin && <AdminLoginBox compact />}

              {uploadErr && (
                <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
                  {uploadErr}
                </div>
              )}
              {uploadSuccess && (
                <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
                  <Check className="w-4 h-4" />
                  <span>{uploadSuccess}</span>
                </div>
              )}

              <div className="bg-[#F3EAD8] border border-[#C59B38]/40 px-3 py-2 text-[11px] text-[#4A0E17] flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {t(language, 'Active Video Hosting', 'सक्रिय वीडियो होस्टिंग')}:
                </span>
                <span>{hostingLabel}</span>
              </div>

              {/* Video File Picker & Drag-Drop Box */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverVideo(true);
                }}
                onDragLeave={() => setDragOverVideo(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverVideo(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) acceptPickedVideo(file);
                }}
                className={`border-2 border-dashed p-5 text-center transition-colors ${
                  dragOverVideo
                    ? 'border-[#E66C14] bg-[#FEF3C7]/60'
                    : 'border-[#C59B38]/65 bg-white'
                }`}
              >
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) acceptPickedVideo(file);
                  }}
                  className="hidden"
                />

                {videoPreviewUrl ? (
                  <div className="space-y-3">
                    <video
                      src={videoPreviewUrl}
                      controls
                      playsInline
                      className="w-full max-h-56 bg-black mx-auto"
                    />
                    {selectedVideoFile && (
                      <p className="text-xs font-mono-nums text-[#4A0E17]">
                        {selectedVideoFile.name} ({formatFileSize(selectedVideoFile.size)})
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="submit"
                        disabled={uploadingVideo || !isAdmin}
                        className="inline-flex items-center gap-2 px-5 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>
                          {uploadingVideo
                            ? t(language, 'Uploading Video...', 'वीडियो अपलोड हो रहा है...')
                            : t(language, 'Upload & Save Video Now', 'अभी वीडियो अपलोड व सहेजें')}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={uploadingVideo}
                        onClick={() => videoInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{t(language, 'Choose Different Video', 'दूसरा वीडियो चुनें')}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => videoInputRef.current?.click()}
                    className="cursor-pointer py-3 space-y-2"
                  >
                    <Film className="w-8 h-8 text-[#E66C14] mx-auto" />
                    <p className="text-sm font-semibold text-[#2A0A10]">
                      {t(
                        language,
                        'Browse Video from PC / Mobile or Drag & Drop (MP4, MOV, WEBM up to 250 MB)',
                        'कंप्यूटर / मोबाइल से आरती वीडियो चुनें या यहाँ ड्रैग करें (MP4, MOV, WEBM अधिकतम 250 MB)'
                      )}
                    </p>
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 px-4 py-2 bg-[#4A0E17] text-[#F6DF9B] text-xs font-semibold"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t(language, 'Browse Video File', 'वीडियो फ़ाइल चुनें')}</span>
                    </button>
                  </div>
                )}
              </div>

              {uploadingVideo && selectedVideoFile && (
                <div className="space-y-1">
                  <div className="w-full h-2.5 bg-[#E5DEC9]">
                    <div
                      className="h-2.5 bg-[#E66C14] transition-all"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                  <p className="text-xs font-mono-nums text-[#4A0E17]">
                    {t(language, 'Uploading Aarti video...', 'आरती वीडियो अपलोड हो रहा है...')}{' '}
                    {uploadProgress}%
                  </p>
                </div>
              )}

              {/* Optional YouTube URL + Live Toggle */}
              <div className="bg-white border border-[#C59B38]/35 p-4 space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(
                      language,
                      'Or YouTube Live / Aarti Video Link (Optional)',
                      'या यूट्यूब लाइव / आरती वीडियो लिंक (वैकल्पिक)'
                    )}
                  </label>
                  <input
                    type="url"
                    placeholder="https://www.youtube.com/watch?v=..."
                    value={youtubeInput}
                    onChange={(e) => setYoutubeInput(e.target.value)}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-[#FBF7EE]"
                  />
                </div>
                <label className="inline-flex items-center gap-2 font-medium text-[#4A0E17]">
                  <input
                    type="checkbox"
                    checked={isLiveInput}
                    onChange={(e) => setIsLiveInput(e.target.checked)}
                  />
                  <span>{t(language, 'Mark this Aarti as Live Now', 'इस आरती को अभी लाइव दिखाएँ')}</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-3 pb-1 border-t border-[#C59B38]/30 sticky bottom-0 bg-[#FBF7EE] z-10">
                <button
                  type="submit"
                  disabled={uploadingVideo || !isAdmin}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-45"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {uploadingVideo
                      ? t(language, 'Uploading & Saving...', 'अपलोड व सहेजा जा रहा है...')
                      : t(language, 'Save / Update Aarti Video', 'आरती वीडियो सहेजें / अपडेट करें')}
                  </span>
                </button>

                {uploadingVideo && (
                  <button
                    type="button"
                    onClick={() => uploadAbortRef.current?.abort()}
                    className="px-4 py-2.5 bg-[#DC2626] text-white text-xs font-semibold"
                  >
                    {t(language, 'Cancel Upload', 'अपलोड रोकें')}
                  </button>
                )}

                {isAdmin &&
                  (uploadTargetAarti.recordedVideoUrl || uploadTargetAarti.youtubeUrl) && (
                    <button
                      type="button"
                      disabled={uploadingVideo}
                      onClick={() => void handleClearAartiVideo(uploadTargetAarti)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-[#DC2626]/40 text-[#991B1B] hover:bg-[#FEE2E2] text-xs font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t(language, 'Remove Video', 'वीडियो हटाएँ')}</span>
                    </button>
                  )}

                <button
                  type="button"
                  disabled={uploadingVideo}
                  onClick={closeVideoUploadModal}
                  className="ml-auto px-4 py-2.5 border border-[#C59B38]/50 text-[#4B2A23] hover:bg-[#F3EAD8] text-xs font-semibold"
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


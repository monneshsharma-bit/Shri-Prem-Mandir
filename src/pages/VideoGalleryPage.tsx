import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { FolderOpen, Repeat, Upload, Video } from 'lucide-react';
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
  generateVideoThumbnail,
  uploadMediaWithProgress,
  validateMediaFile,
} from '../utils/mediaUpload';
import { ResolvedImg, ResolvedVideo } from '../utils/mediaAssets';
import { EVENING_AARTI_IMAGE } from '../data/templeDefaults';
import { t } from '../data/translations';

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
    const set = new Set<string>(approvedVideos.map((v) => v.album));
    return ['All Albums', ...Array.from(set)];
  }, [approvedVideos]);

  const [selectedAlbum, setSelectedAlbum] = useState('All Albums');
  const [globalLoop, setGlobalLoop] = useState(true);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState('');

  const visibleVideos = useMemo(() => {
    if (selectedAlbum === 'All Albums') return approvedVideos;
    return approvedVideos.filter((v) => v.album === selectedAlbum);
  }, [approvedVideos, selectedAlbum]);

  const handleBrowseVideos = async (files: FileList | null) => {
    if (!files || files.length === 0 || !isAdmin || !activeAdminProfile) return;
    setUploadError('');
    setUploadStatus('');
    setUploadingVideo(true);
    setUploadProgress(5);

    try {
      const uid = activeAdminProfile.uid;
      let success = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const check = validateMediaFile(file, 'video');
        if (!check.valid) {
          setUploadError(check.error || 'Unsupported video format.');
          continue;
        }

        const thumbFile = await generateVideoThumbnail(file, 480);
        const uploaded = await uploadMediaWithProgress(file, thumbFile, (pct) => {
          setUploadProgress(Math.round(((i + pct / 100) / files.length) * 100));
        });

        const recordId = generateRecordId('VID');
        const baseTitle = file.name
          .replace(/\.[^/.]+$/, '')
          .replace(/[_-]+/g, ' ')
          .trim()
          .slice(0, 80);
        const videoDoc: GalleryVideo = {
          id: recordId,
          title: clampString(baseTitle.length >= 2 ? baseTitle : 'Temple Video', 120),
          album: clampString(
            selectedAlbum !== 'All Albums' ? selectedAlbum : 'Daily Aarti',
            80
          ),
          description: '',
          videoUrl: clampString(uploaded.url, 600),
          youtubeUrl: '',
          thumbnailUrl: clampString(
            uploaded.thumbUrl || websiteSettings.aartiBannerUrl || EVENING_AARTI_IMAGE,
            600
          ),
          fileSize: uploaded.size,
          mimeType: clampString(uploaded.mimeType || 'video/mp4', 80),
          loopPlayback: true,
          status: 'approved',
          uploadedBy: uid,
        };

        const savedViaExpress = await saveTempleMutation(
          'upsertGalleryVideo',
          recordId,
          videoDoc as unknown as Record<string, unknown>,
          true
        );
        if (isFirebaseAdmin) {
          try {
            await setDoc(doc(db, 'videos', recordId), {
              ...videoDoc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (fsErr) {
            if (!savedViaExpress) {
              throw fsErr instanceof Error
                ? fsErr
                : new Error('Unable to save video record.');
            }
          }
        } else if (!savedViaExpress) {
          throw new Error('Authorized Mandir Admin sign-in required.');
        }
        success += 1;
      }

      if (success > 0) {
        await refreshPublicData();
        setUploadStatus(
          t(
            language,
            `${success} video(s) uploaded and published to gallery.`,
            `${success} वीडियो सफलतापूर्वक अपलोड हो गए।`
          )
        );
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Video upload failed.');
    } finally {
      setUploadingVideo(false);
      setUploadProgress(0);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  };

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
              'Watch temple Aarti ceremonies, bhajan sandhyas, and festive highlights with continuous loop playback.',
              'मंदिर आरती, भजन संध्या और पर्व महोत्सव के वीडियो निरंतर लूप प्लेबैक के साथ देखें।'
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
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                multiple
                onChange={(e) => handleBrowseVideos(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingVideo}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] disabled:opacity-60 text-white text-xs font-semibold"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>
                  {uploadingVideo
                    ? `${t(language, 'Uploading', 'अपलोड हो रहा है')} ${uploadProgress}%`
                    : t(language, 'Browse & Upload Video', 'वीडियो ब्राउज़ एवं अपलोड करें')}
                </span>
              </button>
              <Link
                to="/admin?tab=media"
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#4A0E17] text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{t(language, 'Media Queue', 'मीडिया प्रबंधन')}</span>
              </Link>
            </>
          )}
        </div>
      </div>

      {uploadStatus && (
        <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-4 py-3 text-sm font-medium">
          {uploadStatus}
        </div>
      )}
      {uploadError && (
        <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-4 py-3 text-sm font-medium">
          {uploadError}
        </div>
      )}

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

      {visibleVideos.length === 0 ? (
        <div className="bg-white border border-[#C59B38]/30 p-10 text-center text-sm text-[#5C3A31]">
          {t(language, 'No approved videos in this album yet.', 'इस एल्बम में अभी कोई वीडियो नहीं है।')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {visibleVideos.map((vid) => {
            const ytEmbed = toYoutubeEmbedUrl(vid.youtubeUrl);
            const hasUploadedFile = vid.videoUrl && isValidSafeUrl(vid.videoUrl);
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
                                'Ready for MP4 / MOV upload or YouTube video link from the Admin Dashboard.',
                                'एडमिन डैशबोर्ड से MP4 / MOV वीडियो ब्राउज़ करके अपलोड करें अथवा यूट्यूब लिंक जोड़ें।'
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

                <AdminImageControl
                  slotId={`video-thumb-${vid.id}`}
                  targetType="video"
                  targetId={vid.id}
                  label={`${t(language, 'Video Cover', 'वीडियो थंबनेल')}: ${vid.title}`}
                  currentUrl={vid.thumbnailUrl || EVENING_AARTI_IMAGE}
                  compact
                />

                <div className="p-6 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#8C2D19] font-medium">
                    <span>{vid.album}</span>
                    {shouldLoop && <span>{t(language, 'Loop Enabled', 'लूप चालू')}</span>}
                  </div>
                  <h2 className="font-display text-xl font-bold text-[#2A0A10]">{vid.title}</h2>
                  <p className="text-sm text-[#4B2A23] leading-relaxed">{vid.description}</p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

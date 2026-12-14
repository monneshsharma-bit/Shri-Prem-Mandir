import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderOpen,
  History,
  Image as ImageIcon,
  Images,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, isAuthorizedAdminEmail } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminLoginBox } from './AdminLoginBox';
import { GalleryPhoto, ImageTargetType } from '../types';
import { clampString, detectDeviceSource, generateRecordId } from '../utils/templeUtils';
import {
  computeFileFingerprint,
  formatFileSize,
  generateImageThumbnail,
  uploadMediaWithProgress,
  validateMediaFile,
} from '../utils/mediaUpload';
import { t } from '../data/translations';
import { DeityArtwork } from './DeityArtwork';

interface AdminImageControlProps {
  slotId: string;
  targetType: ImageTargetType;
  targetId: string;
  label: string;
  currentUrl: string;
  buttonLabel?: string;
  compact?: boolean;
  className?: string;
}

interface StagedControlFile {
  id: string;
  file: File;
  previewUrl: string;
  fileHash: string;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
}

export function AdminImageControl({
  slotId,
  targetType,
  targetId,
  label,
  currentUrl,
  buttonLabel,
  compact = false,
  className = '',
}: AdminImageControlProps) {
  const {
    language,
    isAdmin,
    activeAdminProfile,
    galleryPhotos,
    imageSlots,
    replaceWebsiteImage,
    restorePreviousWebsiteImage,
    deleteWebsiteImageSlot,
    saveTempleMutation,
    refreshPublicData,
  } = useTemple();

  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState(false);
  const [deletingSlot, setDeletingSlot] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedControlFile[]>([]);
  const [selectedGalleryUrl, setSelectedGalleryUrl] = useState<string>('');
  const [selectedGalleryThumb, setSelectedGalleryThumb] = useState<string>('');
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stagedRef = useRef<StagedControlFile[]>([]);
  stagedRef.current = stagedFiles;

  const slot = imageSlots[slotId];
  const previousUrl = slot?.previousUrl && slot.previousUrl !== currentUrl ? slot.previousUrl : '';
  const historyUrls = (slot?.historyUrls || []).filter((u) => u && u !== currentUrl);

  const approvedGallery = useMemo(
    () => galleryPhotos.filter((p) => p.status === 'approved'),
    [galleryPhotos]
  );

  useEffect(() => {
    return () => {
      stagedRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  const resetSelection = () => {
    stagedRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setStagedFiles([]);
    setSelectedGalleryUrl('');
    setSelectedGalleryThumb('');
    setErrorMsg('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (uploading || restoring) return;
    resetSelection();
    setSuccessMsg('');
    setModalOpen(false);
  };

  const acceptPickedFiles = async (filesList: FileList | File[]) => {
    setErrorMsg('');
    setSuccessMsg('');
    const incoming = Array.from(filesList).slice(0, 20);
    if (incoming.length === 0) return;

    const currentHashes = new Set(stagedRef.current.map((s) => s.fileHash));
    const currentNames = new Set(
      stagedRef.current.map((s) => `${s.file.name.toLowerCase()}:${s.file.size}`)
    );

    const added: StagedControlFile[] = [];
    const warnings: string[] = [];

    for (const file of incoming) {
      const check = validateMediaFile(file, 'image');
      if (!check.valid) {
        warnings.push(check.error || `${file.name}: unsupported image.`);
        continue;
      }

      const nameKey = `${file.name.toLowerCase()}:${file.size}`;
      const hash = await computeFileFingerprint(file);

      if (currentHashes.has(hash) || currentNames.has(nameKey)) {
        warnings.push(
          t(language, `Skipped duplicate in queue: ${file.name}`, `डुप्लीकेट फ़ोटो छोड़ी गई: ${file.name}`)
        );
        continue;
      }

      currentHashes.add(hash);
      currentNames.add(nameKey);
      added.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        fileHash: hash,
        progress: 0,
        status: 'pending',
      });
    }

    if (warnings.length > 0) {
      setErrorMsg(warnings.slice(0, 3).join(' '));
    }

    if (added.length > 0) {
      setSelectedGalleryUrl('');
      setSelectedGalleryThumb('');
      setStagedFiles((prev) => [...prev, ...added]);
    }
  };

  const handleRemoveStaged = (id: string) => {
    if (uploading) return;
    setStagedFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      acceptPickedFiles(e.target.files);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      acceptPickedFiles(e.dataTransfer.files);
      return;
    }
    const draggedGalleryUrl = e.dataTransfer.getData('text/spm-gallery-url');
    if (draggedGalleryUrl) {
      resetSelection();
      setSelectedGalleryUrl(draggedGalleryUrl);
      setSelectedGalleryThumb(
        e.dataTransfer.getData('text/spm-gallery-thumb') || draggedGalleryUrl
      );
      setErrorMsg('');
      setSuccessMsg('');
    }
  };

  const handleGalleryPick = (imageUrl: string, thumbUrl?: string) => {
    resetSelection();
    setSelectedGalleryUrl(imageUrl);
    setSelectedGalleryThumb(thumbUrl || imageUrl);
    setSuccessMsg('');
  };

  const primaryPreviewSrc = stagedFiles[0]?.previewUrl || selectedGalleryUrl || null;
  const canSave = isAdmin && Boolean(stagedFiles.length > 0 || selectedGalleryUrl);

  const handleSaveUpdate = async () => {
    if (!isAdmin || !activeAdminProfile) {
      setErrorMsg(
        t(
          language,
          'Please sign in with an authorized Mandir Admin account first.',
          'बदलाव सहेजने के लिए पहले अधिकृत मंदिर एडमिन खाते से साइन इन करें।'
        )
      );
      return;
    }
    if (stagedFiles.length === 0 && !selectedGalleryUrl) return;

    setUploading(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      if (selectedGalleryUrl && stagedFiles.length === 0) {
        await replaceWebsiteImage({
          slotId,
          targetType,
          targetId,
          label,
          previousUrlFallback: currentUrl,
          newUrl: selectedGalleryUrl,
          thumbnailUrl: selectedGalleryThumb || selectedGalleryUrl,
        });

        resetSelection();
        setSuccessMsg(
          t(language, 'Image replaced and saved permanently.', 'छवि सफलतापूर्वक बदलकर सहेजी गई।')
        );
        window.setTimeout(() => {
          setSuccessMsg('');
          setModalOpen(false);
        }, 900);
        return;
      }

      const uid = activeAdminProfile.uid;
      const isFirebaseAdmin = Boolean(
        auth.currentUser &&
          isAuthorizedAdminEmail(auth.currentUser.email) &&
          auth.currentUser.emailVerified
      );
      const device = detectDeviceSource();
      let firstUploadedUrl = '';
      let firstThumbUrl = '';
      let extraGalleryCount = 0;

      for (let i = 0; i < stagedFiles.length; i++) {
        const item = stagedFiles[i];
        setStagedFiles((prev) =>
          prev.map((s) => (s.id === item.id ? { ...s, status: 'uploading', progress: 8 } : s))
        );

        try {
          const thumbFile = await generateImageThumbnail(item.file, 480);
          const uploaded = await uploadMediaWithProgress(item.file, thumbFile, (pct) => {
            setStagedFiles((prev) =>
              prev.map((s) => (s.id === item.id ? { ...s, progress: pct } : s))
            );
          });

          setStagedFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'done', progress: 100 } : s))
          );

          if (i === 0) {
            firstUploadedUrl = uploaded.url;
            firstThumbUrl = uploaded.thumbUrl || uploaded.url;
          } else {
            const recordId = generateRecordId('PHO');
            const baseTitle = item.file.name
              .replace(/\.[^/.]+$/, '')
              .replace(/[_-]+/g, ' ')
              .trim()
              .slice(0, 80);
            const safeTitle = clampString(
              baseTitle.length >= 2 ? baseTitle : label || 'Temple Photograph',
              120
            );
            const photoDoc: GalleryPhoto = {
              id: recordId,
              title: safeTitle,
              album: 'Temple Chronicles',
              caption: clampString(label || '', 400),
              imageUrl: clampString(uploaded.url, 600),
              thumbnailUrl: clampString(uploaded.thumbUrl || uploaded.url, 600),
              fileHash: clampString(uploaded.fileHash || item.fileHash, 80),
              fileSize: uploaded.size,
              mimeType: clampString(uploaded.mimeType || 'image/webp', 80),
              sourceDevice: clampString(device, 40),
              status: 'approved',
              isSliderFeatured: targetId === 'heroImageUrl' || slotId.startsWith('gallery-'),
              uploadedBy: uid,
            };
            const savedViaExpress = await saveTempleMutation(
              'upsertGalleryPhoto',
              recordId,
              photoDoc as unknown as Record<string, unknown>,
              true
            );
            if (isFirebaseAdmin) {
              try {
                await setDoc(doc(db, 'gallery', recordId), {
                  ...photoDoc,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              } catch (fsErr) {
                if (!savedViaExpress) {
                  throw fsErr instanceof Error
                    ? fsErr
                    : new Error('Unable to save extra gallery photo.');
                }
              }
            } else if (!savedViaExpress) {
              throw new Error('Authorized Mandir Admin sign-in required.');
            }
            extraGalleryCount += 1;
          }
        } catch (itemErr) {
          const msg = itemErr instanceof Error ? itemErr.message : 'Upload failed.';
          setStagedFiles((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'error', error: msg } : s))
          );
          throw itemErr;
        }
      }

      if (firstUploadedUrl) {
        await replaceWebsiteImage({
          slotId,
          targetType,
          targetId,
          label,
          previousUrlFallback: currentUrl,
          newUrl: firstUploadedUrl,
          thumbnailUrl: firstThumbUrl || firstUploadedUrl,
        });
      }

      if (extraGalleryCount > 0) {
        await refreshPublicData();
      }

      resetSelection();
      setSuccessMsg(
        extraGalleryCount > 0
          ? t(
              language,
              `Image replaced and ${extraGalleryCount} additional photo(s) published to Temple Gallery.`,
              `मुख्य छवि बदली गई और ${extraGalleryCount} अतिरिक्त फ़ोटो गैलरी में जोड़ी गईं।`
            )
          : t(language, 'Image replaced and saved permanently.', 'छवि सफलतापूर्वक बदलकर सहेजी गई।')
      );
      window.setTimeout(() => {
        setSuccessMsg('');
        setModalOpen(false);
      }, 1000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t(
              language,
              'Image upload failed. Existing image has been kept safe.',
              'छवि अपलोड असफल रहा। पुरानी छवि सुरक्षित रखी गई है।'
            )
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRestore = async (targetVersionUrl?: string) => {
    if (!isAdmin) return;
    setRestoring(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await restorePreviousWebsiteImage(slotId, targetVersionUrl);
      setSuccessMsg(
        t(language, 'Previous image restored.', 'पिछली छवि सफलतापूर्वक बहाल कर दी गई।')
      );
      if (modalOpen) {
        window.setTimeout(() => {
          setSuccessMsg('');
          setModalOpen(false);
        }, 800);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to restore previous image.');
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteSlotOverride = async () => {
    if (!isAdmin) return;
    setDeletingSlot(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await deleteWebsiteImageSlot(slotId);
      setConfirmDeleteSlot(false);
      setSuccessMsg(
        t(language, 'Slot custom photo removed.', 'कस्टम फ़ोटो स्लॉट हटाया गया।')
      );
      if (modalOpen) {
        window.setTimeout(() => {
          setSuccessMsg('');
          setModalOpen(false);
        }, 800);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete photo slot.');
    } finally {
      setDeletingSlot(false);
    }
  };

  if (!isAdmin) return null;

  return (
    <>
      <div
        className={`flex flex-wrap items-center gap-1.5 bg-[#2B070D]/95 border border-[#C59B38]/55 px-2.5 py-2 text-[#FBF7EE] ${className}`}
      >
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className={`inline-flex items-center gap-1.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold transition-colors ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
          }`}
        >
          <Upload className="w-3.5 h-3.5 shrink-0" />
          <span>
            {buttonLabel ||
              (targetType === 'video'
                ? t(language, 'Cover Photo Only', 'कवर फ़ोटो बदलें')
                : t(language, 'Browse / Change Photo', 'फ़ोटो अपलोड / बदलें'))}
          </span>
        </button>

        {previousUrl && (
          <button
            type="button"
            disabled={restoring}
            onClick={() => handleRestore(previousUrl)}
            className={`inline-flex items-center gap-1 border border-[#C59B38]/60 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] font-semibold transition-colors disabled:opacity-60 ${
              compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
            }`}
            title={t(language, 'Restore Previous Image', 'पिछली छवि वापस लाएँ')}
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>
              {restoring
                ? t(language, 'Restoring...', 'बहाल...')
                : t(language, 'Restore Previous', 'पिछली छवि')}
            </span>
          </button>
        )}

        {slot?.currentUrl && (
          confirmDeleteSlot ? (
            <button
              type="button"
              disabled={deletingSlot}
              onClick={handleDeleteSlotOverride}
              className="px-2 py-1 bg-[#DC2626] text-white text-[11px] font-semibold"
            >
              {deletingSlot ? t(language, 'Deleting...', 'हटा...') : t(language, 'Confirm', 'हटाएँ')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteSlot(true)}
              className="p-1.5 border border-[#DC2626]/50 bg-[#4A0E17] hover:bg-[#DC2626] text-[#F6DF9B] hover:text-white transition-colors"
              title={t(language, 'Remove Uploaded Photo Slot', 'अपलोड फ़ोटो हटाएँ')}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )
        )}

        <span className="ml-auto text-[10px] text-[#E8D5A7]/80 truncate max-w-[160px]">
          {label}
        </span>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t(language, 'Photo Upload & Image Manager', 'फ़ोटो अपलोड एवं छवि प्रबंधन')}
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClose();
          }}
        >
          <div className="bg-[#FBF7EE] text-[#2A0A10] border-2 border-[#C59B38] w-full max-w-3xl shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 flex items-center justify-between gap-4 border-b border-[#C59B38]/40 sticky top-0 z-10">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-[#F6DF9B]">
                  {t(language, 'Photo Upload & Gallery Picker', 'फ़ोटो अपलोड एवं गैलरी चयन')}
                </p>
                <h2 className="font-display text-lg font-bold">{label}</h2>
              </div>
              <button
                type="button"
                disabled={uploading || restoring}
                onClick={handleClose}
                className="p-1.5 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17]"
                aria-label={t(language, 'Close', 'बंद करें')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              {!isAdmin && <AdminLoginBox compact />}

              {targetType === 'video' && (
                <div className="bg-[#FEF3C7]/60 border border-[#C59B38] text-[#4A0E17] px-3.5 py-2 text-xs">
                  {t(
                    language,
                    'This picker updates only the video poster/cover image. To upload or replace an MP4, MOV, or WEBM video file, use the "Upload Video" or "Replace Video" button.',
                    'यह विकल्प केवल वीडियो की कवर फ़ोटो बदलने के लिए है। MP4, MOV या WEBM वीडियो अपलोड करने के लिए "Upload Video" या "Replace Video" बटन का उपयोग करें।'
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
                  {errorMsg}
                </div>
              )}
              {successMsg && (
                <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
                  <Check className="w-4 h-4" />
                  <span>{successMsg}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Current Image */}
                <div className="bg-white border border-[#C59B38]/40 p-3 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#4A0E17] flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#C59B38]" />
                    <span>{t(language, 'Current Published Photo', 'वर्तमान प्रकाशित फ़ोटो')}</span>
                  </p>
                  <div className="aspect-[4/3] bg-[#2B070D] overflow-hidden border border-[#C59B38]/25">
                    <DeityArtwork
                      imageUrl={currentUrl}
                      name={label}
                      hindiName={label}
                      className="w-full h-full"
                    />
                  </div>
                </div>

                {/* Multi-Photo Drag-and-Drop & Preview Zone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={handleDropFile}
                  className={`bg-white border p-3 space-y-2 flex flex-col justify-between transition-colors ${
                    dragOver ? 'border-[#E66C14] bg-[#FEF3C7]/40' : 'border-[#C59B38]/40'
                  }`}
                >
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#8C2D19] flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5 text-[#E66C14]" />
                      <span>
                        {t(language, 'Upload / Preview New Photos', 'नई फ़ोटो अपलोड / पूर्वावलोकन')}
                      </span>
                    </p>
                    <div
                      onClick={() => !uploading && fileInputRef.current?.click()}
                      className="aspect-[4/3] mt-2 bg-[#F3EAD8] overflow-hidden border border-dashed border-[#C59B38] flex items-center justify-center cursor-pointer hover:bg-[#ece1c9] transition-colors relative"
                    >
                      {primaryPreviewSrc ? (
                        <img
                          src={primaryPreviewSrc}
                          alt="Selected preview"
                          className="w-full h-full object-contain bg-[#2B070D]"
                        />
                      ) : (
                        <div className="p-4 text-center text-xs text-[#6E493E] space-y-1">
                          <Upload className="w-6 h-6 text-[#E66C14] mx-auto" />
                          <p className="font-semibold text-[#4A0E17]">
                            {t(
                              language,
                              'Click to Browse (Multiple Photos), Drag & Drop JPG/PNG/WEBP here, or choose from Temple Gallery below.',
                              'कंप्यूटर/मोबाइल से एक या अधिक फ़ोटो चुनें, यहाँ ड्रैग करें, या नीचे गैलरी से चुनें।'
                            )}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                  {stagedFiles.length > 0 ? (
                    <p className="text-[11px] text-[#4B2A23] font-mono-nums truncate pt-1">
                      {stagedFiles.length} {t(language, 'photo(s) ready', 'फ़ोटो तैयार')} ·{' '}
                      {stagedFiles[0].file.name} ({formatFileSize(stagedFiles[0].file.size)})
                    </p>
                  ) : selectedGalleryUrl ? (
                    <p className="text-[11px] text-[#15803D] font-semibold truncate pt-1">
                      {t(language, 'Selected from Temple Gallery', 'मंदिर गैलरी से चयनित')}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* Staged Multi-Photo Queue Previews + Remove + Individual Progress */}
              {stagedFiles.length > 0 && (
                <div className="bg-white border border-[#C59B38]/40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#4A0E17]">
                      {t(
                        language,
                        `Selected Photos Queue (${stagedFiles.length}) — First photo replaces this slot; extras publish to Gallery`,
                        `चयनित फ़ोटो कतार (${stagedFiles.length}) — प्रथम फ़ोटो यहाँ लगेगी और अतिरिक्त गैलरी में जुड़ेंगी`
                      )}
                    </span>
                    {!uploading && (
                      <button
                        type="button"
                        onClick={resetSelection}
                        className="text-[11px] text-[#991B1B] font-semibold hover:underline"
                      >
                        {t(language, 'Clear All', 'सभी हटाएँ')}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-h-52 overflow-y-auto pr-1">
                    {stagedFiles.map((item, idx) => (
                      <div
                        key={item.id}
                        className="border border-[#C59B38]/45 bg-[#FBF7EE] overflow-hidden flex flex-col"
                      >
                        <div className="relative aspect-[4/3] bg-[#2B070D]">
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-[#2B070D]/85 text-[#F6DF9B] text-[9px] font-semibold">
                            {idx === 0 ? t(language, 'Main', 'मुख्य') : `+${idx + 1}`}
                          </span>
                          {!uploading && (
                            <button
                              type="button"
                              onClick={() => handleRemoveStaged(item.id)}
                              className="absolute top-1 right-1 p-0.5 bg-[#DC2626] text-white"
                              aria-label={t(language, 'Remove photo', 'फ़ोटो हटाएँ')}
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
                                ? 'Failed'
                                : 'Ready'}
                            </span>
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Multi-File Input & Action Buttons */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/jpg,image/png,image/webp,image/gif"
                onChange={handleFilePicked}
                className="hidden"
              />

              <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#C59B38]/30">
                <button
                  type="button"
                  disabled={uploading || restoring}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold disabled:opacity-60"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>
                    {stagedFiles.length > 0
                      ? t(language, 'Add More Photos', 'और फ़ोटो जोड़ें')
                      : t(language, 'Browse Photos (PC / Mobile)', 'फ़ोटो चुनें (PC / मोबाइल)')}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canSave || uploading || restoring}
                  onClick={handleSaveUpdate}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold disabled:opacity-45"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {uploading
                      ? t(language, 'Uploading & Saving...', 'अपलोड व सहेजा जा रहा है...')
                      : t(language, 'Save / Update Photo', 'सहेजें / अपडेट करें')}
                  </span>
                </button>

                {isAdmin && previousUrl && (
                  <button
                    type="button"
                    disabled={uploading || restoring}
                    onClick={() => handleRestore(previousUrl)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-[#4A0E17]/40 bg-white hover:bg-[#F3EAD8] text-[#4A0E17] text-xs font-semibold disabled:opacity-60"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t(language, 'Restore Previous Photo', 'पिछली फ़ोटो वापस लाएँ')}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={uploading || restoring}
                  onClick={handleClose}
                  className="ml-auto px-4 py-2.5 border border-[#C59B38]/50 text-[#4B2A23] hover:bg-[#F3EAD8] text-xs font-semibold"
                >
                  {t(language, 'Cancel', 'रद्द करें')}
                </button>
              </div>

              {/* Pick Directly From Temple Gallery */}
              {approvedGallery.length > 0 && (
                <div className="pt-3 border-t border-[#C59B38]/25 space-y-2">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[#4A0E17] flex items-center gap-1.5">
                    <Images className="w-3.5 h-3.5 text-[#E66C14]" />
                    <span>
                      {t(
                        language,
                        `Or Choose from Temple Gallery (${approvedGallery.length} photos — click to select)`,
                        `या मंदिर गैलरी से चुनें (${approvedGallery.length} फ़ोटो — चुनने के लिए क्लिक करें)`
                      )}
                    </span>
                  </p>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-44 overflow-y-auto p-1 bg-white border border-[#C59B38]/30">
                    {approvedGallery.map((g) => {
                      const isPicked = selectedGalleryUrl === g.imageUrl;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => handleGalleryPick(g.imageUrl, g.thumbnailUrl)}
                          className={`group relative aspect-square bg-[#2B070D] overflow-hidden border-2 transition-all ${
                            isPicked
                              ? 'border-[#E66C14] ring-2 ring-[#E66C14]/40'
                              : 'border-transparent hover:border-[#C59B38]'
                          }`}
                          title={g.title}
                        >
                          <DeityArtwork
                            imageUrl={g.thumbnailUrl || g.imageUrl}
                            name={g.title}
                            hindiName={g.title}
                            className="w-full h-full"
                          />
                          {isPicked && (
                            <span className="absolute top-1 right-1 w-4 h-4 bg-[#E66C14] text-white flex items-center justify-center">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Retained Image Version History */}
              {isAdmin && historyUrls.length > 0 && (
                <div className="pt-3 border-t border-[#C59B38]/25 space-y-2">
                  <p className="text-[11px] uppercase tracking-wider font-semibold text-[#6E493E] flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        language,
                        'Retained Previous Versions (Click to Restore)',
                        'सहेजे गए पुराने संस्करण (वापस लाने हेतु क्लिक करें)'
                      )}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {historyUrls.slice(0, 6).map((url, idx) => (
                      <button
                        key={`${url}-${idx}`}
                        type="button"
                        disabled={uploading || restoring}
                        onClick={() => handleRestore(url)}
                        className="group relative w-16 h-12 border border-[#C59B38]/50 bg-[#2B070D] overflow-hidden hover:border-[#E66C14]"
                        title={t(language, 'Restore this version', 'इस छवि को वापस लाएँ')}
                      >
                        <DeityArtwork
                          imageUrl={url}
                          name={`Previous ${idx + 1}`}
                          hindiName={`संस्करण ${idx + 1}`}
                          className="w-full h-full"
                        />
                        <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-[9px] text-[#F6DF9B] font-semibold">
                          Restore
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

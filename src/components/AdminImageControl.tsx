import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FolderOpen,
  History,
  Image as ImageIcon,
  Images,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { AdminAccessRequestBox } from './AdminAccessRequestBox';
import { ImageTargetType } from '../types';
import {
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
    galleryPhotos,
    imageSlots,
    replaceWebsiteImage,
    restorePreviousWebsiteImage,
  } = useTemple();
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedGalleryUrl, setSelectedGalleryUrl] = useState<string>('');
  const [selectedGalleryThumb, setSelectedGalleryThumb] = useState<string>('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const slot = imageSlots[slotId];
  const previousUrl = slot?.previousUrl && slot.previousUrl !== currentUrl ? slot.previousUrl : '';
  const historyUrls = (slot?.historyUrls || []).filter((u) => u && u !== currentUrl);

  const approvedGallery = useMemo(
    () => galleryPhotos.filter((p) => p.status === 'approved'),
    [galleryPhotos]
  );

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const resetSelection = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setSelectedGalleryUrl('');
    setSelectedGalleryThumb('');
    setPreviewUrl(null);
    setErrorMsg('');
    setProgress(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (uploading || restoring) return;
    resetSelection();
    setSuccessMsg('');
    setModalOpen(false);
  };

  const acceptPickedFile = (file: File) => {
    setErrorMsg('');
    setSuccessMsg('');
    const check = validateMediaFile(file, 'image');
    if (!check.valid) {
      setErrorMsg(check.error || 'Unsupported image file.');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedGalleryUrl('');
    setSelectedGalleryThumb('');
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    acceptPickedFile(file);
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      acceptPickedFile(file);
      return;
    }
    const draggedGalleryUrl = e.dataTransfer.getData('text/spm-gallery-url');
    if (draggedGalleryUrl) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setSelectedGalleryUrl(draggedGalleryUrl);
      setSelectedGalleryThumb(
        e.dataTransfer.getData('text/spm-gallery-thumb') || draggedGalleryUrl
      );
      setErrorMsg('');
      setSuccessMsg('');
    }
  };

  const handleGalleryPick = (imageUrl: string, thumbUrl?: string) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setSelectedGalleryUrl(imageUrl);
    setSelectedGalleryThumb(thumbUrl || imageUrl);
    setErrorMsg('');
    setSuccessMsg('');
  };

  const activePreviewSrc = previewUrl || selectedGalleryUrl || null;
  const canSave = isAdmin && Boolean(selectedFile || selectedGalleryUrl);

  const handleSaveUpdate = async () => {
    if (!isAdmin) {
      setErrorMsg(
        t(
          language,
          'Please sign in with the authorized Admin Google account first to save changes.',
          'बदलाव सहेजने के लिए पहले अधिकृत एडमिन गूगल खाते से साइन इन करें।'
        )
      );
      return;
    }
    if (!selectedFile && !selectedGalleryUrl) return;
    setUploading(true);
    setErrorMsg('');
    setProgress(5);

    try {
      let finalUrl = selectedGalleryUrl;
      let finalThumbUrl = selectedGalleryThumb || selectedGalleryUrl;

      if (selectedFile) {
        const thumbFile = await generateImageThumbnail(selectedFile, 480);
        const uploaded = await uploadMediaWithProgress(fileToUpload(selectedFile), thumbFile, (pct) =>
          setProgress(pct)
        );
        finalUrl = uploaded.url;
        finalThumbUrl = uploaded.thumbUrl || uploaded.url;
      }

      await replaceWebsiteImage({
        slotId,
        targetType,
        targetId,
        label,
        previousUrlFallback: currentUrl,
        newUrl: finalUrl,
        thumbnailUrl: finalThumbUrl,
      });

      resetSelection();
      setSuccessMsg(
        t(language, 'Image replaced and saved successfully.', 'छवि सफलतापूर्वक बदलकर सहेजी गई।')
      );
      window.setTimeout(() => {
        setSuccessMsg('');
        setModalOpen(false);
      }, 900);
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
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to restore previous image.'
      );
    } finally {
      setRestoring(false);
    }
  };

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
          <span>{buttonLabel || t(language, 'Upload / Change Photo', 'फ़ोटो अपलोड / बदलें')}</span>
        </button>

        {isAdmin && previousUrl && (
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
              {/* Strict Two-Admin & Permission Request Box when not authorized */}
              {!isAdmin && <AdminAccessRequestBox compact />}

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

                {/* Selected Preview & Drag-and-Drop Zone */}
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
                        {t(language, 'Upload / Preview New Photo', 'नई फ़ोटो अपलोड / पूर्वावलोकन')}
                      </span>
                    </p>
                    <div
                      onClick={() => fileInputRef.current?.click()}
                      className="aspect-[4/3] mt-2 bg-[#F3EAD8] overflow-hidden border border-dashed border-[#C59B38] flex items-center justify-center cursor-pointer hover:bg-[#ece1c9] transition-colors"
                    >
                      {activePreviewSrc ? (
                        <img
                          src={activePreviewSrc}
                          alt="Selected preview"
                          className="w-full h-full object-contain bg-[#2B070D]"
                        />
                      ) : (
                        <div className="p-4 text-center text-xs text-[#6E493E] space-y-1">
                          <Upload className="w-6 h-6 text-[#E66C14] mx-auto" />
                          <p className="font-semibold text-[#4A0E17]">
                            {t(
                              language,
                              'Click to Browse from PC/Mobile, Drag & Drop photo here, or choose from Temple Gallery below.',
                              'कंप्यूटर/मोबाइल से चुनने के लिए क्लिक करें, यहाँ ड्रैग करें, या नीचे गैलरी से चुनें।'
                            )}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                  {selectedFile ? (
                    <p className="text-[11px] text-[#4B2A23] font-mono-nums truncate pt-1">
                      {selectedFile.name} ({formatFileSize(selectedFile.size)})
                    </p>
                  ) : selectedGalleryUrl ? (
                    <p className="text-[11px] text-[#15803D] font-semibold truncate pt-1">
                      {t(language, 'Selected from Temple Gallery', 'मंदिर गैलरी से चयनित')}
                    </p>
                  ) : null}
                </div>
              </div>

              {uploading && selectedFile && (
                <div className="space-y-1">
                  <div className="w-full h-2.5 bg-[#E5DEC9]">
                    <div
                      className="h-2.5 bg-[#E66C14] transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-xs font-mono-nums text-[#4A0E17]">
                    {t(language, 'Uploading to persistent storage...', 'सर्वर पर अपलोड हो रहा है...')}{' '}
                    {progress}%
                  </p>
                </div>
              )}

              {/* Primary File Picker & Action Buttons */}
              <input
                ref={fileInputRef}
                type="file"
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
                    {selectedFile
                      ? t(language, 'Change File', 'फ़ाइल बदलें')
                      : t(language, 'Browse Photo (PC / Mobile)', 'फ़ोटो चुनें (PC / मोबाइल)')}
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
                      ? t(language, 'Saving...', 'सहेजा जा रहा है...')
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
                          <img
                            src={g.thumbnailUrl || g.imageUrl}
                            alt={g.title}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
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

function fileToUpload(file: File): File {
  return file;
}

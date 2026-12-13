import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  ShieldCheck,
  Smartphone,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import {
  ADMIN_1_EMAIL,
  changeAuthorizedPassword,
  formatFirebaseAuthError,
} from '../firebase';
import { useTemple } from '../context/TempleContext';
import { formatFileSize, uploadMediaWithProgress, validateMediaFile } from '../utils/mediaUpload';
import { useResolvedMediaUrl } from '../utils/mediaAssets';
import { t } from '../data/translations';

export function AccountSettingsPage() {
  const {
    language,
    activeAdminProfile,
    updateAdminAccountProfile,
    logoutAll,
    refreshAdminStatus,
  } = useTemple();
  const location = useLocation();
  const navigate = useNavigate();
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(
    activeAdminProfile?.displayName || 'Mandir Administrator'
  );
  const [stagedAvatarFile, setStagedAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoProgress, setPhotoProgress] = useState(0);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatus, setProfileStatus] = useState('');
  const [profileError, setProfileError] = useState('');

  // Password Change State (for Admin 1 Email/Password/Google)
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState('');
  const [passwordError, setPasswordError] = useState('');

  const isOtpAdmin = activeAdminProfile?.authMethod === 'mobile_otp';
  const hasPasswordProvider = Boolean(activeAdminProfile?.hasPasswordProvider);
  const hasGoogleProvider = Boolean(activeAdminProfile?.hasGoogleProvider);

  useEffect(() => {
    if (activeAdminProfile?.displayName) {
      setDisplayName(activeAdminProfile.displayName);
    }
  }, [activeAdminProfile?.displayName]);

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    };
  }, [avatarPreviewUrl]);

  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.replace('#', '');
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  const handleAvatarSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfileError('');
    setProfileStatus('');

    const check = validateMediaFile(file, 'image');
    if (!check.valid) {
      setProfileError(check.error || 'Invalid profile image.');
      return;
    }

    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setStagedAvatarFile(file);
    setAvatarPreviewUrl(URL.createObjectURL(file));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setProfileStatus('');
    setSavingProfile(true);

    try {
      let nextPhotoUrl: string | undefined;

      if (stagedAvatarFile) {
        setPhotoUploading(true);
        setPhotoProgress(5);
        const uploaded = await uploadMediaWithProgress(
          stagedAvatarFile,
          null,
          (pct) => setPhotoProgress(pct),
          'temple_media/profiles'
        );
        nextPhotoUrl = uploaded.url;
        setPhotoUploading(false);
      }

      await updateAdminAccountProfile({
        displayName: displayName.trim() || activeAdminProfile?.displayName || 'Mandir Admin',
        ...(nextPhotoUrl ? { photoURL: nextPhotoUrl } : {}),
      });

      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
      setStagedAvatarFile(null);
      setAvatarPreviewUrl(null);
      if (photoInputRef.current) photoInputRef.current.value = '';

      setProfileStatus(
        t(
          language,
          'Profile information and photo updated successfully.',
          'प्रोफ़ाइल जानकारी एवं फ़ोटो सफलतापूर्वक अपडेट हो गई।'
        )
      );
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : 'Unable to save profile information.'
      );
    } finally {
      setPhotoUploading(false);
      setSavingProfile(false);
      setPhotoProgress(0);
    }
  };

  const handleRemoveProfilePhoto = async () => {
    setProfileError('');
    setProfileStatus('');
    setSavingProfile(true);
    try {
      await updateAdminAccountProfile({ photoURL: '' });
      if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
      setStagedAvatarFile(null);
      setAvatarPreviewUrl(null);
      setProfileStatus(
        t(language, 'Profile photo removed.', 'प्रोफ़ाइल फ़ोटो हटा दी गई।')
      );
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Unable to remove photo.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    setPasswordStatus('');

    if (newPassword.length < 8) {
      setPasswordError(
        t(
          language,
          'New password must be at least 8 characters long.',
          'नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।'
        )
      );
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setPasswordError(
        t(
          language,
          'New password and confirmation do not match.',
          'नया पासवर्ड और पुष्टि पासवर्ड मेल नहीं खा रहे।'
        )
      );
      return;
    }

    setSavingPassword(true);
    try {
      await changeAuthorizedPassword({
        currentPassword: hasPasswordProvider ? currentPassword : undefined,
        newPassword,
        language,
      });
      await refreshAdminStatus();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordStatus(
        hasPasswordProvider
          ? t(language, 'Password changed successfully.', 'पासवर्ड सफलतापूर्वक बदल दिया गया।')
          : t(
              language,
              'Password linked to your account. You can now sign in with Email + Password or Google.',
              'पासवर्ड आपके खाते से जुड़ गया है। अब आप ईमेल/पासवर्ड या Google दोनों से लॉगिन कर सकते हैं।'
            )
      );
    } catch (err) {
      setPasswordError(formatFirebaseAuthError(err, language));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogout = async () => {
    await logoutAll();
    navigate('/login', { replace: true });
  };

  const { resolvedUrl: resolvedProfilePhotoUrl } = useResolvedMediaUrl(
    activeAdminProfile?.photoURL || ''
  );
  const activeAvatarSrc = avatarPreviewUrl || resolvedProfilePhotoUrl || '';
  const initials =
    (displayName || activeAdminProfile?.displayName || 'MA')
      .trim()
      .split(/\s+/)
      .map((part) => part[0]?.toUpperCase() || '')
      .slice(0, 2)
      .join('') || 'MA';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header */}
      <div className="border-b border-[#C59B38]/35 pb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {t(language, 'Authorized Mandir Admin Account', 'अधिकृत मंदिर एडमिन खाता')}
          </p>
          <h1 className="font-display text-3xl font-bold text-[#2A0A10] mt-1">
            {t(language, 'Account Settings', 'खाता सेटिंग्स')}
          </h1>
          <p className="text-xs text-[#5C3A31] mt-1">
            {activeAdminProfile?.email || ADMIN_1_EMAIL} ·{' '}
            {activeAdminProfile?.role === 'secondary_admin'
              ? t(language, 'Authorized Admin 2 (Mr. Manish Sharma)', 'अधिकृत एडमिन 2 (श्री मनीष शर्मा)')
              : t(language, 'Authorized Admin 1 (Mr. Monesh Sharma)', 'अधिकृत एडमिन 1 (श्री मोनेश शर्मा)')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/admin"
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#C59B38] bg-[#F3EAD8] hover:bg-[#e7dac0] text-[#4A0E17] text-xs font-semibold"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>{t(language, 'Admin Dashboard', 'एडमिन डैशबोर्ड')}</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#FBF7EE] text-xs font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t(language, 'Log Out', 'लॉग आउट')}</span>
          </button>
        </div>
      </div>

      {/* Section 1: Profile Information & Profile Photo */}
      <section
        id="profile"
        className="bg-white border border-[#C59B38]/40 p-6 sm:p-7 space-y-5 scroll-mt-24"
      >
        <div className="flex items-center gap-2.5 border-b border-[#C59B38]/25 pb-3">
          <UserIcon className="w-5 h-5 text-[#E66C14]" />
          <h2 className="font-display text-xl font-bold text-[#2A0A10]">
            {t(language, 'Profile Information & Photo', 'प्रोफ़ाइल जानकारी एवं फ़ोटो')}
          </h2>
        </div>

        {profileError && (
          <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
            {profileError}
          </div>
        )}
        {profileStatus && (
          <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{profileStatus}</span>
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="w-20 h-20 rounded-full border-2 border-[#C59B38] bg-[#3B0A12] text-[#F6DF9B] flex items-center justify-center overflow-hidden shrink-0">
              {activeAvatarSrc ? (
                <img
                  src={activeAvatarSrc}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="font-display text-2xl font-bold">{initials}</span>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#4A0E17]">
                {t(language, 'Administrator Profile Picture', 'प्रशासक प्रोफ़ाइल फ़ोटो')}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp"
                  onChange={handleAvatarSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={savingProfile}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>
                    {stagedAvatarFile
                      ? t(language, 'Choose Different Photo', 'दूसरी फ़ोटो चुनें')
                      : t(language, 'Upload / Update Photo', 'फ़ोटो अपलोड / बदलें')}
                  </span>
                </button>

                {(activeAdminProfile?.photoURL || stagedAvatarFile) && (
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={() => {
                      if (stagedAvatarFile) {
                        if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
                        setStagedAvatarFile(null);
                        setAvatarPreviewUrl(null);
                        if (photoInputRef.current) photoInputRef.current.value = '';
                      } else {
                        handleRemoveProfilePhoto();
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 border border-[#DC2626]/40 text-[#991B1B] hover:bg-[#FEE2E2] text-xs font-semibold"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {stagedAvatarFile
                        ? t(language, 'Cancel Photo', 'चयन हटाएँ')
                        : t(language, 'Remove Photo', 'फ़ोटो हटाएँ')}
                    </span>
                  </button>
                )}
              </div>
              {stagedAvatarFile && (
                <p className="text-[11px] font-mono-nums text-[#15803D]">
                  {stagedAvatarFile.name} ({formatFileSize(stagedAvatarFile.size)}) —{' '}
                  {t(language, 'Click "Save Profile Changes" below to apply.', 'लागू करने के लिए नीचे सहेजें बटन दबाएँ।')}
                </p>
              )}
            </div>
          </div>

          {photoUploading && (
            <div className="space-y-1">
              <div className="w-full h-2 bg-[#E5DEC9]">
                <div
                  className="h-2 bg-[#E66C14] transition-all"
                  style={{ width: `${photoProgress}%` }}
                />
              </div>
              <p className="text-[11px] font-mono-nums text-[#4A0E17]">
                {t(language, 'Optimizing & uploading profile photo...', 'फ़ोटो अपलोड हो रही है...')} {photoProgress}%
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                {t(language, 'Authorized Admin Email (Fixed)', 'अधिकृत एडमिन ईमेल (स्थायी)')}
              </label>
              <div className="flex items-center gap-2 px-3.5 py-2.5 border border-[#C59B38]/35 bg-[#F3EAD8]/60 text-[#4B2A23]">
                <Mail className="w-4 h-4 text-[#8C2D19] shrink-0" />
                <span className="font-mono-nums text-xs sm:text-sm truncate">
                  {activeAdminProfile?.email}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                {t(language, 'Display Name', 'प्रदर्शित नाम')}
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Mr. Manish Sharma"
                className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10]"
              />
            </div>

            {isOtpAdmin && activeAdminProfile?.mobile && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  {t(language, 'Registered OTP Mobile (Fixed)', 'पंजीकृत OTP मोबाइल नंबर (स्थायी)')}
                </label>
                <div className="flex items-center gap-2 px-3.5 py-2.5 border border-[#C59B38]/35 bg-[#F3EAD8]/60 text-[#4B2A23]">
                  <Smartphone className="w-4 h-4 text-[#E66C14] shrink-0" />
                  <span className="font-mono-nums text-xs sm:text-sm">{activeAdminProfile.mobile}</span>
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="px-6 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
          >
            {savingProfile
              ? t(language, 'Saving Profile...', 'सहेजा जा रहा है...')
              : t(language, 'Save Profile Changes', 'प्रोफ़ाइल बदलाव सहेजें')}
          </button>
        </form>
      </section>

      {/* Section 2: Security / Change Password (or Mobile OTP Security for Admin 2) */}
      <section
        id="password"
        className="bg-white border border-[#C59B38]/40 p-6 sm:p-7 space-y-5 scroll-mt-24"
      >
        {isOtpAdmin ? (
          <>
            <div className="flex items-center gap-2.5 border-b border-[#C59B38]/25 pb-3">
              <Smartphone className="w-5 h-5 text-[#E66C14]" />
              <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                {t(language, 'Mobile OTP Security Status', 'मोबाइल OTP सुरक्षा स्थिति')}
              </h2>
            </div>
            <div className="bg-[#DCFCE7] border border-[#16A34A]/60 text-[#14532D] p-4 text-xs sm:text-sm space-y-1.5">
              <p className="font-bold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    language,
                    'Strict SMS OTP Verification Active',
                    'सख्त मोबाइल SMS OTP सत्यापन सक्रिय है'
                  )}
                </span>
              </p>
              <p>
                {t(
                  language,
                  `Your Administrator account (${activeAdminProfile?.email}) authenticates exclusively via one-time SMS verification codes sent to your fixed mobile number ${activeAdminProfile?.mobile}. No static password is stored or needed for this account.`,
                  `आपका एडमिन खाता (${activeAdminProfile?.email}) केवल आपके स्थायी मोबाइल नंबर ${activeAdminProfile?.mobile} पर भेजे गए SMS OTP से ही खुलता है।`
                )}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-[#C59B38]/25 pb-3">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[#E66C14]" />
                <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                  {hasPasswordProvider
                    ? t(language, 'Change Password', 'पासवर्ड बदलें')
                    : t(language, 'Set Account Password', 'खाता पासवर्ड सेट करें')}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswords((p) => !p)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#4A0E17] hover:text-[#E66C14]"
              >
                {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>
                  {showPasswords ? t(language, 'Hide', 'छुपाएँ') : t(language, 'Show', 'दिखाएँ')}
                </span>
              </button>
            </div>

            <div className="bg-[#FBF7EE] border border-[#C59B38]/30 px-4 py-3 text-xs text-[#4B2A23] flex flex-wrap items-center gap-3">
              <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" />
              <span>
                {t(language, 'Linked Sign-In Methods:', 'जुड़े हुए लॉगिन विकल्प:')}{' '}
                <strong className="text-[#2A0A10]">
                  {[
                    hasPasswordProvider ? 'Email & Password' : null,
                    hasGoogleProvider ? 'Google Account' : null,
                  ]
                    .filter(Boolean)
                    .join(' + ') || 'Firebase Session'}
                </strong>
              </span>
            </div>

            {passwordError && (
              <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
                {passwordError}
              </div>
            )}
            {passwordStatus && (
              <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{passwordStatus}</span>
              </div>
            )}

            <form onSubmit={handlePasswordSubmit} className="space-y-4 text-sm max-w-xl">
              {hasPasswordProvider && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Current Password', 'वर्तमान पासवर्ड')}
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  {t(language, 'New Password (minimum 8 characters)', 'नया पासवर्ड (कम से कम 8 अक्षर)')}
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  {t(language, 'Confirm New Password', 'नए पासवर्ड की पुष्टि करें')}
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE]"
                />
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="px-6 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs sm:text-sm font-semibold disabled:opacity-60"
              >
                {savingPassword
                  ? t(language, 'Updating Password...', 'अपडेट हो रहा है...')
                  : hasPasswordProvider
                  ? t(language, 'Update Password', 'पासवर्ड अपडेट करें')
                  : t(language, 'Create & Link Password', 'पासवर्ड सेट करें')}
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}

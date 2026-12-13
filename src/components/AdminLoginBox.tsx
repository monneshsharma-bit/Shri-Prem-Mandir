import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  ADMIN_1_EMAIL,
  ADMIN_2_EMAIL,
  ADMIN_2_MOBILE_DISPLAY,
  FIREBASE_PROJECT_ID,
  formatFirebaseAuthError,
  isSecondaryAdminEmail,
  isUnauthorizedDomainError,
  loginWithEmailPassword,
  registerUserAccount,
  resendAuthorizedVerification,
  resetAccountPassword,
  signInWithGoogle,
  signOutUser,
} from '../firebase';
import { useTemple } from '../context/TempleContext';
import { t } from '../data/translations';

type AuthMode = 'login' | 'register' | 'forgot';

interface AdminLoginBoxProps {
  compact?: boolean;
  onSuccess?: () => void;
}

export function AdminLoginBox({ compact = false, onSuccess }: AdminLoginBoxProps) {
  const {
    language,
    user,
    isAdmin,
    isDevoteeUser,
    activeAdminProfile,
    authRejectionError,
    clearAuthRejectionError,
    refreshAdminStatus,
    loginWithOtpSession,
    logoutAll,
  } = useTemple();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState(ADMIN_1_EMAIL);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Optional Mobile OTP State (only shown if server has an SMS gateway configured)
  const [smsOtpEnabled, setSmsOtpEnabled] = useState(false);
  const [useOtpMode, setUseOtpMode] = useState(false);
  const [otpChallengeId, setOtpChallengeId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpExpiresLeft, setOtpExpiresLeft] = useState(0);
  const [resendCooldownLeft, setResendCooldownLeft] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [domainErrorHost, setDomainErrorHost] = useState<string | null>(null);

  const isSecondarySelected = isSecondaryAdminEmail(email);
  const isOtpFlowActive = isSecondarySelected && smsOtpEnabled && useOtpMode;

  useEffect(() => {
    let active = true;
    import('../utils/mediaUpload')
      .then(({ isExpressUploadAvailable }) => isExpressUploadAvailable())
      .then((expressUp) => {
        if (!expressUp || !active) return null;
        return fetch('/api/auth/otp-status').then((r) => {
          const ct = r.headers.get('content-type') || '';
          return r.ok && ct.includes('application/json') ? r.json() : null;
        });
      })
      .then((data: { smsGatewayConfigured?: boolean } | null) => {
        if (active && data?.smsGatewayConfigured) {
          setSmsOtpEnabled(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authRejectionError) {
      setErrorMsg(authRejectionError);
    }
  }, [authRejectionError]);

  // Live countdown timers for OTP expiry (5 min) and resend cooldown (60 sec)
  useEffect(() => {
    if (otpExpiresLeft <= 0 && resendCooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setOtpExpiresLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldownLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpExpiresLeft, resendCooldownLeft]);

  const clearFeedback = () => {
    setErrorMsg('');
    setSuccessMsg('');
    setDomainErrorHost(null);
    clearAuthRejectionError();
  };

  const handleSelectAdminMethod = (targetEmail: string) => {
    clearFeedback();
    setEmail(targetEmail);
    setMode('login');
    setUseOtpMode(false);
    setOtpChallengeId('');
    setOtpCode('');
  };

  const handleRequestOtp = async () => {
    clearFeedback();
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/otp/request', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ShriPremMandir',
        },
        body: JSON.stringify({ email: ADMIN_2_EMAIL }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        challengeId?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
        retryAfterSeconds?: number;
        smsGatewayConfigured?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !body.ok || !body.challengeId) {
        if (typeof body.retryAfterSeconds === 'number' && body.retryAfterSeconds > 0) {
          setResendCooldownLeft(body.retryAfterSeconds);
        }
        throw new Error(body.error || 'Failed to send SMS OTP.');
      }

      setOtpChallengeId(body.challengeId);
      setOtpCode('');
      setOtpExpiresLeft(body.expiresInSeconds || 300);
      setResendCooldownLeft(body.resendCooldownSeconds || 60);
      setSuccessMsg(
        body.message ||
          t(
            language,
            `OTP sent via SMS to registered mobile ${ADMIN_2_MOBILE_DISPLAY}.`,
            `पंजीकृत मोबाइल ${ADMIN_2_MOBILE_DISPLAY} पर SMS OTP भेजा गया है।`
          )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send SMS OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!otpChallengeId) {
      setErrorMsg(
        t(language, 'Please click "Send OTP to Registered Mobile" first.', 'कृपया पहले OTP भेजें बटन दबाएँ।')
      );
      return;
    }
    const cleanOtp = otpCode.replace(/\D/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMsg(t(language, 'Please enter the 6-digit SMS OTP.', 'कृपया 6 अंकों का SMS OTP दर्ज करें।'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ShriPremMandir',
        },
        body: JSON.stringify({
          email: ADMIN_2_EMAIL,
          challengeId: otpChallengeId,
          otp: cleanOtp,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        admin?: {
          uid: string;
          email: string;
          displayName: string;
          photoURL: string;
          mobile: string;
        };
        error?: string;
      };

      if (!res.ok || !body.ok || !body.token || !body.admin) {
        throw new Error(body.error || 'OTP verification failed.');
      }

      await loginWithOtpSession(body.token, body.admin);
      setOtpChallengeId('');
      setOtpCode('');
      setSuccessMsg(
        t(
          language,
          'Mobile OTP verified! Signed in as Authorized Mandir Admin.',
          'मोबाइल OTP सत्यापित! अधिकृत मंदिर एडमिन के रूप में लॉगिन हो गया।'
        )
      );
      if (onSuccess) onSuccess();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    clearFeedback();
    setSubmitting(true);
    try {
      await signInWithGoogle();
      await refreshAdminStatus();
      setSuccessMsg(
        t(language, 'Signed in successfully with Google.', 'गूगल खाते से सफलतापूर्वक लॉगिन हो गया।')
      );
      if (onSuccess) onSuccess();
    } catch (err) {
      if (isUnauthorizedDomainError(err)) {
        setDomainErrorHost(
          typeof window !== 'undefined' ? window.location.hostname : 'current domain'
        );
      }
      setErrorMsg(formatFirebaseAuthError(err, language));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();

    if (isOtpFlowActive) {
      await handleRequestOtp();
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const cred = await loginWithEmailPassword(email, password, language);
        await refreshAdminStatus();
        const signedEmail = cred.user.email?.toLowerCase();
        if (cred.user.emailVerified && (signedEmail === ADMIN_1_EMAIL || signedEmail === ADMIN_2_EMAIL)) {
          setSuccessMsg(
            t(language, 'Signed in successfully as Admin.', 'सफलतापूर्वक एडमिन लॉगिन हो गया।')
          );
          if (onSuccess) onSuccess();
        } else {
          setSuccessMsg(
            t(
              language,
              'Signed in as Standard Devotee account (view-only access).',
              'भक्त खाते में लॉगिन हो गया (केवल दर्शन दृश्य अनुमति)।'
            )
          );
        }
      } else if (mode === 'register') {
        if (password !== confirmPassword) {
          throw new Error(
            t(
              language,
              'Passwords do not match. Please re-enter carefully.',
              'दोनों पासवर्ड मेल नहीं खा रहे हैं। कृपया पुनः जांचें।'
            )
          );
        }
        const { isAdminCandidate } = await registerUserAccount(
          email,
          password,
          displayName || 'Devotee',
          language
        );
        await refreshAdminStatus();
        const createdEmail = email.trim().toLowerCase();
        setSuccessMsg(
          isAdminCandidate
            ? t(
                language,
                `Account created for ${createdEmail}. Please open the verification link sent to your Gmail inbox, then tap "I Have Verified — Continue".`,
                `${createdEmail} के लिए खाता बन गया है। इनबॉक्स में भेजे गए लिंक से ईमेल सत्यापित करें।`
              )
            : t(
                language,
                'Standard Devotee account created! Note: Only the 2 authorized Mandir Admins have Admin/photo upload permissions.',
                'सामान्य भक्त खाता बन गया! ध्यान दें: एडमिन और फ़ोटो अपलोड अधिकार केवल 2 अधिकृत एडमिन को ही हैं।'
              )
        );
      } else if (mode === 'forgot') {
        await resetAccountPassword(email, language);
        setSuccessMsg(
          t(
            language,
            `Password reset email sent to ${email.trim().toLowerCase()}. Please check your Inbox or Spam folder.`,
            `${email.trim().toLowerCase()} पर पासवर्ड रीसेट लिंक भेज दिया गया है।`
          )
        );
      }
    } catch (err) {
      if (isUnauthorizedDomainError(err)) {
        setDomainErrorHost(
          typeof window !== 'undefined' ? window.location.hostname : 'current domain'
        );
      }
      setErrorMsg(formatFirebaseAuthError(err, language));
    } finally {
      setSubmitting(false);
    }
  };

  // Already signed in as EITHER Authorized Admin 1 OR OTP-verified Admin 2
  if (isAdmin && activeAdminProfile) {
    return (
      <div
        className={`bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] ${
          compact ? 'p-4' : 'p-5'
        } flex flex-wrap items-center justify-between gap-3`}
      >
        <div className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold">
          <ShieldCheck className="w-5 h-5 shrink-0 text-[#15803D]" />
          <div>
            <p>
              {activeAdminProfile.authMethod === 'mobile_otp'
                ? t(language, 'OTP-Verified Mandir Admin Active', 'मोबाइल OTP सत्यापित एडमिन सक्रिय')
                : t(language, 'Verified Mandir Admin Session Active', 'सत्यापित मंदिर एडमिन लॉगिन सक्रिय है')}
            </p>
            <p className="text-[11px] font-normal text-[#166534]">
              {activeAdminProfile.email}
              {activeAdminProfile.mobile ? ` · ${activeAdminProfile.mobile}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/admin"
            className="px-3 py-1.5 bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534]"
          >
            {t(language, 'Admin Dashboard', 'एडमिन डैशबोर्ड')}
          </Link>
          <Link
            to="/account"
            className="px-3 py-1.5 border border-[#15803D] bg-white text-[#14532D] text-xs font-semibold hover:bg-[#f0fdf4]"
          >
            {t(language, 'Account Settings', 'खाता सेटिंग्स')}
          </Link>
          <button
            type="button"
            onClick={() => void logoutAll()}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#14532D] text-white text-xs font-semibold hover:bg-[#166534]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t(language, 'Log Out', 'लॉग आउट')}</span>
          </button>
        </div>
      </div>
    );
  }

  // Signed in as non-admin Standard Devotee (strictly ZERO admin permissions)
  if (isDevoteeUser && user) {
    return (
      <div className="bg-white border-2 border-[#C59B38] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-[#F3EAD8] border border-[#C59B38] text-[#4A0E17] flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-lg font-bold text-[#2A0A10]">
              {t(language, 'Standard Devotee Account Active', 'सामान्य भक्त खाता सक्रिय है')}
            </h3>
            <p className="text-xs text-[#4B2A23] mt-1 leading-relaxed">
              {user.email} —{' '}
              {t(
                language,
                'This account has Standard Devotee access only. Admin Dashboard, Account Settings, and Website Photo Uploads are strictly restricted to the 2 authorized Mandir Admins.',
                'यह सामान्य भक्त खाता है। एडमिन डैशबोर्ड और फ़ोटो अपलोड अधिकार केवल 2 अधिकृत मंदिर एडमिन को ही हैं।'
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/"
            className="px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
          >
            {t(language, 'Continue to Temple Darshan', 'मंदिर दर्शन पर जाएँ')}
          </Link>
          <button
            type="button"
            onClick={() => void logoutAll()}
            className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#4A0E17]/40 text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t(language, 'Sign Out & Switch Account', 'साइन आउट करें')}</span>
          </button>
        </div>
      </div>
    );
  }

  // Signed in as Admin 1 awaiting email verification link click
  if (user && !user.emailVerified) {
    return (
      <div className="bg-white border-2 border-[#C59B38] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-[#FEF3C7] border border-[#E66C14] text-[#92400E] flex items-center justify-center shrink-0">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-lg font-bold text-[#2A0A10]">
              {t(language, 'Verify Your Admin Email Address', 'अपना एडमिन ईमेल सत्यापित करें')}
            </h3>
            <p className="text-xs text-[#4B2A23] mt-1 leading-relaxed">
              {t(
                language,
                `Please open the verification link sent to ${user.email}. For security, full Admin & photo upload access unlocks immediately after verification.`,
                `कृपया ${user.email} पर भेजा गया सत्यापन लिंक खोलें। ईमेल सत्यापन के तुरंत बाद एडमिन सुविधा शुरू होगी।`
              )}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              clearFeedback();
              setSubmitting(true);
              try {
                await refreshAdminStatus();
                if (!user.emailVerified) {
                  setErrorMsg(
                    t(
                      language,
                      'Email verification is still pending. Please click the link sent to your Gmail inbox first.',
                      'ईमेल सत्यापन अभी पूरा नहीं हुआ है। कृपया पहले अपने इनबॉक्स में भेजे गए लिंक पर क्लिक करें।'
                    )
                  );
                } else if (onSuccess) {
                  onSuccess();
                }
              } finally {
                setSubmitting(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t(language, 'I Have Verified — Continue', 'मैंने सत्यापित कर दिया — आगे बढ़ें')}</span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={async () => {
              clearFeedback();
              setSubmitting(true);
              try {
                await resendAuthorizedVerification(user);
                setSuccessMsg(
                  t(
                    language,
                    'Verification email resent. Check Inbox or Spam.',
                    'सत्यापन ईमेल पुनः भेज दिया गया है।'
                  )
                );
              } catch (err) {
                setErrorMsg(formatFirebaseAuthError(err, language));
              } finally {
                setSubmitting(false);
              }
            }}
            className="px-4 py-2 border border-[#4A0E17]/40 bg-[#F3EAD8] hover:bg-[#e5d8bc] text-[#4A0E17] text-xs font-semibold"
          >
            {t(language, 'Resend Verification Email', 'सत्यापन ईमेल पुनः भेजें')}
          </button>

          <button
            type="button"
            onClick={() => signOutUser()}
            className="ml-auto px-3 py-2 text-xs font-semibold text-[#991B1B] hover:underline"
          >
            {t(language, 'Sign Out', 'साइन आउट')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border-2 border-[#C59B38] shadow-md overflow-hidden">
      {/* Header Banner */}
      <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 border-b border-[#C59B38]/35 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-[#4A0E17] border border-[#C59B38]/60 text-[#F6DF9B] flex items-center justify-center shrink-0">
            {isOtpFlowActive ? <Smartphone className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-widest text-[#F6DF9B] font-semibold">
              {t(language, 'Authorized Mandir Admin Portal (2 Admins Only)', 'अधिकृत मंदिर एडमिन पोर्टल (केवल 2 एडमिन)')}
            </p>
            <h3 className={`font-display font-bold ${compact ? 'text-base' : 'text-lg'}`}>
              {isOtpFlowActive
                ? t(language, 'Manish Sharma — Mobile OTP Sign In', 'मनीष शर्मा — मोबाइल OTP लॉगिन')
                : mode === 'login'
                ? t(language, 'Sign In to Shri Prem Mandir', 'श्री प्रेम मंदिर लॉगिन')
                : mode === 'register'
                ? t(language, 'Create User / Password', 'नया उपयोगकर्ता पंजीकरण')
                : t(language, 'Reset Account Password', 'पासवर्ड रीसेट करें')}
            </h3>
          </div>
        </div>
      </div>

      {/* Quick Admin Selector: Admin 1 vs Admin 2 (Both 100% Free via Email/Password & Google) */}
      <div className="grid grid-cols-2 bg-[#2B070D] border-b border-[#C59B38]/30 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => handleSelectAdminMethod(ADMIN_1_EMAIL)}
          className={`px-3 py-2.5 text-left border-r border-[#C59B38]/25 transition-colors ${
            !isSecondarySelected
              ? 'bg-[#4A0E17] text-[#F6DF9B]'
              : 'text-[#E8D5A7]/75 hover:bg-[#3B0A12]'
          }`}
        >
          <span className="block text-[10px] uppercase tracking-wider text-[#C59B38]">
            Admin 1 · Password / Google
          </span>
          <span className="font-mono-nums truncate block">{ADMIN_1_EMAIL}</span>
        </button>
        <button
          type="button"
          onClick={() => handleSelectAdminMethod(ADMIN_2_EMAIL)}
          className={`px-3 py-2.5 text-left transition-colors ${
            isSecondarySelected
              ? 'bg-[#4A0E17] text-[#F6DF9B]'
              : 'text-[#E8D5A7]/75 hover:bg-[#3B0A12]'
          }`}
        >
          <span className="block text-[10px] uppercase tracking-wider text-[#E66C14]">
            Admin 2 · Password / Google
          </span>
          <span className="font-mono-nums truncate block">{ADMIN_2_EMAIL}</span>
        </button>
      </div>

      {/* Mode Switcher Tabs */}
      {!isOtpFlowActive && (
        <div className="grid grid-cols-3 bg-[#F3EAD8] border-b border-[#C59B38]/30 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              clearFeedback();
            }}
            className={`py-2.5 px-2 flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'login'
                ? 'bg-white text-[#4A0E17] border-b-2 border-[#E66C14]'
                : 'text-[#6E493E] hover:text-[#2A0A10]'
            }`}
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span>{t(language, 'Sign In', 'लॉगिन')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              clearFeedback();
            }}
            className={`py-2.5 px-2 flex items-center justify-center gap-1.5 transition-colors border-x border-[#C59B38]/25 ${
              mode === 'register'
                ? 'bg-white text-[#4A0E17] border-b-2 border-[#E66C14]'
                : 'text-[#6E493E] hover:text-[#2A0A10]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{t(language, 'Create User', 'नया उपयोगकर्ता')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('forgot');
              clearFeedback();
            }}
            className={`py-2.5 px-2 flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'forgot'
                ? 'bg-white text-[#4A0E17] border-b-2 border-[#E66C14]'
                : 'text-[#6E493E] hover:text-[#2A0A10]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>{t(language, 'Forgot Password', 'पासवर्ड भूल गए')}</span>
          </button>
        </div>
      )}

      <div className={`${compact ? 'p-4' : 'p-5 sm:p-6'} space-y-4`}>
        {/* Policy Notice */}
        <div className="bg-[#FBF7EE] border border-[#C59B38]/35 px-3.5 py-2.5 text-[11px] text-[#4B2A23] flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-[#8C2D19] shrink-0 mt-0.5" />
          <span>
            {mode === 'register'
              ? t(
                  language,
                  `Admin access is strictly restricted to ${ADMIN_1_EMAIL} and ${ADMIN_2_EMAIL}. Any other email registered here receives Standard Devotee access only (no Admin or upload permissions).`,
                  `एडमिन अधिकार केवल ${ADMIN_1_EMAIL} एवं ${ADMIN_2_EMAIL} को ही हैं। अन्य ईमेल पंजीकरण केवल सामान्य भक्त (दर्शन) खाता बनाते हैं।`
                )
              : t(
                  language,
                  `Dual-Admin Portal (100% Free): Both ${ADMIN_1_EMAIL} and ${ADMIN_2_EMAIL} (${ADMIN_2_MOBILE_DISPLAY}) sign in via Email/Password or Google Sign-In.`,
                  `द्वि-एडमिन पोर्टल (निःशुल्क): ${ADMIN_1_EMAIL} एवं ${ADMIN_2_EMAIL} (${ADMIN_2_MOBILE_DISPLAY}) दोनों ईमेल/पासवर्ड या Google से लॉगिन कर सकते हैं।`
                )}
          </span>
        </div>

        {errorMsg && (
          <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3.5 py-2.5 text-xs font-medium leading-relaxed">
            {errorMsg}
          </div>
        )}

        {domainErrorHost && (
          <div className="bg-[#FEF3C7] border border-[#E66C14] text-[#78350F] p-3.5 text-xs space-y-1.5">
            <p className="font-bold">
              {t(
                language,
                `Authorize Domain "${domainErrorHost}" in Firebase Console:`,
                `Firebase Console में डोमेन "${domainErrorHost}" जोड़ें:`
              )}
            </p>
            <p className="leading-relaxed">
              Firebase Console ({FIREBASE_PROJECT_ID}) &rarr; Authentication &rarr; Settings &rarr; Authorized Domains &rarr; Add domain:{' '}
              <span className="font-mono-nums font-bold">{domainErrorHost}</span>
            </p>
          </div>
        )}

        {successMsg && (
          <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3.5 py-2.5 text-xs font-medium flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        {isSecondarySelected && smsOtpEnabled && (
          <div className="flex items-center justify-between gap-2 bg-[#F3EAD8] border border-[#C59B38]/40 px-3 py-2 text-[11px]">
            <span className="text-[#4A0E17] font-medium">
              {useOtpMode
                ? t(language, 'Using Mobile SMS OTP', 'मोबाइल SMS OTP सक्रिय')
                : t(language, 'Optional: Sign in via SMS OTP', 'वैकल्पिक: मोबाइल OTP से लॉगिन करें')}
            </span>
            <button
              type="button"
              onClick={() => {
                clearFeedback();
                setUseOtpMode((prev) => !prev);
              }}
              className="font-bold text-[#E66C14] hover:underline"
            >
              {useOtpMode
                ? t(language, 'Use Password / Google', 'पासवर्ड / Google का उपयोग करें')
                : t(language, 'Switch to Mobile OTP', 'मोबाइल OTP चुनें')}
            </button>
          </div>
        )}

        {/* OPTIONAL MOBILE OTP LOGIN FLOW (Only when SMS Gateway configured on server) */}
        {isOtpFlowActive ? (
          <div className="space-y-4 text-xs sm:text-sm">
            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                {t(language, 'Authorized Admin Email', 'अधिकृत एडमिन ईमेल')}
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setOtpChallengeId('');
                  clearFeedback();
                }}
                className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
              />
            </div>

            {/* Registered Fixed Mobile Display (Read-Only, Never Editable) */}
            <div>
              <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                {t(language, 'Registered Fixed Mobile Number (Read-Only)', 'पंजीकृत स्थायी मोबाइल नंबर')}
              </label>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#F3EAD8]/70 text-[#2A0A10]">
                <div className="flex items-center gap-2 font-mono-nums font-semibold">
                  <Smartphone className="w-4 h-4 text-[#E66C14] shrink-0" />
                  <span>{ADMIN_2_MOBILE_DISPLAY}</span>
                </div>
                <span className="text-[11px] text-[#6E493E] font-medium">
                  {t(language, 'Locked for security', 'सुरक्षा हेतु लॉक')}
                </span>
              </div>
            </div>

            {!otpChallengeId ? (
              <button
                type="button"
                disabled={submitting || resendCooldownLeft > 0}
                onClick={handleRequestOtp}
                className="w-full py-2.5 px-4 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <Smartphone className="w-4 h-4" />
                <span>
                  {submitting
                    ? t(language, 'Sending SMS OTP...', 'OTP भेजा जा रहा है...')
                    : resendCooldownLeft > 0
                    ? t(language, `Wait ${resendCooldownLeft}s to Send OTP`, `${resendCooldownLeft} सेकंड प्रतीक्षा करें`)
                    : t(language, 'Send 6-Digit SMS OTP', '6-अंकों का SMS OTP भेजें')}
                </span>
              </button>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3.5 border-t border-[#C59B38]/30 pt-4">
                <div className="flex items-center justify-between text-[11px] text-[#5C3A31]">
                  <span className="font-semibold text-[#4A0E17]">
                    {t(language, 'Enter 6-Digit Verification OTP', '6 अंकों का OTP दर्ज करें')}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono-nums text-[#8C2D19]">
                    <Clock className="w-3 h-3" />
                    {otpExpiresLeft > 0
                      ? `${Math.floor(otpExpiresLeft / 60)}:${String(otpExpiresLeft % 60).padStart(2, '0')}`
                      : t(language, 'Expired', 'समाप्त')}
                  </span>
                </div>

                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit OTP"
                  className="w-full px-4 py-3 border-2 border-[#C59B38] bg-[#FBF7EE] text-center text-lg tracking-[0.45em] font-mono-nums font-bold text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
                />

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="submit"
                    disabled={submitting || otpExpiresLeft <= 0}
                    className="flex-1 py-2.5 px-4 bg-[#15803D] hover:bg-[#166534] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
                  >
                    {submitting
                      ? t(language, 'Verifying OTP...', 'सत्यापित हो रहा है...')
                      : t(language, 'Verify OTP & Sign In', 'OTP सत्यापित करें और लॉगिन करें')}
                  </button>

                  <button
                    type="button"
                    disabled={submitting || resendCooldownLeft > 0}
                    onClick={handleRequestOtp}
                    className="px-4 py-2.5 border border-[#4A0E17]/40 bg-[#F3EAD8] hover:bg-[#e5d8bc] text-[#4A0E17] text-xs font-semibold disabled:opacity-50"
                  >
                    {resendCooldownLeft > 0
                      ? t(language, `Resend in ${resendCooldownLeft}s`, `${resendCooldownLeft}s बाद पुनः भेजें`)
                      : t(language, 'Resend OTP', 'OTP पुनः भेजें')}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <>
            {/* EMAIL / PASSWORD / GOOGLE FORM FOR ADMIN 1 & DEVOTEES */}
            <form onSubmit={handleSubmitForm} className="space-y-3.5 text-xs sm:text-sm">
              <div>
                <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                  {t(language, 'Email Address', 'ईमेल पता')}
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={ADMIN_1_EMAIL}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
                />
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Full Name', 'पूरा नाम')}
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t(language, 'Enter your full name', 'अपना पूरा नाम लिखें')}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
                  />
                </div>
              )}

              {mode !== 'forgot' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-[#4A0E17]">
                      {t(language, 'Password', 'पासवर्ड')}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          clearFeedback();
                        }}
                        className="text-[11px] font-semibold text-[#E66C14] hover:underline"
                      >
                        {t(language, 'Forgot Password?', 'पासवर्ड भूल गए?')}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={mode === 'register' ? 8 : 1}
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-3.5 pr-10 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6E493E] hover:text-[#2A0A10]"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Confirm Password', 'पासवर्ड की पुष्टि करें')}
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/55 bg-[#FBF7EE] text-[#2A0A10] focus:outline-none focus:border-[#E66C14]"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs sm:text-sm font-semibold tracking-wide transition-colors disabled:opacity-60"
              >
                {submitting
                  ? t(language, 'Please wait...', 'प्रतीक्षा करें...')
                  : mode === 'login'
                  ? t(language, 'Log In with Email & Password', 'ईमेल और पासवर्ड से लॉगिन करें')
                  : mode === 'register'
                  ? t(language, 'Create Account', 'खाता बनाएँ')
                  : t(language, 'Send Password Reset Link', 'पासवर्ड रीसेट लिंक भेजें')}
              </button>
            </form>

            {/* Divider + Continue with Google for Both Authorized Admins */}
            <div className="relative py-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[#C59B38]/30" />
              </div>
              <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                <span className="bg-white px-2.5 text-[#6E493E] font-semibold">
                  {t(language, 'Or Admin Google Sign-In', 'या एडमिन गूगल लॉगिन')}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleLogin}
              className="w-full py-2.5 px-4 border border-[#4A0E17]/40 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.5c-.24 1.25-.95 2.31-2.02 3.02l3.27 2.54c1.91-1.76 3.01-4.35 3.01-7.43 0-.71-.06-1.4-.19-2.03H12Z"
                />
                <path
                  fill="#34A853"
                  d="M12 22c2.73 0 5.02-.9 6.69-2.44l-3.27-2.54c-.91.61-2.07.97-3.42.97-2.63 0-4.86-1.78-5.65-4.17H2.97v2.62A10 10 0 0 0 12 22Z"
                />
                <path
                  fill="#4A90E2"
                  d="M6.35 13.82A5.99 5.99 0 0 1 6.03 12c0-.63.11-1.25.32-1.82V7.56H2.97A10 10 0 0 0 2 12c0 1.61.39 3.13 1.07 4.44l3.28-2.62Z"
                />
                <path
                  fill="#FBBC05"
                  d="M12 6.01c1.48 0 2.81.51 3.86 1.51l2.89-2.89C17.01 3.01 14.72 2 12 2A10 10 0 0 0 2.97 7.56l3.38 2.62C7.14 7.79 9.37 6.01 12 6.01Z"
                />
              </svg>
              <span>
                {t(
                  language,
                  `Continue with Google (${isSecondarySelected ? ADMIN_2_EMAIL : ADMIN_1_EMAIL})`,
                  `Google से लॉगिन करें (${isSecondarySelected ? ADMIN_2_EMAIL : ADMIN_1_EMAIL})`
                )}
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

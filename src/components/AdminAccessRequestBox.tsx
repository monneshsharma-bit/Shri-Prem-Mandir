import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  doc,
} from 'firebase/firestore';
import { CheckCircle2, Clock, Lock, LogOut, Mail, RefreshCw, Send, ShieldAlert, UserPlus } from 'lucide-react';
import { auth, db, PRIMARY_ADMIN_EMAIL, signInWithGoogle, signOutUser } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { AdminAccessRequest } from '../types';
import { clampString, generateRecordId } from '../utils/templeUtils';
import { t } from '../data/translations';

interface AdminAccessRequestBoxProps {
  compact?: boolean;
}

export function AdminAccessRequestBox({ compact = false }: AdminAccessRequestBoxProps) {
  const { language, user, isAdmin, refreshAdminStatus } = useTemple();

  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [message, setMessage] = useState('');
  const [requestedRole, setRequestedRole] = useState<'media_uploader' | 'admin'>('media_uploader');
  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [mailtoFallbackUrl, setMailtoFallbackUrl] = useState('');
  const [myRequests, setMyRequests] = useState<AdminAccessRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  useEffect(() => {
    if (user?.displayName && !displayName) {
      setDisplayName(user.displayName);
    }
  }, [user?.displayName, displayName]);

  const loadMyRequests = useCallback(async () => {
    if (!user || isAdmin) return;
    setLoadingRequests(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'admin_access_requests'), where('uid', '==', user.uid), limit(10))
      );
      const list = snap.docs
        .map((d) => d.data() as AdminAccessRequest)
        .sort((a, b) => {
          const toMs = (v: unknown) =>
            v && typeof (v as { toMillis?: () => number }).toMillis === 'function'
              ? (v as { toMillis: () => number }).toMillis()
              : 0;
          return toMs(b.createdAt) - toMs(a.createdAt);
        });
      setMyRequests(list);
    } catch {
      // ignore if user has no requests yet
    } finally {
      setLoadingRequests(false);
    }
  }, [isAdmin, user]);

  useEffect(() => {
    loadMyRequests();
  }, [loadMyRequests]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : t(language, 'Google Sign-In failed. Please try again.', 'गूगल साइन-इन असफल रहा।')
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSubmitAccessRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email || !auth.currentUser) return;

    const cleanName = clampString(displayName.trim() || user.displayName || 'Mandir Sevak', 100);
    const cleanMsg = clampString(
      message.trim() ||
        'Namaste Manish Sharma Ji, please approve my Gmail account to upload and manage temple photos and videos.',
      500
    );

    if (cleanName.length < 2 || cleanMsg.length < 2) {
      setSubmitError(
        t(
          language,
          'Please enter your name and a short request message for the Admin.',
          'कृपया अपना नाम और एडमिन के लिए संदेश लिखें।'
        )
      );
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setSubmitFeedback('');

    try {
      const requestId = generateRecordId('REQ');
      const emailLower = user.email.toLowerCase().trim();

      const payload: AdminAccessRequest = {
        requestId,
        uid: user.uid,
        email: emailLower,
        displayName: cleanName,
        message: cleanMsg,
        requestedRole,
        status: 'pending',
        reviewedBy: '',
      };

      await setDoc(doc(db, 'admin_access_requests', requestId), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const idToken = await auth.currentUser.getIdToken();
      let emailed = false;
      try {
        const notifyRes = await fetch('/api/admin/access-request-notify', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            displayName: cleanName,
            message: cleanMsg,
            requestedRole,
          }),
        });
        if (notifyRes.ok) {
          const data = (await notifyRes.json()) as { emailed?: boolean };
          emailed = Boolean(data.emailed);
        }
      } catch {
        // Firestore record is already saved cleanly
      }

      const subject = encodeURIComponent(
        `[Shri Prem Mandir] Admin / Upload Permission Request from ${cleanName}`
      );
      const body = encodeURIComponent(
        `Namaste Manish Sharma Ji,\n\nPlease grant upload/admin permission to my Gmail account on the Shri Prem Mandir website:\n\nName: ${cleanName}\nGmail: ${emailLower}\nRequested Access: ${
          requestedRole === 'admin' ? 'Admin Access' : 'Photo & Video Upload Access'
        }\nMessage: ${cleanMsg}\n\nPlease approve from Admin Dashboard -> Permissions.`
      );
      setMailtoFallbackUrl(`mailto:${PRIMARY_ADMIN_EMAIL}?subject=${subject}&body=${body}`);

      setSubmitFeedback(
        emailed
          ? t(
              language,
              `Request sent! Admin (${PRIMARY_ADMIN_EMAIL}) has been notified by email and in the Admin Dashboard.`,
              `अनुरोध भेज दिया गया! एडमिन (${PRIMARY_ADMIN_EMAIL}) को ईमेल और डैशबोर्ड पर सूचना दे दी गई है।`
            )
          : t(
              language,
              `Request saved to Admin Dashboard! Manish Sharma (${PRIMARY_ADMIN_EMAIL}) can review & approve it in Admin -> Permissions, or you can also notify via Gmail below.`,
              `आपका अनुरोध एडमिन डैशबोर्ड में भेज दिया गया है! मनीष शर्मा (${PRIMARY_ADMIN_EMAIL}) इसे स्वीकार करके आपको अपलोड अनुमति दे सकते हैं।`
            )
      );

      setMessage('');
      await loadMyRequests();
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : t(language, 'Could not submit request. Please try again.', 'अनुरोध भेजा नहीं जा सका।')
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (isAdmin) return null;

  const latestRequest = myRequests[0];

  return (
    <div
      className={`bg-white border-2 border-[#C59B38] text-[#2A0A10] text-left ${
        compact ? 'p-4 space-y-3' : 'p-6 sm:p-7 space-y-5'
      }`}
    >
      {/* Strict Two-Admin Policy Notice */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#C59B38]/30 pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 bg-[#3B0A12] text-[#F6DF9B] flex items-center justify-center shrink-0">
            {user ? <ShieldAlert className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-widest font-bold text-[#8C2D19]">
              {t(
                language,
                'Restricted Admin & Media Access',
                'सीमित एडमिन एवं मीडिया अपलोड लॉगिन'
              )}
            </p>
            <h3 className="font-display text-base sm:text-lg font-bold text-[#2A0A10]">
              {user
                ? t(
                    language,
                    'Gmail Not Authorized — Request Admin Permission',
                    'यह जीमेल अधिकृत नहीं है — एडमिन से अनुमति माँगें'
                  )
                : t(
                    language,
                    'Only 2 Authorized Mandir Admin Gmail Accounts Can Enter',
                    'केवल 2 अधिकृत मंदिर एडमिन जीमेल खाते ही प्रवेश कर सकते हैं'
                  )}
            </h3>
            <p className="text-xs text-[#4B2A23] mt-0.5">
              {user
                ? t(
                    language,
                    `Signed in as ${user.email}. Unauthorized Gmail accounts cannot enter Admin or upload/delete photos & videos unless approved by Manish Sharma.`,
                    `आप ${user.email} से लॉगिन हैं। बिना एडमिन की अनुमति के कोई भी तीसरा उपयोगकर्ता फ़ोटो/वीडियो अपलोड या डिलीट नहीं कर सकता।`
                  )
                : t(
                    language,
                    'Only designated Mandir Admins or explicitly approved Gmail users can upload or remove photos & videos.',
                    'केवल निर्धारित 2 मंदिर एडमिन या एडमिन द्वारा अनुमोदित उपयोगकर्ता ही फ़ोटो और वीडियो अपलोड या हटा सकते हैं।'
                  )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!user ? (
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="px-4 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold whitespace-nowrap"
            >
              {signingIn
                ? t(language, 'Signing In...', 'साइन इन...')
                : t(language, 'Sign In with Gmail', 'जीमेल से साइन इन करें')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => signOutUser()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-[#4A0E17] text-[#4A0E17] hover:bg-[#F3EAD8] text-xs font-semibold whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t(language, 'Switch Gmail', 'जीमेल बदलें')}</span>
            </button>
          )}
        </div>
      </div>

      {authError && (
        <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3 py-2 text-xs">
          {authError}
        </div>
      )}

      {/* User Permission Box inside Sign-In */}
      <div className="bg-[#FBF7EE] border border-[#C59B38]/45 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold uppercase tracking-wider text-[#4A0E17] flex items-center gap-1.5">
            <UserPlus className="w-4 h-4 text-[#E66C14]" />
            <span>
              {t(
                language,
                'User Permission / Request Upload Access',
                'यूज़र परमिशन बॉक्स (एडमिन से एक्सेस माँगें)'
              )}
            </span>
          </p>
          {user && (
            <button
              type="button"
              onClick={async () => {
                await refreshAdminStatus();
                await loadMyRequests();
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8C2D19] hover:underline"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{t(language, 'Check Approval', 'स्थिति जांचें')}</span>
            </button>
          )}
        </div>

        {!user ? (
          <div className="text-xs text-[#4B2A23] space-y-2.5">
            <p>
              {t(
                language,
                'Want permission from Manish Sharma Ji to upload temple photos & videos? Sign in with your Gmail account below to send an access request directly to the Admin.',
                'यदि आप मंदिर के फ़ोटो व वीडियो अपलोड करने की अनुमति (एक्सेस) चाहते हैं, तो अपने जीमेल खाते से साइन इन करके एडमिन (मनीष शर्मा जी) को अनुरोध भेजें।'
              )}
            </p>
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-xs font-semibold"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>
                {signingIn
                  ? t(language, 'Connecting Gmail...', 'जीमेल जुड़ रहा है...')
                  : t(language, 'Sign In with Gmail to Request Access', 'एक्सेस माँगने हेतु जीमेल से जुड़ें')}
              </span>
            </button>
          </div>
        ) : (
          <>
            {/* Existing Request Status */}
            {!loadingRequests && latestRequest && (
              <div
                className={`p-3 border text-xs flex items-start justify-between gap-2 ${
                  latestRequest.status === 'approved'
                    ? 'bg-[#DCFCE7] border-[#16A34A] text-[#14532D]'
                    : latestRequest.status === 'rejected'
                    ? 'bg-[#FEE2E2] border-[#DC2626] text-[#991B1B]'
                    : 'bg-[#FEF3C7] border-[#D97706] text-[#78350F]'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-bold flex items-center gap-1.5">
                    {latestRequest.status === 'approved' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {latestRequest.status === 'approved'
                        ? t(language, 'Your request is APPROVED! Click "Check Approval" to activate.', 'आपका अनुरोध स्वीकृत हो गया है!')
                        : latestRequest.status === 'rejected'
                        ? t(language, 'Previous request was declined by Admin.', 'पिछला अनुरोध एडमिन द्वारा अस्वीकार किया गया।')
                        : t(language, 'Your permission request is PENDING Admin review.', 'आपका अनुरोध एडमिन की स्वीकृति के लिए लंबित है।')}
                    </span>
                  </p>
                  <p className="opacity-90">
                    {latestRequest.displayName} ({latestRequest.email}) — &ldquo;{latestRequest.message}&rdquo;
                  </p>
                </div>
              </div>
            )}

            {submitError && (
              <div className="bg-[#FEE2E2] border border-[#DC2626] text-[#991B1B] px-3 py-2 text-xs">
                {submitError}
              </div>
            )}

            {submitFeedback && (
              <div className="bg-[#DCFCE7] border border-[#16A34A] text-[#14532D] px-3 py-2.5 text-xs space-y-2">
                <p className="font-medium">{submitFeedback}</p>
                {mailtoFallbackUrl && (
                  <a
                    href={mailtoFallbackUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#14532D] text-white text-[11px] font-semibold hover:bg-[#166534]"
                  >
                    <Mail className="w-3 h-3" />
                    <span>
                      {t(
                        language,
                        `Also Send Notification to ${PRIMARY_ADMIN_EMAIL} via Gmail`,
                        `${PRIMARY_ADMIN_EMAIL} पर सीधे ईमेल भेजें`
                      )}
                    </span>
                  </a>
                )}
              </div>
            )}

            <form onSubmit={handleSubmitAccessRequest} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Your Name', 'आपका नाम')}
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={t(language, 'e.g. Rahul Verma', 'जैसे: राहुल वर्मा')}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#4A0E17] mb-1">
                    {t(language, 'Requested Permission', 'अनुमति प्रकार')}
                  </label>
                  <select
                    value={requestedRole}
                    onChange={(e) => setRequestedRole(e.target.value as 'media_uploader' | 'admin')}
                    className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                  >
                    <option value="media_uploader">
                      {t(language, 'Upload & Remove Photos/Videos', 'फ़ोटो व वीडियो अपलोड / हटाने की अनुमति')}
                    </option>
                    <option value="admin">
                      {t(language, 'Make Me Mandir Admin', 'मंदिर एडमिन बनाएँ')}
                    </option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#4A0E17] mb-1">
                  {t(
                    language,
                    `Message for Manish Sharma (${PRIMARY_ADMIN_EMAIL})`,
                    `मनीष शर्मा (${PRIMARY_ADMIN_EMAIL}) के लिए संदेश`
                  )}
                </label>
                <textarea
                  rows={2}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={t(
                    language,
                    'Namaste Manish Ji, please grant my Gmail permission to upload temple photos and videos.',
                    'नमस्ते मनीष जी, कृपया मुझे मंदिर के फ़ोटो व वीडियो अपलोड करने की अनुमति दें।'
                  )}
                  className="w-full px-3 py-2 border border-[#C59B38]/45 bg-white"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#E66C14] hover:bg-[#cf5c0c] text-white font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitting
                    ? t(language, 'Sending Request...', 'अनुरोध भेजा जा रहा है...')
                    : t(language, 'Send Permission Request to Admin', 'एडमिन को अनुमति अनुरोध भेजें')}
                </span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

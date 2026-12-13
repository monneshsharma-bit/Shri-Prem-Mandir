import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Download, HeartHandshake, Phone, QrCode, X } from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { DEFAULT_SETTINGS_HI, t } from '../data/translations';
import { DEFAULT_WEBSITE_SETTINGS } from '../data/templeDefaults';

export const MANISH_SHARMA_UPI_QR = '/assets/aistudio/Manish_Sharma-UPI_217e85c4.jpeg';

export function UpiDonationModal() {
  const {
    language,
    websiteSettings,
    donationModalOpen,
    donationModalNote,
    closeDonationModal,
  } = useTemple();
  const isHi = language === 'hi';
  const [copiedPhone, setCopiedPhone] = useState(false);

  useEffect(() => {
    if (!donationModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDonationModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeDonationModal, donationModalOpen]);

  if (!donationModalOpen) return null;

  const contactName =
    isHi && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson || 'Mr. Manish Sharma';
  const phoneDisplay = websiteSettings.mobile || '+91 9935418739';
  const cleanPhone = phoneDisplay.replace(/\s+/g, '');
  const waDigits = (websiteSettings.whatsapp || '919935418739').replace(/[^0-9]/g, '');
  const waUrl = `https://wa.me/${waDigits.startsWith('91') ? waDigits : `91${waDigits}`}`;

  const handleCopyPhone = async () => {
    try {
      await navigator.clipboard.writeText(phoneDisplay);
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      // ignore clipboard permissions error
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={t(language, 'Online Donation — UPI & Contact', 'ऑनलाइन दान — UPI एवं संपर्क')}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeDonationModal();
      }}
    >
      <div className="bg-[#FBF7EE] text-[#2A0A10] border-2 border-[#C59B38] w-full max-w-lg shadow-2xl my-auto overflow-hidden">
        {/* Header */}
        <div className="bg-[#3B0A12] text-[#FBF7EE] px-5 py-4 flex items-center justify-between gap-4 border-b border-[#C59B38]/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <HeartHandshake className="w-5 h-5 text-[#E66C14] shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-widest text-[#F6DF9B]">
                {t(language, 'Shri Prem Mandir · Dabouli', 'श्री प्रेम मंदिर · दबौली')}
              </p>
              <h2 className="font-display text-lg font-bold truncate">
                {t(language, 'Online Donation (UPI QR Code)', 'ऑनलाइन दान (UPI क्यूआर कोड)')}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={closeDonationModal}
            className="p-1.5 border border-[#C59B38]/40 text-[#F6DF9B] hover:bg-[#4A0E17] shrink-0"
            aria-label={t(language, 'Close', 'बंद करें')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-5">
          {donationModalNote && (
            <div className="bg-[#F3EAD8] border border-[#C59B38]/50 px-4 py-2.5 text-xs font-semibold text-[#4A0E17]">
              {donationModalNote}
            </div>
          )}

          {/* Manish Sharma Contact Card */}
          <div className="bg-white border border-[#C59B38]/45 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-[#8C2D19] font-semibold">
                {t(language, 'Mandir Seva & UPI Account Holder', 'मंदिर सेवा एवं UPI संपर्क')}
              </p>
              <p className="font-display text-xl font-bold text-[#2A0A10] mt-0.5">{contactName}</p>
              <p className="font-mono-nums text-base font-bold text-[#4A0E17] mt-0.5">
                {phoneDisplay}
              </p>
              <p className="text-xs text-[#4B2A23] mt-0.5">
                {t(language, 'Email', 'ईमेल')}:{' '}
                <a
                  href="mailto:maneshsharma934@gmail.com"
                  className="font-semibold text-[#4A0E17] hover:underline break-all"
                >
                  maneshsharma934@gmail.com
                </a>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyPhone}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#4A0E17]/35 bg-[#FBF7EE] hover:bg-[#F3EAD8] text-[#4A0E17] text-xs font-semibold"
              >
                {copiedPhone ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedPhone ? t(language, 'Copied', 'कॉपी हुआ') : t(language, 'Copy No.', 'नंबर कॉपी')}</span>
              </button>
              <a
                href={`tel:${cleanPhone}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>{t(language, 'Call', 'कॉल करें')}</span>
              </a>
            </div>
          </div>

          {/* Official Manish Sharma PhonePe UPI Barcode */}
          <div className="bg-white border border-[#C59B38]/45 p-4 flex flex-col items-center text-center space-y-3">
            <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider font-bold text-[#4A0E17]">
              <QrCode className="w-4 h-4 text-[#E66C14]" />
              <span>
                {t(
                  language,
                  'Scan with PhonePe, Google Pay, Paytm or Any UPI App',
                  'PhonePe, Google Pay, Paytm या किसी भी UPI ऐप से स्कैन करें'
                )}
              </span>
            </div>

            <div className="w-full max-w-[270px] bg-black p-2 border-2 border-[#C59B38]/60 shadow-md">
              <img
                src={MANISH_SHARMA_UPI_QR}
                alt="Manish Sharma UPI QR Barcode - Shri Prem Mandir"
                className="w-full h-auto block object-contain"
              />
            </div>

            <p className="text-xs text-[#4B2A23] leading-relaxed">
              {t(
                language,
                'After donating via UPI, you may share your screenshot on WhatsApp (+91 9935418739) for Mandir Sankalp & Prasad receipt.',
                'UPI दान करने के बाद मंदिर संकल्प एवं प्रसाद रसीद हेतु स्क्रीनशॉट व्हाट्सएप (+91 9935418739) पर भेज सकते हैं।'
              )}
            </p>
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#C59B38]/30">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={MANISH_SHARMA_UPI_QR}
                download="Manish_Sharma_Shri_Prem_Mandir_UPI_QR.jpeg"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#4A0E17]/40 bg-white hover:bg-[#F3EAD8] text-[#4A0E17] text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t(language, 'Save QR Code', 'QR डाउनलोड करें')}</span>
              </a>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold"
              >
                <span>{t(language, 'WhatsApp Receipt', 'व्हाट्सएप करें')}</span>
              </a>
            </div>

            <Link
              to="/donate"
              onClick={closeDonationModal}
              className="text-xs font-semibold text-[#8C2D19] hover:text-[#4A0E17] underline"
            >
              {t(language, 'Donation Seva Form →', 'दान सेवा फॉर्म →')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CheckCircle2, CreditCard, QrCode, ShieldCheck, Smartphone } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { MANISH_SHARMA_UPI_QR } from '../components/UpiDonationModal';
import { DonationRecord, GatewayStatus, PaymentMethod } from '../types';
import { clampString, formatINR, generateRecordId } from '../utils/templeUtils';
import {
  DEFAULT_SETTINGS_HI,
  DONATION_PURPOSE_HI_MAP,
  PAYMENT_CHANNEL_HI_MAP,
  t,
} from '../data/translations';
import { DEFAULT_WEBSITE_SETTINGS } from '../data/templeDefaults';

const DONATION_PURPOSES = [
  'Mandir Nirman & Renovation Seva',
  'Nitya Annadaan & Prasad Seva',
  'Deity Shringar & Aarti Samagri',
  'Gau Seva & Sanctuary Care',
  'Vedic Pathshala & Festival Utsav',
];

const PAYMENT_CHANNELS: { id: PaymentMethod; label: string; detail: string }[] = [
  { id: 'UPI', label: 'UPI (BHIM / Any UPI App)', detail: 'Instant UPI Collect & QR Architecture' },
  { id: 'Google Pay', label: 'Google Pay', detail: 'GPay UPI Intent Channel' },
  { id: 'PhonePe', label: 'PhonePe', detail: 'PhonePe UPI Gateway Channel' },
  { id: 'Paytm', label: 'Paytm', detail: 'Paytm Merchant Gateway & Wallet' },
  { id: 'Card', label: 'Debit / Credit Cards', detail: 'RuPay, Visa & Mastercard (3DS Verified)' },
];

const PRESET_AMOUNTS = [101, 501, 1100, 2100, 5100, 11000];

export function OnlineDonationPage() {
  const { language, user, websiteSettings, openDonationModal } = useTemple();
  const isHi = language === 'hi';
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatus | null>(null);
  const [loadingGateway, setLoadingGateway] = useState(true);

  const [donorName, setDonorName] = useState(user?.displayName || '');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [panNumber, setPanNumber] = useState('');
  const [purpose, setPurpose] = useState(DONATION_PURPOSES[0]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [amount, setAmount] = useState<number>(1100);

  const [submitting, setSubmitting] = useState(false);
  const [gatewayNotice, setGatewayNotice] = useState('');
  const [savedPledge, setSavedPledge] = useState<DonationRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    import('../utils/mediaUpload')
      .then(({ isExpressUploadAvailable }) => isExpressUploadAvailable())
      .then((expressUp) => {
        if (!expressUp) {
          throw new Error('Static host');
        }
        return fetch('/api/payments/status').then((r) => {
          const ct = r.headers.get('content-type') || '';
          if (!r.ok || !ct.includes('application/json')) {
            throw new Error('Non-JSON payment status');
          }
          return r.json();
        });
      })
      .then((data: GatewayStatus) => {
        if (active) setGatewayStatus(data);
      })
      .catch(() => {
        if (!active) return;
        setGatewayStatus({
          liveEnabled: true,
          provider: 'direct_upi_qr',
          credentialsConfigured: true,
          supportedChannels: ['Paytm', 'UPI', 'Google Pay', 'PhonePe', 'Card'],
          message:
            'Direct Mandir UPI QR Code is active. Scan & donate directly to Manish Sharma UPI.',
        });
      })
      .finally(() => {
        if (active) setLoadingGateway(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDonationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setGatewayNotice('');

    const cleanName = clampString(donorName, 100);
    const cleanMobile = clampString(mobile, 20);
    const cleanEmail = clampString(email, 120);
    const cleanPan = clampString(panNumber.toUpperCase(), 20);
    const numericAmount = Number(amount);

    if (cleanName.length < 2) {
      setErrorMsg(t(language, 'Please enter donor full name.', 'कृपया दानदाता का पूरा नाम दर्ज करें।'));
      return;
    }
    if (cleanMobile.length < 8) {
      setErrorMsg(t(language, 'Please enter a valid mobile number.', 'कृपया मान्य मोबाइल नंबर दर्ज करें।'));
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount < 1) {
      setErrorMsg(
        t(language, 'Please enter a valid donation amount of ₹1 or more.', 'कृपया ₹1 या अधिक की मान्य दान राशि दर्ज करें।')
      );
      return;
    }

    setSubmitting(true);
    const donationId = generateRecordId('SPM-DON');

    try {
      const orderResp = await fetch('/api/payments/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: numericAmount,
          purpose,
          paymentMethod,
          donorName: cleanName,
          mobile: cleanMobile,
        }),
      });

      const orderBody = (await orderResp.json()) as {
        code?: string;
        message?: string;
        orderId?: string;
      };

      const isGatewayLive = orderResp.ok && Boolean(orderBody.orderId);

      const record: DonationRecord = {
        donationId,
        donorName: cleanName,
        mobile: cleanMobile,
        email: cleanEmail,
        panNumber: cleanPan,
        purpose: clampString(purpose, 120),
        paymentMethod,
        amount: numericAmount,
        paymentStatus: isGatewayLive ? 'pending_verification' : 'gateway_unconfigured',
        gatewayOrderId: orderBody.orderId || '',
        userId: auth.currentUser?.uid || '',
      };

      await setDoc(doc(db, 'donations', donationId), {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setSavedPledge(record);
      openDonationModal(
        t(
          language,
          `Seva Reference: ${donationId} · ${formatINR(numericAmount)}`,
          `सेवा संदर्भ: ${donationId} · ${formatINR(numericAmount)}`
        )
      );
      if (!isGatewayLive) {
        setGatewayNotice(
          orderBody.message ||
            t(
              language,
              'Your Seva reference is ready. Scan the Mandir UPI QR Code above to offer directly at zero extra fee.',
              'आपका सेवा संदर्भ तैयार है। बिना किसी अतिरिक्त शुल्क के सीधे मंदिर UPI QR कोड से सहयोग अर्पित करें।'
            )
        );
      }
    } catch (err) {
      setErrorMsg(
        t(language, 'Unable to register seva record. Please try again.', 'सेवा रिकॉर्ड सहेजा नहीं जा सका। कृपया पुनः प्रयास करें।')
      );
      handleFirestoreError(err, OperationType.CREATE, `donations/${donationId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const displayTempleName = isHi ? websiteSettings.hindiName : websiteSettings.templeName;
  const displayContactPerson =
    isHi && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="border-b border-[#C59B38]/35 pb-8">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Mandir Nidhi & Sacred Seva', 'मंदिर निधि एवं पावन सेवा')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, 'Online Donation', 'ऑनलाइन दान')}
        </h1>
        <p className="mt-3 text-base text-[#4B2A23] max-w-3xl">
          {t(
            language,
            `Support ${displayTempleName} directly via official Mandir UPI QR Code (PhonePe, Google Pay, Paytm, BHIM UPI) — 100% free and direct.`,
            `${displayTempleName} में आधिकारिक मंदिर UPI QR कोड (PhonePe, Google Pay, Paytm, BHIM UPI) द्वारा सीधे बिना किसी अतिरिक्त शुल्क के सहयोग अर्पित करें।`
          )}
        </p>
      </div>

      <div className="border p-5 flex items-start gap-3 bg-[#DCFCE7] border-[#16A34A] text-[#14532D]">
        <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
        <div className="text-sm">
          <p className="font-semibold">
            {loadingGateway
              ? t(language, 'Loading Mandir UPI Seva...', 'मंदिर UPI सेवा लोड हो रही है...')
              : t(
                  language,
                  'Direct Mandir UPI QR Code Active (100% Free)',
                  'आधिकारिक मंदिर UPI क्यूआर कोड सक्रिय (निःशुल्क एवं सीधा)'
                )}
          </p>
          <p className="mt-1 text-xs leading-relaxed">
            {t(
              language,
              'Donate directly by scanning Manish Sharma’s official Mandir UPI QR Code or submitting your Seva pledge below.',
              'नीचे दिया गया मनीष शर्मा जी का आधिकारिक मंदिर UPI क्यूआर कोड स्कैन करें या अपना सेवा संकल्प दर्ज करें।'
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-8 bg-white border border-[#C59B38]/40 p-6 sm:p-8">
          {savedPledge ? (
            <div className="space-y-6">
              <div className="flex items-start gap-3 bg-[#F3EAD8] border border-[#C59B38] p-5">
                <CheckCircle2 className="w-6 h-6 text-[#4A0E17] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                    {t(
                      language,
                      'Donation Seva Reference Recorded (Scan UPI QR to Pay)',
                      'दान सेवा संदर्भ संख्या दर्ज हो गई (UPI QR से भुगतान करें)'
                    )}
                  </h2>
                  <p className="text-sm text-[#4B2A23] mt-1">
                    {gatewayNotice ||
                      t(
                        language,
                        'Your Seva pledge has been recorded. Offer directly via Manish Sharma UPI QR Code with zero gateway charges.',
                        'आपकी सेवा प्रविष्टि सुरक्षित रूप से दर्ज कर ली गई है। बिना किसी शुल्क के सीधे मनीष शर्मा UPI QR कोड से दान करें।'
                      )}
                  </p>
                </div>
              </div>

              <div className="border border-[#C59B38]/35 divide-y divide-[#C59B38]/20 text-sm">
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Reference ID', 'संदर्भ आईडी')}</span>
                  <span className="font-mono-nums font-bold text-[#4A0E17]">
                    {savedPledge.donationId}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Seva Status', 'सेवा स्थिति')}</span>
                  <span className="font-mono-nums font-semibold text-[#B45309]">
                    {savedPledge.paymentStatus}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Selected Channel', 'चयनित माध्यम')}</span>
                  <span className="font-semibold text-[#2A0A10]">{savedPledge.paymentMethod}</span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Seva Purpose', 'सेवा उद्देश्य')}</span>
                  <span className="font-semibold text-[#2A0A10]">
                    {isHi ? DONATION_PURPOSE_HI_MAP[savedPledge.purpose] || savedPledge.purpose : savedPledge.purpose}
                  </span>
                </div>
                <div className="p-4 flex justify-between bg-[#FBF7EE]">
                  <span className="font-semibold text-[#2A0A10]">{t(language, 'Pledged Amount', 'संकल्पित राशि')}</span>
                  <span className="font-mono-nums font-bold text-lg text-[#4A0E17]">
                    {formatINR(savedPledge.amount)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSavedPledge(null)}
                className="px-6 py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold hover:bg-[#611420]"
              >
                {t(language, 'Create Another Seva Request', 'नया सेवा अनुरोध दर्ज करें')}
              </button>
            </div>
          ) : (
            <form onSubmit={handleDonationSubmit} className="space-y-6">
              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-2">
                  {t(language, 'Select Seva Amount (INR)', 'दान राशि चुनें (₹)')}
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-3">
                  {PRESET_AMOUNTS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setAmount(val)}
                      className={`py-2.5 text-sm font-mono-nums font-semibold border transition-colors ${
                        amount === val
                          ? 'bg-[#4A0E17] text-[#F6DF9B] border-[#4A0E17]'
                          : 'bg-[#FBF7EE] text-[#2A0A10] border-[#C59B38]/40 hover:bg-[#F3EAD8]'
                      }`}
                    >
                      {formatINR(val)}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={10000000}
                  required
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] font-mono-nums text-sm focus:outline-none focus:border-[#4A0E17]"
                />
              </div>

              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-2">
                  {t(language, 'Preferred Payment Channel', 'भुगतान माध्यम चुनें')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {PAYMENT_CHANNELS.map((ch) => {
                    const hiCh = PAYMENT_CHANNEL_HI_MAP[ch.id];
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setPaymentMethod(ch.id)}
                        className={`p-3.5 border text-left transition-colors ${
                          paymentMethod === ch.id
                            ? 'border-[#E66C14] bg-[#FBF7EE]'
                            : 'border-[#C59B38]/30 bg-white hover:bg-[#FBF7EE]'
                        }`}
                      >
                        <p className="text-sm font-semibold text-[#2A0A10]">
                          {isHi && hiCh ? hiCh.label : ch.label}
                        </p>
                        <p className="text-xs text-[#6E493E] mt-0.5">
                          {isHi && hiCh ? hiCh.detail : ch.detail}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                  {t(language, 'Donation Purpose', 'दान का उद्देश्य')}
                </label>
                <select
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                >
                  {DONATION_PURPOSES.map((p) => (
                    <option key={p} value={p}>
                      {isHi ? DONATION_PURPOSE_HI_MAP[p] || p : p}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Donor Name *', 'दानदाता का नाम *')}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={donorName}
                    onChange={(e) => setDonorName(e.target.value)}
                    placeholder={t(language, 'Full Name', 'पूरा नाम')}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Mobile Number *', 'मोबाइल नंबर *')}
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={20}
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Email (Optional)', 'ईमेल (वैकल्पिक)')}
                  </label>
                  <input
                    type="email"
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="donor@example.com"
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'PAN Number (Optional)', 'पैन नंबर (वैकल्पिक)')}
                  </label>
                  <input
                    type="text"
                    maxLength={20}
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value)}
                    placeholder="ABCDE1234F"
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm uppercase focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
              </div>

              {errorMsg && (
                <p className="text-sm text-[#991B1B] bg-[#FEE2E2] border border-[#F87171] px-4 py-2.5">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-8 py-3 bg-[#E66C14] hover:bg-[#cf5c0c] disabled:opacity-60 text-white text-sm font-semibold tracking-wide transition-colors"
              >
                {submitting
                  ? t(language, 'Opening Mandir UPI QR...', 'मंदिर UPI QR खुल रहा है...')
                  : `${t(language, 'Proceed to Mandir UPI QR', 'मंदिर UPI QR पर जाएँ')} (${formatINR(amount)})`}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#3B0A12] text-[#FBF7EE] border border-[#C59B38]/40 p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#F6DF9B]">
              <ShieldCheck className="w-4 h-4 text-[#C59B38]" />
              <span>{t(language, '100% Free Direct Mandir UPI', '100% निःशुल्क सीधा मंदिर UPI')}</span>
            </div>
            <p className="text-sm text-[#E8D5A7]/90 leading-relaxed">
              {t(
                language,
                'Every offering goes 100% directly to the official Mandir UPI QR Code (Manish Sharma) with zero middleman or payment gateway charges.',
                'आपकी संपूर्ण भेंट बिना किसी मध्यस्थ या पेमेंट गेटवे शुल्क के सीधे मंदिर के आधिकारिक UPI QR कोड (मनीष शर्मा) में जाती है।'
              )}
            </p>
            <div className="pt-3 border-t border-[#C59B38]/25 space-y-2 text-xs text-[#E8D5A7]">
              <p className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#C59B38]" />
                <span>UPI: Google Pay, PhonePe, Paytm</span>
              </p>
              <p className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#C59B38]" />
                <span>{t(language, 'Cards: Visa, Mastercard, RuPay', 'कार्ड: Visa, Mastercard, RuPay')}</span>
              </p>
            </div>
          </div>

          <div className="bg-white border-2 border-[#C59B38] p-6 space-y-4 text-center">
            <div className="flex items-center justify-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-bold">
              <QrCode className="w-4 h-4 text-[#E66C14]" />
              <span>{t(language, 'Official Mandir UPI QR Code', 'आधिकारिक मंदिर UPI क्यूआर कोड')}</span>
            </div>
            <div>
              <p className="font-display text-xl font-bold text-[#2A0A10]">{displayContactPerson}</p>
              <p className="font-mono-nums text-base font-bold text-[#4A0E17] mt-0.5">
                {websiteSettings.mobile}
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
            <button
              type="button"
              onClick={() => openDonationModal()}
              className="mx-auto block w-full max-w-[240px] bg-black p-2 border border-[#C59B38]/60 hover:opacity-95 transition-opacity"
              title={t(language, 'Click to enlarge UPI QR Code', 'क्यूआर कोड बड़ा करने के लिए क्लिक करें')}
            >
              <img
                src={MANISH_SHARMA_UPI_QR}
                alt="Manish Sharma PhonePe UPI QR Code"
                className="w-full h-auto object-contain"
              />
            </button>
            <button
              type="button"
              onClick={() => openDonationModal()}
              className="w-full px-4 py-2.5 bg-[#4A0E17] hover:bg-[#611420] text-[#F6DF9B] text-xs font-semibold transition-colors"
            >
              {t(language, 'Open Full UPI QR & Phone Details', 'UPI बारकोड एवं नंबर खोलें')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

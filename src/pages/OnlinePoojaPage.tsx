import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { CheckCircle2, Calendar, QrCode, Sparkles } from 'lucide-react';
import { auth, db, formatFirebaseAuthError, handleFirestoreError, OperationType, signInWithGoogle } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { MANISH_SHARMA_UPI_QR } from '../components/UpiDonationModal';
import { POOJA_CATALOG } from '../data/templeDefaults';
import { PoojaBooking } from '../types';
import { clampString, formatINR, generateRecordId } from '../utils/templeUtils';
import { POOJA_HI_MAP, t } from '../data/translations';

export function OnlinePoojaPage() {
  const [searchParams] = useSearchParams();
  const { language, deities, user, authReady, websiteSettings, openDonationModal } = useTemple();
  const isHi = language === 'hi';

  const initialDeityId = searchParams.get('deity') || deities[0]?.id || 'hanuman-ji';

  const [devoteeName, setDevoteeName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [deityId, setDeityId] = useState(initialDeityId);
  const [poojaType, setPoojaType] = useState(POOJA_CATALOG[0].name);
  const [poojaDate, setPoojaDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 86400000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [gotra, setGotra] = useState('');
  const [specialPrayer, setSpecialPrayer] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [authErrorMsg, setAuthErrorMsg] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState<PoojaBooking | null>(null);
  const [myBookings, setMyBookings] = useState<PoojaBooking[]>([]);

  const selectedDeity = deities.find((d) => d.id === deityId) || deities[0];
  const selectedPooja = POOJA_CATALOG.find((p) => p.name === poojaType) || POOJA_CATALOG[0];

  useEffect(() => {
    const paramDeity = searchParams.get('deity');
    if (paramDeity && deities.some((d) => d.id === paramDeity)) {
      setDeityId(paramDeity);
    }
  }, [searchParams, deities]);


  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setMyBookings([]);
      return;
    }
    const loadMyBookings = async () => {
      try {
        const q = query(
          collection(db, 'bookings'),
          where('userId', '==', user.uid),
          limit(20)
        );
        const snap = await getDocs(q);
        setMyBookings(snap.docs.map((d) => d.data() as PoojaBooking));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'bookings');
      }
    };
    loadMyBookings();
  }, [authReady, user, confirmedBooking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanName = clampString(devoteeName, 100);
    const cleanMobile = clampString(mobile, 20);
    const cleanEmail = clampString(email, 120);
    const cleanGotra = clampString(gotra, 80);
    const cleanPrayer = clampString(specialPrayer, 500);

    if (cleanName.length < 2) {
      setErrorMsg(t(language, 'Please enter the devotee full name.', 'कृपया भक्त का पूरा नाम दर्ज करें।'));
      return;
    }
    if (cleanMobile.length < 8) {
      setErrorMsg(t(language, 'Please enter a valid 10-digit mobile number.', 'कृपया मान्य 10 अंकों का मोबाइल नंबर दर्ज करें।'));
      return;
    }
    if (!poojaDate || poojaDate.length < 8) {
      setErrorMsg(t(language, 'Please select an auspicious Pooja date.', 'कृपया शुभ पूजा तिथि चुनें।'));
      return;
    }

    setSubmitting(true);
    const bookingId = generateRecordId('SPM-POOJA');
    const payload: PoojaBooking = {
      bookingId,
      devoteeName: cleanName,
      mobile: cleanMobile,
      email: cleanEmail,
      deityId: selectedDeity.id,
      deityName: clampString(selectedDeity.name, 120),
      poojaType: clampString(selectedPooja.name, 120),
      poojaDate: clampString(poojaDate, 20),
      gotra: cleanGotra,
      specialPrayer: cleanPrayer,
      amount: selectedPooja.amount,
      status: 'pending',
      userId: auth.currentUser?.uid || '',
    };

    try {
      await setDoc(doc(db, 'bookings', bookingId), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setConfirmedBooking(payload);
      openDonationModal(
        t(
          language,
          `Pooja Booking ID: ${bookingId} · ${selectedDeity.name} (${formatINR(selectedPooja.amount)})`,
          `पूजा बुकिंग आईडी: ${bookingId} · ${selectedDeity.hindiName} (${formatINR(selectedPooja.amount)})`
        )
      );
    } catch (err) {
      setErrorMsg(
        t(
          language,
          'Could not save booking right now. Please verify your details and try again.',
          'अभी बुकिंग सहेजी नहीं जा सकी। कृपया विवरण जाँचकर पुनः प्रयास करें।'
        )
      );
      handleFirestoreError(err, OperationType.CREATE, `bookings/${bookingId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const poojaDisplayName = isHi
    ? POOJA_HI_MAP[selectedPooja.name]?.name || selectedPooja.name
    : selectedPooja.name;
  const poojaDisplayDuration = isHi
    ? POOJA_HI_MAP[selectedPooja.name]?.duration || selectedPooja.duration
    : selectedPooja.duration;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-12">
      <div className="border-b border-[#C59B38]/35 pb-8">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Sankalp Vedic Archana', 'संकल्प वैदिक अर्चना')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, 'Online Pooja Booking', 'ऑनलाइन पूजा बुकिंग')}
        </h1>
        <p className="mt-3 text-base text-[#4B2A23] max-w-2xl">
          {t(
            language,
            `Reserve a sacred Sankalp Pooja in your family name and Gotra at ${websiteSettings.templeName}. All bookings are stored securely with a verifiable Booking ID.`,
            `${websiteSettings.hindiName} में अपने परिवार एवं गोत्र के नाम से पावन संकल्प पूजा बुक करें। सभी बुकिंग सुरक्षित रूप से बुकिंग आईडी के साथ दर्ज होती हैं।`
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-8 bg-white border border-[#C59B38]/40 p-6 sm:p-8">
          {confirmedBooking ? (
            <div className="space-y-6">
              <div className="flex items-start gap-3 bg-[#F3EAD8] border border-[#C59B38] p-5">
                <CheckCircle2 className="w-6 h-6 text-[#15803D] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-xl font-bold text-[#2A0A10]">
                    {t(language, 'Sankalp Pooja Request Registered', 'संकल्प पूजा अनुरोध दर्ज हो गया')}
                  </h2>
                  <p className="text-sm text-[#4B2A23] mt-1">
                    {t(
                      language,
                      `Please note your Booking ID below. Temple priest desk will confirm your Puja slot via phone or WhatsApp (${websiteSettings.mobile}).`,
                      `कृपया अपनी बुकिंग आईडी नोट कर लें। मंदिर पुजारी कार्यालय फ़ोन या व्हाट्सएप (${websiteSettings.mobile}) पर समय की पुष्टि करेगा।`
                    )}
                  </p>
                </div>
              </div>

              <div className="border border-[#C59B38]/35 divide-y divide-[#C59B38]/20 text-sm">
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Booking ID', 'बुकिंग आईडी')}</span>
                  <span className="font-mono-nums font-bold text-[#4A0E17]">
                    {confirmedBooking.bookingId}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Booking Status', 'बुकिंग स्थिति')}</span>
                  <span className="font-semibold uppercase text-[#E66C14]">
                    {confirmedBooking.status}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Devotee Name', 'भक्त का नाम')}</span>
                  <span className="font-semibold text-[#2A0A10]">{confirmedBooking.devoteeName}</span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Selected Deity', 'चयनित देवता')}</span>
                  <span className="font-semibold text-[#2A0A10]">{confirmedBooking.deityName}</span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Pooja Seva', 'पूजा सेवा')}</span>
                  <span className="font-semibold text-[#2A0A10]">{confirmedBooking.poojaType}</span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-[#6E493E]">{t(language, 'Date & Gotra', 'तिथि एवं गोत्र')}</span>
                  <span className="font-mono-nums text-[#2A0A10]">
                    {confirmedBooking.poojaDate} · {confirmedBooking.gotra || t(language, 'Kashyap / General', 'कश्यप / सामान्य')}
                  </span>
                </div>
                <div className="p-4 flex justify-between bg-[#FBF7EE]">
                  <span className="font-semibold text-[#2A0A10]">{t(language, 'Dakshina Amount', 'दक्षिणा राशि')}</span>
                  <span className="font-mono-nums font-bold text-lg text-[#4A0E17]">
                    {formatINR(confirmedBooking.amount)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() =>
                    openDonationModal(
                      t(
                        language,
                        `Pooja Dakshina · ${confirmedBooking.deityName} (${formatINR(confirmedBooking.amount)})`,
                        `पूजा दक्षिणा · ${confirmedBooking.deityName} (${formatINR(confirmedBooking.amount)})`
                      )
                    )
                  }
                  className="inline-flex items-center gap-2 px-6 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-sm font-semibold"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{t(language, 'Pay Dakshina via UPI QR Code', 'UPI क्यूआर से दक्षिणा भुगतान करें')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmedBooking(null)}
                  className="px-6 py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold hover:bg-[#611420]"
                >
                  {t(language, 'Book Another Pooja', 'एक और पूजा बुक करें')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} autoComplete="off" className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Devotee Full Name *', 'भक्त का पूरा नाम *')}
                  </label>
                  <input
                    type="text"
                    name="pooja_devotee_fullname"
                    autoComplete="new-password"
                    required
                    maxLength={100}
                    value={devoteeName}
                    onChange={(e) => setDevoteeName(e.target.value)}
                    placeholder={t(language, 'e.g. Rajeshwar Tiwari', 'जैसे: राजेश्वर तिवारी')}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Mobile Number *', 'मोबाइल नंबर *')}
                  </label>
                  <input
                    type="tel"
                    name="pooja_devotee_phone"
                    autoComplete="off"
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
                    {t(language, 'Email Address', 'ईमेल पता')}
                  </label>
                  <input
                    type="email"
                    name="pooja_devotee_contact_email"
                    autoComplete="new-password"
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="devotee@example.com"
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Gotra (Family Lineage)', 'गोत्र')}
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={gotra}
                    onChange={(e) => setGotra(e.target.value)}
                    placeholder={t(language, 'e.g. Bharadwaj / Kashyap', 'जैसे: भारद्वाज / कश्यप')}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Select Deity Sanctum *', 'देवता चुनें *')}
                  </label>
                  <select
                    value={deityId}
                    onChange={(e) => setDeityId(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  >
                    {deities.map((d) => (
                      <option key={d.id} value={d.id}>
                        {isHi ? `${d.hindiName} (${d.name})` : `${d.name} (${d.hindiName})`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Select Pooja Seva *', 'पूजा सेवा चुनें *')}
                  </label>
                  <select
                    value={poojaType}
                    onChange={(e) => setPoojaType(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  >
                    {POOJA_CATALOG.map((p) => {
                      const hiItem = POOJA_HI_MAP[p.name];
                      return (
                        <option key={p.name} value={p.name}>
                          {isHi && hiItem ? hiItem.name : p.name} — {formatINR(p.amount)} (
                          {isHi && hiItem ? hiItem.duration : p.duration})
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Preferred Pooja Date *', 'पसंदीदा पूजा तिथि *')}
                  </label>
                  <input
                    type="date"
                    required
                    value={poojaDate}
                    onChange={(e) => setPoojaDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Pooja Dakshina Amount', 'पूजा दक्षिणा राशि')}
                  </label>
                  <div className="px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#F3EAD8] font-mono-nums font-bold text-base text-[#4A0E17]">
                    {formatINR(selectedPooja.amount)}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                  {t(language, 'Special Prayer / Sankalp Note', 'विशेष प्रार्थना / संकल्प विवरण')}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={specialPrayer}
                  onChange={(e) => setSpecialPrayer(e.target.value)}
                  placeholder={t(
                    language,
                    'Names of family members for Sankalp, health, prosperity, or special occasion...',
                    'संकल्प हेतु परिवार के सदस्यों के नाम, स्वास्थ्य, सुख-समृद्धि अथवा विशेष अवसर...'
                  )}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                />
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
                  ? t(language, 'Submitting Booking...', 'बुकिंग दर्ज की जा रही है...')
                  : t(language, 'Confirm Online Pooja Booking', 'ऑनलाइन पूजा बुकिंग पक्की करें')}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-4 space-y-6">
          <div className="bg-[#3B0A12] text-[#FBF7EE] border border-[#C59B38]/40 p-6 space-y-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#F6DF9B]">
              <Sparkles className="w-4 h-4 text-[#E66C14]" />
              <span>{t(language, 'Selected Sanctum', 'चयनित गर्भगृह')}</span>
            </div>
            <h3 className="font-display text-xl font-bold">
              {isHi ? selectedDeity?.hindiName : selectedDeity?.name}
            </h3>
            <p className="font-hindi text-base text-[#F6DF9B]">
              {isHi ? selectedDeity?.name : selectedDeity?.hindiName}
            </p>
            <p className="text-xs text-[#E8D5A7]/85 leading-relaxed">
              {t(language, 'Mantra', 'मंत्र')}: <span className="font-hindi">{selectedDeity?.mantra}</span>
            </p>
            <div className="pt-3 border-t border-[#C59B38]/25 text-xs space-y-1 text-[#E8D5A7]">
              <p>{t(language, 'Selected Pooja', 'चयनित पूजा')}: {poojaDisplayName}</p>
              <p>{t(language, 'Duration', 'अवधि')}: {poojaDisplayDuration}</p>
              <p className="font-mono-nums font-bold text-sm text-[#F6DF9B] pt-1">
                {t(language, 'Seva Dakshina', 'सेवा दक्षिणा')}: {formatINR(selectedPooja.amount)}
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                openDonationModal(
                  t(
                    language,
                    `${selectedDeity?.name} — ${poojaDisplayName} (${formatINR(selectedPooja.amount)})`,
                    `${selectedDeity?.hindiName} — ${poojaDisplayName} (${formatINR(selectedPooja.amount)})`
                  )
                )
              }
              className="w-full p-3 bg-[#2B070D] hover:bg-[#4A0E17] border border-[#C59B38]/55 flex items-center gap-3 text-left transition-colors"
            >
              <img
                src={MANISH_SHARMA_UPI_QR}
                alt="Manish Sharma UPI QR"
                className="w-14 h-14 object-contain bg-black border border-[#C59B38]/50 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#F6DF9B] flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5 text-[#E66C14] shrink-0" />
                  <span>{t(language, 'Direct UPI QR Payment', 'सीधे UPI क्यूआर से भुगतान')}</span>
                </p>
                <p className="text-[11px] text-[#E8D5A7]/90 mt-0.5 truncate">
                  {websiteSettings.contactPerson} · {websiteSettings.mobile}
                </p>
              </div>
            </button>

            <div className="pt-1 text-xs text-[#E8D5A7]/90 space-y-0.5">
              <p className="font-mono-nums">
                {t(language, 'Mobile', 'मोबाइल')}: {websiteSettings.mobile}
              </p>
              <p>
                {t(language, 'Email', 'ईमेल')}:{' '}
                <a
                  href="mailto:maneshsharma934@gmail.com"
                  className="text-[#F6DF9B] hover:underline break-all"
                >
                  maneshsharma934@gmail.com
                </a>
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#2A0A10]">
                {t(language, 'My Pooja Bookings', 'मेरी पूजा बुकिंग')}
              </h3>
              <Calendar className="w-4 h-4 text-[#C59B38]" />
            </div>

            {!user ? (
              <div className="space-y-3">
                <p className="text-xs text-[#5C3A31] leading-relaxed">
                  {t(
                    language,
                    'Sign in with Google to view your past Pooja booking status and history.',
                    'अपनी पुरानी पूजा बुकिंग की स्थिति देखने के लिए गूगल से साइन इन करें।'
                  )}
                </p>
                {authErrorMsg && (
                  <p className="text-[11px] text-[#991B1B] bg-[#FEE2E2] border border-[#F87171] px-2.5 py-2">
                    {authErrorMsg}
                  </p>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    setAuthErrorMsg('');
                    try {
                      await signInWithGoogle();
                    } catch (err) {
                      setAuthErrorMsg(formatFirebaseAuthError(err, language));
                    }
                  }}
                  className="w-full px-4 py-2 border border-[#4A0E17] text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
                >
                  {t(language, 'Sign In to View Bookings', 'बुकिंग देखने हेतु साइन इन करें')}
                </button>
              </div>
            ) : myBookings.length === 0 ? (
              <p className="text-xs text-[#5C3A31]">
                {t(
                  language,
                  'No Pooja bookings linked to your signed-in account yet.',
                  'आपकी साइन-इन आईडी से अभी तक कोई पूजा बुकिंग जुड़ी नहीं है।'
                )}
              </p>
            ) : (
              <div className="space-y-3">
                {myBookings.map((b) => (
                  <div
                    key={b.bookingId}
                    className="p-3 bg-[#FBF7EE] border border-[#C59B38]/25 text-xs space-y-1"
                  >
                    <div className="flex justify-between font-semibold text-[#2A0A10]">
                      <span>{b.poojaType}</span>
                      <span className="uppercase text-[#E66C14]">{b.status}</span>
                    </div>
                    <p className="text-[#5C3A31]">
                      {b.deityName} · <span className="font-mono-nums">{b.poojaDate}</span>
                    </p>
                    <p className="font-mono-nums text-[11px] text-[#6E493E]">ID: {b.bookingId}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

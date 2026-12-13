import React, { useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CheckCircle2, Clock, MapPin, Phone } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useTemple } from '../context/TempleContext';
import { clampString, generateRecordId } from '../utils/templeUtils';
import { DEFAULT_SETTINGS_HI, t } from '../data/translations';
import { DEFAULT_WEBSITE_SETTINGS } from '../data/templeDefaults';

export function ContactPage() {
  const { language, websiteSettings } = useTemple();
  const isHi = language === 'hi';
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const cleanPhone = (websiteSettings.mobile || '+91 9935418739').replace(/\s+/g, '');
  const waDigits = (websiteSettings.whatsapp || '919935418739').replace(/[^0-9]/g, '');
  const waUrl = `https://wa.me/${waDigits.startsWith('91') ? waDigits : `91${waDigits}`}`;

  const displayContactPerson =
    isHi && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson;
  const displayLocation =
    isHi && websiteSettings.location === DEFAULT_WEBSITE_SETTINGS.location
      ? DEFAULT_SETTINGS_HI.location
      : websiteSettings.location;
  const displayHours =
    isHi && websiteSettings.darshanHours === DEFAULT_WEBSITE_SETTINGS.darshanHours
      ? DEFAULT_SETTINGS_HI.darshanHours
      : websiteSettings.darshanHours;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanName = clampString(name, 100);
    const cleanMobile = clampString(mobile, 20);
    const cleanSubject = clampString(subject, 150);
    const cleanMessage = clampString(message, 1000);

    if (
      cleanName.length < 2 ||
      cleanMobile.length < 8 ||
      cleanSubject.length < 2 ||
      cleanMessage.length < 4
    ) {
      setErrorMsg(
        t(
          language,
          'Please fill out all fields with valid contact details.',
          'कृपया सभी आवश्यक जानकारी सही से भरें।'
        )
      );
      return;
    }

    setSubmitting(true);
    const id = generateRecordId('INQ');
    try {
      await setDoc(doc(db, 'contact_inquiries', id), {
        id,
        name: cleanName,
        mobile: cleanMobile,
        subject: cleanSubject,
        message: cleanMessage,
        createdAt: serverTimestamp(),
      });
      setSubmitted(true);
      setName('');
      setMobile('');
      setSubject('');
      setMessage('');
    } catch (err) {
      setErrorMsg(
        t(
          language,
          'Could not send your message. Please call or WhatsApp directly.',
          'संदेश नहीं भेजा जा सका। कृपया सीधे फ़ोन या व्हाट्सएप करें।'
        )
      );
      handleFirestoreError(err, OperationType.CREATE, `contact_inquiries/${id}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-12">
      <div className="border-b border-[#C59B38]/35 pb-8">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Temple Office & Devotee Desk', 'मंदिर कार्यालय एवं भक्त सहायता')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, 'Contact Us', 'संपर्क करें')}
        </h1>
        <p className="mt-3 text-base text-[#4B2A23]">
          {t(
            language,
            'Reach out for Pooja scheduling, Darshan visits, or Mandir seva inquiries.',
            'पूजा समय, दर्शन यात्रा अथवा मंदिर सेवा से जुड़ी जानकारी के लिए संपर्क करें।'
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-[#3B0A12] text-[#FBF7EE] border border-[#C59B38]/40 p-8 space-y-5">
            <div>
              <p className="text-xs uppercase tracking-widest text-[#C59B38] font-semibold">
                {t(language, 'Temple Contact Person', 'मंदिर संपर्क व्यक्ति')}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#F6DF9B] mt-1">
                {displayContactPerson}
              </h2>
            </div>

            <div className="space-y-3 text-sm border-t border-[#C59B38]/25 pt-4">
              <p className="font-mono-nums">
                {t(language, 'Mobile', 'मोबाइल')}:{' '}
                <span className="font-semibold text-[#F6DF9B]">{websiteSettings.mobile}</span>
              </p>
              <p>
                {t(language, 'Email', 'ईमेल')}:{' '}
                <a
                  href="mailto:maneshsharma934@gmail.com"
                  className="font-semibold text-[#F6DF9B] hover:underline break-all"
                >
                  maneshsharma934@gmail.com
                </a>
              </p>
              <p className="font-mono-nums">
                {t(language, 'WhatsApp', 'व्हाट्सएप')}:{' '}
                <span className="font-semibold text-[#F6DF9B]">{websiteSettings.whatsapp}</span>
              </p>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <a
                href={`tel:${cleanPhone}`}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#C59B38] hover:bg-[#d6ad48] text-[#2B070D] text-sm font-semibold"
              >
                <Phone className="w-4 h-4" />
                <span>{t(language, 'Call Now', 'अभी कॉल करें')}</span>
              </a>
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#16A34A] hover:bg-[#15803D] text-white text-sm font-semibold"
              >
                <span>{t(language, 'WhatsApp', 'व्हाट्सएप')}</span>
              </a>
            </div>
          </div>

          <div className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <MapPin className="w-5 h-5 text-[#8C2D19] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs uppercase tracking-wider text-[#6E493E] font-semibold">
                  {t(language, 'Temple Address', 'मंदिर पता')}
                </p>
                <p className="text-sm font-medium text-[#2A0A10] mt-1">
                  {websiteSettings.templeName} ({websiteSettings.hindiName})
                </p>
                <p className="text-sm text-[#4B2A23]">{displayLocation}</p>
              </div>
            </div>
            <div className="flex items-start gap-3 pt-3 border-t border-[#C59B38]/20">
              <Clock className="w-5 h-5 text-[#8C2D19] shrink-0 mt-0.5" />
              <div>
                <p className="text-xs uppercase tracking-wider text-[#6E493E] font-semibold">
                  {t(language, 'Darshan Hours', 'दर्शन समय')}
                </p>
                <p className="text-sm text-[#4B2A23] mt-1">{displayHours}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#C59B38]/40 p-6 sm:p-8">
          <h2 className="font-display text-2xl font-bold text-[#2A0A10] mb-6">
            {t(language, 'Send a Message to the Mandir Desk', 'मंदिर कार्यालय को संदेश भेजें')}
          </h2>

          {submitted ? (
            <div className="bg-[#F3EAD8] border border-[#C59B38] p-6 space-y-3">
              <div className="flex items-center gap-2 text-[#15803D] font-semibold">
                <CheckCircle2 className="w-5 h-5" />
                <span>{t(language, 'Message Received', 'संदेश प्राप्त हुआ')}</span>
              </div>
              <p className="text-sm text-[#4B2A23]">
                {t(
                  language,
                  `Thank you for contacting ${websiteSettings.templeName}. ${websiteSettings.contactPerson} or the temple office will get back to you soon.`,
                  `${websiteSettings.hindiName} से संपर्क करने के लिए धन्यवाद। ${displayContactPerson} अथवा मंदिर कार्यालय शीघ्र ही आपसे संपर्क करेगा।`
                )}
              </p>
              <button
                type="button"
                onClick={() => setSubmitted(false)}
                className="px-4 py-2 bg-[#4A0E17] text-white text-xs font-semibold"
              >
                {t(language, 'Send Another Inquiry', 'एक और संदेश भेजें')}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Your Name *', 'आपका नाम *')}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                    {t(language, 'Mobile / WhatsApp Number *', 'मोबाइल / व्हाट्सएप नंबर *')}
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={20}
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                  {t(language, 'Subject *', 'विषय *')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={t(
                    language,
                    'Pooja inquiry, Festival sponsorship, Darshan timing...',
                    'पूजा जानकारी, उत्सव सेवा, दर्शन समय...'
                  )}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                />
              </div>

              <div>
                <label className="block text-xs uppercase tracking-wider font-semibold text-[#4A0E17] mb-1.5">
                  {t(language, 'Message *', 'संदेश *')}
                </label>
                <textarea
                  rows={4}
                  required
                  maxLength={1000}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3.5 py-2.5 border border-[#C59B38]/45 bg-[#FBF7EE] text-sm focus:outline-none focus:border-[#4A0E17]"
                />
              </div>

              {errorMsg && (
                <p className="text-sm text-[#991B1B] bg-[#FEE2E2] border border-[#F87171] px-4 py-2">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="px-7 py-3 bg-[#4A0E17] hover:bg-[#611420] disabled:opacity-60 text-[#FBF7EE] text-sm font-semibold"
              >
                {submitting
                  ? t(language, 'Sending...', 'भेजा जा रहा है...')
                  : t(language, 'Submit Message', 'संदेश भेजें')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

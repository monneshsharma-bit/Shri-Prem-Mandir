import { Link } from 'react-router-dom';
import { Clock, MapPin, Phone } from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from '../components/AdminImageControl';
import { ResolvedImg } from '../utils/mediaAssets';
import { DEFAULT_WEBSITE_SETTINGS, HERO_BANNER_IMAGE } from '../data/templeDefaults';
import { DEFAULT_SETTINGS_HI, DEITY_HI_MAP, t } from '../data/translations';

export function AboutPage() {
  const { language, websiteSettings, deities, imageSlots } = useTemple();
  const aboutImageUrl =
    imageSlots['page-about-temple']?.currentUrl || websiteSettings.heroImageUrl || HERO_BANNER_IMAGE;
  const isHi = language === 'hi';
  const cleanPhone = (websiteSettings.mobile || '+91 9935418739').replace(/\s+/g, '');

  const displayTempleName = isHi ? websiteSettings.hindiName : websiteSettings.templeName;
  const displayHistory =
    isHi && websiteSettings.aboutHistory === DEFAULT_WEBSITE_SETTINGS.aboutHistory
      ? DEFAULT_SETTINGS_HI.aboutHistory
      : websiteSettings.aboutHistory;
  const displayWelcome =
    isHi && websiteSettings.welcomeMessage === DEFAULT_WEBSITE_SETTINGS.welcomeMessage
      ? DEFAULT_SETTINGS_HI.welcomeMessage
      : websiteSettings.welcomeMessage;
  const displayHours =
    isHi && websiteSettings.darshanHours === DEFAULT_WEBSITE_SETTINGS.darshanHours
      ? DEFAULT_SETTINGS_HI.darshanHours
      : websiteSettings.darshanHours;
  const displayLocation =
    isHi && websiteSettings.location === DEFAULT_WEBSITE_SETTINGS.location
      ? DEFAULT_SETTINGS_HI.location
      : websiteSettings.location;
  const displayContactPerson =
    isHi && websiteSettings.contactPerson === DEFAULT_WEBSITE_SETTINGS.contactPerson
      ? DEFAULT_SETTINGS_HI.contactPerson
      : websiteSettings.contactPerson;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-12">
      <div className="border-b border-[#C59B38]/35 pb-8">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Sacred Heritage & Architecture', 'पावन विरासत एवं मंदिर स्थापत्य')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, `About ${displayTempleName}`, `${displayTempleName} परिचय`)}
        </h1>
        <p className="font-hindi text-xl text-[#4A0E17] mt-1">
          {isHi ? websiteSettings.templeName : websiteSettings.hindiName}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col">
          <div className="flex-1 min-h-[320px] border border-[#C59B38]/40 bg-[#2B070D] p-2">
            <ResolvedImg
              src={aboutImageUrl}
              fallbackSrc={HERO_BANNER_IMAGE}
              alt={displayTempleName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <AdminImageControl
            slotId="page-about-temple"
            targetType="page_banner"
            targetId="about-temple"
            label={t(language, 'About Temple Photograph', 'मंदिर परिचय छायाचित्र')}
            currentUrl={aboutImageUrl}
          />
        </div>
        <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
          <h2 className="font-display text-2xl font-bold text-[#2A0A10]">
            {t(
              language,
              'A Beacon of Sanatan Dharma in Dabouli',
              'दबौली में सनातन धर्म का दिव्य आध्यात्मिक केंद्र'
            )}
          </h2>
          <p className="text-base text-[#4B2A23] leading-relaxed">{displayHistory}</p>
          <p className="text-base text-[#4B2A23] leading-relaxed">{displayWelcome}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <div className="bg-white border border-[#C59B38]/30 p-4">
              <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#8C2D19] font-semibold">
                <Clock className="w-4 h-4" />
                <span>{t(language, 'Daily Darshan', 'दैनिक दर्शन समय')}</span>
              </div>
              <p className="mt-2 text-sm font-medium text-[#2A0A10]">{displayHours}</p>
            </div>
            <div className="bg-white border border-[#C59B38]/30 p-4">
              <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#8C2D19] font-semibold">
                <MapPin className="w-4 h-4" />
                <span>{t(language, 'Sacred Location', 'पावन स्थान')}</span>
              </div>
              <p className="mt-2 text-sm font-medium text-[#2A0A10]">{displayLocation}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-[#F3EAD8] border border-[#C59B38]/35 p-8">
        <h2 className="font-display text-2xl font-bold text-[#2A0A10]">
          {t(language, 'Nine Sacred Sanctums of the Mandir', 'मंदिर के नौ पवित्र गर्भगृह')}
        </h2>
        <p className="text-sm text-[#4B2A23] mt-1">
          {t(
            language,
            'Devotees receive blessings across all nine consecrated shrines during daily parikrama.',
            'दैनिक परिक्रमा के दौरान श्रद्धालु सभी नौ प्रतिष्ठित मंदिरों में दर्शन व आशीर्वाद प्राप्त करते हैं।'
          )}
        </p>
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {deities.map((d, index) => {
            const hiDeity = DEITY_HI_MAP[d.id];
            return (
              <div key={d.id} className="bg-white border border-[#C59B38]/25 p-4">
                <p className="text-xs font-mono-nums text-[#8C2D19]">
                  {t(language, `Sanctum 0${index + 1}`, `गर्भगृह 0${index + 1}`)}
                </p>
                <h3 className="font-display text-base font-bold text-[#2A0A10] mt-1">
                  {isHi ? d.hindiName : d.name}
                </h3>
                <p className="font-hindi text-xs text-[#4A0E17] mt-0.5">
                  {isHi ? d.name : d.hindiName}
                </p>
                <p className="text-xs text-[#5C3A31] mt-2">
                  {t(language, 'Special Day', 'विशेष दिन')}: {isHi && hiDeity ? hiDeity.specialDay : d.specialDay}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      <div className="bg-[#3B0A12] text-[#FBF7EE] p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#F6DF9B]">
            {t(language, 'Temple Contact Person', 'मंदिर संपर्क अधिकारी')}
          </p>
          <h3 className="font-display text-2xl font-bold mt-1">{displayContactPerson}</h3>
          <p className="text-sm text-[#F6DF9B] font-mono-nums mt-1">{websiteSettings.mobile}</p>
          <p className="text-xs text-[#E8D5A7] mt-0.5">
            {t(language, 'Email', 'ईमेल')}:{' '}
            <a
              href="mailto:maneshsharma934@gmail.com"
              className="text-[#F6DF9B] hover:underline break-all"
            >
              maneshsharma934@gmail.com
            </a>
          </p>
          <p className="text-sm text-[#E8D5A7] mt-1">{displayLocation}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a
            href={`tel:${cleanPhone}`}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#C59B38] text-[#2B070D] text-sm font-semibold"
          >
            <Phone className="w-4 h-4" />
            <span>{t(language, 'Call', 'कॉल करें')} {websiteSettings.mobile}</span>
          </a>
          <Link
            to="/pooja"
            className="px-5 py-2.5 bg-[#E66C14] text-white text-sm font-semibold"
          >
            {t(language, 'Book Online Pooja', 'ऑनलाइन पूजा बुक करें')}
          </Link>
        </div>
      </div>
    </div>
  );
}

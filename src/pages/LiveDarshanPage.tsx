import { Link } from 'react-router-dom';
import { Clock, Flame, Video } from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from '../components/AdminImageControl';
import { ResolvedImg } from '../utils/mediaAssets';
import { toYoutubeEmbedUrl } from '../utils/templeUtils';
import { DEFAULT_WEBSITE_SETTINGS, HERO_BANNER_IMAGE } from '../data/templeDefaults';
import { AARTI_HI_MAP, DEFAULT_SETTINGS_HI, t } from '../data/translations';

export function LiveDarshanPage() {
  const { language, websiteSettings, aartiList, deities, imageSlots, openDonationModal } =
    useTemple();
  const isHi = language === 'hi';
  const embedUrl = toYoutubeEmbedUrl(websiteSettings.liveDarshanYoutubeUrl);
  const liveDarshanBannerUrl =
    imageSlots['page-live-darshan']?.currentUrl ||
    websiteSettings.heroImageUrl ||
    HERO_BANNER_IMAGE;

  const displayName = isHi ? websiteSettings.hindiName : websiteSettings.templeName;
  const displayLocation =
    isHi && websiteSettings.location === DEFAULT_WEBSITE_SETTINGS.location
      ? DEFAULT_SETTINGS_HI.location
      : websiteSettings.location;
  const displayHours =
    isHi && websiteSettings.darshanHours === DEFAULT_WEBSITE_SETTINGS.darshanHours
      ? DEFAULT_SETTINGS_HI.darshanHours
      : websiteSettings.darshanHours;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-12">
      <div className="border-b border-[#C59B38]/35 pb-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            {t(language, 'Garbhagriha Sanctum Broadcast', 'गर्भगृह लाइव प्रसारण')}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
            {t(language, 'Live Darshan', 'लाइव दर्शन')}
          </h1>
          <p className="mt-2 text-base text-[#4B2A23]">
            {displayName} · {displayLocation}
          </p>
        </div>

        <div className="text-xs font-semibold uppercase tracking-wider px-4 py-2 border border-[#C59B38]/40 bg-[#F3EAD8] text-[#4A0E17]">
          {websiteSettings.liveDarshanActive && embedUrl
            ? t(language, 'Live Sanctum Feed Active', 'लाइव दर्शन प्रसारण चालू है')
            : `${t(language, 'Daily Darshan', 'दैनिक दर्शन')}: ${displayHours}`}
        </div>
      </div>

      <div className="bg-[#2B070D] border border-[#C59B38]/45 overflow-hidden">
        <div className="aspect-video bg-black relative">
          {websiteSettings.liveDarshanActive && embedUrl ? (
            <iframe
              src={embedUrl}
              title={t(language, 'Shri Prem Mandir Live Darshan', 'श्री प्रेम मंदिर लाइव दर्शन')}
              className="w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <div className="relative w-full h-full">
              <ResolvedImg
                src={liveDarshanBannerUrl}
                fallbackSrc={HERO_BANNER_IMAGE}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-65"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#1A0408] via-[#1A0408]/45 to-transparent flex flex-col items-center justify-center p-8 text-center text-[#FBF7EE]">
                <div className="w-16 h-16 border border-[#C59B38] bg-[#4A0E17]/90 flex items-center justify-center mb-4">
                  <Video className="w-7 h-7 text-[#F6DF9B]" />
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold">
                  {t(language, 'Sanctum Live Broadcast Standby', 'लाइव प्रसारण प्रतीक्षा में')}
                </h2>
                <p className="mt-3 text-sm text-[#E8D5A7] max-w-xl leading-relaxed">
                  {t(
                    language,
                    'Live YouTube Darshan starts during Morning Mangala Aarti and Evening Sandhya Maha Aarti. Temple administrators can configure and activate the YouTube Live URL anytime from the Admin Dashboard.',
                    'प्रातः मंगला आरती एवं संध्या महा आरती के समय लाइव यूट्यूब दर्शन प्रारंभ होता है। मंदिर एडमिन किसी भी समय एडमिन डैशबोर्ड से लाइव लिंक सक्रिय कर सकते हैं।'
                  )}
                </p>
                <div className="mt-6 flex flex-wrap gap-3 justify-center">
                  <Link
                    to="/aarti"
                    className="px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-sm font-semibold"
                  >
                    {t(language, 'Watch Recorded Aarti', 'रिकॉर्ड की गई आरती देखें')}
                  </Link>
                  <Link
                    to="/deities"
                    className="px-5 py-2.5 border border-[#C59B38]/60 text-[#F6DF9B] hover:bg-[#4A0E17] text-sm font-semibold"
                  >
                    {t(language, 'Explore 9 Sanctums', 'सभी 9 देवताओं के दर्शन')}
                  </Link>
                </div>
              </div>
            </div>
          )}
        </div>
        <AdminImageControl
          slotId="page-live-darshan"
          targetType="page_banner"
          targetId="live-darshan"
          label={t(language, 'Live Darshan Standby Banner', 'लाइव दर्शन प्रतीक्षा बैनर')}
          currentUrl={liveDarshanBannerUrl}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="bg-white border border-[#C59B38]/35 p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            <Clock className="w-4 h-4 text-[#C59B38]" />
            <span>{t(language, "Today's Aarti Broadcast Times", 'आज की आरती प्रसारण समय-सारिणी')}</span>
          </div>
          <div className="divide-y divide-[#C59B38]/20">
            {aartiList.map((a) => {
              const hiItem = AARTI_HI_MAP[a.id];
              return (
                <div key={a.id} className="py-3 flex items-center justify-between text-sm">
                  <div>
                    <p className="font-semibold text-[#2A0A10]">
                      {isHi ? a.hindiName || a.name : a.name}
                    </p>
                    <p className="font-hindi text-xs text-[#6E493E]">
                      {isHi ? a.name : a.hindiName}
                    </p>
                  </div>
                  <span className="font-mono-nums text-xs font-medium text-[#4A0E17]">
                    {isHi && hiItem ? hiItem.timing : a.timing}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-[#F3EAD8] border border-[#C59B38]/35 p-6 space-y-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
            <Flame className="w-4 h-4 text-[#E66C14]" />
            <span>{t(language, 'Sanctum Quick Actions', 'त्वरित मंदिर सेवाएँ')}</span>
          </div>
          <p className="text-sm text-[#4B2A23] leading-relaxed">
            {t(
              language,
              `Offer a Sankalp Pooja or Bhog Seva remotely while watching Darshan from home. Our temple priests perform rituals in all ${deities.length} shrines.`,
              `घर बैठे ऑनलाइन दर्शन करते हुए संकल्प पूजा या भोग सेवा अर्पित करें। हमारे वैदिक आचार्य सभी ${deities.length} गर्भगृहों में विधिपूर्वक पूजन संपन्न करते हैं।`
            )}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/pooja"
              className="px-5 py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-semibold"
            >
              {t(language, 'Book Online Pooja', 'ऑनलाइन पूजा बुक करें')}
            </Link>
            <button
              type="button"
              onClick={() => openDonationModal()}
              className="px-5 py-2.5 bg-[#E66C14] hover:bg-[#cf5c0c] text-white text-sm font-semibold"
            >
              {t(language, 'Offer Seva Donation', 'सेवा दान अर्पित करें')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

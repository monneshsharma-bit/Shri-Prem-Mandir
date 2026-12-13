import { Link } from 'react-router-dom';
import { Calendar, Clock } from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from '../components/AdminImageControl';
import { ResolvedImg } from '../utils/mediaAssets';
import { HERO_BANNER_IMAGE } from '../data/templeDefaults';
import { FESTIVAL_HI_MAP, t } from '../data/translations';

export function FestivalsPage() {
  const { language, festivals, openDonationModal } = useTemple();
  const isHi = language === 'hi';

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="border-b border-[#C59B38]/35 pb-8">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Sacred Panchang & Celebrations', 'पावन पंचांग एवं महोत्सव')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, 'Festivals & Events', 'पर्व एवं उत्सव')}
        </h1>
        <p className="mt-3 text-base text-[#4B2A23] max-w-2xl">
          {t(
            language,
            'Join upcoming utsavs, Maha Aartis, and community Bhandara celebrations at Shri Prem Mandir, Mataji Park, Dabouli.',
            'श्री प्रेम मंदिर, माताजी पार्क, दबौली में होने वाले आगामी उत्सवों, महा आरती और भंडारा आयोजनों में सम्मिलित हों।'
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        {festivals.map((fest) => {
          const hiFest = FESTIVAL_HI_MAP[fest.id];
          const primaryTitle = isHi ? fest.hindiTitle || fest.title : fest.title;
          const secondaryTitle = isHi ? fest.title : fest.hindiTitle;
          const timeText = isHi && hiFest ? hiFest.time : fest.time;
          const categoryText = isHi && hiFest ? hiFest.category : fest.category;
          const descText = isHi && hiFest ? hiFest.description : fest.description;

          return (
            <article
              key={fest.id}
              className="bg-white border border-[#C59B38]/40 overflow-hidden flex flex-col"
            >
              <div className="aspect-[16/9] bg-[#2B070D] overflow-hidden">
                <ResolvedImg
                  src={fest.imageUrl || HERO_BANNER_IMAGE}
                  fallbackSrc={HERO_BANNER_IMAGE}
                  alt={primaryTitle}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <AdminImageControl
                slotId={`festival-${fest.id}`}
                targetType="festival"
                targetId={fest.id}
                label={primaryTitle}
                currentUrl={fest.imageUrl || HERO_BANNER_IMAGE}
                compact
              />
              <div className="p-6 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#8C2D19] font-medium">
                    <span className="inline-flex items-center gap-1 font-mono-nums">
                      <Calendar className="w-3.5 h-3.5" />
                      {fest.date}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {timeText}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{categoryText}</span>
                  </div>
                  <h2 className="font-display text-2xl font-bold text-[#2A0A10] mt-2">
                    {primaryTitle}
                  </h2>
                  {secondaryTitle && (
                    <p className="font-hindi text-base text-[#4A0E17] font-semibold mt-0.5">
                      {secondaryTitle}
                    </p>
                  )}
                  <p className="mt-3 text-sm text-[#4B2A23] leading-relaxed">{descText}</p>
                </div>
                <div className="mt-6 pt-4 border-t border-[#C59B38]/20 flex gap-3">
                  <Link
                    to="/pooja"
                    className="px-4 py-2 bg-[#4A0E17] text-[#FBF7EE] text-xs font-semibold hover:bg-[#611420]"
                  >
                    {t(language, 'Sponsor Utsav Pooja', 'उत्सव पूजा प्रायोजित करें')}
                  </Link>
                  <button
                    type="button"
                    onClick={() =>
                      openDonationModal(
                        t(
                          language,
                          `Bhandara & Utsav Seva · ${primaryTitle}`,
                          `भंडारा एवं उत्सव सेवा · ${primaryTitle}`
                        )
                      )
                    }
                    className="px-4 py-2 border border-[#C59B38] text-[#4A0E17] text-xs font-semibold hover:bg-[#F3EAD8]"
                  >
                    {t(language, 'Bhandara Seva', 'भंडारा सेवा')}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

import { Clock, Sparkles } from 'lucide-react';
import { useTemple } from '../context/TempleContext';
import { AdminImageControl } from '../components/AdminImageControl';
import { DeityArtwork } from '../components/DeityArtwork';
import { DEITY_HI_MAP, t } from '../data/translations';

export function DeitiesPage() {
  const { language, deities } = useTemple();
  const isHi = language === 'hi';

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12">
      <div className="border-b border-[#C59B38]/35 pb-8 mb-10">
        <p className="text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
          {t(language, 'Divya Garbhagriha Darshan', 'दिव्य गर्भगृह दर्शन')}
        </p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#2A0A10] mt-2">
          {t(language, 'Sacred Deities of Shri Prem Mandir', 'श्री प्रेम मंदिर के पावन देवी-देवता')}
        </h1>
        <p className="mt-3 text-base text-[#4B2A23] max-w-3xl">
          {t(
            language,
            'Offer your prayers at each of the nine sacred shrines. Every deity photograph can be updated directly from the temple Admin Dashboard.',
            'मंदिर के सभी नौ पावन गर्भगृहों में दर्शन व प्रार्थना करें। एडमिन डैशबोर्ड से प्रत्येक देवी-देवता का चित्र बदला जा सकता है।'
          )}
        </p>

        <div className="mt-6 flex flex-wrap gap-2">
          {deities.map((deity) => (
            <a
              key={deity.id}
              href={`#deity-${deity.id}`}
              className="px-3 py-1.5 bg-[#F3EAD8] hover:bg-[#4A0E17] hover:text-[#FBF7EE] border border-[#C59B38]/35 text-xs font-medium text-[#2A0A10] transition-colors"
            >
              {isHi ? deity.hindiName : deity.name}
            </a>
          ))}
        </div>
      </div>

      <div className="space-y-12">
        {deities.map((deity, index) => {
          const hiDeity = DEITY_HI_MAP[deity.id];
          const primaryName = isHi ? deity.hindiName : deity.name;
          const secondaryName = isHi ? deity.name : deity.hindiName;
          const title = isHi && hiDeity ? hiDeity.title : deity.title;
          const desc = isHi && hiDeity ? hiDeity.description : deity.description;
          const specialDay = isHi && hiDeity ? hiDeity.specialDay : deity.specialDay;
          const aartiTiming = isHi && hiDeity ? hiDeity.aartiTiming : deity.aartiTiming;

          return (
            <section
              key={deity.id}
              id={`deity-${deity.id}`}
              className="bg-white border border-[#C59B38]/40 overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
            >
              <div className="lg:col-span-5 flex flex-col bg-[#2B070D]">
                <div className="flex-1 min-h-[340px] lg:min-h-[420px]">
                  <DeityArtwork
                    imageUrl={deity.imageUrl}
                    name={primaryName}
                    hindiName={secondaryName}
                    mantra={deity.mantra}
                    className="w-full h-full"
                  />
                </div>
                <AdminImageControl
                  slotId={`deity-${deity.id}`}
                  targetType="deity"
                  targetId={deity.id}
                  label={`${t(language, `Sanctum 0${index + 1}`, `गर्भगृह 0${index + 1}`)} · ${primaryName}`}
                  buttonLabel={t(
                    language,
                    `Photo Upload Option (Sanctum 0${index + 1})`,
                    `फ़ोटो अपलोड विकल्प (गर्भगृह 0${index + 1})`
                  )}
                  currentUrl={deity.imageUrl}
                  compact
                />
              </div>

              <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-between">
                <div>
                  <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-[#8C2D19] font-semibold">
                    <span>{t(language, `Sanctum 0${index + 1}`, `गर्भगृह 0${index + 1}`)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{specialDay}</span>
                  </div>

                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#2A0A10] mt-2">
                    {primaryName}
                  </h2>
                  <p className="font-hindi text-lg text-[#4A0E17] font-semibold mt-1">
                    {secondaryName}
                  </p>
                  <p className="text-sm font-medium text-[#8C2D19] mt-1">{title}</p>

                  <p className="mt-4 text-base text-[#4B2A23] leading-relaxed">{desc}</p>

                  <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 border-t border-[#C59B38]/25">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-[#6E493E] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#C59B38]" />
                        <span>{t(language, 'Sacred Mantra', 'पावन मंत्र')}</span>
                      </p>
                      <p className="font-hindi text-base font-semibold text-[#4A0E17] mt-1">
                        {deity.mantra}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wider text-[#6E493E] flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#C59B38]" />
                        <span>{t(language, 'Daily Aarti Timing', 'दैनिक आरती समय')}</span>
                      </p>
                      <p className="font-mono-nums text-sm font-semibold text-[#2A0A10] mt-1">
                        {aartiTiming}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

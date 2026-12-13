import { useEffect, useState } from 'react';
import { isValidSafeUrl } from '../utils/templeUtils';
import { isFirestoreMediaUrl, useResolvedMediaUrl } from '../utils/mediaAssets';

interface DeityArtworkProps {
  imageUrl: string;
  name: string;
  hindiName: string;
  mantra?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
}

const SVG_EMBLEMS: Record<
  string,
  { symbol: string; emblemLabel: string; accent: string; ringText: string }
> = {
  'svg:shani': {
    symbol: 'ॐ',
    emblemLabel: 'Navagraha & Dharma Chakra',
    accent: '#D4A843',
    ringText: 'ॐ शं शनैश्चराय नमः',
  },
  'svg:vishnu': {
    symbol: '☸',
    emblemLabel: 'Sudarshan Chakra & Shankha',
    accent: '#E69A28',
    ringText: 'ॐ नमो नारायणाय',
  },
  'svg:shyam': {
    symbol: '🦚',
    emblemLabel: 'Shri Khatu Shyam Crown',
    accent: '#E66C14',
    ringText: 'हारे का सहारा बाबा श्याम हमारा',
  },
  'svg:parshuram': {
    symbol: '🔱',
    emblemLabel: 'Vedic Parshu & Brahmatej',
    accent: '#D97724',
    ringText: 'जय श्री परशुराम',
  },
  'svg:ram-darbar': {
    symbol: '🏹',
    emblemLabel: 'Kodanda Bow & Ram Darbar',
    accent: '#C59B38',
    ringText: 'श्री राम जय राम जय जय राम',
  },
};

export function DeityArtwork({
  imageUrl,
  name,
  hindiName,
  mantra,
  className = 'w-full h-full',
  loading = 'lazy',
}: DeityArtworkProps) {
  const [imgError, setImgError] = useState(false);
  const { resolvedUrl, resolving } = useResolvedMediaUrl(imageUrl);

  useEffect(() => {
    setImgError(false);
  }, [imageUrl, resolvedUrl]);

  if (isFirestoreMediaUrl(imageUrl) && resolving && !resolvedUrl) {
    return <div className={`${className} bg-[#2B070D] animate-pulse`} />;
  }

  const effectiveSrc = resolvedUrl || '';
  const isSvgPreset =
    !imageUrl ||
    imageUrl.startsWith('svg:') ||
    imgError ||
    !isValidSafeUrl(imageUrl) ||
    !effectiveSrc;

  const preset = SVG_EMBLEMS[imageUrl] || {
    symbol: 'ॐ',
    emblemLabel: hindiName,
    accent: '#C59B38',
    ringText: mantra || hindiName,
  };

  if (!isSvgPreset) {
    return (
      <img
        src={effectiveSrc}
        alt={name}
        loading={loading}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${className} object-cover object-top`}
      />
    );
  }

  return (
    <div
      className={`${className} relative flex flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-[#3A0A12] via-[#2B070D] to-[#1A0408] p-6 text-center`}
    >
      {/* Carved Temple Arch Border */}
      <div className="pointer-events-none absolute inset-3 rounded-t-full border border-[#C59B38]/35" />
      <div className="pointer-events-none absolute inset-5 rounded-t-full border border-[#C59B38]/15" />

      {/* Sacred Mandala Geometry */}
      <svg
        viewBox="0 0 180 180"
        className="mb-4 h-32 w-32 text-[#C59B38]"
        aria-hidden="true"
      >
        <circle
          cx="90"
          cy="90"
          r="76"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <circle
          cx="90"
          cy="90"
          r="62"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />
        <polygon
          points="90,22 149,124 31,124"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <polygon
          points="90,158 149,56 31,56"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1.2"
        />
        <circle cx="90" cy="90" r="32" fill="#4A0E17" stroke="#C59B38" strokeWidth="1.5" />
        <text
          x="90"
          y="99"
          textAnchor="middle"
          fill="#FBF7EE"
          fontSize="26"
          className="font-hindi"
        >
          {preset.symbol}
        </text>
      </svg>

      <p className="font-hindi text-lg font-semibold text-[#F6DF9B]">{hindiName}</p>
      <p className="mt-1 text-xs tracking-wider text-[#E8D5A7]/80">{preset.emblemLabel}</p>
      {mantra && (
        <p className="mt-3 border-t border-[#C59B38]/25 pt-2 font-hindi text-xs text-[#E66C14]">
          {mantra}
        </p>
      )}
    </div>
  );
}

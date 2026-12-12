import { useEffect, useRef, useState } from 'react';

// 5x7 LED dot-matrix font bitmaps (rows = 7, cols = 5)
const DIGIT_PATTERNS: Record<string, number[][]> = {
  '0': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 1, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '1': [
    [0, 0, 1, 0, 0],
    [0, 1, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 1, 1, 0],
  ],
  '2': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 0, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 1],
  ],
  '3': [
    [1, 1, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [1, 1, 1, 1, 0],
  ],
  '4': [
    [0, 0, 0, 1, 0],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 1, 0],
    [1, 0, 0, 1, 0],
    [1, 1, 1, 1, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 0, 1, 0],
  ],
  '5': [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '6': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '7': [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0],
  ],
  '8': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '9': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
};

interface LedFootfallCounterProps {
  targetCount: number;
  compact?: boolean;
}

export function LedFootfallCounter({ targetCount, compact = false }: LedFootfallCounterProps) {
  const [displayValue, setDisplayValue] = useState(0);
  const currentRef = useRef(0);
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    const safeTarget = Math.max(0, Math.floor(targetCount));

    // On initial mount: hold 000000 briefly (~900ms), then smoothly count up to targetCount
    const delayMs = hasInitializedRef.current ? 0 : 900;
    let rafId = 0;

    const timeoutId = window.setTimeout(() => {
      hasInitializedRef.current = true;
      const startVal = currentRef.current;
      const diff = safeTarget - startVal;
      if (diff === 0) return;

      const duration = Math.min(1800, Math.max(500, Math.abs(diff) > 100 ? 1500 : 500));
      const startTime = performance.now();

      const step = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        // Ease-out cubic settling curve
        const eased = 1 - Math.pow(1 - t, 3);
        const nextVal = Math.round(startVal + diff * eased);
        currentRef.current = nextVal;
        setDisplayValue(nextVal);
        if (t < 1) {
          rafId = window.requestAnimationFrame(step);
        }
      };

      rafId = window.requestAnimationFrame(step);
    }, delayMs);

    return () => {
      window.clearTimeout(timeoutId);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [targetCount]);

  const formattedDigits = String(displayValue).padStart(6, '0').slice(-6).split('');

  return (
    <div
      className={`inline-flex flex-col items-center bg-[#0B0D0E] border-2 border-[#2A2F33] shadow-inner ${
        compact ? 'px-3 py-2.5' : 'px-4 py-3.5 sm:px-5 sm:py-4'
      }`}
      aria-label={`Total Visits ${String(targetCount).padStart(6, '0')}`}
    >
      <div className={`flex items-center ${compact ? 'gap-1.5' : 'gap-2 sm:gap-2.5'}`}>
        {formattedDigits.map((digit, dIdx) => {
          const matrix = DIGIT_PATTERNS[digit] || DIGIT_PATTERNS['0'];
          return (
            <div
              key={dIdx}
              className="grid grid-cols-5 gap-[2px] sm:gap-[3px]"
              aria-hidden="true"
            >
              {matrix.flat().map((on, pIdx) => (
                <span
                  key={pIdx}
                  className={`${
                    compact ? 'w-[3px] h-[3px]' : 'w-[4px] h-[4px] sm:w-[5px] sm:h-[5px]'
                  } rounded-full transition-colors duration-150 ${
                    on
                      ? 'bg-[#25FF4A] shadow-[0_0_5px_#25FF4A]'
                      : 'bg-[#19201B]'
                  }`}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

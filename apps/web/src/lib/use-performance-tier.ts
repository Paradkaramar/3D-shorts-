"use client";

import { useEffect, useState } from "react";

export interface PerformanceTier {
  reducedMotion: boolean;
  lowPerfDevice: boolean;
  allowHeavyGraphics: boolean;
}

export function usePerformanceTier(): PerformanceTier {
  const [tier, setTier] = useState<PerformanceTier>({
    reducedMotion: false,
    lowPerfDevice: false,
    allowHeavyGraphics: true,
  });

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const compute = () => {
      const reducedMotion = mq.matches;
      const cores = navigator.hardwareConcurrency || 8;
      const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8;
      const isNarrow = window.innerWidth < 640;
      const lowPerfDevice = cores <= 2 || mem <= 2;
      setTier({
        reducedMotion,
        lowPerfDevice,
        allowHeavyGraphics: !reducedMotion && !lowPerfDevice && !isNarrow,
      });
    };
    compute();
    mq.addEventListener("change", compute);
    window.addEventListener("resize", compute);
    return () => {
      mq.removeEventListener("change", compute);
      window.removeEventListener("resize", compute);
    };
  }, []);

  return tier;
}

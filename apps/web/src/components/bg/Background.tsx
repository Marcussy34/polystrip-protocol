'use client';

import { useSearchParams } from 'next/navigation';
import GradientASCII from '@/components/bg/GradientASCII';

/**
 * Mounted once in app/layout.tsx. Recording fallbacks:
 *   ?bg=static → public/bg-static.png (screenshot of the same background)
 *   ?bg=off    → plain #05070d
 */
export function Background() {
  const bg = useSearchParams().get('bg');
  if (bg === 'off') return null;
  return (
    <div className="pointer-events-none fixed inset-0 -z-10">
      {bg === 'static' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/bg-static.png" alt="" className="h-full w-full object-cover" />
      ) : (
        <GradientASCII
          colors={['#7c3aed', '#00f0ff', '#00ff9d', '#e6fbff']}
          shape="horizon"
          characters=" .:-=+*#%@"
          cellSize={16}
          density={0.7}
          glyphOpacity={0.25}
          gradientOpacity={0.35}
          glow={0.35}
          flicker={0.15}
          grain={0.06}
          speed={0.6}
          mouseInteraction={false}
          clickEffect="none"
          fontFamily='"JetBrains Mono", ui-monospace, monospace'
        />
      )}
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import { sanitizeBackgroundPreset } from '../../utils/themePalettes';

/**
 * FloatingAuraBackground
 *
 * Palette-driven, pure GPU-composited dynamic wallpaper engine (zero runtime CSS filter blur).
 * Renders 4 unmistakably distinct architectures & neighboring color-temperature harmonies per palette:
 *   1. Liquid Nebula Blooms (Deep Jewel Organic Drift)
 *   2. Silk Horizon Dunes (Warm Sunlit Layered Horizon Waves)
 *   3. Prism Light Curtains (Cool Crystalline Diagonal Beams)
 *   4. Celestial Orbit & Bokeh Dust (High-Contrast Hairline Orbits + Drifting Glints)
 */
export const FloatingAuraBackground: React.FC = () => {
  const { data } = useAppStore();
  const design = sanitizeBackgroundPreset(data.settings.backgroundPreset);

  const [paused, setPaused] = useState<boolean>(
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );

  useEffect(() => {
    const syncDocVisibility = () => {
      setPaused(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', syncDocVisibility);
    const unsubWin = desktopBridge.onWindowVisibilityChanged((visible) => {
      setPaused(!visible);
    });
    return () => {
      document.removeEventListener('visibilitychange', syncDocVisibility);
      unsubWin();
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 overflow-hidden z-0 select-none aura-container ${
        paused ? 'aura-paused' : ''
      }`}
    >
      {/* 1. Liquid Nebula Blooms — deep jewel multi-node figure-eight cloud drift */}
      {design === 'nebula_blooms' && (
        <div key="bg-nebula_blooms" className="absolute inset-0 animate-fade-in">
          <div className="aura-node wp-nebula-1 -top-[16%] left-[4%] w-[560px] h-[480px] sm:w-[780px] sm:h-[640px] lg:w-[980px] lg:h-[780px] animate-aura-cyan" />
          <div className="aura-node wp-nebula-2 -top-[10%] right-[2%] w-[580px] h-[520px] sm:w-[800px] sm:h-[660px] lg:w-[1020px] lg:h-[820px] animate-aura-azure" />
          <div className="aura-node wp-nebula-3 top-[22%] left-[15%] w-[520px] h-[460px] sm:w-[720px] sm:h-[600px] lg:w-[900px] lg:h-[720px] animate-aura-violet" />
          <div className="aura-node wp-nebula-4 top-[50%] left-[4%] w-[480px] h-[440px] sm:w-[680px] sm:h-[560px] lg:w-[860px] lg:h-[680px] animate-aura-magenta" />
          <div className="aura-node wp-nebula-5 top-[40%] right-[8%] w-[480px] h-[420px] sm:w-[660px] sm:h-[540px] lg:w-[840px] lg:h-[660px] animate-aura-emerald" />
          <div className="aura-node wp-nebula-core top-[16%] left-[26%] w-[520px] h-[460px] sm:w-[740px] sm:h-[620px] lg:w-[960px] lg:h-[760px] animate-aura-nexus" />
        </div>
      )}

      {/* 2. Silk Horizon Dunes — warm sunlit sculpted curved wave horizons */}
      {design === 'silk_dunes' && (
        <div key="bg-silk_dunes" className="absolute inset-0 animate-fade-in">
          <div className="wp-dune-sky absolute -top-[18%] left-[12%] w-[78vw] h-[46vh] animate-dune-sway-1" />
          <div className="wp-dune-layer wp-dune-1 absolute -bottom-[34vh] -left-[22vw] w-[144vw] h-[82vh] animate-dune-sway-1" />
          <div className="wp-dune-layer wp-dune-2 absolute -bottom-[38vh] -left-[14vw] w-[138vw] h-[72vh] animate-dune-sway-2" />
          <div className="wp-dune-layer wp-dune-3 absolute -bottom-[42vh] -left-[10vw] w-[132vw] h-[60vh] animate-dune-sway-3" />
          <div className="wp-dune-layer wp-dune-4 absolute -bottom-[46vh] -left-[6vw] w-[124vw] h-[48vh] animate-dune-sway-2" />
        </div>
      )}

      {/* 3. Prism Light Curtains — cool crystalline diagonal volumetric beams */}
      {design === 'prism_curtains' && (
        <div key="bg-prism_curtains" className="absolute inset-0 animate-fade-in">
          <div className="wp-prism-ribbon wp-prism-1 -top-[25%] -left-[8%] w-[36vw] h-[150vh] animate-prism-glide-1" />
          <div className="wp-prism-ribbon wp-prism-2 -top-[28%] left-[22%] w-[32vw] h-[155vh] animate-prism-glide-2" />
          <div className="wp-prism-ribbon wp-prism-3 -top-[22%] right-[16%] w-[38vw] h-[148vh] animate-prism-glide-3" />
          <div className="wp-prism-ribbon wp-prism-4 -top-[30%] right-[-10%] w-[30vw] h-[155vh] animate-prism-glide-1" />
          <div className="aura-node wp-prism-core top-[12%] left-[28%] w-[640px] h-[420px] animate-aura-nexus" />
        </div>
      )}

      {/* 4. Celestial Orbit & Bokeh Dust — minimalist crisp hairline rings & floating glints */}
      {design === 'celestial_orbit' && (
        <div key="bg-celestial_orbit" className="absolute inset-0 animate-fade-in">
          <div className="wp-orbit-ring wp-orbit-1 left-1/2 top-1/2 w-[112vmin] h-[112vmin] animate-orbit-rotate-cw" />
          <div className="wp-orbit-ring wp-orbit-2 left-1/2 top-1/2 w-[78vmin] h-[78vmin] animate-orbit-rotate-ccw" />
          <div className="wp-orbit-ring wp-orbit-3 left-1/2 top-1/2 w-[46vmin] h-[46vmin] animate-orbit-pulse" />
          <div className="wp-bokeh-dot wp-bokeh-lg left-[14%] top-[24%] animate-bokeh-float-1" />
          <div className="wp-bokeh-dot wp-bokeh-md left-[82%] top-[20%] animate-bokeh-float-2" />
          <div className="wp-bokeh-dot wp-bokeh-sm left-[28%] top-[74%] animate-bokeh-float-3" />
          <div className="wp-bokeh-dot wp-bokeh-md left-[72%] top-[76%] animate-bokeh-float-1" />
          <div className="wp-bokeh-dot wp-bokeh-sm left-[48%] top-[14%] animate-bokeh-float-2" />
          <div className="wp-bokeh-dot wp-bokeh-lg left-[88%] top-[56%] animate-bokeh-float-3" />
          <div className="wp-bokeh-dot wp-bokeh-sm left-[10%] top-[62%] animate-bokeh-float-2" />
        </div>
      )}

      {/* Specular Top Rim Gradient for Liquid Glass Headers */}
      <div className="absolute top-0 left-0 right-0 h-44 aura-node-rim pointer-events-none" />
    </div>
  );
};

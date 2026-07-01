import { useEffect, useRef, useState } from 'react';
import { STRINGS } from '../../constants/strings';
import { Eye } from '@phosphor-icons/react';

/**
 * Picture-in-picture overlay showing what the AI "sees".
 * The canvas is written to directly by WorldEngine every frame.
 * The placeholder Eye icon fades away once the first frame arrives.
 */
export const ModelInputPiP: React.FC = () => {
  const [hasContent, setHasContent] = useState(false);
  const checkRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    // Poll until we detect a live frame written by WorldEngine
    checkRef.current = setInterval(() => {
      const canvas = document.getElementById('model-input-pip-canvas') as any;
      if (canvas && canvas._synthia_has_frame) {
        setHasContent(true);
        if (checkRef.current) clearInterval(checkRef.current);
      }
    }, 200);

    return () => {
      if (checkRef.current) clearInterval(checkRef.current);
    };
  }, []);

  return (
    <div className="absolute bottom-4 right-4 z-10">
      <div className="text-[9px] font-mono text-text-tertiary mb-1 uppercase tracking-tighter">
        {STRINGS.AGENT.SENDING_TO_AI}
      </div>
      <div className="w-[200px] h-[113px] bg-bg-elevated border border-border rounded-[8px] relative overflow-hidden">
        {/* Live canvas — WorldEngine draws the AI perception camera here every frame */}
        <canvas
          id="model-input-pip-canvas"
          width={480}
          height={270}
          className="w-full h-full object-cover"
          style={{ display: 'block' }}
        />
        {/* Placeholder shown only before the first frame arrives */}
        {!hasContent && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-bg-elevated">
            <Eye size={24} className="text-text-tertiary/20" weight="light" />
          </div>
        )}
        {/* Subtle vignette overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/40 to-transparent pointer-events-none" />
        {/* Crosshair reticle */}
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="relative w-5 h-5">
            {/* Horizontal line */}
            <div className="absolute top-1/2 left-0 w-full h-px bg-white/40 -translate-y-1/2" />
            {/* Vertical line */}
            <div className="absolute left-1/2 top-0 h-full w-px bg-white/40 -translate-x-1/2" />
            {/* Center dot */}
            <div className="absolute top-1/2 left-1/2 w-1 h-1 rounded-full bg-white/60 -translate-x-1/2 -translate-y-1/2" />
          </div>
        </div>
        {/* Live indicator badge */}
        {hasContent && (
          <div className="absolute top-1 right-1 flex items-center gap-1 pointer-events-none">
            <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
            <span className="text-[8px] font-mono text-green-400 uppercase">live</span>
          </div>
        )}
      </div>
    </div>
  );
};

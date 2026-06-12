import React, { useRef } from 'react';
import { ModelInputPiP } from './ModelInputPiP';
import { useWorld } from '../../world/hooks/useWorld';
import { Spinner } from '@phosphor-icons/react';
import { STRINGS } from '../../constants/strings';

/**
 * The Three.js 3D world viewport.
 */
export const WorldViewport: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const { isReady } = useWorld(containerRef);

  return (
    <div ref={containerRef} className="w-full h-full bg-bg-primary relative flex items-center justify-center overflow-hidden">
      {!isReady && (
        <div className="flex flex-col items-center gap-4 z-10">
          <Spinner className="w-8 h-8 text-accent-blue animate-spin" />
          <span className="text-xs font-mono text-text-secondary tracking-widest">
            {STRINGS.WORLD.LOADING}
          </span>
        </div>
      )}

      <ModelInputPiP />
    </div>
  );
};

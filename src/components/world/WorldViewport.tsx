import { ModelInputPiP } from './ModelInputPiP';

/**
 * Placeholder for the Three.js 3D world viewport.
 */
export const WorldViewport: React.FC = () => {
  return (
    <div className="w-full h-full bg-bg-primary relative flex items-center justify-center">
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-5">
         <span className="text-4xl font-mono tracking-widest">WORLD_VIEWPORT_BUFFER</span>
      </div>

      {/* Grid helper placeholder */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-[0.02]"
           style={{ backgroundImage: 'radial-gradient(var(--text-secondary) 1px, transparent 0)', backgroundSize: '40px 40px' }}
      />

      <ModelInputPiP />
    </div>
  );
};

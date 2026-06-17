import { STRINGS } from '../../constants/strings';
import { Eye } from '@phosphor-icons/react';

/**
 * Picture-in-picture overlay showing what the AI "sees".
 */
export const ModelInputPiP: React.FC = () => {
  return (
    <div className="absolute bottom-4 right-4 z-10">
      <div className="text-[9px] font-mono text-text-tertiary mb-1 uppercase tracking-tighter">
        {STRINGS.AGENT.SENDING_TO_AI}
      </div>
      <div className="w-[200px] h-[113px] bg-bg-elevated border border-border rounded-[8px] flex items-center justify-center relative overflow-hidden">
        <canvas id="model-input-pip-canvas" className="w-full h-full object-cover" />
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <Eye size={24} className="text-text-tertiary/20" weight="light" />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-black/40 to-transparent pointer-events-none" />
      </div>
    </div>
  );
};

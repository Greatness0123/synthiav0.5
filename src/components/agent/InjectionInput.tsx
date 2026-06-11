/**
 * Input for injecting thoughts into the agent's stream.
 */

import { useState } from 'react';
import { useAgentStore } from '../../store/agentStore';
import { STRINGS } from '../../constants/strings';
import { Syringe, ArrowRight } from '@phosphor-icons/react';
import { synthiaToast } from '../ui/Toast';

export const InjectionInput: React.FC = () => {
  const [value, setValue] = useState('');
  const { addThought, heartbeat } = useAgentStore();

  const handleInject = () => {
    if (!value.trim()) return;

    addThought({
      id: Math.random().toString(36).substr(2, 9),
      heartbeat,
      text: value,
      isStreaming: false,
      isInjected: true,
      timestamp: Date.now(),
    });

    synthiaToast.info(STRINGS.TOASTS.THOUGHT_INJECTED);
    setValue('');
  };

  return (
    <div className="p-4 border-t border-border bg-bg-panel shrink-0">
      <div className="relative flex items-center">
        <div className="absolute left-3 text-accent-purple">
          <Syringe size={16} weight="regular" />
        </div>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleInject()}
          placeholder={STRINGS.AGENT.INJECTION_PLACEHOLDER}
          className="w-full h-10 pl-10 pr-10 bg-bg-elevated border border-border rounded-btn text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:ring-1 focus:ring-accent-blue transition-all"
        />
        <button
          onClick={handleInject}
          disabled={!value.trim()}
          className="absolute right-2 p-1.5 text-text-tertiary hover:text-accent-blue disabled:opacity-0 transition-all"
        >
          <ArrowRight size={18} weight="bold" />
        </button>
      </div>
    </div>
  );
};

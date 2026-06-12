/**
 * Collapsible panel for viewing agent memories.
 */

import { useState } from 'react';
import { useAgentStore } from '../../store/agentStore';
import { CaretDown, CaretUp, Database } from '@phosphor-icons/react';
import { Badge } from '../ui/Badge';
import { STRINGS } from '../../constants/strings';

export const MemoryViewer: React.FC = () => {
  const { memories } = useAgentStore();
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <div className="border-t border-border shrink-0">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full h-10 px-4 flex items-center justify-between hover:bg-bg-hover transition-colors"
      >
        <div className="flex items-center gap-2">
          <Database size={16} className="text-accent-teal" />
          <span className="text-xs font-medium uppercase tracking-wider text-text-secondary">{STRINGS.AGENT.MEMORIES_LABEL}</span>
          <Badge variant="default" className="bg-bg-elevated ml-1">{memories.length}</Badge>
        </div>
        {isExpanded ? <CaretDown size={16} /> : <CaretUp size={16} />}
      </button>

      {isExpanded && (
        <div className="h-[300px] overflow-y-auto p-4 bg-bg-elevated/30 space-y-3">
          {memories.map((memory) => (
            <div key={memory.id} className="p-2 border border-border-subtle bg-bg-panel rounded-btn space-y-2">
              <div className="flex items-center justify-between">
                <Badge variant="tertiary">HB {memory.heartbeat}</Badge>
                <Badge variant="outline" className="text-accent-teal border-accent-teal/20">{memory.daycycle}</Badge>
              </div>
              <p className="text-[11px] text-text-secondary leading-normal">
                {memory.summary}
              </p>
            </div>
          ))}
          {memories.length === 0 && (
            <div className="h-full flex items-center justify-center text-center opacity-20">
              <p className="text-[10px] uppercase tracking-widest text-text-tertiary">{STRINGS.AGENT.NO_MEMORIES}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Scrolling stream of agent thoughts.
 */

import { useEffect, useRef, useState } from 'react';
import { useAgentStore } from '../../store/agentStore';
import { motion, AnimatePresence } from 'framer-motion';
import { Badge } from '../ui/Badge';
import { Syringe } from '@phosphor-icons/react';
import { STRINGS } from '../../constants/strings';

export const ThoughtBank: React.FC = () => {
  const { thoughts, currentThought } = useAgentStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [displayedThought, setDisplayedThought] = useState('');

  useEffect(() => {
    if (currentThought.length === 0) {
      setDisplayedThought('');
      return;
    }

    if (currentThought.length > displayedThought.length) {
      const interval = setInterval(() => {
        setDisplayedThought(prev => {
          if (prev.length < currentThought.length) {
            return currentThought.slice(0, prev.length + 1);
          }
          clearInterval(interval);
          return prev;
        });
      }, 15);
      return () => clearInterval(interval);
    }
  }, [currentThought, displayedThought.length]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [thoughts]);

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto p-4 space-y-4 scroll-smooth"
    >
      <AnimatePresence initial={false}>
        {displayedThought && (
          <div className="group mb-4">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] font-mono text-text-tertiary">
                [LIVE]
              </span>
            </div>
            <p className="text-[13px] font-serif leading-relaxed text-text-primary">
              {displayedThought}
              <motion.span
                animate={{ opacity: [0, 1, 0] }}
                transition={{ duration: 0.8, repeat: Infinity }}
                className="inline-block w-1 h-3 ml-0.5 bg-accent-blue"
              />
            </p>
          </div>
        )}

        {thoughts.slice().reverse().map((thought) => (
          <motion.div
            key={thought.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.15 }}
            className="group"
          >
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] font-mono text-text-tertiary">
                [{new Date(thought.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}]
              </span>
              {thought.isInjected && (
                <Syringe size={12} className="text-accent-purple" weight="bold" />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] font-serif leading-relaxed text-text-primary">
                {thought.text}
              </p>

              {thought.outcome && (
                <Badge variant="outline" className="w-fit border-border-subtle bg-bg-elevated/50">
                  {thought.outcome}
                </Badge>
              )}
            </div>
          </motion.div>
        ))}
      </AnimatePresence>

      {thoughts.length === 0 && !displayedThought && (
        <div className="h-full flex flex-col items-center justify-center text-center opacity-20">
          <p className="text-xs font-serif italic text-text-tertiary">{STRINGS.AGENT.VOID_SILENT}</p>
        </div>
      )}
    </div>
  );
};

import { useRef, useEffect } from 'react';
import { useLogStore, type LogLevel } from '../../store/logStore';
import { CheckCircle, Warning, XCircle, Info, Trash } from '@phosphor-icons/react';

const LEVEL_CONFIG: Record<LogLevel, { Icon: React.FC<any>; color: string; bg: string }> = {
  success: { Icon: CheckCircle, color: 'text-accent-green', bg: 'bg-accent-green/10' },
  error:   { Icon: XCircle,   color: 'text-accent-red',   bg: 'bg-accent-red/10' },
  warning: { Icon: Warning,   color: 'text-accent-amber', bg: 'bg-accent-amber/10' },
  info:    { Icon: Info,      color: 'text-accent-blue',  bg: 'bg-accent-blue/10' },
};

const formatTime = (ts: number) => {
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

export const LogViewer: React.FC = () => {
  const entries = useLogStore((s) => s.entries);
  const clear = useLogStore((s) => s.clear);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2 border-b border-border">
        <span className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">
          {entries.length} entries
        </span>
        <button
          onClick={clear}
          className="text-text-tertiary hover:text-accent-red transition-colors p-1 rounded"
          title="Clear logs"
        >
          <Trash size={14} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1">
        {entries.length === 0 && (
          <div className="h-full flex items-center justify-center text-center opacity-20">
            <p className="text-[10px] uppercase tracking-widest text-text-tertiary">No log entries yet</p>
          </div>
        )}
        {[...entries].reverse().map((entry) => {
          const { Icon, color, bg } = LEVEL_CONFIG[entry.level];
          return (
            <div
              key={entry.id}
              className={`flex items-start gap-2 px-2 py-1.5 rounded text-[11px] leading-snug ${bg}`}
            >
              <Icon size={13} className={`${color} shrink-0 mt-0.5`} weight="regular" />
              <span className="text-text-tertiary font-mono text-[10px] shrink-0 mt-px">
                {formatTime(entry.timestamp)}
              </span>
              <span className="text-text-secondary break-all">{entry.message}</span>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
    </div>
  );
};

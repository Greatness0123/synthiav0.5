import { useState } from 'react';
import { useConnectionStore } from '../../store/connectionStore';
import { Button } from '../ui/Button';
import { STRINGS } from '../../constants/strings';
import { CaretDown, CaretUp, Circle } from '@phosphor-icons/react';

/**
 * Controls for endpoint connection and database configuration.
 */
export const ConnectionPanel: React.FC = () => {
  const {
    endpoint, setEndpoint,
    supabaseUrl, supabaseKey, setSupabaseConfig,
    status, rtt
  } = useConnectionStore();

  const [dbExpanded, setDbExpanded] = useState(false);

  const statusColors = {
    connected: 'text-accent-green',
    connecting: 'text-accent-amber',
    disconnected: 'text-text-tertiary',
    error: 'text-accent-red',
  };

  return (
    <div className="p-4 border-t border-border">
      <h3 className="text-[10px] font-bold text-text-tertiary uppercase tracking-widest mb-4">
        {STRINGS.GOD_MODE.CONNECTION}
      </h3>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-[10px] uppercase tracking-wider text-text-tertiary">{STRINGS.GOD_MODE.ENDPOINT_URL}</label>
          <input
            type="text"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
          />
        </div>

        <Button variant="primary" size="sm" className="w-full text-[10px] uppercase tracking-widest">
          {STRINGS.GOD_MODE.CONNECT}
        </Button>

        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Circle size={8} weight="fill" className={statusColors[status]} />
            <span className="text-[10px] font-mono text-text-secondary uppercase">{status}</span>
          </div>
          <span className="text-[10px] font-mono text-text-tertiary">{rtt}ms</span>
        </div>

        {/* Database Section */}
        <div className="border border-border rounded-btn overflow-hidden">
          <button
            onClick={() => setDbExpanded(!dbExpanded)}
            className="w-full px-3 py-2 flex items-center justify-between bg-bg-elevated/20 hover:bg-bg-elevated/40 transition-colors"
          >
            <span className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">{STRINGS.GOD_MODE.DATABASE}</span>
            {dbExpanded ? <CaretDown size={12} /> : <CaretUp size={12} />}
          </button>

          {dbExpanded && (
            <div className="p-3 space-y-3 bg-bg-elevated/10">
              <div className="space-y-1">
                <label className="text-[9px] uppercase text-text-tertiary">Supabase URL</label>
                <input
                  type="text"
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseConfig(e.target.value, supabaseKey)}
                  className="w-full h-7 px-2 bg-bg-elevated border border-border rounded-btn text-[11px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[9px] uppercase text-text-tertiary">Anon Key</label>
                <input
                  type="password"
                  value={supabaseKey}
                  onChange={(e) => setSupabaseConfig(supabaseUrl, e.target.value)}
                  className="w-full h-7 px-2 bg-bg-elevated border border-border rounded-btn text-[11px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

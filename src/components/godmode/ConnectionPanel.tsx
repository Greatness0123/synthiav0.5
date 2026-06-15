import { useState } from 'react';
import { useConnectionStore } from '../../store/connectionStore';
import { useCoordinator } from '../../world/hooks/useCoordinator';
import { Button } from '../ui/Button';
import { STRINGS } from '../../constants/strings';
import { CaretDown, CaretUp, Circle } from '@phosphor-icons/react';

/**
 * Controls for endpoint connection and database configuration.
 */
export const ConnectionPanel: React.FC = () => {
  const {
    endpoint, setEndpoint,
    inferenceEndpoint,
    supabaseUrl, supabaseKey, setSupabaseConfig,
    cycleMs, setCycleMs,
    status, rtt
  } = useConnectionStore();
  const { sendMessage } = useCoordinator();

  const [dbExpanded, setDbExpanded] = useState(false);

  const handleConnect = () => {
    // Connection is handled by the useCoordinator hook observing the endpoint in the store.
    // We can explicitly send Supabase config once connected.
    if (status === 'connected') {
      sendMessage('set_supabase', { url: supabaseUrl, key: supabaseKey });
    }
  };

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

        <div className="space-y-1.5">
          <label className="text-[10px] uppercase tracking-wider text-text-tertiary">Inference Endpoint</label>
          <input
            type="text"
            value={inferenceEndpoint}
            onChange={(e) => useConnectionStore.getState().setMetrics({ inferenceEndpoint: e.target.value } as any)}
            className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
          />
        </div>

        <Button variant="primary" size="sm" className="w-full text-[10px] uppercase tracking-widest" onClick={handleConnect}>
          {STRINGS.GOD_MODE.CONNECT}
        </Button>

        {/* Cycle MS Slider */}
        <div className="space-y-1.5">
          <div className="flex justify-between items-center">
            <label className="text-[10px] uppercase tracking-wider text-text-tertiary">Cycle Speed</label>
            <span className="text-[10px] font-mono text-text-secondary">{cycleMs}ms</span>
          </div>
          <input
            type="range"
            min="500"
            max="5000"
            step="100"
            value={cycleMs}
            onChange={(e) => setCycleMs(parseInt(e.target.value))}
            className="w-full h-1 bg-bg-elevated rounded-lg appearance-none cursor-pointer accent-accent-blue"
          />
        </div>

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

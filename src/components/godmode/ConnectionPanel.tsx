import { useState, useEffect } from 'react';
import { useConnectionStore } from '../../store/connectionStore';
import { useCoordinator } from '../../world/hooks/useCoordinator';
import { Button } from '../ui/Button';
import { STRINGS } from '../../constants/strings';
import { CaretDown, CaretUp, Circle, ArrowsClockwise, CheckCircle, WifiHigh } from '@phosphor-icons/react';
import { synthiaToast } from '../ui/Toast';

/**
 * Controls for endpoint connection and database configuration.
 */
export const ConnectionPanel: React.FC = () => {
  const {
    endpoint, setEndpoint,
    inferenceEndpoint, setInferenceEndpoint,
    supabaseUrl, supabaseKey, setSupabaseConfig,
    cycleMs, setCycleMs,
    status, rtt
  } = useConnectionStore();
  const { sendMessage } = useCoordinator();

  const [dbExpanded, setDbExpanded] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);

  // Reset sentOk badge if user edits the fields
  useEffect(() => {
    setSentOk(false);
  }, [inferenceEndpoint, supabaseUrl, supabaseKey]);

  const handleConnect = async () => {
    if (status !== 'connected') {
      synthiaToast.error('Not connected to coordinator. Check the Endpoint URL above.');
      return;
    }
    if (!inferenceEndpoint) {
      synthiaToast.error('Please paste your Kaggle/Cloudflare URL into Inference Endpoint.');
      return;
    }

    setIsSending(true);
    setSentOk(false);

    // Small artificial delay so the spinner is visible
    await new Promise(resolve => setTimeout(resolve, 600));

    sendMessage('set_endpoint', { url: inferenceEndpoint });
    sendMessage('set_supabase', { url: supabaseUrl, key: supabaseKey });

    setIsSending(false);
    setSentOk(true);
    synthiaToast.success('Sent! AI is now connecting to Kaggle...');

    // Auto-clear the success badge after 5 s
    setTimeout(() => setSentOk(false), 5000);
  };

  const statusColors: Record<string, string> = {
    connected: 'text-accent-green',
    connecting: 'text-accent-amber',
    disconnected: 'text-text-tertiary',
    error: 'text-accent-red',
  };

  const statusBg: Record<string, string> = {
    connected: 'bg-accent-green/10 border-accent-green/30',
    connecting: 'bg-accent-amber/10 border-accent-amber/30',
    disconnected: 'bg-bg-elevated border-border',
    error: 'bg-accent-red/10 border-accent-red/30',
  };

  return (
    <div className="p-4 border-t border-border">
      <h3 className="text-[10px] font-bold text-text-tertiary uppercase tracking-widest mb-4">
        {STRINGS.GOD_MODE.CONNECTION}
      </h3>

      <div className="space-y-4">

        {/* Coordinator WebSocket URL */}
        <div className="space-y-1.5">
          <label className="text-[10px] uppercase tracking-wider text-text-tertiary">
            {STRINGS.GOD_MODE.ENDPOINT_URL}
            <span className="ml-1 text-text-tertiary/50">(ws://)</span>
          </label>
          <input
            type="text"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="ws://localhost:3001/ws"
            className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
          />
        </div>

        {/* Inference / Kaggle URL */}
        <div className="space-y-1.5">
          <label className="text-[10px] uppercase tracking-wider text-text-tertiary">
            Kaggle Inference Endpoint
          </label>
          <input
            type="text"
            value={inferenceEndpoint}
            onChange={(e) => setInferenceEndpoint(e.target.value)}
            placeholder="https://xxxx.trycloudflare.com/infer"
            className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
          />
        </div>

        {/* Connect / Apply button */}
        <button
          onClick={handleConnect}
          disabled={isSending}
          className={`w-full h-9 rounded-btn text-[10px] font-bold uppercase tracking-widest flex items-center justify-center gap-2 transition-all
            ${sentOk
              ? 'bg-accent-green/20 border border-accent-green/50 text-accent-green'
              : 'bg-text-primary text-bg-primary border-transparent hover:opacity-90'
            }
            disabled:opacity-60 disabled:cursor-not-allowed`}
        >
          {isSending ? (
            <>
              <ArrowsClockwise size={12} className="animate-spin" />
              Sending…
            </>
          ) : sentOk ? (
            <>
              <CheckCircle size={12} weight="fill" />
              Sent — AI Thinking
            </>
          ) : (
            <>
              <WifiHigh size={12} />
              {STRINGS.GOD_MODE.CONNECT}
            </>
          )}
        </button>

        {/* Status badge */}
        <div className={`flex items-center justify-between px-2 py-1.5 rounded-btn border ${statusBg[status]}`}>
          <div className="flex items-center gap-2">
            <Circle size={7} weight="fill" className={`${statusColors[status]} ${status === 'connecting' ? 'animate-pulse' : ''}`} />
            <span className="text-[10px] font-mono text-text-secondary uppercase">{status}</span>
          </div>
          <span className="text-[10px] font-mono text-text-tertiary">{rtt > 0 ? `${rtt}ms` : '—'}</span>
        </div>

        {/* Cycle speed */}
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

        {/* Database Section */}
        <div className="border border-border rounded-btn overflow-hidden">
          <button
            onClick={() => setDbExpanded(!dbExpanded)}
            className="w-full px-3 py-2 flex items-center justify-between bg-bg-elevated/20 hover:bg-bg-elevated/40 transition-colors"
          >
            <span className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">
              {STRINGS.GOD_MODE.DATABASE}
              {supabaseUrl && <span className="ml-2 text-accent-green/70">●</span>}
            </span>
            {dbExpanded ? <CaretDown size={12} /> : <CaretUp size={12} />}
          </button>

          {dbExpanded && (
            <div className="p-3 space-y-3 bg-bg-elevated/10">
              <p className="text-[9px] text-text-tertiary leading-relaxed">
                Optional — fill in for persistent AI memory. Leave blank to run with in-memory store.
              </p>
              <div className="space-y-1">
                <label className="text-[9px] uppercase text-text-tertiary">Supabase URL</label>
                <input
                  type="text"
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseConfig(e.target.value, supabaseKey)}
                  placeholder="https://xxxx.supabase.co"
                  className="w-full h-7 px-2 bg-bg-elevated border border-border rounded-btn text-[11px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent-blue"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[9px] uppercase text-text-tertiary">Anon Key</label>
                <input
                  type="password"
                  value={supabaseKey}
                  onChange={(e) => setSupabaseConfig(supabaseUrl, e.target.value)}
                  placeholder="eyJhbGci…"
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

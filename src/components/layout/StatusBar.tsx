import { useConnectionStore } from '../../store/connectionStore';
import { useAgentStore } from '../../store/agentStore';
import { STRINGS } from '../../constants/strings';
import { cn } from '../ui/Panel';

const Metric = ({ label, value, colorClass = "text-text-secondary" }: { label: string, value: string | number, colorClass?: string }) => (
  <div className="flex items-center gap-2 px-3 h-full border-r border-border last:border-r-0">
    <span className="text-[10px] text-text-tertiary uppercase">{label}</span>
    <span className={cn("text-[11px] font-mono", colorClass)}>{value}</span>
  </div>
);

/**
 * Bottom status bar showing system metrics.
 */
export const StatusBar: React.FC = () => {
  const { status, rtt, inferenceTime, frameSize, fps, cycleMs } = useConnectionStore();
  const { heartbeat, lightState } = useAgentStore();

  const getStatusColor = () => {
    switch (status) {
      case 'connected': return 'bg-accent-green';
      case 'connecting': return 'bg-accent-amber';
      case 'error': return 'bg-accent-red';
      default: return 'bg-text-tertiary';
    }
  };

  const getMetricColor = (val: number) => {
    if (val > 4000) return 'text-accent-red';
    if (val > 2000) return 'text-accent-amber';
    return 'text-text-secondary';
  };

  return (
    <div className="h-10 w-full bg-bg-panel border-t border-border flex items-center px-4 overflow-hidden shrink-0">
      <div className="flex items-center gap-2 pr-4 border-r border-border h-full">
        <div className={cn("w-1.5 h-1.5 rounded-full", getStatusColor())} />
        <span className="text-[10px] font-mono text-text-secondary uppercase">{status}</span>
      </div>

      <Metric
        label={STRINGS.STATUS.RTT}
        value={rtt != null && rtt > 0 ? `${rtt}ms` : '—'}
        colorClass={getMetricColor(rtt || 0)}
      />
      <Metric
        label={STRINGS.STATUS.INFERENCE}
        value={inferenceTime != null && inferenceTime > 0 ? `${(inferenceTime / 1000).toFixed(2)}s` : '—'}
        colorClass={getMetricColor(inferenceTime || 0)}
      />
      <Metric
        label={STRINGS.STATUS.FRAME}
        value={frameSize != null && frameSize > 0 ? `${(frameSize / 1024).toFixed(1)}KB` : '—'}
      />
      <Metric
        label={STRINGS.STATUS.CYCLE}
        value={cycleMs != null ? `${(cycleMs / 1000).toFixed(1)}s` : '—'}
      />
      <Metric label={STRINGS.STATUS.FPS} value={fps != null && fps > 0 ? Math.round(fps) : '—'} />
      <Metric label={STRINGS.STATUS.HEARTBEAT} value={heartbeat} />
      <Metric label={STRINGS.STATUS.LIGHT} value={lightState.toUpperCase()} />
    </div>
  );
};

/**
 * Modal for exporting simulation datasets.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useUIStore } from '../../store/uiStore';
import { useCoordinator } from '../../world/hooks/useCoordinator';
import { useConnectionStore } from '../../store/connectionStore';
import { useAgentStore } from '../../store/agentStore';
import { Panel } from '../ui/Panel';
import { Button } from '../ui/Button';
import * as Icons from '@phosphor-icons/react';
import { motion, AnimatePresence } from 'framer-motion';
import { STRINGS } from '../../constants/strings';
import type { ExportFormat, ExportConfig } from '../../types/export';
import { synthiaToast } from '../ui/Toast';

export const ExportModal: React.FC = () => {
  const { exportModalOpen, setExportModalOpen, exportProgress, setExportProgress } = useUIStore();
  const { sendMessage } = useCoordinator();
  const { status, supabaseUrl, supabaseKey } = useConnectionStore();
  const { memories, heartbeat } = useAgentStore();

  interface SessionRow {
    id: string;
    started_at: string;
    total_heartbeats: number;
    body_type: string | null;
  }

  const [availableSessions, setAvailableSessions] = useState<SessionRow[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  const [format, setFormat] = useState<ExportFormat>('LeRobot');
  const [includeTiers, setIncludeTiers] = useState<number[]>([1, 2, 3]);
  const [includeFrames, setIncludeFrames] = useState(true);
  const [excludeInjected, setExcludeInjected] = useState(false);
  const [successfulOnly, setSuccessfulOnly] = useState(false);
  const [minReward, setMinReward] = useState(0);
  const [scope, setScope] = useState<ExportConfig['scope']>('all');

  // Scope sub-inputs
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [hbFrom, setHbFrom] = useState(0);
  const [hbTo, setHbTo] = useState(heartbeat);
  const [selectedSessions, setSelectedSessions] = useState<string[]>([]);

  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!exportModalOpen || scope !== 'session' || !supabaseUrl || !supabaseKey) {
      setAvailableSessions([]);
      return;
    }

    const fetchSessions = async () => {
      setSessionsLoading(true);
      try {
        const res = await fetch(
          `${supabaseUrl}/rest/v1/sessions?select=id,started_at,total_heartbeats,body_type&order=started_at.desc`,
          {
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
            },
          }
        );
        if (!res.ok) throw new Error('Failed to fetch sessions');
        const data = (await res.json()) as SessionRow[];
        setAvailableSessions(data);
      } catch {
        synthiaToast.error('Could not load sessions from Supabase');
        setAvailableSessions([]);
      } finally {
        setSessionsLoading(false);
      }
    };

    fetchSessions();
  }, [exportModalOpen, scope, supabaseUrl, supabaseKey]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setExportModalOpen]);

  const filteredCount = useMemo(() => {
    let filtered = memories.filter(memory => includeTiers.includes(memory.tier));
    if (excludeInjected) filtered = filtered.filter(memory => !memory.isInjected);
    if (successfulOnly) filtered = filtered.filter(memory => memory.rewardSignal > 0.5);
    if (minReward > 0) filtered = filtered.filter(memory => memory.rewardSignal >= minReward);

    if (scope === 'heartbeat_range') {
      filtered = filtered.filter(memory => memory.heartbeat >= hbFrom && memory.heartbeat <= hbTo);
    } else if (scope === 'session' && selectedSessions.length > 0) {
      filtered = filtered.filter((memory) => selectedSessions.includes(memory.sessionId ?? ''));
    }

    return filtered.length;
  }, [memories, includeTiers, excludeInjected, successfulOnly, minReward, scope, hbFrom, hbTo, selectedSessions]);

  const estimatedSize = useMemo(() => {
    const bytesPerRow = includeFrames ? 52 * 1024 : 2 * 1024;
    const totalBytes = filteredCount * bytesPerRow;
    if (totalBytes > 1024 * 1024) return `~${(totalBytes / (1024 * 1024)).toFixed(1)}MB`;
    return `~${(totalBytes / 1024).toFixed(1)}KB`;
  }, [filteredCount, includeFrames]);

  const handleExport = () => {
    if (status !== 'connected') {
      synthiaToast.error('Must be connected to coordinator to export');
      return;
    }
    setIsExporting(true);
    setExportProgress(0);
    synthiaToast.info(STRINGS.TOASTS.EXPORT_STARTED);

    const config: ExportConfig = {
      format: format.toLowerCase() as any,
      agentIds: ['agent_a'],
      scope,
      includeTiers: includeTiers as any,
      includeFrames,
      excludeInjected,
      successfulOnly,
      minReward,
      dateFrom: scope === 'date_range' ? dateFrom : undefined,
      dateTo: scope === 'date_range' ? dateTo : undefined,
      heartbeatFrom: scope === 'heartbeat_range' ? hbFrom : undefined,
      heartbeatTo: scope === 'heartbeat_range' ? hbTo : undefined,
      sessionIds: scope === 'session' ? selectedSessions : undefined,
    };

    sendMessage('export_request', config);
  };

  useEffect(() => {
    if (exportProgress === 100 && isExporting) {
      setIsExporting(false);
      setExportModalOpen(false);
    }
  }, [exportProgress, isExporting, setExportModalOpen]);

  const toggleTier = (tier: number) => {
    setIncludeTiers(prev =>
      prev.includes(tier) ? prev.filter(t => t !== tier) : [...prev, tier]
    );
  };

  if (!exportModalOpen) return null;

  const formats: { id: ExportFormat; name: string; icon: Icons.Icon }[] = [
    { id: 'LeRobot', name: 'LeRobot (HF)', icon: Icons.HardDrive },
    { id: 'JSONL', name: 'JSONL', icon: Icons.FileCode },
    { id: 'CSV', name: 'CSV', icon: Icons.FileCsv },
  ];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-[520px] max-h-[90vh] flex flex-col"
      >
        <Panel className="border-border-subtle shadow-2xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-border flex items-center justify-between bg-bg-panel shrink-0">
            <h2 className="text-sm font-bold uppercase tracking-widest text-text-secondary">{STRINGS.EXPORT.TITLE}</h2>
            <button onClick={() => setExportModalOpen(false)} className="text-text-tertiary hover:text-text-primary">
              <Icons.X size={20} />
            </button>
          </div>

          <div className="p-6 space-y-6 overflow-y-auto">
            {/* Format Selector */}
            <div className="space-y-3">
              <label className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">{STRINGS.EXPORT.SELECT_FORMAT}</label>
              <div className="grid grid-cols-3 gap-3">
                {formats.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFormat(f.id)}
                    className={`flex flex-col items-center gap-2 p-3 border rounded-btn transition-all ${
                      format === f.id
                        ? "border-accent-blue bg-accent-blue/5 text-text-primary"
                        : "border-border text-text-tertiary hover:border-text-secondary"
                    }`}
                  >
                    <f.icon size={24} weight="light" />
                    <span className="text-[10px] font-bold">{f.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Scope Selector */}
            <div className="space-y-3">
              <label className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">Data Scope</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'all', label: 'All Sessions' },
                  { id: 'date_range', label: 'Date Range' },
                  {
                    id: 'session',
                    label: 'Session Picker',
                    disabled: !supabaseUrl || !supabaseKey,
                    title: !supabaseUrl || !supabaseKey ? 'Connect Supabase to browse past sessions' : undefined,
                  },
                  { id: 'heartbeat_range', label: 'Heartbeat Range' },
                ].map((s) => (
                  <button
                    key={s.id}
                    onClick={() => !s.disabled && setScope(s.id as ExportConfig['scope'])}
                    title={s.title}
                    disabled={s.disabled}
                    className={`px-3 py-2 text-[10px] font-bold uppercase border rounded-btn transition-all ${
                      scope === s.id
                        ? "border-accent-blue bg-accent-blue/5 text-text-primary"
                        : s.disabled
                          ? "border-border text-text-tertiary/40 cursor-not-allowed"
                          : "border-border text-text-tertiary hover:border-text-secondary"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <AnimatePresence mode="wait">
                {scope === 'date_range' && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="grid grid-cols-2 gap-3 pt-2"
                  >
                    <div className="space-y-1">
                      <label className="text-[9px] uppercase text-text-tertiary">From</label>
                      <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] uppercase text-text-tertiary">To</label>
                      <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs" />
                    </div>
                  </motion.div>
                )}

                {scope === 'heartbeat_range' && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="grid grid-cols-2 gap-3 pt-2"
                  >
                    <div className="space-y-1">
                      <label className="text-[9px] uppercase text-text-tertiary">From</label>
                      <input type="number" value={hbFrom} onChange={e => setHbFrom(parseInt(e.target.value))} className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs font-mono" />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] uppercase text-text-tertiary">To (Max: {heartbeat})</label>
                      <input type="number" value={hbTo} onChange={e => setHbTo(parseInt(e.target.value))} className="w-full h-8 px-2 bg-bg-elevated border border-border rounded-btn text-xs font-mono" />
                    </div>
                  </motion.div>
                )}

                {scope === 'session' && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="pt-2"
                  >
                    {!supabaseUrl || !supabaseKey ? (
                      <div
                        className="p-3 text-[10px] text-text-tertiary border border-border rounded-btn"
                        title="Connect Supabase to browse past sessions"
                      >
                        Session picker requires Supabase — connect in the Connection panel.
                      </div>
                    ) : sessionsLoading ? (
                      <div className="p-3 text-[10px] text-text-tertiary">Loading sessions…</div>
                    ) : availableSessions.length === 0 ? (
                      <div className="p-3 text-[10px] text-text-tertiary">No past sessions found.</div>
                    ) : (
                      <div className="max-h-32 overflow-y-auto border border-border rounded-btn bg-bg-elevated/10">
                        {availableSessions.map((session) => (
                          <label
                            key={session.id}
                            className="flex items-center gap-3 p-2 hover:bg-bg-elevated/20 cursor-pointer border-b border-border last:border-0"
                          >
                            <input
                              type="checkbox"
                              checked={selectedSessions.includes(session.id)}
                              onChange={() =>
                                setSelectedSessions((prev) =>
                                  prev.includes(session.id)
                                    ? prev.filter((id) => id !== session.id)
                                    : [...prev, session.id]
                                )
                              }
                              className="accent-accent-blue"
                            />
                            <div className="flex flex-col">
                              <span className="text-[10px] font-mono text-text-primary">{session.id}</span>
                              <span className="text-[9px] text-text-tertiary">
                                {new Date(session.started_at).toLocaleString()} · {session.total_heartbeats ?? 0} heartbeats · {session.body_type ?? 'unknown'}
                              </span>
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Filter Options */}
            <div className="space-y-3">
              <label className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">{STRINGS.EXPORT.OPTIONS}</label>
              <div className="grid grid-cols-2 gap-y-2">
                {[
                  { label: "Include Tier 1", checked: includeTiers.includes(1), onChange: () => toggleTier(1) },
                  { label: "Include Tier 2", checked: includeTiers.includes(2), onChange: () => toggleTier(2) },
                  { label: "Include Tier 3", checked: includeTiers.includes(3), onChange: () => toggleTier(3) },
                  { label: STRINGS.EXPORT.INCLUDE_VISUALS, checked: includeFrames, onChange: () => setIncludeFrames(!includeFrames) },
                  { label: "Exclude Injected", checked: excludeInjected, onChange: () => setExcludeInjected(!excludeInjected) },
                  { label: "Successful Only", checked: successfulOnly, onChange: () => setSuccessfulOnly(!successfulOnly) },
                ].map((opt, i) => (
                  <label key={i} className="flex items-center gap-3 cursor-pointer group">
                    <div className={`w-4 h-4 border rounded-[4px] flex items-center justify-center transition-colors ${opt.checked ? 'border-accent-blue bg-accent-blue/10' : 'border-border bg-bg-elevated'}`}>
                      {opt.checked && <div className="w-2 h-2 bg-accent-blue rounded-[1px]" />}
                    </div>
                    <span className="text-[11px] text-text-secondary group-hover:text-text-primary transition-colors">{opt.label}</span>
                    <input type="checkbox" className="hidden" checked={opt.checked} onChange={opt.onChange} />
                  </label>
                ))}
              </div>

              <div className="pt-2 space-y-1.5">
                <div className="flex justify-between">
                  <label className="text-[10px] uppercase text-text-tertiary">Min Reward Signal</label>
                  <span className="text-[10px] font-mono text-text-secondary">{minReward.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  value={minReward}
                  onChange={e => setMinReward(parseFloat(e.target.value))}
                  className="w-full h-1 bg-bg-elevated rounded-lg appearance-none cursor-pointer accent-accent-blue"
                />
              </div>
            </div>

            {/* Preview */}
            <div className="p-3 bg-bg-elevated/30 rounded-btn border border-border-subtle flex items-center justify-between shrink-0">
              <div className="flex flex-col">
                <span className="text-[10px] text-text-tertiary uppercase font-bold">{STRINGS.EXPORT.ESTIMATED_SIZE}</span>
                <span className="text-xs text-text-secondary">{filteredCount.toLocaleString()} rows · {estimatedSize}</span>
                {!supabaseUrl && (
                  <span className="text-[9px] text-accent-amber mt-1">
                    Estimated from current session only — connect Supabase for full history.
                  </span>
                )}
              </div>
              <div className="text-accent-teal">
                <Icons.HardDrive size={20} weight="light" />
              </div>
            </div>

            {/* Action */}
            <div className="space-y-4 pt-2 shrink-0">
              <Button
                variant="primary"
                className="w-full h-10 font-bold uppercase tracking-widest text-xs"
                onClick={handleExport}
                disabled={isExporting || filteredCount === 0}
              >
                {isExporting ? STRINGS.EXPORT.EXPORTING(exportProgress) : STRINGS.EXPORT.START_EXPORT}
              </Button>

              {isExporting && (
                <div className="w-full h-1 bg-bg-elevated rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-accent-blue"
                    initial={{ width: 0 }}
                    animate={{ width: `${exportProgress}%` }}
                  />
                </div>
              )}
            </div>
          </div>
        </Panel>
      </motion.div>
    </div>
  );
};

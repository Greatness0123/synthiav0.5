/**
 * Modal for exporting simulation datasets.
 */

import React, { useState, useEffect } from 'react';
import { useUIStore } from '../../store/uiStore';
import { useCoordinator } from '../../world/hooks/useCoordinator';
import { useConnectionStore } from '../../store/connectionStore';
import { Panel } from '../ui/Panel';
import { Button } from '../ui/Button';
import * as Icons from '@phosphor-icons/react';
import { motion } from 'framer-motion';
import { STRINGS } from '../../constants/strings';
import type { ExportFormat } from '../../types/export';
import { synthiaToast } from '../ui/Toast';

export const ExportModal: React.FC = () => {
  const { exportModalOpen, setExportModalOpen } = useUIStore();
  const [format, setFormat] = useState<ExportFormat>('LeRobot');
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const { sendMessage } = useCoordinator(null);
  const { status } = useConnectionStore();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setExportModalOpen]);

  const handleExport = () => {
    if (status !== 'connected') {
      synthiaToast.error('Must be connected to coordinator to export');
      return;
    }
    setIsExporting(true);
    synthiaToast.info(STRINGS.TOASTS.EXPORT_STARTED);

    sendMessage('export_request', {
      format: format.toLowerCase(),
      includeVisuals: true,
      includeThoughts: true,
      includeJoints: true,
      agentId: 'agent_a'
    });

    // We'll let the WebSocket message 'export_progress' handle progress in the future.
    // For now, we simulate the UI completing for Phase 5 proof-of-concept.
    const interval = setInterval(() => {
      setProgress(prev => {
        if (prev >= 100) {
          clearInterval(interval);
          setIsExporting(false);
          setExportModalOpen(false);
          synthiaToast.success(STRINGS.TOASTS.EXPORT_SUCCESS);
          return 0;
        }
        return prev + 10;
      });
    }, 200);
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
        className="w-[480px]"
      >
        <Panel className="border-border-subtle shadow-2xl overflow-hidden">
          <div className="p-4 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-widest text-text-secondary">{STRINGS.EXPORT.TITLE}</h2>
            <button onClick={() => setExportModalOpen(false)} className="text-text-tertiary hover:text-text-primary">
              <Icons.X size={20} />
            </button>
          </div>

          <div className="p-6 space-y-6">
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

            {/* Checkboxes */}
            <div className="space-y-3">
              <label className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">{STRINGS.EXPORT.OPTIONS}</label>
              <div className="space-y-2">
                {[
                  { label: STRINGS.EXPORT.INCLUDE_VISUALS, id: 'visuals' },
                  { label: STRINGS.EXPORT.INCLUDE_THOUGHTS, id: 'thoughts' },
                  { label: STRINGS.EXPORT.INCLUDE_JOINTS, id: 'joints' }
                ].map((opt) => (
                  <label key={opt.id} className="flex items-center gap-3 cursor-pointer group">
                    <div className="w-4 h-4 border border-border rounded-[4px] bg-bg-elevated flex items-center justify-center group-hover:border-text-tertiary transition-colors">
                      <div className="w-2 h-2 bg-accent-blue rounded-[1px]" />
                    </div>
                    <span className="text-xs text-text-secondary group-hover:text-text-primary transition-colors">{opt.label}</span>
                    <input type="checkbox" className="hidden" defaultChecked />
                  </label>
                ))}
              </div>
            </div>

            {/* Preview */}
            <div className="p-3 bg-bg-elevated/30 rounded-btn border border-border-subtle flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-text-tertiary uppercase font-bold">{STRINGS.EXPORT.ESTIMATED_SIZE}</span>
                <span className="text-xs text-text-secondary">{STRINGS.EXPORT.PREVIEW_ROWS} · {STRINGS.EXPORT.PREVIEW_SIZE}</span>
              </div>
              <div className="text-accent-teal">
                <Icons.HardDrive size={20} weight="light" />
              </div>
            </div>

            {/* Action */}
            <div className="space-y-4 pt-2">
              <Button
                variant="primary"
                className="w-full h-10 font-bold uppercase tracking-widest text-xs"
                onClick={handleExport}
                disabled={isExporting}
              >
                {isExporting ? STRINGS.EXPORT.EXPORTING(progress) : STRINGS.EXPORT.START_EXPORT}
              </Button>

              {isExporting && (
                <div className="w-full h-1 bg-bg-elevated rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-accent-blue"
                    initial={{ width: 0 }}
                    animate={{ width: `${progress}%` }}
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

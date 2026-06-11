/**
 * Root layout wrapper defining the application structure.
 */

import { StatusBar } from './StatusBar';
import { ToastProvider } from '../ui/Toast';
import { STRINGS } from '../../constants/strings';
import { useWorldStore } from '../../store/worldStore';
import { Camera, VideoCamera, Monitor, List } from '@phosphor-icons/react';
import { cn } from '../ui/Panel';
import type { CameraMode } from '../../types/world';

interface AppShellProps {
  children: React.ReactNode;
  rightPanel: React.ReactNode;
  godModePanel: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children, rightPanel, godModePanel }) => {
  const { cameraMode, setCameraMode, godModeOpen, setGodModeOpen } = useWorldStore();

  return (
    <div className="flex flex-col h-screen w-screen bg-bg-primary text-text-primary overflow-hidden font-sans">
      {/* Top Bar - Highest Z-Index */}
      <div className="h-10 w-full flex items-center justify-between px-4 border-b border-border bg-bg-panel shrink-0 z-50">
        <div className="flex items-center gap-4">
          <button
            onClick={() => setGodModeOpen(!godModeOpen)}
            className="hover:text-text-primary text-text-secondary transition-colors"
          >
            <List size={20} />
          </button>
          <span className="text-xs font-sans tracking-widest text-text-secondary uppercase">
            {STRINGS.APP.WORDMARK}
          </span>
        </div>

        <div className="flex items-center bg-bg-elevated rounded-btn p-0.5 border border-border">
          {[
            { mode: 'third_person', icon: Camera, label: '3RD' },
            { mode: 'first_person', icon: VideoCamera, label: '1ST' },
            { mode: 'model_input', icon: Monitor, label: 'MODEL' },
          ].map(({ mode, icon: Icon, label }) => (
            <button
              key={mode}
              onClick={() => setCameraMode(mode as CameraMode)}
              className={cn(
                "flex items-center gap-1.5 px-2 py-1 rounded-badge transition-all",
                cameraMode === mode
                  ? "bg-bg-panel text-accent-blue shadow-sm"
                  : "text-text-tertiary hover:text-text-secondary"
              )}
            >
              <Icon size={14} weight={cameraMode === mode ? "bold" : "regular"} />
              <span className="text-[10px] font-bold">{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden relative">
        {/* God Mode Drawer Overlay handled by GodModePanel component itself */}
        {godModePanel}

        {/* Main Viewport Area */}
        <main className="flex-1 relative overflow-hidden flex flex-col z-10">
          {children}
        </main>

        {/* Right Panel - Z-index above god mode (z-40) */}
        <aside className="w-[320px] border-l border-border bg-bg-panel flex flex-col z-40">
          {rightPanel}
        </aside>
      </div>

      <StatusBar />
      <ToastProvider />
    </div>
  );
};

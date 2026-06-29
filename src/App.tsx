/**
 * Main application entry point and root component.
 */

import { AppShell } from './components/layout/AppShell';
import { WorldViewport } from './components/world/WorldViewport';
import { RehydrationModal } from './components/ui/RehydrationModal';
import { AgentStatus } from './components/agent/AgentStatus';
import { ThoughtBank } from './components/agent/ThoughtBank';
import { InjectionInput } from './components/agent/InjectionInput';
import { MemoryViewer } from './components/agent/MemoryViewer';
import { StructureViewer } from './components/agent/StructureViewer';
import { GodModePanel } from './components/godmode/GodModePanel';
import { useUIStore } from './store/uiStore';
import { Brain, Database, Cube, ListChecks } from '@phosphor-icons/react';
import { ExportModal } from './components/export/ExportModal';
import { LogViewer } from './components/agent/LogViewer';
import { useEffect } from 'react';
import * as Tone from 'tone';

function App() {
  const { activeRightPanelTab, setActiveRightPanelTab } = useUIStore();

  useEffect(() => {
    const resumeAudio = async () => {
      await Tone.start();
      if ((window as any)._synthia_audio_engine) {
        await (window as any)._synthia_audio_engine.initialize();
      }
      document.removeEventListener('click', resumeAudio);
    };
    document.addEventListener('click', resumeAudio);
    return () => document.removeEventListener('click', resumeAudio);
  }, []);

  return (
    <AppShell
      godModePanel={<GodModePanel />}
      rightPanel={
        <div className="flex flex-col h-full overflow-hidden">
          <AgentStatus />

          <div className="flex border-b border-border bg-bg-elevated/20 p-1 gap-1">
            {[
              { id: 'thoughts', icon: Brain, label: 'Thoughts' },
              { id: 'memories', icon: Database, label: 'Memories' },
              { id: 'structure', icon: Cube, label: 'Structure' },
              { id: 'logs', icon: ListChecks, label: 'Logs' },
            ].map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                onClick={() => setActiveRightPanelTab(id as any)}
                className={`flex-1 flex items-center justify-center gap-2 py-1.5 rounded transition-all ${
                  activeRightPanelTab === id
                    ? 'bg-bg-panel text-accent-blue shadow-sm'
                    : 'text-text-tertiary hover:text-text-secondary'
                }`}
              >
                <Icon size={14} weight={activeRightPanelTab === id ? 'fill' : 'regular'} />
                <span className="text-[10px] font-bold uppercase tracking-tighter">{label}</span>
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-hidden flex flex-col">
            {activeRightPanelTab === 'thoughts' && (
              <>
                <ThoughtBank />
                <InjectionInput />
              </>
            )}
            {activeRightPanelTab === 'structure' && <StructureViewer />}
            {activeRightPanelTab === 'memories' && <MemoryViewer />}
            {activeRightPanelTab === 'logs' && <LogViewer />}
          </div>
        </div>
      }
    >
      <WorldViewport />
      <ExportModal />
      <RehydrationModal />
    </AppShell>
  );
}

export default App;

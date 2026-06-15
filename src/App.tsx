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
import { GodModePanel } from './components/godmode/GodModePanel';
import { ExportModal } from './components/export/ExportModal';
import { useEffect } from 'react';
import * as Tone from 'tone';

function App() {
  useEffect(() => {
    const resumeAudio = async () => {
      if (Tone.getContext().state !== 'running') {
        await Tone.start();
        console.log('AudioContext resumed');
      }
      document.removeEventListener('click', resumeAudio);
      document.removeEventListener('keydown', resumeAudio);
    };
    document.addEventListener('click', resumeAudio);
    document.addEventListener('keydown', resumeAudio);
    return () => {
      document.removeEventListener('click', resumeAudio);
      document.removeEventListener('keydown', resumeAudio);
    };
  }, []);

  return (
    <AppShell
      godModePanel={<GodModePanel />}
      rightPanel={
        <div className="flex flex-col h-full overflow-hidden">
          <AgentStatus />
          <ThoughtBank />
          <InjectionInput />
          <MemoryViewer />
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

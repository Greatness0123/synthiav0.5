/**
 * Slide-out drawer for "God Mode" controls.
 */

import { useWorldStore } from '../../store/worldStore';
import { useUIStore } from '../../store/uiStore';
import { PhysicsControls } from './PhysicsControls';
import { BodyControls } from './BodyControls';
import { DirectivePanel } from './DirectivePanel';
import { ConnectionPanel } from './ConnectionPanel';
import { ObjectSpawner } from './ObjectSpawner';
import { motion, AnimatePresence } from 'framer-motion';
import { CaretRight, Cube, Export } from '@phosphor-icons/react';
import { Button } from '../ui/Button';
import { STRINGS } from '../../constants/strings';

export const GodModePanel: React.FC = () => {
  const { godModeOpen, setGodModeOpen } = useWorldStore();
  const { setObjectSpawnerOpen, setExportModalOpen } = useUIStore();

  return (
    <>
      {/* Trigger Tab - Full height as per spec */}
      {!godModeOpen && (
        <button
          onClick={() => setGodModeOpen(true)}
          className="fixed left-0 top-10 bottom-10 w-6 bg-bg-panel border border-l-0 border-border rounded-r-panel flex items-center justify-center hover:bg-bg-elevated transition-all z-20 group"
        >
          <CaretRight size={16} className="text-text-tertiary group-hover:text-text-primary" />
        </button>
      )}

      {/* Backdrop */}
      <AnimatePresence>
        {godModeOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setGodModeOpen(false)}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-15"
          />
        )}
      </AnimatePresence>

      {/* Drawer - Z-index below right panel (z-30 is below right panel's z-40 potentially, but let's check AppShell) */}
      {/* Right panel in AppShell is z-10, so GodMode should be z-5?
          Actually AppShell TopBar is z-20.
          Let's make Right Panel z-30, TopBar z-40, GodMode z-20.
      */}
      <motion.div
        initial={{ x: -280 }}
        animate={{ x: godModeOpen ? 0 : -280 }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="fixed left-0 top-10 bottom-10 w-[280px] bg-bg-panel border-r border-border z-20 flex flex-col overflow-hidden"
      >
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          <PhysicsControls />
          <BodyControls />
          <DirectivePanel />
          <ConnectionPanel />
        </div>

        {/* Quick Actions Footer */}
        <div className="p-4 border-t border-border bg-bg-elevated/20 grid grid-cols-2 gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            className="flex items-center gap-2"
            onClick={() => setObjectSpawnerOpen(true)}
          >
            <Cube size={16} />
            <span className="text-[10px] font-bold uppercase tracking-wider">{STRINGS.GOD_MODE.SPAWN_BUTTON}</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="flex items-center gap-2"
            onClick={() => setExportModalOpen(true)}
          >
            <Export size={16} />
            <span className="text-[10px] font-bold uppercase tracking-wider">{STRINGS.GOD_MODE.EXPORT_BUTTON}</span>
          </Button>
        </div>
      </motion.div>

      <ObjectSpawner />
    </>
  );
};

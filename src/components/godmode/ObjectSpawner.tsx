/**
 * Overlay for spawning objects into the world.
 */

import { useEffect, useState } from 'react';
import { useUIStore } from '../../store/uiStore';
import { OBJECT_PRESETS } from '../../constants/objectPresets';
import { Panel } from '../ui/Panel';
import * as Icons from '@phosphor-icons/react';
import { motion } from 'framer-motion';
import { synthiaToast } from '../ui/Toast';
import { STRINGS } from '../../constants/strings';

/**
 * Valid object preset types for spawning.
 */
type Preset = typeof OBJECT_PRESETS[0];

export const ObjectSpawner: React.FC = () => {
  const { objectSpawnerOpen, setObjectSpawnerOpen } = useUIStore();
  const [activeCategory, setActiveCategory] = useState<'Primitives' | 'Terrain' | 'Interactive'>('Primitives');

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setObjectSpawnerOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setObjectSpawnerOpen]);

  const categories = ['Primitives', 'Terrain', 'Interactive'] as const;
  const filteredPresets = OBJECT_PRESETS.filter(p => p.category === activeCategory);

  const handleSpawn = (preset: Preset) => {
    // Dispatch a custom event that useWorld.ts listens to for actual physics+mesh creation.
    // The listener calculates a clear spawn position near the humanoid automatically.
    window.dispatchEvent(new CustomEvent('synthia:spawn', { detail: { presetId: preset.id } }));
    synthiaToast.success(`${preset.name} spawned near the agent`);
  };

  if (!objectSpawnerOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-[480px] max-h-[80vh] flex flex-col"
      >
        <Panel className="flex-1 flex flex-col border-border-subtle shadow-2xl">
          <div className="p-4 border-b border-border flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-widest text-text-secondary">{STRINGS.GOD_MODE.OBJECT_SPAWNER_TITLE}</h2>
            <button onClick={() => setObjectSpawnerOpen(false)} className="text-text-tertiary hover:text-text-primary">
              <Icons.X size={20} />
            </button>
          </div>

          {/* Category Tabs */}
          <div className="flex px-4 border-b border-border bg-bg-elevated/20">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-3 text-[10px] font-bold uppercase tracking-wider border-b-2 transition-all ${
                  activeCategory === cat
                    ? "border-accent-blue text-text-primary"
                    : "border-transparent text-text-tertiary hover:text-text-secondary"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Grid */}
          <div className="flex-1 overflow-y-auto p-4 grid grid-cols-3 gap-3">
            {filteredPresets.map((preset) => {
              /**
               * Icon component dynamic lookup.
               * Unavoidable as we map icon names from config to Phosphor components.
               */
              const IconComponent = (Icons as any)[preset.icon] || Icons.Cube;
              return (
                <button
                  key={preset.id}
                  onClick={() => handleSpawn(preset)}
                  className="group flex flex-col items-center justify-center p-4 border border-border bg-bg-panel rounded-btn hover:border-accent-blue hover:bg-bg-hover transition-all"
                >
                  <IconComponent size={32} weight="light" className="text-text-tertiary group-hover:text-accent-blue mb-2 transition-colors" />
                  <span className="text-[10px] font-medium text-text-secondary group-hover:text-text-primary">{preset.name}</span>
                </button>
              );
            })}
          </div>
        </Panel>
      </motion.div>
    </div>
  );
};

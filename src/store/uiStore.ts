/**
 * Zustand store for UI visibility and navigation state.
 */

import { create } from 'zustand';

interface UIState {
  activeRightPanelTab: 'thoughts' | 'memories' | 'structure' | 'logs';
  exportModalOpen: boolean;
  objectSpawnerOpen: boolean;
  rehydrationModalOpen: boolean;
  exportProgress: number;
  selectedEntityId: string | null;

  // Actions
  setActiveRightPanelTab: (tab: 'thoughts' | 'memories' | 'structure' | 'logs') => void;
  setSelectedEntityId: (id: string | null) => void;
  setExportModalOpen: (open: boolean) => void;
  setObjectSpawnerOpen: (open: boolean) => void;
  setRehydrationModalOpen: (open: boolean) => void;
  setExportProgress: (progress: number) => void;
}

export const useUIStore = create<UIState>((set) => ({
  activeRightPanelTab: 'thoughts',
  exportModalOpen: false,
  objectSpawnerOpen: false,
  rehydrationModalOpen: false,
  exportProgress: 0,
  selectedEntityId: null,

  setActiveRightPanelTab: (activeRightPanelTab) => set({ activeRightPanelTab }),
  setSelectedEntityId: (selectedEntityId) => set({ selectedEntityId }),
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setObjectSpawnerOpen: (objectSpawnerOpen) => set({ objectSpawnerOpen }),
  setRehydrationModalOpen: (rehydrationModalOpen) => set({ rehydrationModalOpen }),
  setExportProgress: (exportProgress) => set({ exportProgress }),
}));

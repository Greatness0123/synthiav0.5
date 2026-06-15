/**
 * Zustand store for UI visibility and navigation state.
 */

import { create } from 'zustand';

interface UIState {
  activeRightPanelTab: 'thoughts' | 'memories';
  exportModalOpen: boolean;
  objectSpawnerOpen: boolean;
  rehydrationModalOpen: boolean;
  exportProgress: number;

  // Actions
  setActiveRightPanelTab: (tab: 'thoughts' | 'memories') => void;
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

  setActiveRightPanelTab: (activeRightPanelTab) => set({ activeRightPanelTab }),
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setObjectSpawnerOpen: (objectSpawnerOpen) => set({ objectSpawnerOpen }),
  setRehydrationModalOpen: (rehydrationModalOpen) => set({ rehydrationModalOpen }),
  setExportProgress: (exportProgress) => set({ exportProgress }),
}));

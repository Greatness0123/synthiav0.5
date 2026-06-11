/**
 * Zustand store for world-specific state (physics, objects, camera).
 */

import { create } from 'zustand';
import type { WorldObject, BodyType, BodyMode, Vector3, CameraMode } from '../types/world';

interface WorldState {
  objects: WorldObject[];
  gravity: number;
  globalFriction: number;
  bodyType: BodyType;
  bodyMode: BodyMode;
  spawnPoint: Vector3;
  cameraMode: CameraMode;
  godModeOpen: boolean;
  sessionName: string;

  // Actions
  setGravity: (gravity: number) => void;
  setGlobalFriction: (friction: number) => void;
  setBodyType: (type: BodyType) => void;
  setBodyMode: (mode: BodyMode) => void;
  setCameraMode: (mode: CameraMode) => void;
  setGodModeOpen: (open: boolean) => void;
  addObject: (obj: WorldObject) => void;
  removeObject: (id: string) => void;
}

export const useWorldStore = create<WorldState>((set) => ({
  objects: [],
  gravity: -9.81,
  globalFriction: 0.5,
  bodyType: 'humanoid',
  bodyMode: 'rigid',
  spawnPoint: { x: 0, y: 1, z: 0 },
  cameraMode: 'third_person',
  godModeOpen: false,
  sessionName: 'Default Session',

  setGravity: (gravity) => set({ gravity }),
  setGlobalFriction: (globalFriction) => set({ globalFriction }),
  setBodyType: (bodyType) => set({ bodyType }),
  setBodyMode: (bodyMode) => set({ bodyMode }),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  setGodModeOpen: (godModeOpen) => set({ godModeOpen }),
  addObject: (obj) => set((state) => ({ objects: [...state.objects, obj] })),
  removeObject: (id) => set((state) => ({ objects: state.objects.filter(o => o.id !== id) })),
}));

/**
 * Zustand store for simulation connection and database configuration.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface ConnectionState {
  endpoint: string;
  supabaseUrl: string;
  supabaseKey: string;
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  rtt: number;
  inferenceTime: number;
  frameSize: number;
  fps: number;
  cycleMs: number;

  // Actions
  setEndpoint: (url: string) => void;
  setCycleMs: (ms: number) => void;
  setSupabaseConfig: (url: string, key: string) => void;
  setStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void;
  setMetrics: (metrics: Partial<Pick<ConnectionState, 'rtt' | 'inferenceTime' | 'frameSize' | 'fps'>>) => void;
}

export const useConnectionStore = create<ConnectionState>()(
  persist(
    (set) => ({
      endpoint: 'ws://localhost:3001',
      supabaseUrl: '',
      supabaseKey: '',
      status: 'disconnected',
      rtt: 0,
      inferenceTime: 0,
      frameSize: 0,
      fps: 0,
      cycleMs: 2000,

      setEndpoint: (endpoint) => set({ endpoint }),
      setCycleMs: (cycleMs) => set({ cycleMs }),
      setSupabaseConfig: (supabaseUrl, supabaseKey) => set({ supabaseUrl, supabaseKey }),
      setStatus: (status) => set({ status }),
      setMetrics: (metrics) => set((state) => ({ ...state, ...metrics })),
    }),
    {
      name: 'synthia-connection-storage',
      partialize: (state) => ({
        endpoint: state.endpoint,
        supabaseUrl: state.supabaseUrl,
        supabaseKey: state.supabaseKey,
        cycleMs: state.cycleMs,
      }),
    }
  )
);

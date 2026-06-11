/**
 * Zustand store for agent-specific state (thoughts, memories, goals).
 */

import { create } from 'zustand';
import type { Thought, Memory, AgentStatus, DirectiveMode } from '../types/agent';

interface AgentState {
  thoughts: Thought[];
  memories: Memory[];
  skills: string[];
  currentRung: number;
  currentGoal: string | null;
  directiveMode: DirectiveMode;
  heartbeat: number;
  lightState: 'day' | 'night';
  status: AgentStatus;
  pendingInjection: string | null;

  // Actions
  addThought: (thought: Thought) => void;
  addMemory: (memory: Memory) => void;
  setDirectiveMode: (mode: DirectiveMode) => void;
  setCurrentGoal: (goal: string | null) => void;
  setPendingInjection: (text: string | null) => void;
  setStatus: (status: AgentStatus) => void;
  incrementHeartbeat: () => void;
}

export const useAgentStore = create<AgentState>((set) => ({
  thoughts: [],
  memories: [],
  skills: [],
  currentRung: 0,
  currentGoal: null,
  directiveMode: 'free_will',
  heartbeat: 0,
  lightState: 'day',
  status: 'idle',
  pendingInjection: null,

  addThought: (thought) => set((state) => ({ thoughts: [...state.thoughts, thought] })),
  addMemory: (memory) => set((state) => ({ memories: [...state.memories, memory] })),
  setDirectiveMode: (directiveMode) => set({ directiveMode }),
  setCurrentGoal: (currentGoal) => set({ currentGoal }),
  setPendingInjection: (pendingInjection) => set({ pendingInjection }),
  setStatus: (status) => set({ status }),
  incrementHeartbeat: () => set((state) => ({ heartbeat: state.heartbeat + 1 })),
}));

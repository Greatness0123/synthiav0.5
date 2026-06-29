/**
 * Context Provider for the Coordinator WebSocket connection.
 */

import React, { createContext, useContext, useEffect, useRef, useCallback } from 'react';
import { useConnectionStore } from '../../store/connectionStore';
import { useAgentStore } from '../../store/agentStore';
import { useUIStore } from '../../store/uiStore';
import { SKILL_RUNGS } from '../../constants/progressionLadder';
import { synthiaToast } from '../../components/ui/Toast';
import { logger as Logger } from '../../utils/logger';
import { RagdollBuilder } from '../engine/RagdollBuilder';

interface CoordinatorContextType {
  sendMessage: (type: string, data: Record<string, any>) => void;
  setRagdoll: (ragdoll: RagdollBuilder | null) => void;
}

const CoordinatorContext = createContext<CoordinatorContextType | null>(null);

function normalizeWebSocketUrl(url: string): string {
  if (url.startsWith('wss://') || url.startsWith('ws://')) return url;
  if (url.startsWith('https://')) return url.replace('https://', 'wss://');
  if (url.startsWith('http://')) return url.replace('http://', 'ws://');
  return `ws://${url}`;
}

export const CoordinatorProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const socketRef = useRef<WebSocket | null>(null);
  const ragdollRef = useRef<RagdollBuilder | null>(null);
  const { endpoint, setStatus, setMetrics } = useConnectionStore();
  const { setExportProgress } = useUIStore();
  const {
    appendThoughtToken,
    setCurrentThought,
    addThought,
    appendRehydrationToken,
    setHasRehydrated,
    addMasteredSkill,
    incrementHeartbeat,
    currentRung,
    setInjectionQueue,
    decrementInjectionQueueCount,
    setRung
  } = useAgentStore();

  const setRagdoll = useCallback((ragdoll: RagdollBuilder | null) => {
    ragdollRef.current = ragdoll;
  }, []);

  const sendMessage = useCallback((type: string, data: Record<string, unknown>) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type, data }));
    }
  }, []);

  const [reconnectCounter, setReconnectCounter] = React.useState(0);

  useEffect(() => {
    if (!endpoint) return;

    const normalizedUrl = normalizeWebSocketUrl(endpoint);
    Logger.info(`Connecting to coordinator at ${normalizedUrl}`);
    setStatus('connecting');

    const socket = new WebSocket(normalizedUrl);
    socketRef.current = socket;

    socket.onopen = () => {
      Logger.info('Connected to coordinator');
      setStatus('connected');
      synthiaToast.success('Connected to coordinator');

      // Automatically sync store configuration to the coordinator on connection
      const state = useConnectionStore.getState();
      if (state.inferenceEndpoint) {
        socket.send(JSON.stringify({ type: 'set_endpoint', data: { url: state.inferenceEndpoint } }));
      }
      if (state.supabaseUrl && state.supabaseKey) {
        socket.send(JSON.stringify({ type: 'set_supabase', data: { url: state.supabaseUrl, key: state.supabaseKey } }));
      }
    };

    socket.onmessage = (event) => {
      try {
        const { type, data } = JSON.parse(event.data);

        switch (type) {
          case 'action':
            console.log('[Coordinator] Received Action:', data);
            if (!data.jointOverrides || Object.keys(data.jointOverrides).length === 0) {
              synthiaToast.info('AI returned an empty action (no movement)');
            } else {
              synthiaToast.success(`AI moving ${Object.keys(data.jointOverrides).length} joints`);
            }
            window.dispatchEvent(new CustomEvent('synthia:action', { detail: data }));
            if (ragdollRef.current) {
              ragdollRef.current.applyJointTargets(data.jointOverrides);
            }
            break;

          case 'thought_token':
            appendThoughtToken(data.token);
            break;

          case 'thought_complete':
            addThought({
              id: Math.random().toString(36).substr(2, 9),
              heartbeat: useAgentStore.getState().heartbeat,
              text: useAgentStore.getState().currentThought,
              isStreaming: false,
              isInjected: false,
              timestamp: Date.now()
            });
            setCurrentThought('');
            break;

          case 'rehydration_token':
            appendRehydrationToken(data.token);
            break;

          case 'rehydration_complete':
            setHasRehydrated(true);
            break;

          case 'skill_mastered': {
            addMasteredSkill(data.skillName);
            synthiaToast.success(`Skill Mastered: ${data.skillName}`);

            // Rung progression logic
            const next = SKILL_RUNGS[currentRung + 1];
            if (next && data.skillName.toLowerCase().includes(next.criteria.toLowerCase())) {
              setRung(currentRung + 1);
              synthiaToast.success(`Rung ${currentRung + 1} complete: ${next.name}`);
            }
            break;
          }

          case 'connection_status':
            setMetrics({
              rtt: data.rtt,
              inferenceTime: data.inferenceTime
            });
            incrementHeartbeat();
            break;

          case 'injection_queue_update':
            setInjectionQueue(data.queue);
            break;

          case 'injection_consumed':
            decrementInjectionQueueCount();
            break;

          case 'memory_saved':
            synthiaToast.success(`Memory saved: ${data.memoryId} (tier ${data.tier})`);
            break;

          case 'export_progress':
            setExportProgress(data.percent);
            break;

          case 'export_complete': {
            setExportProgress(100);
            synthiaToast.success(`Export complete: ${data.filename}`);
            // Logic to trigger real download via the result.filename
            const downloadUrl = `${endpoint.replace('ws://', 'http://').replace('wss://', 'https://').split('/ws')[0]}/exports/${data.filename}`;
            window.open(downloadUrl, '_blank');
            break;
          }

          case 'error':
            synthiaToast.error(data.message);
            break;

          default:
            Logger.warn('Unknown message type from coordinator:', type);
        }
      } catch (err) {
        Logger.error('Error parsing coordinator message:', err);
      }
    };

    socket.onclose = () => {
      Logger.info('Disconnected from coordinator. Reconnecting in 3 seconds...');
      setStatus('disconnected');
      
      // Auto-reconnect cleanly by incrementing the counter
      setTimeout(() => {
        setReconnectCounter(c => c + 1);
      }, 3000);
    };

    socket.onerror = () => {
      Logger.error('WebSocket error');
      setStatus('error');
    };

    return () => {
      // Remove onclose handler before closing so we don't trigger auto-reconnect on intentional cleanup
      socket.onclose = null;
      socket.close();
    };
  }, [endpoint, reconnectCounter, setStatus, setMetrics, appendThoughtToken, setCurrentThought, addThought, appendRehydrationToken, setHasRehydrated, addMasteredSkill, incrementHeartbeat, currentRung, setInjectionQueue, setRung]);

  return (
    <CoordinatorContext.Provider value={{ sendMessage, setRagdoll }}>
      {children}
    </CoordinatorContext.Provider>
  );
};

export const useCoordinator = () => {
  const context = useContext(CoordinatorContext);
  if (!context) {
    throw new Error('useCoordinator must be used within a CoordinatorProvider');
  }
  return context;
};

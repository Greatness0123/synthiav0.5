/**
 * Assembles InferPayload from world state, memories, and settings.
 */

import { InferPayload } from './types/payload';
import { embeddingEngine } from './embeddingEngine';
import { MemoryManager } from './memoryManager';
import { injectionQueue } from './injectionQueue';

export class PayloadBuilder {
  private memoryManager: MemoryManager;

  constructor(memoryManager: MemoryManager) {
    this.memoryManager = memoryManager;
  }

  private heartbeatCounter: number = 0;

  async build(worldState: any, agentId: string, directives: any): Promise<InferPayload> {
    const contextString = `${worldState.goal || ''} ${(worldState.objects || []).map((o: any) => o.name).join(', ')}`;
    const embedding = await embeddingEngine.embed(contextString);

    const relevantMemories = await this.memoryManager.retrieveRelevant(embedding, agentId, 5);
    const recentWorkingMemories = await this.memoryManager.retrieveRecent(agentId, 3);

    // Injection is dequeued in agentLoop before build() is called, and passed via worldState.injected_thought
    const pendingInjection: string | null = worldState.injected_thought || null;

    // --- FIX 1: Strip data URL prefix from frame ---
    // Frontend sends "data:image/jpeg;base64,<base64>" — Kaggle expects raw base64 only
    let rawFrame: string = worldState.frame || '';
    if (rawFrame.includes(',')) {
      rawFrame = rawFrame.split(',')[1];
    }

    // --- FIX 2: Correct audio_pcm field name ---
    // captureWorldState() returns { audio_pcm: '...' }, NOT { audio: { pcm: '...' } }
    const audioPcm: string = worldState.audio_pcm || worldState.audio?.pcm || '';

    // --- FIX 3: heartbeat — worldState has no heartbeat, use internal counter ---
    this.heartbeatCounter += 1;
    const heartbeat: number = typeof worldState.heartbeat === 'number'
      ? worldState.heartbeat
      : this.heartbeatCounter;

    console.log(`[PayloadBuilder] heartbeat=${heartbeat}, frame_raw_len=${rawFrame.length}, audio_len=${audioPcm.length}, joints=${Object.keys(worldState.joints || {}).length}`);

    const payload: InferPayload = {
      frame: rawFrame,
      audio_pcm: audioPcm,
      joints: worldState.joints || {},
      valid_joints: Object.keys(worldState.joints || {}),
      upright_preset: {}, // TODO: fetch from bodyType config
      heartbeat,
      light_state: worldState.lightState || 'day',
      session_id: worldState.sessionId || `session_${agentId}`,
      body_type: worldState.bodyType || 'humanoid',
      current_goal: worldState.goal || directives.goal || null,
      current_rung: worldState.currentRung || 0,
      objects_in_world: worldState.objects || [],
      relevant_memories: relevantMemories,
      recent_working_memories: recentWorkingMemories,
      known_skills: [],
      pending_injection: pendingInjection || worldState.injected_thought || null,
      motor_program_library: [],
      directive_mode: directives.mode || 'free_will',
      agent_id: agentId,
    };

    return payload;
  }
}

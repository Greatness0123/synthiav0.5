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

  async build(worldState: any, agentId: string, directives: any): Promise<InferPayload> {
    const contextString = `${worldState.goal} ${worldState.objects.map((o: any) => o.name).join(', ')}`;
    const embedding = await embeddingEngine.embed(contextString);

    const relevantMemories = await this.memoryManager.retrieveRelevant(embedding, agentId, 5);
    const recentWorkingMemories = await this.memoryManager.retrieveRecent(agentId, 3);

    const { item: pendingInjection } = injectionQueue.dequeue(agentId);

    const payload: InferPayload = {
      frame: worldState.frame || '',
      audio_pcm: worldState.audio?.pcm || '',
      joints: worldState.joints || {},
      valid_joints: Object.keys(worldState.joints || {}),
      upright_preset: {}, // TODO: fetch from bodyType config
      heartbeat: worldState.heartbeat,
      light_state: worldState.lightState || 'day',
      session_id: worldState.sessionId || 'session_default',
      body_type: worldState.bodyType || 'humanoid',
      current_goal: worldState.goal || directives.goal,
      current_rung: worldState.currentRung || 0,
      objects_in_world: worldState.objects || [],
      relevant_memories: relevantMemories,
      recent_working_memories: recentWorkingMemories,
      known_skills: [],
      pending_injection: pendingInjection || worldState.injected_thought || null,
      motor_program_library: [],
      directive_mode: directives.mode,
      agent_id: agentId,
    };

    return payload;
  }
}

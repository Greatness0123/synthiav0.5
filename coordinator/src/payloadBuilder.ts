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
    const recentMemories = await this.memoryManager.retrieveRecent(agentId, 3);

    // Combine and deduplicate by id
    const memoryMap = new Map();
    [...relevantMemories, ...recentMemories].forEach(m => memoryMap.set(m.id, m));
    const combinedMemories = Array.from(memoryMap.values());

    const { item: pendingInjection } = injectionQueue.dequeue(agentId);

    const payload: InferPayload = {
      agent_id: agentId,
      heartbeat: worldState.heartbeat,
      visual_context: {
        description: `Frame ${worldState.frame}. Light is ${worldState.lightState}.`,
        objects: worldState.objects || [],
      },
      audio_context: worldState.audio || {},
      proprioception: {
        joints: worldState.joints || {},
      },
      goal: worldState.goal || directives.goal,
      memories: combinedMemories,
      directive: directives.mode,
      pending_injection: pendingInjection || null,
      skills: [], // To be populated from skillStore if needed
    };

    return payload;
  }
}

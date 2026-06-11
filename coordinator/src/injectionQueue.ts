/**
 * FIFO queue for pending thought injections per agent.
 */

export class InjectionQueue {
  private queues: Map<string, string[]> = new Map();

  enqueue(text: string, agentId: string): void {
    if (!this.queues.has(agentId)) {
      this.queues.set(agentId, []);
    }
    this.queues.get(agentId)!.push(text);
  }

  dequeue(agentId: string): string | null {
    const queue = this.queues.get(agentId);
    if (!queue || queue.length === 0) return null;
    return queue.shift() || null;
  }
}

export const injectionQueue = new InjectionQueue();

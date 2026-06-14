/**
 * Supabase read/write for memories including vector similarity search.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { embeddingEngine } from './embeddingEngine';

export interface MemoryEntry {
  memory_id: string;
  heartbeat: number;
  day_cycle: number;
  light_state: 'day' | 'night';
  tier: 1 | 2 | 3;
  visual_description: string;
  audio_state: string;
  joint_state_summary: string;
  self_questions: any;
  thought: string;
  action_taken: any;
  outcome: string;
  reward_signal: number;
  goal_at_time: string;
  injected: boolean;
  session_id: string;
  frame_buffer?: Buffer;
}

export class MemoryManager {
  private supabase: SupabaseClient | null = null;
  private mockStore: any[] = [];

  constructor(supabaseUrl: string, supabaseKey: string) {
    if (supabaseUrl && supabaseKey) {
      this.supabase = createClient(supabaseUrl, supabaseKey);
    } else {
      console.warn('Supabase not configured — using in-memory mock store. Memories will not persist.');
    }
  }

  async write(entry: MemoryEntry, agentId: string): Promise<void> {
    try {
      const embedding = await embeddingEngine.embed(entry.thought);

      if (!this.supabase) {
        this.mockStore.push({ ...entry, agent_id: agentId, embedding: Array.from(embedding) });
        console.log('Memory written to mock store:', entry.memory_id);
        return;
      }

      const { data, error } = await this.supabase
        .from('memories')
        .insert({
          memory_id: entry.memory_id,
          agent_id: agentId,
          session_id: entry.session_id,
          heartbeat: entry.heartbeat,
          day_cycle: entry.day_cycle,
          light_state: entry.light_state,
          tier: entry.tier,
          visual_description: entry.visual_description,
          audio_state: entry.audio_state,
          joint_state_summary: entry.joint_state_summary,
          self_questions: entry.self_questions,
          thought: entry.thought,
          action_taken: entry.action_taken,
          outcome: entry.outcome,
          reward_signal: entry.reward_signal,
          goal_at_time: entry.goal_at_time,
          injected: entry.injected,
          embedding: Array.from(embedding),
        })
        .select()
        .single();

      if (error) throw error;

      if (entry.frame_buffer) {
        this.uploadFrame(data!.id, entry.frame_buffer, agentId, entry.session_id, entry.heartbeat);
      }
    } catch (err) {
      console.error('Error writing memory:', err);
    }
  }

  private async uploadFrame(memoryId: string, buffer: Buffer, agentId: string, sessionId: string, heartbeat: number) {
    if (!this.supabase) return;
    try {
      const path = `${agentId}/${sessionId}/hb_${heartbeat}.jpg`;
      const { error: uploadError } = await this.supabase.storage
        .from('synthia-frames')
        .upload(path, buffer, { contentType: 'image/jpeg', upsert: true });

      if (uploadError) throw uploadError;

      const { data: { publicUrl } } = this.supabase.storage
        .from('synthia-frames')
        .getPublicUrl(path);

      const { error: updateError } = await this.supabase
        .from('memories')
        .update({ frame_url: publicUrl })
        .eq('id', memoryId);

      if (updateError) throw updateError;
    } catch (err) {
      console.error('Error uploading frame:', err);
    }
  }

  async retrieveRelevant(embedding: Float32Array, agentId: string, limit: number = 5): Promise<any[]> {
    if (!this.supabase) {
      // Mock simple keyword matching for relevant memories
      return this.mockStore
        .filter(m => m.agent_id === agentId)
        .slice(-limit);
    }

    const { data, error } = await this.supabase.rpc('match_memories', {
      query_embedding: Array.from(embedding),
      match_agent_id: agentId,
      match_count: limit,
    });

    if (error) {
      console.error('Error retrieving relevant memories:', error);
      return [];
    }
    return data || [];
  }

  async retrieveRecent(agentId: string, limit: number = 3): Promise<any[]> {
    if (!this.supabase) {
      return this.mockStore
        .filter(m => m.agent_id === agentId)
        .sort((a, b) => b.heartbeat - a.heartbeat)
        .slice(0, limit);
    }

    const { data, error } = await this.supabase
      .from('memories')
      .select('id, memory_id, heartbeat, tier, visual_description, audio_state, thought, action_taken, outcome, reward_signal, goal_at_time, light_state')
      .eq('agent_id', agentId)
      .order('heartbeat', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('Error retrieving recent memories:', error);
      return [];
    }
    return data || [];
  }

  async pruneOld(): Promise<void> {
    if (!this.supabase) return;
    try {
      // Get session list ordered by start time
      const { data: sessions, error: sessionError } = await this.supabase
        .from('sessions')
        .select('id')
        .order('started_at', { ascending: false });

      if (sessionError) throw sessionError;
      if (!sessions || sessions.length === 0) return;

      const sessionIds = sessions.map(s => s.id);

      // DELETE tier 3 WHERE session older than 2 sessions ago
      if (sessionIds.length > 2) {
        const oldSessionsT3 = sessionIds.slice(2);
        await this.supabase
          .from('memories')
          .delete()
          .eq('tier', 3)
          .in('session_id', oldSessionsT3);
      }

      // DELETE tier 2 WHERE session older than 20 sessions ago
      if (sessionIds.length > 20) {
        const oldSessionsT2 = sessionIds.slice(20);
        await this.supabase
          .from('memories')
          .delete()
          .eq('tier', 2)
          .in('session_id', oldSessionsT2);
      }
    } catch (err) {
      console.error('Error pruning old memories:', err);
    }
  }
}

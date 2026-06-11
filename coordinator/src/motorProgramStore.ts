/**
 * Supabase read/write for motor programs.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface MotorProgram {
  name: string;
  agent_id: string;
  body_type: string;
  tier: 'primitive' | 'learned';
  session_learned?: string;
  heartbeat_learned?: number;
  program: any;
}

export class MotorProgramStore {
  private supabase: SupabaseClient;

  constructor(supabaseUrl: string, supabaseKey: string) {
    this.supabase = createClient(supabaseUrl, supabaseKey);
  }

  async save(program: MotorProgram): Promise<void> {
    const { error } = await this.supabase
      .from('motor_programs')
      .upsert(program, { onConflict: 'name, agent_id' });

    if (error) {
      console.error('Error saving motor program:', error);
    }
  }

  async getLibrary(agentId: string): Promise<string[]> {
    const { data, error } = await this.supabase
      .from('motor_programs')
      .select('name')
      .eq('agent_id', agentId);

    if (error) {
      console.error('Error getting motor program library:', error);
      return [];
    }
    return data.map(p => p.name);
  }
}

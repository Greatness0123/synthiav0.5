// Kept in sync with frontend/src/types — update both if schema changes

/**
 * Types for inference payloads and responses.
 */

export interface InferPayload {
  agent_id: string;
  heartbeat: number;
  visual_context: {
    description: string;
    objects: any[];
  };
  audio_context: any;
  proprioception: {
    joints: any;
  };
  goal: string;
  memories: any[];
  directive: string;
  pending_injection: string | null;
  skills: any[];
}

export interface InferResponse {
  memory_write: {
    memory_id: 'auto' | string
    tier: 1 | 2 | 3
    summary: string
    skill_mastered: string | null
    name_this_memory: string | null
  }
  actions: {
    program_sequence: string[]
    joint_overrides: Record<string, number>
  }
  new_motor_program: any | null
  flag: 'requesting_object_hint' | null
}

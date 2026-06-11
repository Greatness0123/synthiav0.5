/**
 * Types for inference payloads and responses.
 */

export interface InferPayload {
  agent_id: string;
  heartbeat: number;
  body_type: string;
  current_goal: string | null;
  visual_input: string; // base64 or URL
  joint_states: Record<string, {
    position: [number, number, number];
    velocity: [number, number, number];
  }>;
  recent_thoughts: string[];
}

export interface InferResponse {
  memoryWrite: string;
  actions: Record<string, number[]>;
  newMotorProgram?: string;
  flag?: string;
}

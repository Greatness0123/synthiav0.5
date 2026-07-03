/**
 * Main cycle loop per agent.
 */

import { PayloadBuilder } from './payloadBuilder';
import { injectionQueue } from './injectionQueue';
import { InferenceClient } from './inferenceClient';
import { MemoryManager, MemoryEntry } from './memoryManager';
import { MotorProgramStore } from './motorProgramStore';
import { ReconnectionManager } from './reconnectionManager';

interface AgentLoopConfig {
  agentId: string;
  cycleMs: number;
  sendToFrontend: (message: any) => void;
  supabaseUrl: string;
  supabaseKey: string;
}

export class AgentLoop {
  private config: AgentLoopConfig;
  private lastWorldState: any = null;
  private interval: NodeJS.Timeout | null = null;
  private isProcessing: boolean = false;

  private payloadBuilder: PayloadBuilder;
  private inferenceClient: InferenceClient;
  private memoryManager: MemoryManager;
  private motorProgramStore: MotorProgramStore;
  private reconnectionManager: ReconnectionManager;

  private directives = { mode: 'free_will', goal: '' };
  private heartbeat = 0;
  private lastActionFeedback: any[] = [];

  constructor(config: AgentLoopConfig) {
    this.config = config;
    this.memoryManager = new MemoryManager(config.supabaseUrl, config.supabaseKey);
    this.motorProgramStore = new MotorProgramStore(config.supabaseUrl, config.supabaseKey);
    this.payloadBuilder = new PayloadBuilder(this.memoryManager);
    this.inferenceClient = new InferenceClient();
    this.reconnectionManager = new ReconnectionManager((status, message) => {
      this.config.sendToFrontend({ type: 'connection_status', data: { status, agentId: this.config.agentId } });
      if (status === 'error') {
        this.config.sendToFrontend({ type: 'error', data: { code: 'CONNECTION_ERROR', message } });
      }
    });
  }

  updateWorldState(state: any) {
    this.lastWorldState = state;
    this.heartbeat = state.heartbeat;
  }

  setDirective(mode: string, goal: string) {
    this.directives = { mode, goal };
  }

  recordActionFeedback(rejected: any[]) {
    this.lastActionFeedback = rejected;
    console.log(`AgentLoop: recorded ${rejected.length} rejected joint action(s) for next payload`);
  }

  setEndpoint(url: string) {
    this.inferenceClient.setEndpoint(url);
    this.reconnectionManager.updateConfig({ endpoint: url });
  }

  syncState() {
    this.config.sendToFrontend({ type: 'connection_status', data: { status: this.reconnectionManager.getStatus() === 'connected' ? 'connected' : 'disconnected', agentId: this.config.agentId } });
    this.config.sendToFrontend({
      type: 'heartbeat_sync',
      data: { 
        heartbeat: this.payloadBuilder.getHeartbeat(),
        agentId: this.config.agentId 
      }
    });
  }

  setProvider(type: string, endpoint: string, apiKey?: string, model?: string) {
    this.inferenceClient.setProvider(type, endpoint, apiKey, model);
    this.reconnectionManager.updateConfig({ endpoint, providerType: type });
  }

  setCycleMs(ms: number): void {
    this.config.cycleMs = ms;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = setInterval(() => this.cycle(), ms);
    }
  }

  updateSupabase(url: string, key: string) {
    this.config.supabaseUrl = url;
    this.config.supabaseKey = key;
    this.memoryManager = new MemoryManager(url, key);
    this.motorProgramStore = new MotorProgramStore(url, key);
    this.payloadBuilder = new PayloadBuilder(this.memoryManager);
  }

  updateSendToFrontend(sendToFrontend: (message: any) => void) {
    this.config.sendToFrontend = sendToFrontend;
  }

  async start() {
    if (this.interval) return;

    // Send rehydration tokens
    const rehydrationSummary = "Reconnecting to neural lattice... archives accessed... current status: operational.";
    for (const token of rehydrationSummary.split(' ')) {
      this.config.sendToFrontend({ type: 'rehydration_token', data: { token: token + ' ', agentId: this.config.agentId } });
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    this.config.sendToFrontend({ type: 'rehydration_complete', data: { agentId: this.config.agentId } });

    this.interval = setInterval(() => this.cycle(), this.config.cycleMs);
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  private async cycle() {
    console.log(`AgentLoop: Cycle triggered. isProcessing=${this.isProcessing}, hasWorldState=${!!this.lastWorldState}`);
    if (this.isProcessing || !this.lastWorldState) return;

    if (!this.inferenceClient.hasEndpoint()) {
      console.log('AgentLoop: Skipping cycle, inference endpoint not set yet.');
      return;
    }
    // Dequeue any pending injection and stamp it onto the world state.
    // payloadBuilder reads it from worldState.injected_thought.
    const { item: injectedThought, queue: remainingQueue } = injectionQueue.dequeue(this.config.agentId);
    if (injectedThought) {
      this.lastWorldState.injected_thought = injectedThought;
      // Tell the frontend the injection was consumed so the badge count drops
      this.config.sendToFrontend({ type: 'injection_queue_update', data: { queue: remainingQueue, agentId: this.config.agentId } });
      console.log(`AgentLoop: Injection consumed: "${injectedThought}" — ${remainingQueue.length} remaining`);
    }

    this.isProcessing = true;
    try {
      const knownPrograms = await this.motorProgramStore.getLibrary(this.config.agentId);
      const masteredSkills = await (this as any).skillStore?.getMasteredSkills(this.config.agentId) ?? [];

      const payload = await this.payloadBuilder.build(this.lastWorldState, this.config.agentId, {
        motorPrograms: knownPrograms,
        masteredSkills: masteredSkills,
        physicalFeedback: this.lastActionFeedback,
        ...this.directives
      });
      this.lastActionFeedback = [];

      let result;
      let retries = 0;
      let actionData: any = null;

      console.log('AgentLoop: Sending inference request...');
      console.log(`AgentLoop: Payload summary — frame_len=${payload.frame?.length ?? 0}, audio_len=${payload.audio_pcm?.length ?? 0}, joints=${Object.keys(payload.joints || {}).length}, memories=${(payload.relevant_memories?.length ?? 0) + (payload.recent_working_memories?.length ?? 0)}, hasEndpoint=${this.inferenceClient.hasEndpoint()}`);
      while (retries < 3) {
        try {
          result = await this.inferenceClient.infer(payload, (token) => {
            this.config.sendToFrontend({ type: 'thought_token', data: { token, agentId: this.config.agentId } });
          });

          if (!result) {
            retries++;
            continue;
          }
          this.config.sendToFrontend({ type: 'thought_complete', data: { agentId: this.config.agentId } });

          this.config.sendToFrontend({
            type: 'heartbeat_sync',
            data: { 
              heartbeat: this.payloadBuilder.getHeartbeat(),
              agentId: this.config.agentId 
            }
          });

          // Forward connection status
          this.config.sendToFrontend({
            type: 'connection_status',
            data: {
              status: 'connected',
              rtt: result.rtt,
              inferenceTime: result.inferenceTime,
              agentId: this.config.agentId
            }
          });

          console.log('AgentLoop: Inference result received. Parsing action...');
          console.log(`AgentLoop: Raw actionJson (${result.actionJson.length} chars): ${result.actionJson.substring(0, 500)}`);
          actionData = this.parseAndValidateAction(result.actionJson);
          if (actionData) {
            console.log('AgentLoop: Action parsed successfully:', JSON.stringify(actionData).substring(0, 200));
            break;
          }
          console.warn(`AgentLoop: Action parse failed on attempt ${retries + 1}. Raw JSON was: ${result.actionJson.substring(0, 300)}`);

          retries++;
          // If invalid, we could modify payload to ask for correction,
          // but for now we just retry or skip.
          console.warn(`Invalid action JSON, retry ${retries}`);
        } catch (err) {
          this.reconnectionManager.handleFailure(err);
          break; // Exit retry loop on fetch error, reconnectionManager handles it
        }
      }

      if (actionData) {
        this.config.sendToFrontend({
          type: 'action',
          data: {
            programSequence: actionData.actions.program_sequence,
            jointOverrides: actionData.actions.joint_overrides,
            gazeTarget: actionData.gaze_target || null,
            isInjected: !!this.lastWorldState.injected_thought,
            agentId: this.config.agentId
          }
        });

        // Wait for outcome (simplified: we'll handle this via a promise or callback if needed,
        // but the prompt says "Wait for outcome from frontend (timeout 5000ms)")
        // For Phase 3, we'll listen for the 'outcome' message in server.ts and route it here.
        // Since the cycle is periodic, we can store the current cycle info and
        // write to memory when the outcome arrives or after timeout.

        const cycleTimestamp = Date.now();
        this.pendingCycle = {
          result,
          actionData,
          worldState: this.lastWorldState,
          timestamp: cycleTimestamp
        };

        // If no outcome in 5s, we proceed to write memory anyway with 'unknown' outcome
        setTimeout(() => {
          if (this.pendingCycle && this.pendingCycle.timestamp === cycleTimestamp) {
             this.finalizeCycle('timeout');
          }
        }, 5000);

      } else {
        this.config.sendToFrontend({ type: 'error', data: { code: 'INVALID_ACTION', message: 'Failed to get valid action from AI' } });
      }

    } catch (err: any) {
      this.config.sendToFrontend({ type: 'error', data: { code: 'CYCLE_ERROR', message: err.message } });
    } finally {
      this.isProcessing = false;
      // Do NOT null out lastWorldState — keep the last frame so the cycle can keep running
      // even if the frontend is slow to send the next world_state.
    }
  }

  private pendingCycle: any = null;

  /**
   * Convert a data URL string (data:image/jpeg;base64,...) to a Buffer for Supabase storage.
   */
  private convertFrameToBuffer(frame: any): Buffer | undefined {
    if (!frame || typeof frame !== 'string') return undefined;
    try {
      const base64 = frame.includes(',') ? frame.split(',')[1] : frame;
      return Buffer.from(base64, 'base64');
    } catch {
      return undefined;
    }
  }

  async handleOutcome(outcome: any) {
    if (!this.pendingCycle) return;
    this.finalizeCycle(outcome);
  }

  private async finalizeCycle(outcome: any) {
    if (!this.pendingCycle) return;
    const { result, actionData, worldState } = this.pendingCycle;
    this.pendingCycle = null;

    const memoryEntry: MemoryEntry = {
      memory_id: actionData.memory_write.memory_id === 'auto' ? `mem_${Date.now()}` : actionData.memory_write.memory_id,
      heartbeat: worldState.heartbeat,
      day_cycle: 1, // Default
      light_state: worldState.lightState,
      tier: actionData.memory_write.tier || 3,
      visual_description: actionData.memory_write.summary || "No summary provided",
      audio_state: JSON.stringify(worldState.audio),
      joint_state_summary: JSON.stringify(worldState.joints),
      self_questions: {},
      thought: result.thoughtTokens,
      action_taken: actionData.actions,
      outcome: outcome.description || (outcome === 'timeout' ? 'timeout' : 'unknown'),
      reward_signal: outcome.reward || 0,
      goal_at_time: worldState.goal,
      injected: false, // Set based on payloadBuilder
      session_id: worldState.sessionId || `session_${this.config.agentId}`,
      frame_buffer: this.convertFrameToBuffer(worldState.frame) // Convert data URL to Buffer for storage
    };

    const writeOk = await this.memoryManager.write(memoryEntry, this.config.agentId);
    if (writeOk) {
      this.config.sendToFrontend({ type: 'memory_saved', data: { memoryId: memoryEntry.memory_id, tier: memoryEntry.tier, agentId: this.config.agentId } });
    } else {
      this.config.sendToFrontend({ type: 'error', data: { code: 'MEMORY_WRITE_FAILED', message: `Failed to write memory ${memoryEntry.memory_id} to Supabase`, agentId: this.config.agentId } });
    }

    if (actionData.memory_write.skill_mastered) {
       this.config.sendToFrontend({ type: 'skill_mastered', data: { skillName: actionData.memory_write.skill_mastered, agentId: this.config.agentId } });
    }

    if (actionData.new_motor_program) {
       await this.motorProgramStore.save({
         ...actionData.new_motor_program,
         agent_id: this.config.agentId,
         body_type: 'humanoid' // Default
       });
    }
  }

  private parseAndValidateAction(jsonStr: string): any {
    try {
      const cleanJson = jsonStr.replace(/```json/g, '').replace(/```/g, '').trim();
      const data = JSON.parse(cleanJson);

      // Normalize memory_write
      if (!data.memory_write || typeof data.memory_write !== 'object') {
        const fallbackSummary = typeof data.memory_write === 'string' ? data.memory_write : 'No summary provided';
        data.memory_write = { memory_id: 'auto', tier: 3, summary: fallbackSummary };
      }

      // Normalize actions array to expected format
      if (Array.isArray(data.actions)) {
        const programs = data.actions.map((a: any) => a.program_name || a.program || a.action).filter(Boolean);
        const overrides: Record<string, any> = {};
        data.actions.forEach((a: any) => {
          if (a.joint_overrides) Object.assign(overrides, a.joint_overrides);
          if (a.joint && a.rotation) overrides[a.joint] = a.rotation;
        });
        data.actions = {
          program_sequence: programs,
          joint_overrides: overrides
        };
      } else if (data.actions && Array.isArray(data.actions.motor_sequence)) {
        // Handle {"actions": [{"motor_sequence": [...]}]} inside a nested object or similar
        const overrides: Record<string, any> = {};
        data.actions.motor_sequence.forEach((a: any) => {
          if (a.joint && a.rotation) overrides[a.joint] = a.rotation;
        });
        data.actions.joint_overrides = overrides;
        data.actions.program_sequence = [data.actions.program_name].filter(Boolean);
      }

      // Validation
      if (!data.actions || !Array.isArray(data.actions.program_sequence)) {
        return null;
      }

      // Normalise & convert joint_overrides
      // The LLM is now instructed to output plain DEGREES.
      // We convert to radians here and enforce anatomical limits.
      const DEG_TO_RAD = Math.PI / 180;
      if (data.actions.joint_overrides) {
        for (const joint in data.actions.joint_overrides) {
          let val = data.actions.joint_overrides[joint];

          if (Array.isArray(val)) {
            if (val.length === 4) {
              // Quaternion [x,y,z,w] — extract angle via axis-angle formula
              const [x, y, z] = val as number[];
              const axisMag = Math.sqrt(x * x + y * y + z * z);
              val = 2 * Math.asin(Math.min(1, axisMag));
              console.warn(`[parseAndValidate] Quaternion [x,y,z,w] for '${joint}' → ${(val as number).toFixed(3)} rad`);
            } else if (val.length === 3) {
              // Euler [pitch, yaw, roll] in DEGREES — take the element with the largest absolute value
              // as the intended primary-axis rotation, then convert to radians.
              const degrees = (val as number[]).reduce((prev, cur) =>
                Math.abs(cur) > Math.abs(prev) ? cur : prev, 0);
              val = degrees * DEG_TO_RAD;
              console.warn(`[parseAndValidate] Euler array for '${joint}' → picked ${degrees}° → ${(val as number).toFixed(3)} rad`);
            } else {
              // Unknown array format — zero out
              val = 0;
            }
          } else if (typeof val === 'number') {
            // Determine whether the model sent degrees or radians.
            // Heuristic: if absolute value > Math.PI (3.14), it must be degrees.
            // Values like 15, -30, 90 are clearly degrees; 0.26 would be radians.
            // We asked for degrees, so treat any value > 4 as likely degrees.
            if (Math.abs(val) > Math.PI + 0.1) {
              val = val * DEG_TO_RAD;
            }
            // If value is small (≤ ~3.2) it could already be in radians — keep as-is.
          } else {
            val = 0;
          }

          // Final clamp to ±π
          data.actions.joint_overrides[joint] = Math.max(-Math.PI, Math.min(Math.PI, val as number));
        }
      }

      // Convert gaze_target degrees → radians if present
      if (data.gaze_target && typeof data.gaze_target === 'object') {
        const gt = data.gaze_target;
        if (typeof gt.yaw === 'number' && Math.abs(gt.yaw) > Math.PI + 0.1) {
          gt.yaw = gt.yaw * DEG_TO_RAD;
        }
        if (typeof gt.pitch === 'number' && Math.abs(gt.pitch) > Math.PI + 0.1) {
          gt.pitch = gt.pitch * DEG_TO_RAD;
        }
        // Clamp gaze to ±0.44 rad (~25°)
        gt.yaw   = Math.max(-0.44, Math.min(0.44, gt.yaw ?? 0));
        gt.pitch = Math.max(-0.44, Math.min(0.44, gt.pitch ?? 0));
      }

      const gazeTarget =
        data.gaze_target ||
        data.actions?.gaze_target ||
        null;

      return {
        ...data,
        gaze_target: gazeTarget
      };
    } catch (e: any) {
      console.error(`AgentLoop: JSON parse error — ${e.message}`);
      console.error(`AgentLoop: Full actionJson that failed: ${jsonStr}`);
      return null;
    }
  }
}

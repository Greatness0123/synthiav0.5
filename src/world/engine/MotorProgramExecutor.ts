/**
 * Executes motor program phases and manages timing and break signals.
 */

import { RagdollJoint } from './RagdollBuilder';
import { BreakSignalEvaluator } from './BreakSignalEvaluator';
import { BalanceState } from './BalanceMonitor';
import { logger as Logger } from '../../utils/logger';

export interface MotorPhase {
  phaseIndex: number;
  label: string;
  startMs: number;
  endMs: number;
  jointTargets: Record<string, { x?: number; y?: number; z?: number }>;
  breakSignal?: {
    condition: string;
    timeoutMs: number;
  };
}

export interface MotorProgram {
  id: string;
  bodyType: string;
  tier: 'primitive' | 'learned';
  description: string;
  totalDurationMs: number;
  phases: MotorPhase[];
}

export class MotorProgramExecutor {
  private currentProgram: MotorProgram | null = null;
  private currentPhaseIndex: number = -1;
  private phaseStartTime: number = 0;
  private isRunning: boolean = false;

  public execute(program: MotorProgram): void {
    this.currentProgram = program;
    this.currentPhaseIndex = 0;
    this.phaseStartTime = Date.now();
    this.isRunning = true;
    Logger.info(`MotorProgramExecutor: Starting program ${program.id}`);
  }

  public update(
    joints: Map<string, RagdollJoint>,
    balance: BalanceState,
    eventQueue: any
  ): void {
    if (!this.isRunning || !this.currentProgram) return;

    const phase = this.currentProgram.phases[this.currentPhaseIndex];
    const elapsed = Date.now() - this.phaseStartTime;

    // Apply joint targets
    Object.entries(phase.jointTargets).forEach(([name, _target]) => {
      const joint = joints.get(name);
      if (joint) {
        // PDController will use these targets in the next step
        // For now, we just store them or apply them if PDController is updated here
      }
    });

    // Check for phase transition
    let transition = false;
    if (elapsed >= (phase.endMs - phase.startMs)) {
      transition = true;
    } else if (phase.breakSignal) {
      if (BreakSignalEvaluator.evaluate(phase.breakSignal.condition, joints, balance, eventQueue)) {
        transition = true;
      } else if (elapsed >= phase.breakSignal.timeoutMs) {
        transition = true;
      }
    }

    if (transition) {
      this.currentPhaseIndex++;
      this.phaseStartTime = Date.now();
      if (this.currentPhaseIndex >= this.currentProgram.phases.length) {
        this.isRunning = false;
        Logger.info(`MotorProgramExecutor: Finished program ${this.currentProgram.id}`);
      }
    }
  }

  public stop(): void {
    this.isRunning = false;
    this.currentProgram = null;
  }
}

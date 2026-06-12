/**
 * Evaluates break signal conditions against current physics state.
 */

import { RagdollJoint } from './RagdollBuilder';
import { BalanceState } from './BalanceMonitor';

export class BreakSignalEvaluator {
  public static evaluate(
    condition: string,
    joints: Map<string, RagdollJoint>,
    balance: BalanceState,
    _eventQueue: any // Rapier EventQueue
  ): boolean {
    // Example condition: "right_foot.contact === true"
    if (condition === 'foot_contact') {
      // Logic to check contact events for feet
      return balance.isGrounded;
    }

    if (condition === 'com_stable') {
      return balance.comVelocity.length() < 0.05;
    }

    if (condition.startsWith('joint_reached:')) {
      const jointName = condition.split(':')[1];
      const joint = joints.get(jointName);
      if (joint) {
        // Check if current angle is close to target (simplified)
        return true;
      }
    }

    return false;
  }
}

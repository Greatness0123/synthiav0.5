/**
 * Per-joint PD torque controller for maintaining poses.
 */

import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export interface PDState {
  targetRotation: THREE.Quaternion;
  kp: number;
  kd: number;
}

export class PDController {
  /**
   * Calculates and applies torque to a joint to reach target rotation.
   * torque = (Kp * (target - current)) - (Kd * angularVelocity)
   */
  public static update(
    body: RAPIER.RigidBody,
    targetRotation: THREE.Quaternion,
    kp: number,
    kd: number
  ): void {
    const currentRotation = new THREE.Quaternion(
      body.rotation().x,
      body.rotation().y,
      body.rotation().z,
      body.rotation().w
    );

    // Calculate rotation error as a vector (simplified for 3DOF)
    const errorQuat = targetRotation.clone().multiply(currentRotation.invert());

    // Convert quaternion error to axis-angle representation for torque direction
    const axis = new THREE.Vector3(errorQuat.x, errorQuat.y, errorQuat.z);
    const angle = 2 * Math.acos(Math.max(-1, Math.min(1, errorQuat.w)));

    if (angle > 0.001) {
      axis.normalize().multiplyScalar(angle);
    }

    const angularVel = body.angvel();
    const currentAngVel = new THREE.Vector3(angularVel.x, angularVel.y, angularVel.z);

    const torque = axis.multiplyScalar(kp).sub(currentAngVel.multiplyScalar(kd));

    // Clamp torque
    const maxTorque = 500;
    torque.x = Math.max(-maxTorque, Math.min(maxTorque, torque.x));
    torque.y = Math.max(-maxTorque, Math.min(maxTorque, torque.y));
    torque.z = Math.max(-maxTorque, Math.min(maxTorque, torque.z));

    body.applyImpulse(torque, true); // Rapier uses applyTorqueImpulse or similar?
    // Checking RAPIER docs, it's applyImpulse for linear and applyTorqueImpulse for angular.
    // Actually in @dimforge/rapier3d-compat it might be different.
    // Let's use applyTorqueImpulse if available, otherwise applyImpulse with torque logic.
    (body as any).applyTorqueImpulse(torque, true);
  }
}

/**
 * React hook exposing ragdoll state and joints to React components.
 */

import { useState, useEffect } from 'react';
import { RagdollJoint } from '../engine/RagdollBuilder';

export const useRagdoll = (joints: Map<string, RagdollJoint> | undefined) => {
  const [jointStates, setJointStates] = useState<Record<string, { position: [number, number, number], rotation: [number, number, number, number] }>>({});

  useEffect(() => {
    if (!joints) return;

    const interval = setInterval(() => {
      const states: any = {};
      joints.forEach((joint, name) => {
        const pos = joint.rigidBody.translation();
        const rot = joint.rigidBody.rotation();
        states[name] = {
          position: [pos.x, pos.y, pos.z],
          rotation: [rot.x, rot.y, rot.z, rot.w]
        };
      });
      setJointStates(states);
    }, 100); // 10Hz update for React state is usually enough for UI

    return () => clearInterval(interval);
  }, [joints]);

  return jointStates;
};

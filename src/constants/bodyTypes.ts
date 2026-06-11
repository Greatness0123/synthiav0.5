/**
 * Configuration for different body types and their joint hierarchies.
 */

export interface JointConfig {
  name: string;
  parent?: string;
  type: 'hinge' | 'ball' | 'fixed';
  limits?: [number, number];
}

export interface BodyTypeConfig {
  id: string;
  name: string;
  joints: JointConfig[];
}

export const BODY_TYPE_CONFIGS: Record<string, BodyTypeConfig> = {
  humanoid: {
    id: 'humanoid',
    name: 'Humanoid (Standard)',
    joints: [
      { name: 'root', type: 'fixed' },
      { name: 'pelvis', parent: 'root', type: 'ball' },
      { name: 'spine', parent: 'pelvis', type: 'ball' },
      { name: 'neck', parent: 'spine', type: 'ball' },
      { name: 'head', parent: 'neck', type: 'ball' },
      { name: 'l_hip', parent: 'pelvis', type: 'ball' },
      { name: 'l_knee', parent: 'l_hip', type: 'hinge', limits: [0, 150] },
      { name: 'l_ankle', parent: 'l_knee', type: 'ball' },
      { name: 'r_hip', parent: 'pelvis', type: 'ball' },
      { name: 'r_knee', parent: 'r_hip', type: 'hinge', limits: [0, 150] },
      { name: 'r_ankle', parent: 'r_knee', type: 'ball' },
      { name: 'l_shoulder', parent: 'spine', type: 'ball' },
      { name: 'l_elbow', parent: 'l_shoulder', type: 'hinge', limits: [0, 150] },
      { name: 'r_shoulder', parent: 'spine', type: 'ball' },
      { name: 'r_elbow', parent: 'r_shoulder', type: 'hinge', limits: [0, 150] },
    ]
  },
  quadruped: {
    id: 'quadruped',
    name: 'Quadruped (A1)',
    joints: [
      { name: 'base', type: 'fixed' },
      // Stubbed
    ]
  },
  robotic_arm: {
    id: 'robotic_arm',
    name: 'Robotic Arm (6-DOF)',
    joints: [
      { name: 'base', type: 'fixed' },
      // Stubbed
    ]
  },
  custom: {
    id: 'custom',
    name: 'Custom Configuration',
    joints: []
  }
};

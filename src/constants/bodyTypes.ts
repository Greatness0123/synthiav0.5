/**
 * Configuration for different body types and their joint hierarchies.
 * Every joint defines its degrees of freedom, limits, and physical properties.
 */

export type JointCategory = 'spine' | 'limb' | 'extremity';

export interface JointConfig {
  name: string;
  parent?: string;
  dof: 0 | 1 | 2 | 3;
  limits: [number, number][]; // Min/max in radians for each DOF
  defaultAngle: number[]; // Upright preset values for each DOF
  kp: number;
  kd: number;
  category: JointCategory;
}

export interface BodyTypeConfig {
  id: string;
  name: string;
  joints: JointConfig[];
}

const DEFAULT_KP = 150;
const DEFAULT_KD = 12;

/**
 * Helper to determine joint category from name
 */
const getCategory = (name: string): JointCategory => {
  if (name.includes('lumbar') || name.includes('thoracic') || name.includes('cervical') || name === 'spine' || name === 'head' || name === 'pelvis') {
    return 'spine';
  }
  if (
    name.includes('thumb') ||
    name.includes('index') ||
    name.includes('middle') ||
    name.includes('ring') ||
    name.includes('pinky') ||
    name.includes('toe')
  ) {
    return 'extremity';
  }
  return 'limb';
};

const createJoint = (
  name: string,
  parent: string | undefined,
  dof: 0 | 1 | 2 | 3,
  limits: [number, number][] = [],
  defaultAngle: number[] = [],
  kp: number = DEFAULT_KP,
  kd: number = DEFAULT_KD
): JointConfig => ({
  name,
  parent,
  dof,
  limits: limits.length === 0 ? Array(dof).fill([-Math.PI, Math.PI]) : limits,
  defaultAngle: defaultAngle.length === 0 ? Array(dof).fill(0) : defaultAngle,
  kp,
  kd,
  category: getCategory(name),
});

// Humanoid Joints Generation
const humanoidJoints: JointConfig[] = [
  createJoint('root', undefined, 0),
  createJoint('pelvis', 'root', 3),

  // Spine
  createJoint('lumbar_1', 'pelvis', 3),
  createJoint('lumbar_2', 'lumbar_1', 3),
  createJoint('lumbar_3', 'lumbar_2', 3),
  createJoint('thoracic_1', 'lumbar_3', 3),
  createJoint('thoracic_2', 'thoracic_1', 3),
  createJoint('thoracic_3', 'thoracic_2', 3),
  createJoint('thoracic_4', 'thoracic_3', 3),
  createJoint('cervical_1', 'thoracic_4', 3),
  createJoint('cervical_2', 'cervical_1', 3),
  createJoint('head', 'cervical_2', 3),
];

// Add Arms and Legs
['left', 'right'].forEach(side => {
  const prefix = side === 'left' ? 'left_' : 'right_';

  // Arms
  humanoidJoints.push(createJoint(`${prefix}clavicle`, 'thoracic_4', 1));
  humanoidJoints.push(createJoint(`${prefix}shoulder`, `${prefix}clavicle`, 3));
  humanoidJoints.push(createJoint(`${prefix}elbow`, `${prefix}shoulder`, 2));
  humanoidJoints.push(createJoint(`${prefix}forearm_rotation`, `${prefix}elbow`, 1));
  humanoidJoints.push(createJoint(`${prefix}wrist`, `${prefix}forearm_rotation`, 2));

  // Fingers
  ['thumb', 'index', 'middle', 'ring', 'pinky'].forEach(finger => {
    humanoidJoints.push(createJoint(`${prefix}${finger}_mcp`, `${prefix}wrist`, 2));
    if (finger === 'thumb') {
      humanoidJoints.push(createJoint(`${prefix}thumb_ip`, `${prefix}thumb_mcp`, 1));
    } else {
      humanoidJoints.push(createJoint(`${prefix}${finger}_pip`, `${prefix}${finger}_mcp`, 1));
      humanoidJoints.push(createJoint(`${prefix}${finger}_dip`, `${prefix}${finger}_pip`, 1));
    }
  });

  // Legs
  humanoidJoints.push(createJoint(`${prefix}hip`, 'pelvis', 3));
  humanoidJoints.push(createJoint(`${prefix}knee`, `${prefix}hip`, 1, [[0, Math.PI * 0.8]]));
  humanoidJoints.push(createJoint(`${prefix}ankle`, `${prefix}knee`, 2));
  humanoidJoints.push(createJoint(`${prefix}subtalar`, `${prefix}ankle`, 1));

  // Toes
  humanoidJoints.push(createJoint(`${prefix}bigtoe_mtp`, `${prefix}subtalar`, 2));
  humanoidJoints.push(createJoint(`${prefix}bigtoe_ip`, `${prefix}bigtoe_mtp`, 1));

  for (let i = 2; i <= 5; i++) {
    humanoidJoints.push(createJoint(`${prefix}toe${i}_mtp`, `${prefix}subtalar`, 2));
    humanoidJoints.push(createJoint(`${prefix}toe${i}_pip`, `${prefix}toe${i}_mtp`, 1));
    humanoidJoints.push(createJoint(`${prefix}toe${i}_dip`, `${prefix}toe${i}_pip`, 1));
  }
});

export const BODY_TYPE_CONFIGS: Record<string, BodyTypeConfig> = {
  humanoid: {
    id: 'humanoid',
    name: 'Humanoid (Standard)',
    joints: humanoidJoints,
  },
  quadruped: {
    id: 'quadruped',
    name: 'Quadruped (A1)',
    joints: [
      createJoint('root', undefined, 0),
      // TODO: Full quadruped hierarchy in later phases
    ]
  },
  robotic_arm: {
    id: 'robotic_arm',
    name: 'Robotic Arm (6-DOF)',
    joints: [
      createJoint('root', undefined, 0),
      // TODO: Full robotic arm hierarchy in later phases
    ]
  },
  custom: {
    id: 'custom',
    name: 'Custom Configuration',
    joints: []
  }
};

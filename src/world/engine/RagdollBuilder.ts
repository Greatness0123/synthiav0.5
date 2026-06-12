/**
 * Builds a physical ragdoll from a body type configuration.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BodyTypeConfig, JointConfig } from '../../constants/bodyTypes';
import { logger as Logger } from '../../utils/logger';

export interface RagdollJoint {
  config: JointConfig;
  rigidBody: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
  boneMesh?: THREE.Mesh;
  parent?: RagdollJoint;
}

export class RagdollBuilder {
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private joints: Map<string, RagdollJoint> = new Map();

  constructor(world: RAPIER.World, scene: THREE.Scene) {
    this.world = world;
    this.scene = scene;
  }

  public build(config: BodyTypeConfig, spawnPoint: THREE.Vector3): Map<string, RagdollJoint> {
    this.cleanup();
    const joints = new Map<string, RagdollJoint>();

    // Sort joints so parents are created before children
    const sortedConfigs = [...config.joints].sort((a, b) => {
      if (!a.parent) return -1;
      if (!b.parent) return 1;
      return 0; // Simplified sorting, assuming order in config is mostly correct or we can build iteratively
    });

    for (const jointConfig of sortedConfigs) {
      try {
        const joint = this.createJoint(jointConfig, joints, spawnPoint);
        joints.set(jointConfig.name, joint);
      } catch (error) {
        Logger.error(`RagdollBuilder: Failed to create joint ${jointConfig.name}`, error);
      }
    }

    this.joints = joints;
    return joints;
  }

  public applyJointTargets(targets: Record<string, number | [number, number, number]>): void {
    this.joints.forEach((joint, name) => {
      const target = targets[name];
      if (target === undefined) return;

      // Real motor application: apply impulses or torques to reach targets
      // For a dynamic ragdoll in Rapier, we usually use impulse joints with motors.
      // Since joint creation is currently simplified, we'll apply external impulses
      // as a proxy for motor action to ensure visual movement.
      if (typeof target === 'number') {
        // Single DOF: apply torque/impulse on one axis
        const impulse = { x: 0, y: target * 0.1, z: 0 };
        joint.rigidBody.applyImpulse(impulse, true);
      } else if (Array.isArray(target)) {
        // Multi DOF
        const impulse = { x: target[0] * 0.1, y: target[1] * 0.1, z: target[2] * 0.1 };
        joint.rigidBody.applyImpulse(impulse, true);
      }
    });
  }

  public getJointState(): Record<string, any> {
    const state: Record<string, any> = {};
    this.joints.forEach((joint, name) => {
      const pos = joint.rigidBody.translation();
      const rot = joint.rigidBody.rotation();
      state[name] = {
        position: [pos.x, pos.y, pos.z],
        rotation: [rot.x, rot.y, rot.z, rot.w],
      };
    });
    return state;
  }

  public resetToSpawn(spawnPoint: THREE.Vector3): void {
    this.joints.forEach((joint) => {
      joint.rigidBody.setTranslation({ x: spawnPoint.x, y: spawnPoint.y, z: spawnPoint.z }, true);
      joint.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      joint.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    });
  }

  public cleanup(): void {
    this.joints.forEach((joint) => {
      this.scene.remove(joint.mesh);
      if (joint.boneMesh) this.scene.remove(joint.boneMesh);
      this.world.removeRigidBody(joint.rigidBody);
    });
    this.joints.clear();
  }

  private createJoint(
    config: JointConfig,
    existingJoints: Map<string, RagdollJoint>,
    spawnPoint: THREE.Vector3
  ): RagdollJoint {
    const parent = config.parent ? existingJoints.get(config.parent) : undefined;

    // 1. Create Rigid Body
    const rbDesc = config.name === 'root'
      ? RAPIER.RigidBodyDesc.kinematicPositionBased()
      : RAPIER.RigidBodyDesc.dynamic();

    // Position joints relatively (simplified for now, need actual offsets)
    // For now we just stack them slightly or place them at spawnPoint
    const position = spawnPoint.clone();
    if (parent) {
      position.copy(parent.mesh.position).add(new THREE.Vector3(0, 0.1, 0)); // Stub offset
    }

    rbDesc.setTranslation(position.x, position.y, position.z);
    const rigidBody = this.world.createRigidBody(rbDesc);

    // 2. Create Collider (White Sphere radius 0.03m)
    const colDesc = RAPIER.ColliderDesc.ball(0.03);
    const collider = this.world.createCollider(colDesc, rigidBody);

    // 3. Create Visual Mesh
    const sphereGeo = new THREE.SphereGeometry(0.03);
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const mesh = new THREE.Mesh(sphereGeo, material);
    this.scene.add(mesh);

    // 4. Create Bone Mesh (if parent exists)
    let boneMesh: THREE.Mesh | undefined;
    if (parent) {
      const thickness = config.category === 'extremity' ? 0.005 : 0.015;
      const boneGeo = new THREE.CapsuleGeometry(thickness, 0.1); // Stub length
      boneMesh = new THREE.Mesh(boneGeo, material);
      this.scene.add(boneMesh);
    }

    // 5. Create Joint/Impulse Joint in Rapier
    if (parent && config.dof > 0) {
      // Stub joint creation
      // const jointParams = RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: 0, y: -0.1, z: 0 });
      // this.world.createImpulseJoint(jointParams, parent.rigidBody, rigidBody, true);
    }

    return { config, rigidBody, collider, mesh, boneMesh, parent };
  }
}

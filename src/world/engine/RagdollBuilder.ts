/**
 * Builds a physical ragdoll from a body type configuration.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BodyTypeConfig, JointConfig } from '../../constants/bodyTypes';
import { PhysicsEngine } from './PhysicsEngine';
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
  private physicsEngine: PhysicsEngine;
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private joints: Map<string, RagdollJoint> = new Map();
  private currentBuildId: number = 0;

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
    this.world = physicsEngine.getWorld();
    this.scene = scene;
  }

  public async build(
    config: BodyTypeConfig,
    spawnPoint: THREE.Vector3,
    simplified: boolean = false
  ): Promise<Map<string, RagdollJoint>> {
    const buildId = ++this.currentBuildId;
    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      this.cleanup();

      const joints = new Map<string, RagdollJoint>();

    let jointConfigs = config.joints;

    if (simplified && config.id === 'humanoid') {
      const simplifiedJointNames = [
        'pelvis', 'spine', 'chest', 'neck', 'head',
        'left_shoulder', 'left_elbow', 'left_wrist',
        'right_shoulder', 'right_elbow', 'right_wrist',
        'left_hip', 'left_knee', 'left_ankle',
        'right_hip', 'right_knee', 'right_ankle'
      ];

      // Filter and patch parents
      jointConfigs = (config.joints || [])
        .filter(j => simplifiedJointNames.includes(j.name))
        .map(j => {
          let parent = j.parent;
          // If parent is not in the simplified list, find the first ancestor that is
          while (parent && !simplifiedJointNames.includes(parent)) {
            const parentConfig = config.joints.find(c => c.name === parent);
            parent = parentConfig?.parent;
          }
          return { ...j, parent };
        });
    }

    // Sort joints so parents are created before children
    const sortedConfigs = [...jointConfigs].sort((a, b) => {
      if (!a.parent) return -1;
      if (!b.parent) return 1;
      return 0;
    });

    for (let i = 0; i < sortedConfigs.length; i++) {
      // If a new build has started, abort this one
      if (buildId !== this.currentBuildId) return joints;

      const jointConfig = sortedConfigs[i];
      try {
        const joint = this.createJoint(jointConfig, joints, spawnPoint);
        joints.set(jointConfig.name, joint);
      } catch (error) {
        Logger.error(`RagdollBuilder: Failed to create joint ${jointConfig.name}`, error);
      }

      // yield to browser every 3 joints
      if (i % 3 === 0) {
        await new Promise(r => setTimeout(r, 0));
      }
    }

      if (buildId === this.currentBuildId) {
        this.joints = joints;
        this.physicsEngine.setReady(true);
      }
      return joints;
    } finally {
      if (buildId === this.currentBuildId) {
        this.physicsEngine.setMutating(false);
      }
    }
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

  public getJointState(): Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> {
    const state: Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> = {};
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

  public syncVisuals(): void {
    try {
      this.joints.forEach((joint) => {
        // 1. Sync sphere mesh - immediate conversion to plain values
        const t = joint.rigidBody.translation();
        const r = joint.rigidBody.rotation();
        const pos = { x: t.x, y: t.y, z: t.z };
        const rot = { x: r.x, y: r.y, z: r.z, w: r.w };

        joint.mesh.position.set(pos.x, pos.y, pos.z);
        joint.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

        // 2. Sync bone mesh (capsule between this and parent)
        if (joint.parent && joint.boneMesh) {
          const pt = joint.parent.rigidBody.translation();
          const parentPos = { x: pt.x, y: pt.y, z: pt.z };
          const childPos = pos;

          const start = new THREE.Vector3(parentPos.x, parentPos.y, parentPos.z);
          const end = new THREE.Vector3(childPos.x, childPos.y, childPos.z);

          const direction = new THREE.Vector3().subVectors(end, start);
          const length = direction.length();

          joint.boneMesh.position.copy(start).add(direction.clone().multiplyScalar(0.5));
          joint.boneMesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            direction.clone().normalize()
          );
          joint.boneMesh.scale.set(1, length / 0.1, 1); // 0.1 is base capsule height
        }
      });
    } catch (error) {
      Logger.error('RagdollBuilder: Failed to sync visuals', error);
    }
  }

  public resetToSpawn(spawnPoint: THREE.Vector3): void {
    this.joints.forEach((joint) => {
      joint.rigidBody.setTranslation({ x: spawnPoint.x, y: spawnPoint.y, z: spawnPoint.z }, true);
      joint.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      joint.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    });
    this.syncVisuals();
  }

  public cleanup(): void {
    this.joints.forEach((joint) => {
      this.scene.remove(joint.mesh);
      joint.mesh.geometry.dispose();
      (joint.mesh.material as THREE.Material).dispose();

      if (joint.boneMesh) {
        this.scene.remove(joint.boneMesh);
        joint.boneMesh.geometry.dispose();
        (joint.boneMesh.material as THREE.Material).dispose();
      }

            try {
        this.world.removeRigidBody(joint.rigidBody);
      } catch (error) {
        // Body might already be gone or world invalidated
        // FIXED: Changed from Logger.debug to console.warn
        console.warn('Failed to remove rigid body during cleanup safely caught:', error);
      }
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
      if (!parent.rigidBody || !rigidBody) {
        throw new Error(`RagdollBuilder: Cannot create joint ${config.name} - bodies not instantiated`);
      }
      if (parent.rigidBody === rigidBody) {
        throw new Error(`RagdollBuilder: Cannot create joint ${config.name} - Body A and Body B are the same`);
      }

      // Create a spherical joint as a common default for multi-DOF humanoid joints
      const jointParams = RAPIER.JointData.spherical(
        { x: 0, y: 0.05, z: 0 }, // anchor on parent
        { x: 0, y: -0.05, z: 0 } // anchor on child
      );
      this.world.createImpulseJoint(jointParams, parent.rigidBody, rigidBody, true);
    }

    return { config, rigidBody, collider, mesh, boneMesh, parent };
  }
}

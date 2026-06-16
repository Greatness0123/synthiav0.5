/**
 * Builds a physical ragdoll from a body type configuration.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BodyTypeConfig, JointConfig } from '../../constants/bodyTypes';
import { PhysicsEngine } from './PhysicsEngine';
import { logger as Logger } from '../../utils/logger';
import { RAGDOLL_GROUP, ENVIRONMENT_GROUP, getCollisionMask } from '../../constants/physics';

export interface RagdollJoint {
  config: JointConfig;
  rigidBody: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
  impulseJoint?: RAPIER.ImpulseJoint;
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

    let buildFailed = false;

    try {
      this.cleanup();

      const joints = new Map<string, RagdollJoint>();
      let jointConfigs = config.joints;

      if (simplified && config.id === 'humanoid') {
        const simplifiedJointNames = [
          'root', 'pelvis', 'spine', 'chest', 'neck', 'head',
          'left_shoulder', 'left_elbow', 'left_wrist',
          'right_shoulder', 'right_elbow', 'right_wrist',
          'left_hip', 'left_knee', 'left_ankle',
          'right_hip', 'right_knee', 'right_ankle'
        ];

        jointConfigs = (config.joints || [])
          .filter(j => simplifiedJointNames.includes(j.name))
          .map(j => {
            let parent = j.parent;
            let totalOffset = new THREE.Vector3(...j.offset);
            while (parent && !simplifiedJointNames.includes(parent)) {
              const parentConfig = config.joints.find(c => c.name === parent);
              if (parentConfig) {
                totalOffset.add(new THREE.Vector3(...parentConfig.offset));
                parent = parentConfig.parent;
              } else {
                break;
              }
            }
            return { ...j, parent, offset: [totalOffset.x, totalOffset.y, totalOffset.z] as [number, number, number] };
          });
      }

      let configsToProcess = [...jointConfigs];
      let iterations = 0;
      const maxIterations = configsToProcess.length * 4;

      while (configsToProcess.length > 0 && iterations < maxIterations) {
        iterations++;
        const current = configsToProcess.shift();
        if (!current) continue;

        const meetsDependencies = !current.parent || joints.has(current.parent);

        if (meetsDependencies) {
          if (buildId !== this.currentBuildId) return joints;
          try {
            const joint = this.createJoint(current, joints, spawnPoint);
            joints.set(current.name, joint);
          } catch (error: any) {
            buildFailed = true;
            Logger.error(`RagdollBuilder: Failed to create joint ${current.name}. Reason: ${error.message}`, error);
          }
        } else {
          configsToProcess.push(current);
        }
      }

      if (configsToProcess.length > 0) {
        buildFailed = true;
        Logger.error(`RagdollBuilder: ${configsToProcess.length} structural connections skipped due to dependency failures.`);
      }

      if (buildId === this.currentBuildId) {
        if (!buildFailed && joints.size > 0) {
          try {
            const eq = this.physicsEngine.getEventQueue();
            for (let i = 0; i < 3; i++) {
              this.world.step(eq);
            }
            joints.forEach((j) => {
              if (j.rigidBody && j.rigidBody.isValid()) {
                j.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
                j.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
              }
            });
          } catch (e) {
            Logger.warn('RagdollBuilder: post-build settle failed', e);
          }

          this.joints = joints;
          (window as any).__SYNTHIA_JOINTS_COUNT__ = joints.size;
          this.physicsEngine.setReady(true);
        } else {
          this.physicsEngine.setReady(false);
        }
      }
      return joints;
    } finally {
      if (buildId === this.currentBuildId) {
        this.physicsEngine.setMutating(false);
      }
    }
  }

  /**
   * Applies joint targets using the low-level raw set API.
   * This is necessary because the Rapier JS high-level API for Spherical joints
   * is missing motor configuration methods in this version (0.19.3).
   * Numeric axis indices for 3D joints: 0-2 = Linear, 3-5 = Angular (X, Y, Z).
   */
  public applyJointTargets(targets: Record<string, number | [number, number, number]>): void {
    const rawSet = (this.world.impulseJoints as any).raw;
    this.joints.forEach((joint, name) => {
      if (!joint.impulseJoint || !joint.impulseJoint.isValid()) return;
      const target = targets[name];
      if (target === undefined) return;

      const stiffness = joint.config.kp || 150;
      const damping = joint.config.kd || 12;
      const handle = joint.impulseJoint.handle;

      const type = joint.impulseJoint.type();
      if (type === RAPIER.JointType.Spherical) {
        if (Array.isArray(target) && target.length === 3) {
          const e = new THREE.Euler(target[0], target[1], target[2]);
          rawSet.jointConfigureMotorPosition(handle, 3, e.x, stiffness, damping);
          rawSet.jointConfigureMotorPosition(handle, 4, e.y, stiffness, damping);
          rawSet.jointConfigureMotorPosition(handle, 5, e.z, stiffness, damping);
        }
      } else if (type === RAPIER.JointType.Revolute) {
        if (typeof target === 'number') {
          // Revolute joints typically use axis 0 for their single DOF
          rawSet.jointConfigureMotorPosition(handle, 0, target, stiffness, damping);
        }
      }
    });
  }

  public setMode(mode: 'rigid' | 'ragdoll'): void {
    const rawSet = (this.world.impulseJoints as any).raw;
    this.joints.forEach(joint => {
      if (!joint.impulseJoint || !joint.impulseJoint.isValid()) return;
      const stiffness = mode === 'rigid' ? (joint.config.kp || 150) : 0;
      const damping = mode === 'rigid' ? (joint.config.kd || 12) : 5;
      const handle = joint.impulseJoint.handle;

      const type = joint.impulseJoint.type();
      if (type === RAPIER.JointType.Spherical) {
        rawSet.jointConfigureMotorPosition(handle, 3, 0, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 4, 0, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 5, 0, stiffness, damping);
      } else if (type === RAPIER.JointType.Revolute) {
        rawSet.jointConfigureMotorPosition(handle, 0, 0, stiffness, damping);
      }
    });
  }

  public getJointState(): Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> {
    const state: Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> = {};
    this.joints.forEach((joint, name) => {
      if (!joint.rigidBody || !joint.rigidBody.isValid()) return;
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
        if (!joint.rigidBody || !joint.rigidBody.isValid()) return;

        const t = joint.rigidBody.translation();
        const r = joint.rigidBody.rotation();

        joint.mesh.position.set(t.x, t.y, t.z);
        joint.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      });
    } catch (error) {
      Logger.error('RagdollBuilder: Failed to sync visuals', error);
    }
  }

  public cleanup(): void {
    this.joints.forEach((joint) => {
      this.scene.remove(joint.mesh);
      joint.mesh.geometry.dispose();
      (joint.mesh.material as THREE.Material).dispose();

      try {
        if (joint.rigidBody && joint.rigidBody.isValid()) {
          this.world.removeRigidBody(joint.rigidBody);
        }
      } catch (error) {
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
    const offset = new THREE.Vector3(...config.offset);

    // World position of the joint itself
    const jointWorldPos = parent
      ? this.getJointWorldPosition(parent).add(offset)
      : spawnPoint.clone().add(offset);

    // For root, we create a kinematic body at the joint position
    if (config.name === 'root') {
      const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(jointWorldPos.x, jointWorldPos.y, jointWorldPos.z);
      const rigidBody = this.world.createRigidBody(rbDesc);
      const colDesc = RAPIER.ColliderDesc.ball(0.02)
        .setCollisionGroups(getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP));
      const collider = this.world.createCollider(colDesc, rigidBody);

      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.02),
        new THREE.MeshStandardMaterial({ color: 0xff0000 })
      );
      this.scene.add(mesh);
      mesh.position.copy(jointWorldPos);

      return { config, rigidBody, collider, mesh, parent };
    }

    // Every other joint represents a BONE extending from parent joint to this joint
    const parentJointPos = parent ? this.getJointWorldPosition(parent) : spawnPoint;
    const boneVec = new THREE.Vector3().subVectors(jointWorldPos, parentJointPos);
    const boneLen = boneVec.length();
    const boneCenter = new THREE.Vector3().addVectors(parentJointPos, jointWorldPos).multiplyScalar(0.5);

    // Calculate initial rotation to align bone with direction vector
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), boneVec.clone().normalize());

    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(boneCenter.x, boneCenter.y, boneCenter.z)
      .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w })
      .setLinearDamping(0.8)
      .setAngularDamping(0.8);

    const rigidBody = this.world.createRigidBody(rbDesc);

    const thickness = config.category === 'extremity' ? 0.005 : 0.015;
    // Rapier capsules are along Y axis by default, halfHeight is half the distance between centers of hemispherical ends
    const halfHeight = Math.max(0.01, (boneLen / 2) - thickness);
    const colDesc = RAPIER.ColliderDesc.capsule(halfHeight, thickness)
      .setCollisionGroups(getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP));

    // Collider is now naturally aligned because we rotated the rigid body
    const collider = this.world.createCollider(colDesc, rigidBody);

    const meshGeo = new THREE.CapsuleGeometry(thickness, Math.max(0.001, boneLen - 2 * thickness), 4, 8);
    const meshMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const mesh = new THREE.Mesh(meshGeo, meshMat);
    mesh.quaternion.copy(quaternion);
    mesh.position.copy(boneCenter);
    this.scene.add(mesh);

    let impulseJoint: RAPIER.ImpulseJoint | undefined;

    if (parent) {
      // anchor1: offset from parent bone center to the joint
      // anchor2: offset from current bone center to the joint
      // The joint is at parentJointPos
      const parentBoneCenter = parent.mesh.position;
      const anchor1 = new THREE.Vector3().subVectors(parentJointPos, parentBoneCenter);
      const anchor2 = new THREE.Vector3().subVectors(parentJointPos, boneCenter);

      let jointData: RAPIER.JointData;
      if (config.dof === 0) {
        jointData = RAPIER.JointData.fixed(anchor1, anchor2, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0, w: 1 });
      } else if (config.dof === 1) {
        jointData = RAPIER.JointData.revolute(anchor1, anchor2, { x: 1, y: 0, z: 0 });
      } else {
        jointData = RAPIER.JointData.spherical(anchor1, anchor2);
      }

      impulseJoint = this.world.createImpulseJoint(jointData, parent.rigidBody, rigidBody, true);

      if (config.dof > 0) {
        const stiffness = config.kp || 150;
        const damping = config.kd || 12;
        const rawSet = (this.world.impulseJoints as any).raw;
        const handle = impulseJoint.handle;

        const type = impulseJoint.type();
        if (type === RAPIER.JointType.Spherical) {
          rawSet.jointConfigureMotorPosition(handle, 3, 0, stiffness, damping);
          rawSet.jointConfigureMotorPosition(handle, 4, 0, stiffness, damping);
          rawSet.jointConfigureMotorPosition(handle, 5, 0, stiffness, damping);
        } else if (type === RAPIER.JointType.Revolute) {
          rawSet.jointConfigureMotorPosition(handle, 0, 0, stiffness, damping);
        }
      }
    }

    return { config, rigidBody, collider, mesh, impulseJoint, parent };
  }

  /**
   * Applies an external impulse to a specific part of the ragdoll for testing recovery.
   */
  public push(partName: string, impulse: THREE.Vector3): void {
    const part = this.joints.get(partName);
    if (part && part.rigidBody && part.rigidBody.isValid()) {
      part.rigidBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
    }
  }

  private getJointWorldPosition(joint: RagdollJoint): THREE.Vector3 {
    // A joint's world position is at the END of its bone
    // For root, it's just the body position
    if (joint.config.name === 'root') {
      const t = joint.rigidBody.translation();
      return new THREE.Vector3(t.x, t.y, t.z);
    }

    // For others, the bone extends from parent joint to this joint.
    // The rigid body is at the center of the bone.
    // jointPos = boneCenter + boneVec/2
    const t = joint.rigidBody.translation();
    const r = joint.rigidBody.rotation();
    const boneCenter = new THREE.Vector3(t.x, t.y, t.z);
    const boneDir = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));

    // We need the bone length. We can get it from config.offset
    const boneLen = new THREE.Vector3(...joint.config.offset).length();
    // Use clone to avoid modifying boneCenter in place
    return boneCenter.clone().add(boneDir.clone().multiplyScalar(boneLen / 2));
  }
}

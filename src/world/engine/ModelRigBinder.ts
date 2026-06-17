/**
 * Binds physics to a rigged humanoid model (x-bot.glb).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsEngine } from './PhysicsEngine';
import { logger as Logger } from '../../utils/logger';
import { RAGDOLL_GROUP, ENVIRONMENT_GROUP, getCollisionMask } from '../../constants/physics';
import { BODY_TYPE_CONFIGS } from '../../constants/bodyTypes';
import { synthiaToast } from '../../components/ui/Toast';

export interface BoundBone {
  bone: THREE.Bone;
  rigidBody: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  impulseJoint?: RAPIER.ImpulseJoint;
  category: 'spine' | 'limb' | 'extremity';
  name: string;
}

export class ModelRigBinder {
  private physicsEngine: PhysicsEngine;
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private modelRoot: THREE.Group | null = null;
  private skeleton: THREE.Skeleton | null = null;
  private boundBones: Map<string, BoundBone> = new Map();
  private boneMap: Map<string, THREE.Bone> = new Map();
  private isLoaded: boolean = false;

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
    this.world = physicsEngine.getWorld();
    this.scene = scene;
  }

  private normalizeName(name: string): string {
    return name.replace(/:/g, '').toLowerCase();
  }

  private isTerminal(bone: THREE.Bone): boolean {
    const name = bone.name.toLowerCase();
    if (name.endsWith('_end') || name.endsWith('top_end')) return true;

    // Mixamo finger terminals: Thumb4, Index4, Middle4, Ring4, Pinky4
    const fingerTerminals = ['thumb4', 'index4', 'middle4', 'ring4', 'pinky4'];
    if (fingerTerminals.some(t => name.includes(t))) return true;

    // Verify by child count if it's potentially a pinky4 or similar
    if (bone.children.length === 0) return true;

    return false;
  }

  private getCategory(name: string): 'spine' | 'limb' | 'extremity' {
    const n = name.toLowerCase();
    if (n.includes('spine') || n.includes('neck') || n.includes('head') || n.includes('hips')) return 'spine';
    if (n.includes('hand') || n.includes('thumb') || n.includes('index') || n.includes('middle') || n.includes('ring') || n.includes('pinky') || n.includes('toe')) return 'extremity';
    return 'limb';
  }

  public async loadAndBind(spawnPoint: THREE.Vector3): Promise<boolean> {
    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      this.cleanup();

      const loader = new GLTFLoader();
      const gltf = await new Promise<any>((resolve, reject) => {
        loader.load(
          '/models/x-bot.glb',
          resolve,
          undefined,
          (err) => {
            Logger.error('ModelRigBinder: Failed to load x-bot.glb', err);
            synthiaToast.error("Model file not found — place x-bot.glb in public/models/");
            reject(err);
          }
        );
      });

      this.modelRoot = gltf.scene;
      this.scene.add(this.modelRoot!);
      this.modelRoot!.position.copy(spawnPoint);

      // Find SkinnedMesh and Skeleton
      let skinnedMesh: THREE.SkinnedMesh | null = null;
      this.modelRoot!.traverse((child) => {
        if ((child as any).isSkinnedMesh) {
          skinnedMesh = child as THREE.SkinnedMesh;
        }
      });

      if (!skinnedMesh) {
        throw new Error('ModelRigBinder: No SkinnedMesh found in model');
      }

      this.skeleton = (skinnedMesh as THREE.SkinnedMesh).skeleton;
      this.boneMap.clear();
      this.skeleton.bones.forEach((bone) => {
        this.boneMap.set(this.normalizeName(bone.name), bone);
      });

      // Update matrices for T-pose measurements
      this.modelRoot!.updateMatrixWorld(true);

      // Bind physics
      await this.createPhysicsBodies();

      this.isLoaded = true;
      this.physicsEngine.setReady(true);
      return true;
    } catch (error) {
      Logger.error('ModelRigBinder: Binding failed', error);
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  private async createPhysicsBodies(): Promise<void> {
    if (!this.skeleton) return;

    // 1. Create Hips (Root)
    const hipsBone = this.boneMap.get('mixamorighips');
    if (!hipsBone) throw new Error('ModelRigBinder: mixamorigHips not found');

    const hipsWorldPos = new THREE.Vector3();
    hipsBone.getWorldPosition(hipsWorldPos);

    const hipsRbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(hipsWorldPos.x, hipsWorldPos.y, hipsWorldPos.z);
    const hipsRb = this.world.createRigidBody(hipsRbDesc);
    const hipsColDesc = RAPIER.ColliderDesc.ball(0.08)
      .setCollisionGroups(getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP));
    const hipsCol = this.world.createCollider(hipsColDesc, hipsRb);

    this.boundBones.set('mixamorighips', {
      bone: hipsBone,
      rigidBody: hipsRb,
      collider: hipsCol,
      category: 'spine',
      name: 'mixamorighips'
    });

    // 2. Traverse hierarchy and create bones
    // We'll use a queue to ensure parents are created before children
    const queue: THREE.Bone[] = [hipsBone];
    const visited = new Set<THREE.Bone>();

    while (queue.length > 0) {
      const parentBone = queue.shift()!;
      if (visited.has(parentBone)) continue;
      visited.add(parentBone);

      for (const child of parentBone.children) {
        if (!(child as any).isBone) continue;
        const childBone = child as THREE.Bone;

        if (this.isTerminal(childBone)) {
          Logger.info(`ModelRigBinder: Skipping terminal bone ${childBone.name}`);
          continue;
        }

        await this.bindBoneSegment(parentBone, childBone);
        queue.push(childBone);
      }
    }

    Logger.info(`ModelRigBinder: Bound ${this.boundBones.size} bones to physics`);
  }

  private async bindBoneSegment(parentBone: THREE.Bone, childBone: THREE.Bone): Promise<void> {
    const parentBound = this.boundBones.get(this.normalizeName(parentBone.name));
    if (!parentBound) return;

    const startPos = new THREE.Vector3();
    const endPos = new THREE.Vector3();
    parentBone.getWorldPosition(startPos);
    childBone.getWorldPosition(endPos);

    const boneVec = new THREE.Vector3().subVectors(endPos, startPos);
    const boneLen = boneVec.length();
    if (boneLen < 0.001) return;

    const boneDir = boneVec.clone().normalize();
    const boneCenter = new THREE.Vector3().addVectors(startPos, endPos).multiplyScalar(0.5);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), boneDir);

    const category = this.getCategory(childBone.name);
    const thickness = category === 'extremity' ? 0.005 : 0.015;

    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(boneCenter.x, boneCenter.y, boneCenter.z)
      .setRotation(quaternion)
      .setLinearDamping(0.8)
      .setAngularDamping(0.8);

    const rigidBody = this.world.createRigidBody(rbDesc);
    const halfHeight = Math.max(0.01, (boneLen / 2) - thickness);
    const colDesc = RAPIER.ColliderDesc.capsule(halfHeight, thickness)
      .setCollisionGroups(getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP));
    const collider = this.world.createCollider(colDesc, rigidBody);

    // Create Joint
    const anchor1 = new THREE.Vector3().subVectors(startPos, startPos); // parentBoneCenter is startPos? No.
    // Actually, parent rigid body might not be at startPos.
    // Hips is at startPos. But subsequent bones are centered.

    const parentRbPos = parentBound.rigidBody.translation();
    const parentRbCenter = new THREE.Vector3(parentRbPos.x, parentRbPos.y, parentRbPos.z);

    const jointPos = startPos.clone();
    const locAnchor1 = new THREE.Vector3().subVectors(jointPos, parentRbCenter);
    const locAnchor2 = new THREE.Vector3().subVectors(jointPos, boneCenter);

    const jointData = RAPIER.JointData.spherical(locAnchor1, locAnchor2);
    const impulseJoint = this.world.createImpulseJoint(jointData, parentBound.rigidBody, rigidBody, true);

    // Configure Motor
    const config = BODY_TYPE_CONFIGS.humanoid.joints.find(j => this.normalizeName(j.name) === this.normalizeName(childBone.name)) || {
      kp: category === 'spine' ? 200 : (category === 'limb' ? 150 : 50),
      kd: category === 'spine' ? 20 : (category === 'limb' ? 15 : 5)
    };

    const rawSet = (this.world.impulseJoints as any).raw;
    const handle = impulseJoint.handle;
    rawSet.jointConfigureMotorPosition(handle, 3, 0, config.kp, config.kd);
    rawSet.jointConfigureMotorPosition(handle, 4, 0, config.kp, config.kd);
    rawSet.jointConfigureMotorPosition(handle, 5, 0, config.kp, config.kd);

    this.boundBones.set(this.normalizeName(childBone.name), {
      bone: childBone,
      rigidBody,
      collider,
      impulseJoint,
      category,
      name: childBone.name
    });
  }

  public syncVisuals(): void {
    if (!this.isLoaded || !this.skeleton) return;

    this.boundBones.forEach((bound) => {
      const rb = bound.rigidBody;
      if (!rb.isValid()) return;

      const t = rb.translation();
      const r = rb.rotation();

      // We need to set the bone's position and rotation in its parent's local space.
      // Or we can update the bone's world matrix directly if Three.js allows.
      // Standard way: update .position and .quaternion and let Three.js handle it.

      const worldPos = new THREE.Vector3(t.x, t.y, t.z);
      const worldQuat = new THREE.Quaternion(r.x, r.y, r.z, r.w);

      if (bound.bone.parent) {
        const parentWorldPos = new THREE.Vector3();
        const parentWorldQuat = new THREE.Quaternion();
        const parentWorldScale = new THREE.Vector3();
        bound.bone.parent.matrixWorld.decompose(parentWorldPos, parentWorldQuat, parentWorldScale);

        const localPos = worldPos.clone().sub(parentWorldPos).applyQuaternion(parentWorldQuat.clone().invert());
        const localQuat = parentWorldQuat.clone().invert().multiply(worldQuat);

        bound.bone.position.copy(localPos);
        bound.bone.quaternion.copy(localQuat);
      } else {
        // Root bone (hips) relative to modelRoot
        if (this.modelRoot) {
           const rootWorldPos = new THREE.Vector3();
           const rootWorldQuat = new THREE.Quaternion();
           const rootWorldScale = new THREE.Vector3();
           this.modelRoot.matrixWorld.decompose(rootWorldPos, rootWorldQuat, rootWorldScale);

           const localPos = worldPos.clone().sub(rootWorldPos).applyQuaternion(rootWorldQuat.clone().invert());
           const localQuat = rootWorldQuat.clone().invert().multiply(worldQuat);

           bound.bone.position.copy(localPos);
           bound.bone.quaternion.copy(localQuat);
        }
      }
    });

    // SkinnedMesh normally updates its skeleton in the render loop,
    // but we can force it if needed.
  }

  public setMode(mode: 'rigid' | 'ragdoll'): void {
    const rawSet = (this.world.impulseJoints as any).raw;
    this.boundBones.forEach(bound => {
      if (!bound.impulseJoint || !bound.impulseJoint.isValid()) return;

      const config = BODY_TYPE_CONFIGS.humanoid.joints.find(j => this.normalizeName(j.name) === this.normalizeName(bound.name)) || {
        kp: bound.category === 'spine' ? 200 : (bound.category === 'limb' ? 150 : 50),
        kd: bound.category === 'spine' ? 20 : (bound.category === 'limb' ? 15 : 5)
      };

      const stiffness = mode === 'rigid' ? config.kp : 0;
      const damping = mode === 'rigid' ? config.kd : 5;
      const handle = bound.impulseJoint.handle;

      rawSet.jointConfigureMotorPosition(handle, 3, 0, stiffness, damping);
      rawSet.jointConfigureMotorPosition(handle, 4, 0, stiffness, damping);
      rawSet.jointConfigureMotorPosition(handle, 5, 0, stiffness, damping);
    });
  }

  public getJointState(): Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> {
    const state: Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> = {};
    this.boundBones.forEach((bound, name) => {
      if (!bound.rigidBody.isValid()) return;
      const pos = bound.rigidBody.translation();
      const rot = bound.rigidBody.rotation();
      state[name] = {
        position: [pos.x, pos.y, pos.z],
        rotation: [rot.x, rot.y, rot.z, rot.w],
      };
    });
    return state;
  }

  /**
   * Applies an external impulse to a specific part of the model for testing recovery.
   */
  public push(partName: string, impulse: THREE.Vector3): void {
    const bound = this.boundBones.get(this.normalizeName(partName));
    if (bound && bound.rigidBody.isValid()) {
      bound.rigidBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
    }
  }

  public applyJointTargets(targets: Record<string, number | [number, number, number]>): void {
    const rawSet = (this.world.impulseJoints as any).raw;
    this.boundBones.forEach((bound, name) => {
      if (!bound.impulseJoint || !bound.impulseJoint.isValid()) return;
      const target = targets[name] || targets[this.normalizeName(name)];
      if (target === undefined) return;

      const config = BODY_TYPE_CONFIGS.humanoid.joints.find(j => this.normalizeName(j.name) === this.normalizeName(bound.name)) || {
        kp: bound.category === 'spine' ? 200 : (bound.category === 'limb' ? 150 : 50),
        kd: bound.category === 'spine' ? 20 : (bound.category === 'limb' ? 15 : 5)
      };

      const handle = bound.impulseJoint.handle;
      if (Array.isArray(target) && target.length === 3) {
        const e = new THREE.Euler(target[0], target[1], target[2]);
        rawSet.jointConfigureMotorPosition(handle, 3, e.x, config.kp, config.kd);
        rawSet.jointConfigureMotorPosition(handle, 4, e.y, config.kp, config.kd);
        rawSet.jointConfigureMotorPosition(handle, 5, e.z, config.kp, config.kd);
      }
    });
  }

  public getHeadTransform(): { position: THREE.Vector3, quaternion: THREE.Quaternion } | null {
    const headBound = this.boundBones.get('mixamorighead');
    if (!headBound || !headBound.rigidBody.isValid()) return null;

    const t = headBound.rigidBody.translation();
    const r = headBound.rigidBody.rotation();
    return {
      position: new THREE.Vector3(t.x, t.y, t.z),
      quaternion: new THREE.Quaternion(r.x, r.y, r.z, r.w)
    };
  }

  public cleanup(): void {
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      this.modelRoot.traverse((child) => {
        if ((child as any).isMesh) {
          (child as THREE.Mesh).geometry.dispose();
          if (Array.isArray((child as THREE.Mesh).material)) {
            ((child as THREE.Mesh).material as THREE.Material[]).forEach(m => m.dispose());
          } else {
            ((child as THREE.Mesh).material as THREE.Material).dispose();
          }
        }
      });
      this.modelRoot = null;
    }

    this.boundBones.forEach((bound) => {
      try {
        if (bound.rigidBody.isValid()) {
          this.world.removeRigidBody(bound.rigidBody);
        }
      } catch (e) {
        console.warn('ModelRigBinder: Error removing rigid body', e);
      }
    });

    this.boundBones.clear();
    this.boneMap.clear();
    this.isLoaded = false;
  }
}

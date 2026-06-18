/**
 * Clean rewrite of humanoid physics binding system.
 * Rebuilds step-by-step from scratch with explicit verification at each stage.
 *
 * STEP A: Load model, extract bones in bind pose, render debug spheres.
 * No physics created yet - purely visual verification of bone positions.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsEngine } from './PhysicsEngine';
import { logger as Logger } from '../../utils/logger';
import { synthiaToast } from '../../components/ui/Toast';
import { RAGDOLL_GROUP, ENVIRONMENT_GROUP, getCollisionMask } from '../../constants/physics';

interface BoneInfo {
  bone: THREE.Bone;
  worldPosition: THREE.Vector3;
  name: string;
}

export class HumanoidPhysicsBinder {
  private physicsEngine: PhysicsEngine;
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private modelRoot: THREE.Group | null = null;
  private skeleton: THREE.Skeleton | null = null;
  private skinnedMesh: THREE.SkinnedMesh | null = null;
  private boneInfoMap: Map<string, BoneInfo> = new Map();
  private debugSpheres: Map<string, THREE.Mesh> = new Map();
  private isLoaded: boolean = false;

  // Build state tracking
  private buildStep: 'A' | 'B' | 'C' | 'D' | null = null;
  private rigidBodies: Map<string, RAPIER.RigidBody> = new Map();
  private colliders: Map<string, RAPIER.Collider> = new Map();
  private joints: Map<string, RAPIER.ImpulseJoint> = new Map();

  // Configuration
  private currentStiffness: number = 0;
  private currentDamping: number = 0;
  private gravity: number = -9.81;
  private friction: number = 0.5;

  // Camera orientation vectors (bind pose)
  private upVector: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private forwardVector: THREE.Vector3 = new THREE.Vector3(0, 0, 1);

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
    this.world = physicsEngine.getWorld();
    this.scene = scene;
  }

  /**
   * STEP A: Load model, read bones in bind pose, render debug spheres.
   * No physics created. Purely visual.
   */
  public async loadAndVisualizeBindPose(spawnPoint: THREE.Vector3): Promise<boolean> {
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
            Logger.error('HumanoidPhysicsBinder: Failed to load x-bot.glb', err);
            synthiaToast.error("Model file not found — place x-bot.glb in public/models/");
            reject(err);
          }
        );
      });

      // Bind to a local, non-null typed reference. `this.modelRoot` is a
      // nullable field, so TS can't carry the "just assigned" narrowing
      // across subsequent statements/closures — using a local const avoids
      // the spurious "possibly null" errors below while keeping the field
      // in sync for the rest of the class.
      const modelRoot: THREE.Group = gltf.scene;
      this.modelRoot = modelRoot;
      this.scene.add(modelRoot);
      modelRoot.position.copy(spawnPoint);

      // Find SkinnedMesh and Skeleton
      modelRoot.traverse((child) => {
        if ((child as any).isSkinnedMesh) {
          this.skinnedMesh = child as THREE.SkinnedMesh;
        }
      });

      if (!this.skinnedMesh) {
        throw new Error('HumanoidPhysicsBinder: No SkinnedMesh found in model');
      }

      this.skeleton = this.skinnedMesh.skeleton;
      if (!this.skeleton || this.skeleton.bones.length === 0) {
        throw new Error('HumanoidPhysicsBinder: Skeleton has no bones');
      }

      // Update world matrices to get correct world positions of bones
      modelRoot.updateMatrixWorld(true);

      // Extract bone positions in bind pose
      this.extractBonePositions();

      // Calculate camera orientation vectors from bind pose
      this.calculateCameraVectors();

      // Render debug spheres at bone positions
      this.renderDebugSpheres();

      this.buildStep = 'A';
      this.isLoaded = true;
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP A Complete: Loaded model with ${this.boneInfoMap.size} bones. Render debug spheres to verify bone positions.`);
      return true;
    } catch (error) {
      Logger.error('HumanoidPhysicsBinder STEP A: Failed', error);
      synthiaToast.error('STEP A failed: Model loading or bone extraction error');
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  /**
   * Calculate camera up and forward vectors empirically from bind pose
   */
  private calculateCameraVectors(): void {
    if (!this.skeleton) return;

    let headPos: THREE.Vector3 | null = null;
    let neckPos: THREE.Vector3 | null = null;
    let leftArmPos: THREE.Vector3 | null = null;
    let rightArmPos: THREE.Vector3 | null = null;

    for (const bone of this.skeleton.bones) {
      const name = bone.name.toLowerCase();
      const worldPos = new THREE.Vector3();
      bone.getWorldPosition(worldPos);

      if (name.includes('head')) headPos = worldPos.clone();
      if (name.includes('neck')) neckPos = worldPos.clone();
      if (name.includes('leftarm') && !name.includes('forearm')) leftArmPos = worldPos.clone();
      if (name.includes('rightarm') && !name.includes('forearm')) rightArmPos = worldPos.clone();
    }

    if (headPos && neckPos) {
      this.upVector.subVectors(headPos, neckPos).normalize();
    } else {
      this.upVector.set(0, 1, 0);
    }

    if (leftArmPos && rightArmPos && headPos && neckPos) {
      const armVec = new THREE.Vector3().subVectors(rightArmPos, leftArmPos).normalize();
      this.forwardVector.crossVectors(armVec, this.upVector).normalize();
    } else {
      this.forwardVector.set(0, 0, 1);
    }

    Logger.info(`HumanoidPhysicsBinder: Calculated camera vectors - Up: [${this.upVector.x.toFixed(2)}, ${this.upVector.y.toFixed(2)}, ${this.upVector.z.toFixed(2)}], Forward: [${this.forwardVector.x.toFixed(2)}, ${this.forwardVector.y.toFixed(2)}, ${this.forwardVector.z.toFixed(2)}]`);
  }

  /**
   * Extract bone positions in bind pose
   */
  private extractBonePositions(): void {
    if (!this.skeleton) return;

    this.boneInfoMap.clear();

    for (const bone of this.skeleton.bones) {
      // Skip terminal bones
      if (this.isTerminal(bone)) {
        continue;
      }

      const worldPos = new THREE.Vector3();
      bone.getWorldPosition(worldPos);

      // Canonical name: lower case, colons removed
      const canonicalName = bone.name.toLowerCase().replace(/:/g, '');

      this.boneInfoMap.set(canonicalName, {
        bone,
        worldPosition: worldPos.clone(),
        name: canonicalName,
      });
    }

    Logger.info(`HumanoidPhysicsBinder: Extracted ${this.boneInfoMap.size} non-terminal bones. Canonical names: ${Array.from(this.boneInfoMap.keys()).join(', ')}`);
  }

  /**
   * Render debug spheres at each bone position
   */
  public renderDebugSpheres(show: boolean = false): void {
    this.debugSpheres.forEach(sphere => {
      this.scene.remove(sphere);
      (sphere.geometry as THREE.BufferGeometry).dispose();
      (sphere.material as THREE.Material).dispose();
    });
    this.debugSpheres.clear();

    if (!show) return;

    this.boneInfoMap.forEach((boneInfo, boneName) => {
      const geometry = new THREE.SphereGeometry(0.02, 8, 8);
      const material = new THREE.MeshStandardMaterial({
        color: 0xaaaaaa,
        transparent: true,
        opacity: 0.5,
      });

      const sphere = new THREE.Mesh(geometry, material);
      sphere.position.copy(boneInfo.worldPosition);
      this.scene.add(sphere);

      this.debugSpheres.set(boneName, sphere);
    });

    Logger.info(`HumanoidPhysicsBinder: Rendered ${this.debugSpheres.size} debug spheres`);
  }

  /**
   * Check if a bone is terminal (end effector with no children)
   */
  private isTerminal(bone: THREE.Bone): boolean {
    const name = bone.name.toLowerCase();

    // Skip finger/toe terminals
    const fingerToeTerminals = ['thumb4', 'index4', 'middle4', 'ring4', 'pinky4', 'index_tip', 'middle_tip'];
    if (fingerToeTerminals.some(t => name.includes(t))) return true;

    // Skip explicit end markers
    if (name.endsWith('_end') || name.endsWith('end')) return true;

    // End effectors have no children
    if (bone.children.length === 0) return true;

    return false;
  }

  /**
   * STEP B: Create rigid bodies and colliders only (no joints yet).
   * Bodies should fall independently under gravity.
   */
  public async createRigidBodiesAndColliders(): Promise<boolean> {
    if (!this.isLoaded) {
      Logger.error('HumanoidPhysicsBinder STEP B: Model not loaded. Run loadAndVisualizeBindPose first.');
      return false;
    }

    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      // Clear previous physics if any
      this.rigidBodies.clear();
      this.colliders.clear();

      this.boneInfoMap.forEach((boneInfo) => {
        const boneName = boneInfo.name;
        const pos = boneInfo.worldPosition;
        const bone = boneInfo.bone;

        // Find child bone to calculate bone length and direction
        let boneLength = 0.1; // default
        let boneDirection = new THREE.Vector3(0, -1, 0); // default downward
        let childWorldPos: THREE.Vector3 | null = null;

        // Traverse children to find first bone child
        for (const child of bone.children) {
          if ((child as any).isBone) {
            childWorldPos = new THREE.Vector3();
            (child as THREE.Bone).getWorldPosition(childWorldPos);
            const boneVec = new THREE.Vector3().subVectors(childWorldPos, pos);
            boneLength = boneVec.length();
            if (boneLength > 0.01) {
              boneDirection = boneVec.normalize();
            }
            break;
          }
        }

        // Bone center for capsule positioning
        const boneCenterPos = childWorldPos 
          ? new THREE.Vector3().addVectors(pos, childWorldPos).multiplyScalar(0.5)
          : pos;

        // Create rotation quaternion to orient capsule along bone direction
        const quaternion = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          boneDirection
        );

        // Create rigid body at bone center with proper rotation
        const rbDesc = RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(boneCenterPos.x, boneCenterPos.y, boneCenterPos.z)
          .setRotation(quaternion)
          .setLinearDamping(0.5)
          .setAngularDamping(0.5);

        const rigidBody = this.world.createRigidBody(rbDesc);

        // Create collider
        let colDesc: RAPIER.ColliderDesc;
        const lowName = boneName.toLowerCase();

        if (lowName.includes('foot') || lowName.includes('toe')) {
          // Foot/Toe: Use BOX collider for stable support polygon
          // Approx: 0.08m wide, 0.20m long, 0.04m tall
          // Note: Box dimensions in Rapier are half-extents
          colDesc = RAPIER.ColliderDesc.cuboid(0.04, 0.02, 0.10);
        } else {
          // Standard bones: Capsule
          const capsuleHalfHeight = Math.max(0.01, (boneLength / 2) - 0.005);
          const capsuleRadius = 0.012;
          colDesc = RAPIER.ColliderDesc.capsule(capsuleHalfHeight, capsuleRadius);
        }

        const collider = this.world.createCollider(colDesc, rigidBody);

        // Set collision groups and properties
        const collisionMask = getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP);
        collider.setCollisionGroups(collisionMask);
        collider.setFriction(this.friction);

        this.rigidBodies.set(boneName, rigidBody);
        this.colliders.set(boneName, collider);

        Logger.info(`HumanoidPhysicsBinder STEP B: Created RB+Col for ${boneName}, boneLen=${boneLength.toFixed(3)}, center=[${boneCenterPos.x.toFixed(2)}, ${boneCenterPos.y.toFixed(2)}, ${boneCenterPos.z.toFixed(2)}]`);
      });

      // Run a few physics steps to let bodies settle naturally
      const eq = this.physicsEngine.getEventQueue();
      for (let i = 0; i < 3; i++) {
        this.world.step(eq);
      }

      this.buildStep = 'B';
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP B Complete: Created ${this.rigidBodies.size} rigid bodies and colliders. Bodies are falling independently under gravity.`);
      return true;
    } catch (error) {
      Logger.error('HumanoidPhysicsBinder STEP B: Failed', error);
      synthiaToast.error('STEP B failed: Rigid body/collider creation error');
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  /**
   * STEP C: Add joints connecting rigid bodies with ZERO motor force.
   * Should result in floppy ragdoll collapse under gravity.
   */
  public async createJointsWithZeroMotors(): Promise<boolean> {
    if (!this.isLoaded || this.buildStep !== 'B') {
      Logger.error('HumanoidPhysicsBinder STEP C: Must complete STEP B first');
      return false;
    }

    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      this.joints.clear();

      // Build hierarchy and connect parent->child with spherical joints
      this.boneInfoMap.forEach((boneInfo) => {
        const bone = boneInfo.bone;
        const boneName = boneInfo.name;
        const rigidBody = this.rigidBodies.get(boneName);

        if (!rigidBody) return;

        // Find parent bone by traversing up the hierarchy
        let parentBone: THREE.Bone | null = null;
        let current = bone.parent;
        while (current && !(current as any).isBone) {
          current = current.parent;
        }
        if (current && (current as any).isBone) {
          parentBone = current as THREE.Bone;
        }

        if (!parentBone) {
          Logger.info(`HumanoidPhysicsBinder STEP C: ${boneName} has no parent bone, skipping joint`);
          return; // Root bone, no parent joint
        }

        // Find parent rigid body
        const parentName = parentBone.name;
        const parentRb = this.rigidBodies.get(parentName);
        if (!parentRb) {
          Logger.info(`HumanoidPhysicsBinder STEP C: Parent ${parentName} has no rigid body, skipping joint for ${boneName}`);
          return;
        }

        // Joint position is at the child bone's world position (where parent ends and child starts)
        const jointWorldPos = boneInfo.worldPosition.clone();

        // Get current rigid body positions and calculate local anchors
        const parentRbPos = parentRb.translation();
        const parentRbCenter = new THREE.Vector3(parentRbPos.x, parentRbPos.y, parentRbPos.z);

        const childRbPos = rigidBody.translation();
        const childRbCenter = new THREE.Vector3(childRbPos.x, childRbPos.y, childRbPos.z);

        // Calculate anchor offsets from each RB center to the joint position
        const anchor1 = new THREE.Vector3().subVectors(jointWorldPos, parentRbCenter);
        const anchor2 = new THREE.Vector3().subVectors(jointWorldPos, childRbCenter);

        Logger.info(`HumanoidPhysicsBinder STEP C: Connecting ${parentName} -> ${boneName}, anchor1=[${anchor1.x.toFixed(3)}, ${anchor1.y.toFixed(3)}, ${anchor1.z.toFixed(3)}], anchor2=[${anchor2.x.toFixed(3)}, ${anchor2.y.toFixed(3)}, ${anchor2.z.toFixed(3)}]`);

        // Create spherical joint with ZERO motors (stiffness 0, damping 0)
        const jointData = RAPIER.JointData.spherical(
          { x: anchor1.x, y: anchor1.y, z: anchor1.z },
          { x: anchor2.x, y: anchor2.y, z: anchor2.z }
        );

        const impulseJoint = this.world.createImpulseJoint(
          jointData,
          parentRb,
          rigidBody,
          true
        );

        // Configure motors with ZERO stiffness and damping
        // This makes the joint purely passive - it only constrains position but doesn't drive movement
        const rawSet = (this.world.impulseJoints as any).raw;
        const handle = impulseJoint.handle;

        // For spherical joints: axes 3, 4, 5 are angular (X, Y, Z)
        rawSet.jointConfigureMotorPosition(handle, 3, 0, 0, 0); // X-axis: stiffness 0, damping 0
        rawSet.jointConfigureMotorPosition(handle, 4, 0, 0, 0); // Y-axis: stiffness 0, damping 0
        rawSet.jointConfigureMotorPosition(handle, 5, 0, 0, 0); // Z-axis: stiffness 0, damping 0

        this.joints.set(boneName, impulseJoint);
      });

      // Run physics to let ragdoll collapse
      const eq = this.physicsEngine.getEventQueue();
      for (let i = 0; i < 10; i++) {
        this.world.step(eq);
      }

      this.buildStep = 'C';
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP C Complete: Created ${this.joints.size} joints with ZERO motors. Ragdoll should now collapse naturally like a cloth doll.`);
      return true;
    } catch (error) {
      Logger.error('HumanoidPhysicsBinder STEP C: Failed', error);
      synthiaToast.error('STEP C failed: Joint creation error');
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  /**
   * STEP D: Add motor stiffness/damping, starting LOW.
   * Gradually increase to find stable range.
   */
  public async activateMotorsWithStiffnessAndDamping(
    stiffness: number,
    damping: number
  ): Promise<boolean> {
    if (!this.isLoaded || this.buildStep !== 'C') {
      Logger.error('HumanoidPhysicsBinder STEP D: Must complete STEP C first');
      return false;
    }

    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      this.currentStiffness = stiffness;
      this.currentDamping = damping;

      const rawSet = (this.world.impulseJoints as any).raw;

      this.joints.forEach((impulseJoint) => {
        if (!impulseJoint.isValid()) return;

        const handle = impulseJoint.handle;
        const targetAngle = 0; // Upright position

        // Configure motors with new stiffness and damping
        rawSet.jointConfigureMotorPosition(handle, 3, targetAngle, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 4, targetAngle, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 5, targetAngle, stiffness, damping);
      });

      // Run physics steps
      const eq = this.physicsEngine.getEventQueue();
      for (let i = 0; i < 10; i++) {
        this.world.step(eq);
      }

      this.buildStep = 'D';
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP D: Activated motors with stiffness=${stiffness}, damping=${damping}`);
      return true;
    } catch (error) {
      Logger.error('HumanoidPhysicsBinder STEP D: Failed', error);
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  /**
   * Sync visual mesh to physics bodies
   */
  public syncVisuals(): void {
    if (!this.isLoaded || !this.skeleton) return;

    // Update bone positions from rigid bodies
    this.rigidBodies.forEach((rigidBody, boneName) => {
      if (!rigidBody.isValid()) return;

      const boneInfo = this.boneInfoMap.get(boneName);
      if (!boneInfo) return;

      const bone = boneInfo.bone;
      const t = rigidBody.translation();
      const r = rigidBody.rotation();

      const worldPos = new THREE.Vector3(t.x, t.y, t.z);
      const worldQuat = new THREE.Quaternion(r.x, r.y, r.z, r.w);

      // Convert to bone's local space
      if (bone.parent) {
        const parentWorldPos = new THREE.Vector3();
        const parentWorldQuat = new THREE.Quaternion();
        const parentWorldScale = new THREE.Vector3();
        bone.parent.matrixWorld.decompose(parentWorldPos, parentWorldQuat, parentWorldScale);

        const localPos = worldPos.clone().sub(parentWorldPos).applyQuaternion(parentWorldQuat.clone().invert());
        const localQuat = parentWorldQuat.clone().invert().multiply(worldQuat);

        bone.position.copy(localPos);
        bone.quaternion.copy(localQuat);
      } else if (this.modelRoot) {
        // Root bone relative to model root
        const rootWorldPos = new THREE.Vector3();
        const rootWorldQuat = new THREE.Quaternion();
        const rootWorldScale = new THREE.Vector3();
        this.modelRoot.matrixWorld.decompose(rootWorldPos, rootWorldQuat, rootWorldScale);

        const localPos = worldPos.clone().sub(rootWorldPos).applyQuaternion(rootWorldQuat.clone().invert());
        const localQuat = rootWorldQuat.clone().invert().multiply(worldQuat);

        bone.position.copy(localPos);
        bone.quaternion.copy(localQuat);
      }
    });
  }

  /**
   * Get current joint states for debugging
   */
  public getJointState(): Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> {
    const state: Record<string, any> = {};

    this.rigidBodies.forEach((rigidBody, boneName) => {
      if (!rigidBody.isValid()) return;

      const pos = rigidBody.translation();
      const rot = rigidBody.rotation();

      state[boneName] = {
        position: [pos.x, pos.y, pos.z] as [number, number, number],
        rotation: [rot.x, rot.y, rot.z, rot.w] as [number, number, number, number],
      };
    });

    return state;
  }

  /**
   * Get head transform for camera
   */
  public getHeadTransform(): { position: THREE.Vector3, quaternion: THREE.Quaternion } | null {
    // Find head bone (usually named "mixamorigHead" or similar)
    let headBone: string | null = null;

    for (const boneName of this.boneInfoMap.keys()) {
      if (boneName.toLowerCase().includes('head')) {
        headBone = boneName;
        break;
      }
    }

    if (!headBone) return null;

    const headRb = this.rigidBodies.get(headBone);
    if (!headRb || !headRb.isValid()) return null;

    const t = headRb.translation();
    const r = headRb.rotation();

    const headPos = new THREE.Vector3(t.x, t.y, t.z);
    const headQuat = new THREE.Quaternion(r.x, r.y, r.z, r.w);

    // Dynamic up/forward based on current head orientation
    const currentUp = this.upVector.clone().applyQuaternion(headQuat);
    const currentForward = this.forwardVector.clone().applyQuaternion(headQuat);

    // Eye position: slightly above and in front
    const eyePos = headPos.clone()
      .add(currentUp.clone().multiplyScalar(0.1))
      .add(currentForward.clone().multiplyScalar(0.12));

    const lookTarget = eyePos.clone().add(currentForward.clone().multiplyScalar(10));

    // We can't easily return a single quaternion that satisfies lookAt without a reference "up"
    // So we'll let CameraManager handle the actual camera orientation using these vectors
    // or return a pre-calculated quaternion here.

    const camMatrix = new THREE.Matrix4().lookAt(eyePos, lookTarget, currentUp);
    const camQuat = new THREE.Quaternion().setFromRotationMatrix(camMatrix);

    return {
      position: eyePos,
      quaternion: camQuat,
    };
  }

  /**
   * Apply external impulse for testing recovery behavior
   */
  public push(partName: string, impulse: THREE.Vector3): void {
    const rigidBody = this.rigidBodies.get(partName);
    if (rigidBody && rigidBody.isValid()) {
      rigidBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
      Logger.info(`HumanoidPhysicsBinder: Applied impulse to ${partName}: [${impulse.x.toFixed(2)}, ${impulse.y.toFixed(2)}, ${impulse.z.toFixed(2)}]`);
    }
  }

  /**
   * Set mode (rigid vs ragdoll) by adjusting motor stiffness
   */
  public setMode(mode: 'rigid' | 'ragdoll'): void {
    if (this.buildStep !== 'D') {
      Logger.warn('HumanoidPhysicsBinder.setMode: Not in STEP D yet (motors not active)');
      return;
    }

    const rawSet = (this.world.impulseJoints as any).raw;

    if (mode === 'rigid') {
      // Re-enable motors with current stiffness/damping
      this.joints.forEach((impulseJoint) => {
        if (!impulseJoint.isValid()) return;

        const handle = impulseJoint.handle;
        rawSet.jointConfigureMotorPosition(handle, 3, 0, this.currentStiffness, this.currentDamping);
        rawSet.jointConfigureMotorPosition(handle, 4, 0, this.currentStiffness, this.currentDamping);
        rawSet.jointConfigureMotorPosition(handle, 5, 0, this.currentStiffness, this.currentDamping);
      });
    } else if (mode === 'ragdoll') {
      // Disable motors (set stiffness to 0)
      this.joints.forEach((impulseJoint) => {
        if (!impulseJoint.isValid()) return;

        const handle = impulseJoint.handle;
        rawSet.jointConfigureMotorPosition(handle, 3, 0, 0, 2); // Low damping for natural collapse
        rawSet.jointConfigureMotorPosition(handle, 4, 0, 0, 2);
        rawSet.jointConfigureMotorPosition(handle, 5, 0, 0, 2);
      });
    }

    Logger.info(`HumanoidPhysicsBinder: Set mode to ${mode}`);
  }

  /**
   * Get current build step
   */
  public getBuildStep(): string {
    return this.buildStep || 'UNINITIALIZED';
  }

  /**
   * Get current motor settings
   */
  public getMotorSettings(): { stiffness: number, damping: number, gravity: number, friction: number } {
    return {
      stiffness: this.currentStiffness,
      damping: this.currentDamping,
      gravity: this.gravity,
      friction: this.friction,
    };
  }

  /**
   * Console-accessible method to progress to the next step
   */
  public async nextStep(): Promise<boolean> {
    if (!this.isLoaded) {
      Logger.error('HumanoidPhysicsBinder: Model not loaded yet');
      return false;
    }

    const currentStep = this.buildStep;

    if (currentStep === null || currentStep === 'A') {
      Logger.info('HumanoidPhysicsBinder: Progressing A → B: Creating rigid bodies and colliders...');
      return this.createRigidBodiesAndColliders();
    } else if (currentStep === 'B') {
      Logger.info('HumanoidPhysicsBinder: Progressing B → C: Adding joints with ZERO motors...');
      return this.createJointsWithZeroMotors();
    } else if (currentStep === 'C') {
      Logger.info('HumanoidPhysicsBinder: Progressing C → D: Activating motors with low stiffness (20/5)...');
      return this.activateMotorsWithStiffnessAndDamping(20, 5);
    } else if (currentStep === 'D') {
      Logger.warn('HumanoidPhysicsBinder: Already at final step D. Use adjustMotors(stiffness, damping) to tune further.');
      return true;
    }

    return false;
  }

  /**
   * Apply joint targets (rotation in radians)
   */
  public applyJointTargets(targets: Record<string, number>): void {
    if (this.buildStep !== 'D') return;

    const rawSet = (this.world.impulseJoints as any).raw;

    for (const [name, targetAngle] of Object.entries(targets)) {
      const joint = this.joints.get(name);
      if (joint && joint.isValid()) {
        const handle = joint.handle;
        // For now, applying the same target to all 3 axes of the spherical joint
        // In a more advanced version, we'd map specific DOFs
        rawSet.jointConfigureMotorPosition(handle, 3, targetAngle, this.currentStiffness, this.currentDamping);
        rawSet.jointConfigureMotorPosition(handle, 4, targetAngle, this.currentStiffness, this.currentDamping);
        rawSet.jointConfigureMotorPosition(handle, 5, targetAngle, this.currentStiffness, this.currentDamping);
      }
    }
  }

  /**
   * Console-accessible method to adjust motor stiffness and damping while in STEP D
   */
  public async adjustMotors(stiffness: number, damping: number): Promise<boolean> {
    if (this.buildStep !== 'D') {
      Logger.error('HumanoidPhysicsBinder: Must reach STEP D first. Use nextStep() to progress.');
      return false;
    }

    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      this.currentStiffness = stiffness;
      this.currentDamping = damping;

      const rawSet = (this.world.impulseJoints as any).raw;

      this.joints.forEach((impulseJoint) => {
        if (!impulseJoint.isValid()) return;

        const handle = impulseJoint.handle;
        rawSet.jointConfigureMotorPosition(handle, 3, 0, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 4, 0, stiffness, damping);
        rawSet.jointConfigureMotorPosition(handle, 5, 0, stiffness, damping);
      });

      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP D: Adjusted motors to stiffness=${stiffness}, damping=${damping}`);
      return true;
    } catch (error) {
      Logger.error('HumanoidPhysicsBinder.adjustMotors: Failed', error);
      return false;
    } finally {
      this.physicsEngine.setMutating(false);
    }
  }

  /**
   * Get diagnostic info about current state
   */
  public getDiagnostics(): Record<string, any> {
    return {
      buildStep: this.buildStep,
      isLoaded: this.isLoaded,
      boneCount: this.boneInfoMap.size,
      rigidBodyCount: this.rigidBodies.size,
      colliderCount: this.colliders.size,
      jointCount: this.joints.size,
      debugSphereCount: this.debugSpheres.size,
      currentStiffness: this.currentStiffness,
      currentDamping: this.currentDamping,
      gravity: this.gravity,
      friction: this.friction,
    };
  }

  /**
   * Clean up all physics and visuals
   */
  public cleanup(): void {
    // Remove model from scene
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      this.modelRoot.traverse((child) => {
        if ((child as any).isMesh) {
          const mesh = child as THREE.Mesh;
          if (mesh.geometry) {
            mesh.geometry.dispose();
          }
          if (Array.isArray(mesh.material)) {
            (mesh.material as THREE.Material[]).forEach(m => m.dispose());
          } else if (mesh.material) {
            (mesh.material as THREE.Material).dispose();
          }
        }
      });
      this.modelRoot = null;
    }

    // Remove debug spheres
    this.debugSpheres.forEach((sphere) => {
      this.scene.remove(sphere);
      if (sphere.geometry) {
        sphere.geometry.dispose();
      }
      if (sphere.material) {
        (sphere.material as THREE.Material).dispose();
      }
    });
    this.debugSpheres.clear();

    // Remove physics bodies
    this.rigidBodies.forEach((rb) => {
      try {
        if (rb.isValid()) {
          this.world.removeRigidBody(rb);
        }
      } catch (e) {
        Logger.warn('HumanoidPhysicsBinder: Error removing rigid body during cleanup', e);
      }
    });
    this.rigidBodies.clear();
    this.colliders.clear();
    this.joints.clear();
    this.boneInfoMap.clear();

    this.isLoaded = false;
    this.buildStep = null;
    this.currentStiffness = 0;
    this.currentDamping = 0;
  }
}
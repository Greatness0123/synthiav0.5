/**
 * Humanoid Physics Binder — Single Capsule Approach
 *
 * Instead of creating per-bone rigid bodies + joints (ragdoll), this uses a
 * SINGLE dynamic capsule collider as the humanoid's physics representation.
 * The skinned mesh rides on top of the capsule. The AI controls movement
 * through capsule velocity, and can set bone rotations directly.
 *
 * This is the standard game-engine approach (Unity CharacterController,
 * Unreal Character Movement) and avoids all the ragdoll collapse issues.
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
  private scene: THREE.Scene;
  private modelRoot: THREE.Group | null = null;
  private skeleton: THREE.Skeleton | null = null;
  private skinnedMesh: THREE.SkinnedMesh | null = null;
  private boneInfoMap: Map<string, BoneInfo> = new Map();
  private debugSpheres: Map<string, THREE.Mesh> = new Map();
  private aiCameraHelper: THREE.Mesh | null = null;
  private isLoaded: boolean = false;

  // Single capsule physics body
  private capsuleBody: RAPIER.RigidBody | null = null;

  // Build state tracking — simplified to just 'loaded' | 'physics' | null
  private buildStep: 'A' | 'B' | 'C' | 'D' | null = null;

  // Configuration
  private currentStiffness: number = 0;
  private currentDamping: number = 0;
  private gravity: number = -9.81;
  public friction: number = 0.5;

  // Cached model dimensions for capsule sizing
  private hipToFootDistance: number = 0.95;
  private modelHeight: number = 1.8;  // full model height (head to foot)
  private capsuleRadius: number = 0.2;

  // Camera orientation vectors (bind pose)
  private upVector: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private forwardVector: THREE.Vector3 = new THREE.Vector3(0, 0, 1);

  // The Y offset from capsule center to model root
  private capsuleCenterY: number = 0;

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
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

      const modelRoot: THREE.Group = gltf.scene;
      this.modelRoot = modelRoot;
      // Mark as Synthia primitive so WorldEngine's click-raycaster selects
      // the whole group (not an interior Mixamo bone), allowing TransformControls
      // to attach correctly without "not part of scene graph" errors.
      modelRoot.userData.isSynthiaPrimitive = true;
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

      // Calculate model dimensions for capsule
      this.calculateModelDimensions();

      // Render debug spheres at bone positions
      this.renderDebugSpheres();

      this.buildStep = 'A';
      this.isLoaded = true;
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP A Complete: Loaded model with ${this.boneInfoMap.size} bones.`);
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
   * Calculate full model dimensions from bone positions for capsule sizing.
   */
  private calculateModelDimensions(): void {
    let highestY: number | null = null;
    let lowestY: number | null = null;

    this.boneInfoMap.forEach((info) => {
      if (highestY === null || info.worldPosition.y > highestY) {
        highestY = info.worldPosition.y;
      }
      if (lowestY === null || info.worldPosition.y < lowestY) {
        lowestY = info.worldPosition.y;
      }
    });

    if (highestY !== null && lowestY !== null) {
      this.modelHeight = Math.abs(highestY - lowestY);
      // Add a bit for head top (bones are at joints, not at the surface)
      this.modelHeight += 0.15;
    }

    // Capsule radius based on model width (shoulder to shoulder / 2)
    let leftShoulderX: number | null = null;
    let rightShoulderX: number | null = null;

    this.boneInfoMap.forEach((info, name) => {
      if (name.includes('leftshoulder') || name.includes('leftarm')) {
        if (leftShoulderX === null) leftShoulderX = info.worldPosition.x;
      }
      if (name.includes('rightshoulder') || name.includes('rightarm')) {
        if (rightShoulderX === null) rightShoulderX = info.worldPosition.x;
      }
    });

    if (leftShoulderX !== null && rightShoulderX !== null) {
      const shoulderWidth = Math.abs(leftShoulderX - rightShoulderX);
      this.capsuleRadius = Math.max(0.15, Math.min(0.3, shoulderWidth / 3));
    }

    Logger.info(`HumanoidPhysicsBinder: Model dimensions — height=${this.modelHeight.toFixed(3)}, capsuleRadius=${this.capsuleRadius.toFixed(3)}, hipToFoot=${this.hipToFootDistance.toFixed(3)}`);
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

    Logger.info(`HumanoidPhysicsBinder: Camera vectors — Up: [${this.upVector.x.toFixed(2)}, ${this.upVector.y.toFixed(2)}, ${this.upVector.z.toFixed(2)}], Forward: [${this.forwardVector.x.toFixed(2)}, ${this.forwardVector.y.toFixed(2)}, ${this.forwardVector.z.toFixed(2)}]`);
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

    // Calculate hip-to-foot distance for spawn height
    this.calculateHipToFootDistance();

    Logger.info(`HumanoidPhysicsBinder: Extracted ${this.boneInfoMap.size} non-terminal bones. Canonical names: ${Array.from(this.boneInfoMap.keys()).join(', ')}`);
  }

  /**
   * Calculate the vertical distance from hips to feet for correct spawn height.
   */
  private calculateHipToFootDistance(): void {
    let hipY: number | null = null;
    let lowestFootY: number | null = null;

    this.boneInfoMap.forEach((info, name) => {
      if (name.includes('hips') || name.includes('pelvis') || name.includes('hip')) {
        if (hipY === null || info.worldPosition.y < hipY) {
          hipY = info.worldPosition.y;
        }
      }
      if (name.includes('foot') || name.includes('toe')) {
        if (lowestFootY === null || info.worldPosition.y < lowestFootY) {
          lowestFootY = info.worldPosition.y;
        }
      }
    });

    if (hipY !== null && lowestFootY !== null) {
      this.hipToFootDistance = Math.abs(hipY - lowestFootY);
      Logger.info(`HumanoidPhysicsBinder: Hip Y=${hipY.toFixed(3)}, Lowest foot Y=${lowestFootY.toFixed(3)}, hipToFootDistance=${this.hipToFootDistance.toFixed(3)}`);
    } else {
      Logger.warn('HumanoidPhysicsBinder: Could not find hip or foot bones for height calculation, using default 0.95');
    }
  }

  /**
   * Get the required hip Y position so that feet rest on the ground at groundY.
   */
  public getSpawnHipY(groundY: number = 0): number {
    return groundY + this.hipToFootDistance;
  }

  /**
   * Reposition the model root to a new world position and re-extract bone world positions.
   * Must be called after loadAndVisualizeBindPose() but before physics creation.
   * This corrects the model's y so feet land exactly at groundY.
   */
  public repositionModel(x: number, y: number, z: number): void {
    if (!this.modelRoot || !this.skeleton) {
      Logger.warn('HumanoidPhysicsBinder.repositionModel: Model not loaded yet');
      return;
    }
    this.modelRoot.position.set(x, y, z);
    this.modelRoot.updateMatrixWorld(true);

    // Re-extract bone world positions now that model is at the corrected height
    this.boneInfoMap.forEach((info) => {
      const worldPos = new THREE.Vector3();
      info.bone.getWorldPosition(worldPos);
      info.worldPosition.copy(worldPos);
    });

    // Recalculate model dimensions with new positions
    this.calculateModelDimensions();

    Logger.info(`HumanoidPhysicsBinder: Repositioned model to (${x.toFixed(3)}, ${y.toFixed(3)}, ${z.toFixed(3)}) and re-extracted bone positions.`);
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
   * Render a helper mesh showing where the AI camera is placed
   */
  public renderAICameraHelper(show: boolean = false): void {
    if (!show) {
      if (this.aiCameraHelper) {
        this.aiCameraHelper.visible = false;
      }
      return;
    }

    if (!this.aiCameraHelper) {
      const geometry = new THREE.BoxGeometry(0.08, 0.05, 0.1);
      const material = new THREE.MeshBasicMaterial({ color: 0xff0000, wireframe: true, depthTest: false });
      this.aiCameraHelper = new THREE.Mesh(geometry, material);
      this.aiCameraHelper.renderOrder = 999;
      this.scene.add(this.aiCameraHelper);
      
      // Add a small "lens" to indicate forward direction
      const lensGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.04);
      const lensMat = new THREE.MeshBasicMaterial({ color: 0x00ff00, depthTest: false });
      const lens = new THREE.Mesh(lensGeo, lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.z = 0.05;
      lens.renderOrder = 999;
      this.aiCameraHelper.add(lens);

      // Add a protruding thin line to make it clearly visible
      const lineGeo = new THREE.CylinderGeometry(0.005, 0.005, 3.0);
      const lineMat = new THREE.MeshBasicMaterial({ color: 0xffff00, depthTest: false });
      const line = new THREE.Mesh(lineGeo, lineMat);
      line.rotation.x = Math.PI / 2;
      line.position.z = 1.5; // Offset by half the length so it starts at the head
      line.renderOrder = 999;
      this.aiCameraHelper.add(line);
    }

    this.aiCameraHelper.visible = true;
    
    const headTransform = this.getHeadTransform();
    if (headTransform) {
      this.aiCameraHelper.position.copy(headTransform.position);
      this.aiCameraHelper.quaternion.copy(headTransform.quaternion);
    }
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
   * STEP B: Create a single capsule rigid body for the humanoid.
   * This replaces the old per-bone ragdoll approach entirely.
   */
  public async createRigidBodiesAndColliders(): Promise<boolean> {
    if (!this.isLoaded || !this.modelRoot) {
      Logger.error('HumanoidPhysicsBinder STEP B: Model not loaded. Run loadAndVisualizeBindPose first.');
      return false;
    }

    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);

    try {
      // Calculate capsule dimensions from model
      // Capsule half-height is the half of the body height minus the radius at each end
      const capsuleHalfHeight = Math.max(0.1, (this.modelHeight / 2) - this.capsuleRadius);

      // Capsule center Y: half the model height above ground
      this.capsuleCenterY = this.modelHeight / 2;

      // Model root offset: the model root is at the feet, but the capsule center is at mid-height
      // We need to know: when capsule is at capsuleCenterY, where should modelRoot be?
      // modelRoot.position.y should place the feet at ground level
      // So modelRoot.y should be 0 (ground level) when capsule center is at capsuleCenterY

      // Get the model's current XZ position
      const modelX = this.modelRoot.position.x;
      const modelZ = this.modelRoot.position.z;

      // Create dynamic rigid body at capsule center position
      const rbDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(modelX, this.capsuleCenterY, modelZ)
        .setLinearDamping(2.0)   // High damping to prevent sliding
        .setAngularDamping(10.0); // Very high angular damping

      // Lock rotations so the capsule stays upright (standard character controller)
      rbDesc.lockRotations();

      const world = this.physicsEngine.getWorld();
      this.capsuleBody = world.createRigidBody(rbDesc);

      // Create capsule collider
      const colDesc = RAPIER.ColliderDesc.capsule(capsuleHalfHeight, this.capsuleRadius);
      colDesc.setFriction(this.friction);
      colDesc.setRestitution(0.0); // No bounce

      // Set collision groups
      const collisionMask = getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP);
      colDesc.setCollisionGroups(collisionMask);

      world.createCollider(colDesc, this.capsuleBody);

      this.buildStep = 'B';
      this.physicsEngine.setReady(true);

      Logger.info(`HumanoidPhysicsBinder STEP B Complete: Created single capsule body. halfHeight=${capsuleHalfHeight.toFixed(3)}, radius=${this.capsuleRadius.toFixed(3)}, centerY=${this.capsuleCenterY.toFixed(3)}`);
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
   * STEP C: No-op for single capsule approach (kept for API compatibility).
   * In the old system this created joints. With single capsule there are no joints.
   */
  public async createJointsWithZeroMotors(): Promise<boolean> {
    if (!this.isLoaded || this.buildStep !== 'B') {
      Logger.error('HumanoidPhysicsBinder STEP C: Must complete STEP B first');
      return false;
    }

    // No joints needed — single capsule approach
    this.buildStep = 'C';
    Logger.info('HumanoidPhysicsBinder STEP C Complete: No joints needed (single capsule mode).');
    return true;
  }

  /**
   * STEP D: No-op for single capsule approach (kept for API compatibility).
   * In the old system this activated motors. With single capsule there are no motors.
   */
  public async activateMotorsWithStiffnessAndDamping(
    stiffness: number,
    damping: number
  ): Promise<boolean> {
    if (!this.isLoaded || this.buildStep !== 'C') {
      Logger.error('HumanoidPhysicsBinder STEP D: Must complete STEP C first');
      return false;
    }

    this.currentStiffness = stiffness;
    this.currentDamping = damping;
    this.buildStep = 'D';

    Logger.info('HumanoidPhysicsBinder STEP D Complete: Single capsule active, model standing.');
    return true;
  }

  /**
   * Sync visual mesh to the single capsule physics body.
   * Simply moves the model root to follow the capsule.
   */
  public syncVisuals(): void {
    if (!this.isLoaded || !this.capsuleBody || !this.modelRoot) return;
    if (!this.capsuleBody.isValid()) return;

    const t = this.capsuleBody.translation();

    // The capsule center is at (t.x, t.y, t.z)
    // The model root should be at the bottom of the capsule (feet on ground)
    // Feet Y = capsule center Y - modelHeight/2
    const feetY = t.y - this.capsuleCenterY;

    this.modelRoot.position.set(t.x, feetY, t.z);

    // Update debug spheres to follow bones
    if (this.debugSpheres.size > 0 && this.skeleton) {
      this.modelRoot.updateMatrixWorld(true);
      this.boneInfoMap.forEach((boneInfo, boneName) => {
        const debugSphere = this.debugSpheres.get(boneName);
        if (debugSphere) {
          const worldPos = new THREE.Vector3();
          boneInfo.bone.getWorldPosition(worldPos);
          debugSphere.position.copy(worldPos);
        }
      });
    }
  }

  /**
   * Move the character by applying a velocity to the capsule.
   * This is the primary AI control method for locomotion.
   */
  public moveCharacter(velocity: { x: number; y: number; z: number }): void {
    if (!this.capsuleBody || !this.capsuleBody.isValid()) return;

    this.capsuleBody.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
  }

  /**
   * Apply an impulse to the capsule (for jumps, pushes, etc.)
   */
  public applyImpulse(impulse: { x: number; y: number; z: number }): void {
    if (!this.capsuleBody || !this.capsuleBody.isValid()) return;

    this.capsuleBody.applyImpulse(impulse, true);
  }

  /**
   * Set a bone's local rotation directly (for AI-controlled poses/gestures).
   * No physics joints — just direct skeleton manipulation.
   */
  public setBoneRotation(boneName: string, quaternion: THREE.Quaternion): void {
    const boneInfo = this.boneInfoMap.get(boneName.toLowerCase().replace(/:/g, ''));
    if (!boneInfo) return;

    boneInfo.bone.quaternion.copy(quaternion);
  }

  /**
   * Set the capsule's world position directly (for teleportation/reset).
   */
  public setCapsulePosition(x: number, y: number, z: number): void {
    if (!this.capsuleBody || !this.capsuleBody.isValid()) return;

    // y here is the feet position, capsule center is offset above
    const capsuleY = y + this.capsuleCenterY;
    this.capsuleBody.setTranslation({ x, y: capsuleY, z }, true);
    this.capsuleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.capsuleBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  /**
   * Get current joint states for debugging.
   * Returns the capsule body position as a single entry.
   */
  public getJointState(): Record<string, { position: [number, number, number], rotation: [number, number, number, number] }> {
    const state: Record<string, any> = {};

    if (this.capsuleBody && this.capsuleBody.isValid()) {
      const pos = this.capsuleBody.translation();
      const rot = this.capsuleBody.rotation();

      state['capsule'] = {
        position: [pos.x, pos.y, pos.z] as [number, number, number],
        rotation: [rot.x, rot.y, rot.z, rot.w] as [number, number, number, number],
      };
    }

    // Also include bone world positions for AI perception
    if (this.skeleton && this.modelRoot) {
      this.boneInfoMap.forEach((boneInfo, boneName) => {
        const worldPos = new THREE.Vector3();
        boneInfo.bone.getWorldPosition(worldPos);
        const worldQuat = new THREE.Quaternion();
        boneInfo.bone.getWorldQuaternion(worldQuat);

        state[boneName] = {
          position: [worldPos.x, worldPos.y, worldPos.z] as [number, number, number],
          rotation: [worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w] as [number, number, number, number],
        };
      });
    }

    return state;
  }

  /**
   * Get head transform for camera
   */
  public getHeadTransform(): { position: THREE.Vector3, quaternion: THREE.Quaternion } | null {
    if (!this.skeleton || !this.modelRoot) return null;

    // Find head bone
    let headBone: THREE.Bone | null = null;
    for (const [name, info] of this.boneInfoMap) {
      if (name.includes('head')) {
        headBone = info.bone;
        break;
      }
    }

    if (!headBone) return null;

    this.modelRoot.updateMatrixWorld(true);

    const headPos = new THREE.Vector3();
    headBone.getWorldPosition(headPos);
    const headQuat = new THREE.Quaternion();
    headBone.getWorldQuaternion(headQuat);

    // Dynamic up/forward based on current head orientation
    const currentUp = this.upVector.clone().applyQuaternion(headQuat);
    const currentForward = this.forwardVector.clone().applyQuaternion(headQuat);

    // Eye position: above and well in front of the head bone to clear the head mesh
    const eyePos = headPos.clone()
      .add(currentUp.clone().multiplyScalar(0.15))
      .add(currentForward.clone().multiplyScalar(0.45));

    const lookTarget = eyePos.clone().add(currentForward.clone().multiplyScalar(50));

    const camMatrix = new THREE.Matrix4().lookAt(eyePos, lookTarget, currentUp);
    const camQuat = new THREE.Quaternion().setFromRotationMatrix(camMatrix);

    return {
      position: eyePos,
      quaternion: camQuat,
    };
  }

  /**
   * Apply external impulse for testing recovery behavior.
   * With single capsule, all pushes go to the capsule.
   */
  public push(_partName: string, impulse: THREE.Vector3): void {
    if (this.capsuleBody && this.capsuleBody.isValid()) {
      this.capsuleBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
      Logger.info(`HumanoidPhysicsBinder: Applied impulse: [${impulse.x.toFixed(2)}, ${impulse.y.toFixed(2)}, ${impulse.z.toFixed(2)}]`);
    }
  }

  /**
   * Set mode (rigid vs ragdoll).
   * With single capsule, 'rigid' is the default. 'ragdoll' could be added later.
   */
  public setMode(mode: 'rigid' | 'ragdoll'): void {
    if (mode === 'rigid') {
      Logger.info('HumanoidPhysicsBinder: Rigid mode (single capsule standing)');
    } else {
      Logger.info('HumanoidPhysicsBinder: Ragdoll mode not implemented in capsule approach');
    }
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
      Logger.info('HumanoidPhysicsBinder: Progressing A → B: Creating capsule body...');
      return this.createRigidBodiesAndColliders();
    } else if (currentStep === 'B') {
      Logger.info('HumanoidPhysicsBinder: Progressing B → C: (no-op for single capsule)...');
      return this.createJointsWithZeroMotors();
    } else if (currentStep === 'C') {
      Logger.info('HumanoidPhysicsBinder: Progressing C → D: Finalizing...');
      return this.activateMotorsWithStiffnessAndDamping(20, 5);
    } else if (currentStep === 'D') {
      Logger.warn('HumanoidPhysicsBinder: Already at final step D.');
      return true;
    }

    return false;
  }

  /**
   * Apply joint targets (rotation in radians).
   * With single capsule, this sets bone rotations directly.
   */
  public applyJointTargets(targets: Record<string, number>): void {
    if (this.buildStep !== 'D') return;

    // For each target, set the bone rotation around Y axis
    for (const [boneName, angle] of Object.entries(targets)) {
      const boneInfo = this.boneInfoMap.get(boneName.toLowerCase().replace(/:/g, ''));
      if (boneInfo) {
        const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        boneInfo.bone.quaternion.copy(quat);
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

    this.currentStiffness = stiffness;
    this.currentDamping = damping;

    // Adjust capsule damping based on these values
    if (this.capsuleBody && this.capsuleBody.isValid()) {
      this.capsuleBody.setLinearDamping(damping * 0.2);
    }

    Logger.info(`HumanoidPhysicsBinder: Adjusted capsule damping. stiffness=${stiffness}, damping=${damping}`);
    return true;
  }

  /**
   * Get the model root for selection/movement
   */
  public getModelRoot(): THREE.Group | null {
    return this.modelRoot;
  }

  /**
   * Get the capsule rigid body for physics interaction
   */
  public getCapsuleBody(): RAPIER.RigidBody | null {
    return this.capsuleBody;
  }

  /**
   * Get diagnostic info about current state
   */
  public getDiagnostics(): Record<string, any> {
    const capsulePos = this.capsuleBody?.isValid() ? this.capsuleBody.translation() : null;
    return {
      buildStep: this.buildStep,
      isLoaded: this.isLoaded,
      boneCount: this.boneInfoMap.size,
      hasCapsuleBody: !!this.capsuleBody,
      capsulePosition: capsulePos ? [capsulePos.x.toFixed(3), capsulePos.y.toFixed(3), capsulePos.z.toFixed(3)] : null,
      modelHeight: this.modelHeight,
      capsuleRadius: this.capsuleRadius,
      capsuleCenterY: this.capsuleCenterY,
      hipToFootDistance: this.hipToFootDistance,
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

    // Remove capsule physics body
    if (this.capsuleBody) {
      try {
        if (this.capsuleBody.isValid()) {
          const world = this.physicsEngine.getWorld();
          world.removeRigidBody(this.capsuleBody);
        }
      } catch (e) {
        Logger.warn('HumanoidPhysicsBinder: Error removing capsule body during cleanup', e);
      }
      this.capsuleBody = null;
    }

    if (this.aiCameraHelper) {
      this.scene.remove(this.aiCameraHelper);
      this.aiCameraHelper = null;
    }

    this.boneInfoMap.clear();
    this.skeleton = null;
    this.skinnedMesh = null;

    this.isLoaded = false;
    this.buildStep = null;
    this.currentStiffness = 0;
    this.currentDamping = 0;
  }
}
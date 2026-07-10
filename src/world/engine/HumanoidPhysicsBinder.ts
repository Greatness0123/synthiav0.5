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
import type { TimelineSequence, ValidateResult } from '../../types/joint';
import { clampAngle, isScalarPayload, normalizeBoneKey } from '../../types/joint';
import SYNTHIA_RIG_CONSTRAINTS from '../../constants/rigConstraints';
import { logger as Logger } from '../../utils/logger';
import { synthiaToast } from '../../components/ui/Toast';
import { RAGDOLL_GROUP, ENVIRONMENT_GROUP, getCollisionMask } from '../../constants/physics';
import {
  getAnatomicalLimitForBone,
  WORLD_BOUNDARY_RADIUS,
} from '../../constants/anatomicalLimits';
import type { ActionApplyResult, RejectedAction } from '../../types/agent';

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
  private bindPoseQuaternions: Map<string, THREE.Quaternion> = new Map();
  private debugSpheres: Map<string, THREE.Mesh> = new Map();
  private aiCameraHelper: THREE.Mesh | null = null;
  private cameraHelpers: THREE.Group[] = [];
  private isLoaded: boolean = false;

  // Single capsule physics body
  private capsuleBody: RAPIER.RigidBody | null = null;
  private capsuleCollider: RAPIER.Collider | null = null;

  // Build state tracking — simplified to just 'loaded' | 'physics' | null
  private buildStep: 'A' | 'B' | 'C' | 'D' | null = null;

  // Configuration
  public restArmAngleDeg: number = 75; // Arms-down angle from T-pose (degrees)
  private currentStiffness: number = 0;
  private currentDamping: number = 0;
  private gravity: number = -9.81;
  public friction: number = 0.5;

  // Joint lerping system — smooth movement between AI inference cycles
  private currentTargets: Map<string, any> = new Map();
  private jointLimits: Map<string, { min: number; max: number }> = new Map();
  private lerpSpeed: number = 0.12; // 12% of remaining distance per frame at 60fps

  // ── Dynamic Raycast Grounding State ─────────────────────────────────────
  private lastAiCommandTime: number = Date.now();  // Timestamp of last explicit AI motor interaction
  private airborneTimer: number = 0;               // Accumulated continuous time spent in an airborne state
  private groundingMagnetStrength: number = 0.0;   // Exponential scalar (0.0 to 1.0) for velocity/torque updates
  private targetSpawnGrounded: boolean = false;    // Initialization latch to enforce a flush landing on spawn
  private groundSurfaceY: number = 0.0;            // Dynamically updated authoritative ground baseline for the frame
  // ────────────────────────────────────────────────────────────────────────

  // Cached model dimensions for capsule sizing
  private hipToFootDistance: number = 0.95;
  private modelHeight: number = 1.8;  // full model height (head to foot)
  private capsuleRadius: number = 0.2;

  // Kinematic grounding state — updated every frame in syncVisuals()
  private _isGrounded: boolean = true;
  // GROUND_Y is now replaced by dynamic groundSurfaceY from raycast.
  // The constant is kept commented for reference: old static floor = 0.0
  // private readonly GROUND_Y: number = 0.0;
  private readonly GROUND_SNAP_THRESHOLD: number = 0.12; // metres above floor = still "grounded"

  // Camera orientation vectors (bind pose)
  private upVector: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private forwardVector: THREE.Vector3 = new THREE.Vector3(0, 0, 1);

  // K-GRF (Kinematic Ground Reaction Forces)
  private previousFootPositions: Map<string, THREE.Vector3> = new Map();
  private readonly KGRF_MULTIPLIER: number = 150.0; // Force multiplier for foot strokes

  // The Y offset from capsule center to model root
  private capsuleCenterY: number = 0;

  // Timeline execution queue (sanitized frames ready for sequential execution)
  private timelineQueue: TimelineSequence = [];
  // When a timeline is queued, this records the wall-clock start time (ms) for playback.
  private timelineSequenceStart: number | null = null;

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
    this.scene = scene;
  }

  /**
   * Validate a full timeline sequence of ActionFrames and queue sanitized frames for execution.
   * Does not perform position/visual smoothing — only clamps/injects rotational targets.
   */
   public validateAndApplyTimeline(targetSkeleton: THREE.Skeleton, sequence: TimelineSequence, options?: { activeGaitPhase?: boolean }): ValidateResult {
    // ── AI Activity Interception: reset weariness on explicit AI command ──
    this.lastAiCommandTime = Date.now();
    this.airborneTimer = 0;
    this.groundingMagnetStrength = 0.0;
    // ────────────────────────────────────────────────────────────────────
    const rejections: string[] = [];
    const clampingNotes: string[] = [];
    const injections: string[] = [];

    // Sort sequence by timeOffsetMs ascending
    const frames = (sequence || []).slice().sort((a, b) => a.timeOffsetMs - b.timeOffsetMs);
    const appliedTimeline: TimelineSequence = [];

    for (const frame of frames) {
      const sanitizedOverrides: Record<string, number | [number, number, number]> = {};

      for (const [rawKey, rawVal] of Object.entries(frame.overrides || {})) {
        const key = normalizeBoneKey(rawKey);

        // Existence check: accept either exact bone names or normalized names
        let bone = targetSkeleton.getBoneByName ? targetSkeleton.getBoneByName(key) : null;
        if (!bone) {
          bone = targetSkeleton.bones?.find((b) => normalizeBoneKey(b.name) === key) || null;
        }
        if (!bone) {
          rejections.push(`unknown_bone:${rawKey}`);
          continue;
        }

        const constraint = SYNTHIA_RIG_CONSTRAINTS[key];
        if (!constraint) {
          rejections.push(`unknown_constraint:${key}`);
          continue;
        }

        // Apply locomotion cap if active and present
        const cap = options?.activeGaitPhase && constraint.allowance?.locomotionCap ? constraint.allowance.locomotionCap : undefined;

        // Normalize incoming payload
        let xVal = 0, yVal = 0, zVal = 0;
        if (isScalarPayload(rawVal)) {
          xVal = typeof rawVal === 'number' ? rawVal : rawVal[0];
        } else if (Array.isArray(rawVal) && rawVal.length === 3) {
          xVal = rawVal[0]; yVal = rawVal[1]; zVal = rawVal[2];
        } else {
          rejections.push(`invalid_payload:${key}`);
          continue;
        }

        // If gait cap applies, scale limits symmetrically about zero
        const clampX = (v: number) => {
          let min = constraint.x[0];
          let max = constraint.x[1];
          if (typeof cap === 'number') {
            min = min * cap;
            max = max * cap;
          }
          // Hard reject positive extension when joint max === 0.0
          if (constraint.dof === 1 && constraint.x[1] === 0.0 && v > 0) {
            clampingNotes.push(`${key}:positive_x_clamped_to_0`);
            return 0.0;
          }
          const res = clampAngle(v, min, max);
          if (res !== v) clampingNotes.push(`${key}:x_clamped:${v}->${res}`);
          return res;
        };

        const clampY = (v: number) => {
          let min = constraint.y[0];
          let max = constraint.y[1];
          if (typeof cap === 'number') { min = min * cap; max = max * cap; }
          const res = clampAngle(v, min, max);
          if (res !== v) clampingNotes.push(`${key}:y_clamped:${v}->${res}`);
          return res;
        };

        const clampZ = (v: number) => {
          let min = constraint.z[0];
          let max = constraint.z[1];
          if (typeof cap === 'number') { min = min * cap; max = max * cap; }
          const res = clampAngle(v, min, max);
          if (res !== v) clampingNotes.push(`${key}:z_clamped:${v}->${res}`);
          return res;
        };

        if (constraint.dof === 1) {
          const xClamped = clampX(xVal);
          sanitizedOverrides[key] = xClamped;

          // Tendon synergy check for finger terminal segments: if this key has tendonSynergyLink and is segment 2/3, ensure base is flexed
          if (constraint.allowance?.tendonSynergyLink) {
            // derive base (segment1) name
            const baseKey = key.replace(/(\d)$/, '1');
            // Check if the base segment is ALSO being set in THIS frame — if so, skip synergy check
            // because all segments arrive together and currentTargets is not yet updated
            const baseOverrideInFrame = frame.overrides?.[baseKey] !== undefined;
            if (!baseOverrideInFrame) {
              const baseTarget = this.currentTargets.get(baseKey) as any;
              const baseAngle = typeof baseTarget === 'number' ? baseTarget : (baseTarget && baseTarget.x) || 0;
              if (Math.abs(baseAngle) <= 0.01) {
                rejections.push(`tendon_synergy_violation:${key}`);
                continue;
              }
            }
          }
        } else {
          // multi-DOF: clamp per-axis; if scalar provided, treat as X only
          const xC = clampX(xVal);
          const yC = clampY(yVal);
          const zC = clampZ(zVal);
          sanitizedOverrides[key] = [xC, yC, zC];
        }

        // Scapulohumeral rhythm injection
        if (constraint.allowance?.scapulohumeralRatio) {
          // If this joint is an upper arm and z exceeds 0.523, inject shoulder adjustment
          const armZ = zVal;
          if (Math.abs(armZ) > 0.523) {
            const shoulderKey = key.includes('left') ? 'mixamorigleftshoulder' : 'mixamorigrightshoulder';
            const delta = Math.max(-0.2618, Math.min(0.2618, (armZ - Math.sign(armZ) * 0.523) / 2.0));
            // Merge with any existing override for shoulder
            const existing = sanitizedOverrides[shoulderKey];
            if (existing === undefined) {
              sanitizedOverrides[shoulderKey] = [0, 0, delta];
            } else if (Array.isArray(existing)) {
              existing[2] = clampZ((existing[2] || 0) + delta);
              sanitizedOverrides[shoulderKey] = existing;
            }
            injections.push(`scapulohumeral_inject:${shoulderKey}:${delta.toFixed(4)}`);
          }
        }

        // Cervical coupling for neck
        if (key === 'mixamorigneck' && constraint.allowance?.requiresCervicalCoupling) {
          const neckY = yVal;
          const zInject = -0.15 * neckY;
          const existing = sanitizedOverrides['mixamorigneck'];
          if (!existing) {
            sanitizedOverrides['mixamorigneck'] = [xVal, clampY(neckY), clampZ(zInject)];
          } else if (Array.isArray(existing)) {
            existing[2] = clampZ((existing[2] || 0) + zInject);
            sanitizedOverrides['mixamorigneck'] = existing;
          }
          injections.push(`cervical_counter_tilt:mixamorigneck:${zInject.toFixed(4)}`);
        }
      }

      appliedTimeline.push({ timeOffsetMs: frame.timeOffsetMs, overrides: sanitizedOverrides });
    }

    // Persist the sanitized timeline for later execution by the binder's frame loop
    this.timelineQueue = appliedTimeline;

    return { appliedTimeline, rejections, clampingNotes, injections };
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
    let headBone: THREE.Bone | null = null;  // FIX: declare headBone properly
    let neckPos: THREE.Vector3 | null = null;
    let leftArmPos: THREE.Vector3 | null = null;
    let rightArmPos: THREE.Vector3 | null = null;

    for (const bone of this.skeleton.bones) {
      const name = bone.name.toLowerCase();
      const worldPos = new THREE.Vector3();
      bone.getWorldPosition(worldPos);

      if (name.includes('head') && !name.includes('headtop')) {
        headPos = worldPos.clone();
        headBone = bone;  // FIX: also capture the bone reference
      }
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
      this.forwardVector.crossVectors(this.upVector, armVec).normalize();
    } else {
      this.forwardVector.set(0, 0, 1);
    }

    // Convert empirical world-space vectors into the head bone's local space
    if (headBone) {
      const headWorldQuat = new THREE.Quaternion();
      headBone.getWorldQuaternion(headWorldQuat);
      const headWorldQuatInv = headWorldQuat.clone().invert();
      this.upVector.applyQuaternion(headWorldQuatInv);
      this.forwardVector.applyQuaternion(headWorldQuatInv);
    }

    Logger.info(`HumanoidPhysicsBinder: Camera vectors (local to head) — Up: [${this.upVector.x.toFixed(2)}, ${this.upVector.y.toFixed(2)}, ${this.upVector.z.toFixed(2)}], Forward: [${this.forwardVector.x.toFixed(2)}, ${this.forwardVector.y.toFixed(2)}, ${this.forwardVector.z.toFixed(2)}]`);
  }

  /**
   * Extract bone positions in bind pose
   */
  private extractBonePositions(): void {
    if (!this.skeleton) return;

    this.boneInfoMap.clear();
    this.bindPoseQuaternions.clear();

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

      // Store the original bind-pose quaternion so we can restore it exactly
      this.bindPoseQuaternions.set(canonicalName, bone.quaternion.clone());

      const limits = getAnatomicalLimitForBone(canonicalName);
      if (limits) {
        this.jointLimits.set(canonicalName, limits);
      }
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
      Logger.info(`HumanoidPhysicsBinder: Hip Y=${(hipY as number).toFixed(3)}, Lowest foot Y=${(lowestFootY as number).toFixed(3)}, hipToFootDistance=${this.hipToFootDistance.toFixed(3)}`);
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
  public renderAICameraHelper(show: boolean = false, cameraData?: Array<{ label: string; position: THREE.Vector3; quaternion: THREE.Quaternion; color: number }>): void {
    // Hide all helpers if toggle is off
    if (!show) {
      if (this.aiCameraHelper) this.aiCameraHelper.visible = false;
      this.cameraHelpers.forEach(h => h.visible = false);
      return;
    }

    if (!cameraData || cameraData.length === 0) return;

    // Build helpers for each camera
    while (this.cameraHelpers.length < cameraData.length) {
      const idx = this.cameraHelpers.length;
      const cam = cameraData[idx];

      const group = new THREE.Group();
      group.renderOrder = 1000;

      // Camera body (small box)
      const bodyGeo = new THREE.BoxGeometry(0.12, 0.08, 0.15);
      const bodyMat = new THREE.MeshBasicMaterial({ color: cam.color, wireframe: true, depthTest: false });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.renderOrder = 1000;
      group.add(body);

      // Forward line (3m long)
      const lineGeo = new THREE.CylinderGeometry(0.006, 0.006, 3.0);
      const lineMat = new THREE.MeshBasicMaterial({ color: cam.color, depthTest: false });
      const line = new THREE.Mesh(lineGeo, lineMat);
      line.rotation.x = Math.PI / 2;
      line.position.z = 1.5;
      line.renderOrder = 1000;
      group.add(line);

      // Label sprite
      const labelSprite = this.createTextSprite(cam.label, cam.color);
      labelSprite.position.set(0, 0.25, 0);
      labelSprite.renderOrder = 1001;
      group.add(labelSprite);

      this.scene.add(group);
      this.cameraHelpers.push(group);
    }

    // Update each helper's position and orientation
    cameraData.forEach((cam, i) => {
      const helper = this.cameraHelpers[i];
      if (!helper) return;
      helper.visible = true;
      helper.position.copy(cam.position);
      helper.quaternion.copy(cam.quaternion);

      // Update colors if changed
      const body = helper.children[0] as THREE.Mesh;
      if (body && body.material) {
        (body.material as THREE.MeshBasicMaterial).color.setHex(cam.color);
      }
      const lineMesh = helper.children[1] as THREE.Mesh;
      if (lineMesh && lineMesh.material) {
        (lineMesh.material as THREE.MeshBasicMaterial).color.setHex(cam.color);
      }
    });
  }

  private createTextSprite(text: string, color: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 64);
    ctx.font = 'bold 40px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const hex = '#' + new THREE.Color(color).getHexString();
    ctx.fillStyle = hex;
    ctx.fillText(text, 64, 32);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.5, 0.25, 1);
    sprite.renderOrder = 1001;
    return sprite;
  }

  /**
   * Check if a bone is terminal (end effector with no children)
   */
  private isTerminal(bone: THREE.Bone): boolean {
    const name = bone.name.toLowerCase();

    // Preserve finger segment bones (segment 3 fingertips have no children but must be controllable)
    // Mixamo names include "Hand" in the path, e.g. mixamorigRightHandIndex1, mixamorigRightHandThumb1
    const fingerPattern = /(thumb|index|middle|ring|pinky)\d+$/;
    if (fingerPattern.test(name)) return false;

    // Skip finger/toe terminals (non-standard naming)
    const fingerToeTerminals = ['thumb4', 'index4', 'middle4', 'ring4', 'pinky4', 'index_tip', 'middle_tip', 'thumb_tip', 'pinky_tip'];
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

      // Allow tipping in rigid mode — angular damping resists spin; no hard rotation lock
      // (lockRotations removed so the body can topple when balance is lost)

      const world = this.physicsEngine.getWorld();
      this.capsuleBody = world.createRigidBody(rbDesc);

      // Create capsule collider
      const colDesc = RAPIER.ColliderDesc.capsule(capsuleHalfHeight, this.capsuleRadius);
      colDesc.setFriction(this.friction);
      colDesc.setRestitution(0.0); // No bounce

      // Enable contact force events so the AI can feel forces
      colDesc.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);

      // Set collision groups
      const collisionMask = getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP);
      colDesc.setCollisionGroups(collisionMask);

      this.capsuleCollider = world.createCollider(colDesc, this.capsuleBody);

      this.physicsEngine.registerVelocityClampBody(this.capsuleBody);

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

    // ── Dynamic Raycast Surface Detection ──────────────────────────────────
    // Fire a downward ray from the capsule center, explicitly excluding the
    // character's own collider. solid: false (hollow shapes) lets the ray
    // pass through the capsule interior and hit the environment below.
    const rayOrigin = { x: t.x, y: t.y, z: t.z };
    const rayDir = { x: 0, y: -1, z: 0 };
    const maxRayDist = 10.0;
    const rapierRay = new RAPIER.Ray(rayOrigin, rayDir);
    const hit = this.physicsEngine.getWorld().castRayAndGetNormal(
      rapierRay, maxRayDist, false /* solid: false — skip self-intersection */,
      undefined, undefined,
      this.capsuleCollider ?? undefined /* filterExcludeCollider — exclude own capsule */
    );

    if (hit) {
      // Hit point = origin + direction * timeOfImpact.
      // Since ray originates at capsule center and shoots downward, TOI
      // measures distance to the nearest environment surface below.
      this.groundSurfaceY = rayOrigin.y + rayDir.y * hit.timeOfImpact;
    } else {
      // Fallback to the Rapier ground plane (y=0) if no geometry detected.
      this.groundSurfaceY = 0.0;
    }

    // ── Spawn Ground Alignment (one-shot) ──────────────────────────────────
    // On the first frame with a valid raycast result, scan foot bone world
    // positions and offset the capsule root so feet land flush on groundSurfaceY.
    if (!this.targetSpawnGrounded && hit) {
      let lowestFootY = Infinity;
      for (const [name, info] of this.boneInfoMap) {
        if (name.includes('foot') || name.includes('toe') || name.includes('toebase')) {
          const worldPos = new THREE.Vector3();
          info.bone.getWorldPosition(worldPos);
          if (worldPos.y < lowestFootY) lowestFootY = worldPos.y;
        }
      }

      if (lowestFootY < Infinity) {
        // Compute delta: how far the lowest foot is above/below groundSurfaceY
        const delta = this.groundSurfaceY - lowestFootY;
        if (Math.abs(delta) > 0.001) {
          // Offset the capsule so the foot rests exactly at groundSurfaceY
          const newY = t.y + delta;
          this.capsuleBody.setTranslation({ x: t.x, y: newY, z: t.z }, true);
          Logger.info(`HumanoidPhysicsBinder: Spawn ground alignment — shifted capsule by ${delta.toFixed(4)}m (lowestFootY=${lowestFootY.toFixed(4)}, groundSurfaceY=${this.groundSurfaceY.toFixed(4)})`);
        }
      }
      this.targetSpawnGrounded = true;
    }
    // ────────────────────────────────────────────────────────────────────────

    // ── Grounding detection (dynamic groundSurfaceY) ────────────────────────
    const capsuleBottomY = t.y - this.capsuleCenterY;
    this._isGrounded = capsuleBottomY <= (this.groundSurfaceY + this.GROUND_SNAP_THRESHOLD);
    // ───────────────────────────────────────────────────────────────────────

    // 1. Base alignment — smooth small movements to avoid visual teleport flicker
    const feetY = t.y - this.capsuleCenterY;
    const targetPos = new THREE.Vector3(t.x, feetY, t.z);

    // Initialize lastVisualPos if missing
    if (!(this as any).lastVisualPos) {
      (this as any).lastVisualPos = targetPos.clone();
    }

    // ── Floor Penetration Guard (dynamic groundSurfaceY) ───────────────────
    let lowestYPoint = Infinity;

    // Traverse the visual bone system frame to compute real world-space altitude bounds
    this.modelRoot.traverse((child) => {
      if ((child as THREE.Bone).isBone) {
        const worldPosition = new THREE.Vector3();
        child.getWorldPosition(worldPosition);

        if (worldPosition.y < lowestYPoint) {
          lowestYPoint = worldPosition.y;
        }
      }
    });

    // If any structural bone cuts below groundSurfaceY, apply a small clearance correction.
    if (lowestYPoint < this.groundSurfaceY) {
      const penetrationDepth = Math.abs(lowestYPoint - this.groundSurfaceY);
      const MAX_PENETRATION_CORRECTION = 0.04;
      const correction = Math.min(penetrationDepth, MAX_PENETRATION_CORRECTION);

      if (correction > 0.001) {
        // Gentle correction instead of instant teleport to avoid oscillation on aggressive poses.
        this.modelRoot.position.y += correction;
        this.capsuleBody.setTranslation(
          { x: t.x, y: t.y + correction, z: t.z },
          true
        );
      } else if (penetrationDepth > 0.08) {
        Logger.warn(
          `HumanoidPhysicsBinder: large bone penetration (${penetrationDepth.toFixed(3)}m) — skipping instant correction`
        );
      }
    }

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

    // ── Exponential Weariness Decay & Continuous Pull Loops ───────────────
    // Use a frame-scaled deltaTime for accumulation. Assume ~60fps if no
    // reliable clock is available; the animation loop runs at v-sync rate.
    const deltaTime = 1 / 60;

    // If the AI issued a command within the last 500ms, suppress weariness
    // accumulation so intentional actions (crouch, jump, recovery) are not
    // fought by the magnet system before they have time to resolve.
    const aiRecentlyActive = (Date.now() - this.lastAiCommandTime) < 500;

    // Check if BOTH foot bones are above the ground surface threshold
    let bothFeetAirborne = true;
    let raisedFootCount = 0;
    let raisedFootDelta = 0;

    for (const name of ['mixamoriglefttoebase', 'mixamorigrighttoebase', 'mixamorigleftfoot', 'mixamorigrightfoot']) {
      const info = this.boneInfoMap.get(name);
      if (!info) continue;
      const worldPos = new THREE.Vector3();
      info.bone.getWorldPosition(worldPos);
      const distAboveGround = worldPos.y - this.groundSurfaceY;

      if (distAboveGround <= this.GROUND_SNAP_THRESHOLD) {
        bothFeetAirborne = false;
      }
      if (distAboveGround > this.GROUND_SNAP_THRESHOLD) {
        raisedFootCount++;
        raisedFootDelta = Math.max(raisedFootDelta, distAboveGround);
      }
    }

    if (bothFeetAirborne && !aiRecentlyActive) {
      // Increment airborne timer
      this.airborneTimer += deltaTime;

      // Compute exponential weariness magnet strength
      this.groundingMagnetStrength = 1.0 - Math.exp(-0.5 * this.airborneTimer);

      // Dead-zone: magnet has zero effect when capsule bottom is within 5cm of ground
      const distanceToSurface = capsuleBottomY - this.groundSurfaceY;
      if (distanceToSurface > 0.05 && this.groundingMagnetStrength > 0.01) {
        // Apply a downward velocity modifier scaled by magnet strength
        const magnetVelocity = -2.0 * this.groundingMagnetStrength;
        // Blend with existing velocity to avoid sudden yanking
        const currentVel = this.capsuleBody.linvel();
        if (currentVel.y > magnetVelocity) {
          this.capsuleBody.setLinvel(
            { x: currentVel.x, y: magnetVelocity, z: currentVel.z },
            true
          );
        }
      }
    } else {
      // One or both feet on ground — reset airborne state
      this.airborneTimer = 0;
      this.groundingMagnetStrength = 0.0;
    }

    // Single-Leg Stance Balance: if only one foot is raised and distance is moderate,
    // apply a spring correction
    if (raisedFootCount === 1 && raisedFootDelta > 0 && raisedFootDelta < 0.25) {
      // This is a subtle limb lift — quick proportional spring to settle the foot.
      // We adjust via motor target relaxation for the raised leg's hip/knee.
      // The binder's updateMotorTargets() handles the per-frame lerp, so we
      // can inject a soft target that pulls the joint back toward bind pose.
      // This is handled naturally by the PD lerp as long as we don't fight it.
      // For now, rely on gravity and passive damping — only note the condition.
    }

    // ───────────────────────────────────────────────────────────────────────

    // ── Kinematic Ground Reaction Forces (K-GRF) ─────────────────────────────
    this.applyKinematicGroundReactionForces();
    // ─────────────────────────────────────────────────────────────────────────

    // CRITICAL: Force a final matrix world update AFTER K-GRF may have shifted
    // modelRoot.position. Any downstream reads of bone world positions (e.g.
    // getHeadTransform() → camera update) must see the post-physics coordinates,
    // not the pre-K-GRF stale matrices.
    this.modelRoot.updateMatrixWorld(true);

    // ── Timeline Stepper: execute queued frames when their timeOffsetMs elapses
    // If a new timeline has been set (timelineQueue non-empty), ensure we have
    // a playback origin timestamp. Use high-resolution `performance.now()` when
    // available in the browser environment; fall back to Date.now().
    try {
      if (this.timelineQueue.length > 0) {
        if (this.timelineSequenceStart === null) {
          // Start playback now
          this.timelineSequenceStart = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        }

        const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
        const elapsed = now - (this.timelineSequenceStart as number);

        // Partition queue into ready frames and remaining frames
        const ready: TimelineSequence = [];
        const remaining: TimelineSequence = [];

        for (const frame of this.timelineQueue) {
          if ((frame.timeOffsetMs || 0) <= elapsed) ready.push(frame);
          else remaining.push(frame);
        }

        // Apply ready frames in ascending time order
        if (ready.length > 0) {
          ready.sort((a, b) => a.timeOffsetMs - b.timeOffsetMs);
          for (const frame of ready) {
            try {
              // Apply sanitized overrides as motor targets. This uses setMotorTargets()
              // which stores `currentTargets` and will be consumed by updateMotorTargets()
              this.setMotorTargets(frame.overrides as any);
            } catch (err) {
              Logger.warn('HumanoidPhysicsBinder: Failed to apply timeline frame', err);
            }
          }
        }

        // Replace queue with remaining frames; if none left, clear start timestamp
        this.timelineQueue = remaining;
        if (this.timelineQueue.length === 0) this.timelineSequenceStart = null;
      }
    } catch (err) {
      // Defensive: never let timeline stepping crash the render loop
      Logger.warn('HumanoidPhysicsBinder.timelineStepper: unexpected error', err);
      this.timelineSequenceStart = null;
      this.timelineQueue = [];
    }

    // ── Visual Hip-Drop Alignment ──────────────────────────────────────────
    // If the capsule is physically resting on the ground but a static pose
    // holds the lowest foot bone above the surface, drop the visual model
    // root Y so that foot anchors to groundSurfaceY. This is a pure visual
    // correction — the physics capsule is unaffected.
    {
      const isCapsuleOnGround = capsuleBottomY <= this.groundSurfaceY + 0.05;

      if (isCapsuleOnGround) {
        let lowestFootWorldY = Infinity;
        const footBoneNames = [
          'mixamoriglefttoebase',
          'mixamorigrighttoebase',
          'mixamorigleftfoot',
          'mixamorigrightfoot',
        ];

        for (const name of footBoneNames) {
          const info = this.boneInfoMap.get(name);
          if (info) {
            const worldPos = new THREE.Vector3();
            info.bone.getWorldPosition(worldPos);
            if (worldPos.y < lowestFootWorldY) {
              lowestFootWorldY = worldPos.y;
            }
          }
        }

        if (lowestFootWorldY < Infinity && lowestFootWorldY > this.groundSurfaceY) {
          const floatDelta = lowestFootWorldY - this.groundSurfaceY;
          this.modelRoot.position.y -= floatDelta;
        }
      }
    }
    // ───────────────────────────────────────────────────────────────────────
  }

  private applyKinematicGroundReactionForces(): void {
    if (!this.capsuleBody || !this.capsuleBody.isValid() || !this.modelRoot) return;

    // Use ToeBase instead of Foot, because the Foot bone in Mixamo is the ankle (which hovers at y=0.1+ m)
    const feetNames = ['mixamoriglefttoebase', 'mixamorigrighttoebase'];
    let totalImpulse = new THREE.Vector3(0, 0, 0);
    let totalTorque = new THREE.Vector3(0, 0, 0);
    // Cache model orientation once to avoid repeated nullability checks
    const modelQuat = this.modelRoot.quaternion.clone();

    feetNames.forEach((boneName) => {
      const boneInfo = this.boneInfoMap.get(boneName);
      if (!boneInfo) return;

      const currentPos = new THREE.Vector3();
      boneInfo.bone.getWorldPosition(currentPos);

      const previousPos = this.previousFootPositions.get(boneName);
      if (previousPos) {
        // If the toe is touching the ground (Y <= groundSurfaceY + 0.15)
        if (currentPos.y <= this.groundSurfaceY + 0.15) {
          // Calculate the delta (movement of the foot this frame)
          const delta = new THREE.Vector3().subVectors(currentPos, previousPos);
          const deltaMag = delta.length();

          // Ignore sudden pose-driven teleportation of foot bones.
          // These are not real gait impulses and can otherwise fling the capsule.
          const MAX_POSE_FOOT_DELTA = 0.18;
          if (deltaMag > MAX_POSE_FOOT_DELTA) {
            this.previousFootPositions.set(boneName, currentPos.clone());
            return;
          }

          const planarDelta = delta.clone();
          planarDelta.y = 0;
          const planarDeltaMag = planarDelta.length();

          if (planarDeltaMag > 0.001) {
            // Only generate strong ground reaction forces from forward/backward foot strokes.
            // Sideways pose motion should not violently push the capsule.
            const modelForward = new THREE.Vector3(0, 0, -1).applyQuaternion(modelQuat);
            const forwardMotion = planarDelta.clone().projectOnVector(modelForward);
            const lateralMotion = planarDelta.clone().sub(forwardMotion);

            const forwardMag = forwardMotion.length();
            const lateralMag = lateralMotion.length();

            if (forwardMag > 0.002) {
              const grf = forwardMotion.clone().negate().multiplyScalar(this.KGRF_MULTIPLIER);
              const MAX_GRF_IMPULSE = 16.0;
              if (grf.length() > MAX_GRF_IMPULSE) {
                grf.setLength(MAX_GRF_IMPULSE);
              }

              const capsulePos = this.capsuleBody!.translation();
              const offsetFromCenter = currentPos.x - capsulePos.x;
              const torqueY = -grf.z * offsetFromCenter * 5.0;
              const MAX_TORQUE_Y = 5.0;

              grf.y = 0;
              totalImpulse.add(grf);
              totalTorque.y += Math.max(-MAX_TORQUE_Y, Math.min(MAX_TORQUE_Y, torqueY));
            }

            if (lateralMag > 0.01) {
              // Apply a much smaller stabilizing torque from sideways foot movement,
              // but do not translate the capsule laterally aggressively.
              const lateralTorque = lateralMotion.clone().normalize().multiplyScalar(0.5);
              totalTorque.y += lateralTorque.x * 0.5;
            }
          }
        }
      }

      this.previousFootPositions.set(boneName, currentPos.clone());
    });

    if (totalImpulse.lengthSq() > 0) {
      this.capsuleBody.applyImpulse(totalImpulse, true);
    }
    if (Math.abs(totalTorque.y) > 0) {
      this.capsuleBody.applyTorqueImpulse(totalTorque, true);
    }
  }

  /**
   * Move the character by applying a velocity to the capsule.
   * This is the primary AI control method for locomotion.
   */
  public moveCharacter(velocity: { x: number; y: number; z: number }): void {
    // ── AI Activity Interception ──
    this.lastAiCommandTime = Date.now();
    this.airborneTimer = 0;
    this.groundingMagnetStrength = 0.0;
    // ─────────────────────────────
    if (!this.capsuleBody || !this.capsuleBody.isValid()) return;

    // ── Angular Velocity Safety Clamp ───────────────────────────────────
    // Prevent capsule spin from K-GRF or collision torque accumulation.
    // 2.0 rad/s (~115°/s) allows natural turning without camera whip.
    const angVel = this.capsuleBody.angvel();
    if (Math.abs(angVel.y) > 2.0) {
      this.capsuleBody.setAngvel(
        { x: angVel.x, y: Math.sign(angVel.y) * 2.0, z: angVel.z },
        true
      );
    }
    // ────────────────────────────────────────────────────────────────────

    this.capsuleBody.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
  }

  /**
   * Returns true when the capsule base is within GROUND_SNAP_THRESHOLD of the floor plane.
   * Updated every frame inside syncVisuals().
   */
  public getIsGrounded(): boolean {
    return this._isGrounded;
  }

  /**
   * Execute a jump by injecting an upward impulse — only fires when grounded.
   * The impulse is applied to the Rapier rigid body; gravity naturally
   * brings the character back down after the ascent arc completes.
   */
  public executeJump(force: number = 6.0): void {
    // ── AI Activity Interception ──
    this.lastAiCommandTime = Date.now();
    this.airborneTimer = 0;
    this.groundingMagnetStrength = 0.0;
    // ─────────────────────────────
    if (!this.capsuleBody || !this.capsuleBody.isValid()) return;

    // ── Angular Velocity Safety Clamp ───────────────────────────────────
    const angVel = this.capsuleBody.angvel();
    if (Math.abs(angVel.y) > 2.0) {
      this.capsuleBody.setAngvel(
        { x: angVel.x, y: Math.sign(angVel.y) * 2.0, z: angVel.z },
        true
      );
    }
    // ────────────────────────────────────────────────────────────────────

    if (!this._isGrounded) {
      Logger.info('HumanoidPhysicsBinder.executeJump: Ignored — not grounded.');
      return;
    }
    // Clear any downward velocity before injecting the upward burst
    this.capsuleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.capsuleBody.applyImpulse({ x: 0, y: force, z: 0 }, true);
    this._isGrounded = false;
    Logger.info(`HumanoidPhysicsBinder.executeJump: Jump impulse y=${force} applied.`);
  }

  /**
   * Set a bone's local rotation directly (for AI-controlled poses/gestures).
   * No physics joints — just direct skeleton manipulation.
   */
  public setBoneRotation(boneName: string, quaternion: THREE.Quaternion): void {
  const boneInfo = this.boneInfoMap.get(boneName.toLowerCase().replace(/:/g, ''));
  if(!boneInfo) return;

  boneInfo.bone.quaternion.copy(quaternion);
}

  /**
   * Set the capsule's world position directly (for teleportation/reset).
   */
  public setCapsulePosition(x: number, y: number, z: number): void {
  if(!this.capsuleBody || !this.capsuleBody.isValid()) return;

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
  public getJointState(): Record < string, { position: [number, number, number], rotation: [number, number, number, number] } > {
  const state: Record<string, any> = { };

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

  // this.upVector and this.forwardVector are pre-computed in calculateCameraVectors()
  // from the real bind-pose bone geometry (arm vector cross neck-to-head vector),
  // then transformed into head-bone local space. Re-apply head quaternion to get
  // the current world-space camera axes.
  const forward = this.forwardVector.clone().applyQuaternion(headQuat).normalize();
  const up = this.upVector.clone().applyQuaternion(headQuat).normalize();

  // ─── DEPTH TUNING ──────────────────────────────────────────────────────────
  // The eye position is offset forward from the head bone to place the camera
  // in front of the face mesh (so it doesn't clip through the skull).
  // This is NOT AI-controlled. The AI changes its view by rotating the head
  // bone (mixamorighead), and the camera follows.
  // Typical range: 0.35 (tight) to 0.60 (floaty). Default: 0.50.
  const EYE_FORWARD_OFFSET = 0.50;
  // ──────────────────────────────────────────────────────────────────────────

  const eyePos = headPos.clone().add(forward.clone().multiplyScalar(EYE_FORWARD_OFFSET));
  const lookTarget = eyePos.clone().add(forward.clone().multiplyScalar(50));

  const camMatrix = new THREE.Matrix4().lookAt(eyePos, lookTarget, up);
  const camQuat = new THREE.Quaternion().setFromRotationMatrix(camMatrix);

  return {
    position: eyePos,
    quaternion: camQuat,
  };
}

  /**
   * Get contact forces for the capsule collider.
   * Returns a structured object describing active contacts.
   * Only includes bones/body parts with active contact (impulse > 0.01 N·s threshold).
   */
  public getContactForces(): Record < string, { contact: boolean; impulse_magnitude: number; contact_normal: [number, number, number]; touching: string } > {
  const result: Record<string, { contact: boolean; impulse_magnitude: number; contact_normal: [number, number, number]; touching: string }> = { };

if (!this.capsuleCollider || !this.capsuleBody || !this.capsuleBody.isValid()) return result;

const registry = this.physicsEngine.getContactForceRegistry();
const colliderHandle = this.capsuleCollider.handle;
const state = registry.get(colliderHandle);

if (state && state.inContact && state.impulse_magnitude > 0.01) {
  // Determine what the capsule is touching based on contact normal direction
  let touching = 'unknown';
  const ny = state.contact_normal[1];
  if (ny > 0.7) {
    touching = 'floor'; // Contact from below = standing on something
  } else if (ny < -0.7) {
    touching = 'ceiling'; // Contact from above = hitting something overhead
  } else {
    touching = 'object'; // Lateral contact = touching a wall or object
  }

  result['capsule_body'] = {
    contact: true,
    impulse_magnitude: Math.round(state.impulse_magnitude * 1000) / 1000,
    contact_normal: state.contact_normal,
    touching,
  };
}

return result;
  }

  /**
   * Apply external impulse for testing recovery behavior.
   * With single capsule, all pushes go to the capsule.
   */
  public push(_partName: string, impulse: THREE.Vector3): void {
  if(this.capsuleBody && this.capsuleBody.isValid()) {
  this.capsuleBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
  Logger.info(`HumanoidPhysicsBinder: Applied impulse: [${impulse.x.toFixed(2)}, ${impulse.y.toFixed(2)}, ${impulse.z.toFixed(2)}]`);
}
  }

  /**
   * Set mode (rigid vs ragdoll).
   * Rigid: capsule is locked upright, high damping, responsive to motor commands.
   * Ragdoll: capsule goes limp — low damping, gravity pulls it down, no motor control.
   */
  public setMode(mode: 'rigid' | 'ragdoll'): void {
  if(!this.capsuleBody || !this.capsuleBody.isValid()) return;

  if(mode === 'rigid') {
  this.capsuleBody.setLinearDamping(2.0);
  this.capsuleBody.setAngularDamping(8.0);
  this.capsuleBody.lockRotations(false, true);
  this.resetToBindPose();
  Logger.info('HumanoidPhysicsBinder: Switched to RIGID mode — motors active, can topple under imbalance');
} else {
  // Ragdoll: unlock rotations, reduce damping so capsule falls limp
  this.capsuleBody.lockRotations(false, true);
  this.capsuleBody.setLinearDamping(0.0);
  this.capsuleBody.setAngularDamping(0.5);
  // Give a small push so it doesn't just stay frozen
  this.capsuleBody.applyImpulse({ x: 0, y: -1.0, z: 0 }, true);
  this.capsuleBody.applyTorqueImpulse({ x: 1.0, y: 0.5, z: 0.8 }, true);
  Logger.info('HumanoidPhysicsBinder: Switched to RAGDOLL mode — capsule limp, rotations unlocked');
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
  public async nextStep(): Promise < boolean > {
  if(!this.isLoaded) {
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
   * Returns the current motor targets which act as the upright preset 
   * since we initialize the model in an upright pose.
   * Includes a structured `arms_down_angle_deg` field for the AI providers.
   */
  public getUprightPreset(): Record<string, any> {
    const preset: Record<string, any> = {
      arms_down_angle_deg: this.restArmAngleDeg,
    };
    this.currentTargets.forEach((val, key) => {
      preset[key] = (val as any).scalar ?? (val as any).x ?? (typeof val === 'number' ? val : 0);
    });
    return preset;
  }

  /**
   * Set motor targets for joint lerping with anatomical validation.
   */
  /**
   * Maps human-readable joint names the LLM uses to actual Mixamo bone canonical names.
   * This is the critical bridge that allows the AI to say "neck_yaw" and have it
   * apply to the real "mixamorighead" bone.
   */
  private resolveJointAlias(name: string): string {
  const JOINT_ALIASES: Record<string, string> = {
    // Head / Neck
    'head_yaw': 'mixamorighead',
    'head_pitch': 'mixamorighead',
    'head_roll': 'mixamorighead',
    'neck_yaw': 'mixamorighead',
    'neck_pitch': 'mixamorighead',
    'neck_roll': 'mixamorighead',
    // Spine / Torso — there is NO 'torso' bone in Mixamo. Map to upper spine segments.
    'torso_yaw': 'mixamorigspine2',
    'torso_pitch': 'mixamorigspine2',
    'torso_roll': 'mixamorigspine2',
    'spine_yaw': 'mixamorigspine',
    'spine_pitch': 'mixamorigspine',
    'spine1_yaw': 'mixamorigspine1',
    'spine1_pitch': 'mixamorigspine1',
    'spine2_yaw': 'mixamorigspine2',
    'spine2_pitch': 'mixamorigspine2',
    'hips_yaw': 'mixamorigspine',
    'lower_back_yaw': 'mixamorigspine',
    'upper_back_yaw': 'mixamorigspine2',
    // Right Arm
    'right_shoulder_pitch': 'mixamorigrightarm',
    'right_shoulder_roll': 'mixamorigrightarm',
    'right_shoulder_yaw': 'mixamorigrightarm',
    'right_elbow_flex': 'mixamorigrightforearm',
    'right_elbow': 'mixamorigrightforearm',
    'right_wrist_yaw': 'mixamorigrighthand',
    'right_wrist': 'mixamorigrighthand',
    // Left Arm
    'left_shoulder_pitch': 'mixamorigleftarm',
    'left_shoulder_roll': 'mixamorigleftarm',
    'left_shoulder_yaw': 'mixamorigleftarm',
    'left_elbow_flex': 'mixamorigleftforearm',
    'left_elbow': 'mixamorigleftforearm',
    'left_wrist_yaw': 'mixamoriglefthand',
    'left_wrist': 'mixamoriglefthand',
    // Right Leg
    'right_hip_pitch': 'mixamorigrightupleg',
    'right_hip_roll': 'mixamorigrightupleg',
    'right_hip_yaw': 'mixamorigrightupleg',
    'right_knee_flex': 'mixamorigrightleg',
    'right_knee': 'mixamorigrightleg',
    'right_ankle_pitch': 'mixamorigrightfoot',
    'right_ankle_roll': 'mixamorigrightfoot',
    'right_ankle': 'mixamorigrightfoot',
    // Left Leg
    'left_hip_pitch': 'mixamorigleftupleg',
    'left_hip_roll': 'mixamorigleftupleg',
    'left_hip_yaw': 'mixamorigleftupleg',
    'left_knee_flex': 'mixamorigleftleg',
    'left_knee': 'mixamorigleftleg',
    'left_ankle_pitch': 'mixamorigleftfoot',
    'left_ankle_roll': 'mixamorigleftfoot',
    'left_ankle': 'mixamorigleftfoot',
  };
  return JOINT_ALIASES[name] ?? name;
}

  public setMotorTargets(
  targets: Record<string, number | number[]>
): ActionApplyResult {
  const applied: string[] = [];
  const rejected: RejectedAction[] = [];

  if (this.buildStep !== 'D') {
    return { applied, rejected };
  }

  for (const [boneName, target] of Object.entries(targets)) {
    // First resolve any human-readable alias (e.g. "neck_yaw" → "mixamorighead")
    const aliasedName = this.resolveJointAlias(boneName.toLowerCase().replace(/:/g, ''));
    const canonical = aliasedName;

    if (!this.boneInfoMap.has(canonical)) {
      rejected.push({
        joint: boneName,
        reason: 'unknown_joint',
        requested: target,
      });
      continue;
    }

    let parsedTarget: any = null;
    try {
      if (Array.isArray(target)) {
        if (target.length === 4) {
          // Quaternion payload: [x, y, z, w]
          parsedTarget = {
            x: target[0],
            y: target[1],
            z: target[2],
            w: target[3],
            isQuaternion: true,
          };
        } else if (target.length === 3) {
          // Euler payload: [x, y, z]
          parsedTarget = {
            x: target[0],
            y: target[1],
            z: target[2],
            isQuaternion: false,
          };
        } else if (target.length === 2) {
          // Partial Euler / 2D rotation shorthand
          parsedTarget = {
            x: target[0],
            y: target[1],
            z: 0,
            isQuaternion: false,
          };
        } else {
          // Fallback: use first value as scalar
          parsedTarget = {
            scalar: target[0],
            isScalar: true,
          };
        }
      } else if (typeof target === 'number') {
        parsedTarget = {
          scalar: target,
          isScalar: true,
        };
      } else if (typeof target === 'object' && target !== null) {
        if ('angle' in target) {
          parsedTarget = {
            scalar: (target as any).angle * (Math.PI / 180),
            isScalar: true,
          };
        } else if ('x' in target || 'y' in target || 'z' in target) {
          parsedTarget = {
            x: (target as any).x ?? 0,
            y: (target as any).y ?? 0,
            z: (target as any).z ?? 0,
            isQuaternion: false,
          };
        } else {
          parsedTarget = {
            scalar: Number(target),
            isScalar: true,
          };
        }
      } else if (typeof target === 'string') {
        const parsedNumber = parseFloat(target);
        parsedTarget = {
          scalar: isNaN(parsedNumber) ? 0 : parsedNumber,
          isScalar: true,
        };
      }
    } catch (err) {
      Logger.warn(`Failed to parse joint payload for ${boneName}`, err);
      parsedTarget = { scalar: 0, isScalar: true };
    }

    if (!parsedTarget) {
      parsedTarget = { scalar: 0, isScalar: true };
    }

    const limits = this.jointLimits.get(canonical) ?? getAnatomicalLimitForBone(canonical);

    if (parsedTarget.isScalar && typeof parsedTarget.scalar === 'number') {
      const targetValue = parsedTarget.scalar;
      let finalValue = targetValue;
      if (limits && (targetValue < limits.min || targetValue > limits.max)) {
        finalValue = Math.max(limits.min, Math.min(limits.max, targetValue));
        rejected.push({
          joint: boneName,
          reason: 'exceeds_anatomical_limit',
          requested: targetValue,
          limit_min: limits.min,
          limit_max: limits.max,
        });
      }
      parsedTarget.scalar = finalValue;
    } else if (!parsedTarget.isQuaternion && typeof parsedTarget.x === 'number' && limits) {
      parsedTarget.x = Math.max(limits.min, Math.min(limits.max, parsedTarget.x));
    }

    this.currentTargets.set(canonical, parsedTarget);
    applied.push(boneName);
  }

  if (rejected.length > 0) {
    Logger.warn(
      `setMotorTargets: rejected ${rejected.length} joint(s): ` +
      rejected.map(r => `${r.joint}(${r.reason})`).join(', ')
    );
  }

  return { applied, rejected };
}

  /**
   * Per-frame motor update — lerps bones toward clamped targets.
   */
  public updateMotorTargets(): void {
  if(this.buildStep !== 'D') return;

  this.currentTargets.forEach((parsedTarget, canonical) => {
    const boneInfo = this.boneInfoMap.get(canonical);
    const bindPoseQuat = this.bindPoseQuaternions.get(canonical);
    if (!boneInfo || !bindPoseQuat) return;

    const limits = this.jointLimits.get(canonical) || getAnatomicalLimitForBone(canonical);

    let targetDeltaQuat = new THREE.Quaternion();

    if (parsedTarget.isQuaternion && parsedTarget.w !== undefined) {
      targetDeltaQuat.set(parsedTarget.x, parsedTarget.y, parsedTarget.z, parsedTarget.w).normalize();
    } else if (parsedTarget.isScalar) {
      // Scalar fallback: auto-select the best axis for this bone
      let axis = new THREE.Vector3(1, 0, 0);
      if (canonical.includes('arm') && !canonical.includes('forearm')) {
        axis = new THREE.Vector3(0, 0, 1);
      }

      const currentDeltaQuat = bindPoseQuat.clone().invert().multiply(boneInfo.bone.quaternion);
      const currentAngle = this.extractAngleFromQuat(currentDeltaQuat, axis);

      let targetAngle = parsedTarget.scalar || 0;
      if (limits) targetAngle = Math.max(limits.min, Math.min(limits.max, targetAngle));

      let newAngle = currentAngle + (targetAngle - currentAngle) * this.lerpSpeed;
      if (limits) newAngle = Math.max(limits.min, Math.min(limits.max, newAngle));

      targetDeltaQuat.setFromAxisAngle(axis, newAngle);
    } else {
      // Full 3D Euler rotation (Pitch, Yaw, Roll)
      let eulerX = parsedTarget.x || 0;
      let eulerY = parsedTarget.y || 0;
      let eulerZ = parsedTarget.z || 0;

      // Apply clamping if available (limits usually only describe the primary hinge)
      if (limits) {
        // Typically limits apply to the primary hinge (X). Let's clamp X.
        eulerX = Math.max(limits.min, Math.min(limits.max, eulerX));
      }

      // ARM BONES: Use 'ZYX' Euler order so the first user value (lower/raise) maps to Z axis.
      // In Mixamo's local bone frame, Z is the axis that lowers/raises the arm, Y is the
      // axis that swings forward/backward, and X is the twist along the bone.
      // With 'ZYX' order: user's [pitch, yaw, roll] = Euler(z_rot, y_rot, x_rot, 'ZYX').
      // This matches the scalar-path convention where the arm uses Z axis.
      const isArm = canonical.includes('arm') && !canonical.includes('forearm');
      const targetEuler = new THREE.Euler(eulerX, eulerY, eulerZ, isArm ? 'ZYX' : 'XYZ');
      const desiredDeltaQuat = new THREE.Quaternion().setFromEuler(targetEuler);

      // Smoothly slerp towards the desired multi-axis rotation
      const currentDeltaQuat = bindPoseQuat.clone().invert().multiply(boneInfo.bone.quaternion);
      targetDeltaQuat.copy(currentDeltaQuat).slerp(desiredDeltaQuat, this.lerpSpeed);
    }

    // Apply the new delta rotation on top of the original bind pose
    const finalQuat = bindPoseQuat.clone().multiply(targetDeltaQuat);
    boneInfo.bone.quaternion.copy(finalQuat);
  });
}

  /**
   * Extract the rotation angle (in radians) from a quaternion around a given axis.
   */
  private extractAngleFromQuat(quat: THREE.Quaternion, axis: THREE.Vector3): number {
  // Project quaternion rotation onto the desired axis
  // For small rotations, this approximates the angle
  const sinHalfAngle = axis.x * quat.x + axis.y * quat.y + axis.z * quat.z;
  return 2 * Math.asin(Math.max(-1, Math.min(1, sinHalfAngle)));
}

  /**
   * Set the lerp speed for joint smoothing.
   * 0.05 = very slow, 0.12 = default natural, 1.0 = instant snapping.
   */
  public setLerpSpeed(speed: number): void {
  this.lerpSpeed = Math.max(0.01, Math.min(1.0, speed));
}

  /**
   * Execute a named motor program on the capsule.
   * Programs map to capsule impulses/velocity for locomotion.
   */
  public executeProgramSequence(programs: string[]): void {
    // ── AI Activity Interception ──
    this.lastAiCommandTime = Date.now();
    this.airborneTimer = 0;
    this.groundingMagnetStrength = 0.0;
    // ─────────────────────────────
    if(this.buildStep !== 'D' || !this.capsuleBody || !this.capsuleBody.isValid()) return;

    for(const program of programs) {
    const name = program.toLowerCase().replace(/[_\s]/g, '');

    if (name.includes('stand') || name.includes('upright') || name.includes('recover') || name.includes('reorient')) {
      // 1. Kill BOTH linear and angular velocity to completely freeze chaotic physics compounding
      this.capsuleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.capsuleBody.setAngvel({ x: 0, y: 0, z: 0 }, true);

      // 2. Snap to a safe standing height WITHOUT accumulating — use a fixed safe Y.
      // capsuleCenterY is the half-height of the capsule. Adding a small 0.05 buffer
      // keeps the capsule just above the floor plane (Y=0) without bouncing.
      const currentPos = this.capsuleBody.translation();
      const safeStandingY = this.capsuleCenterY + 0.05;
      this.capsuleBody.setTranslation({ x: currentPos.x, y: safeStandingY, z: currentPos.z }, true);

      // 3. Reset visual skeleton and underlying joint states to default T/Bind Pose
      this.resetToBindPose();
    } else if (name.includes('jump')) {
      this.executeJump(6.0);
    } else if (name.includes('crouch') || name.includes('squat')) {
      this.capsuleBody.setLinvel({ x: 0, y: -0.5, z: 0 }, true);
    } else if (name.includes('fall') || name.includes('collapse')) {
      // Let gravity take over — zero damping temporarily
      this.capsuleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    } else {
      // All other program names are ignored — the AI must use joint_overrides to move.
      // Log a warning so developers can see which programs the AI is trying to use.
      Logger.warn(`HumanoidPhysicsBinder.executeProgramSequence: Unknown program "${program}" ignored. AI must use joint_overrides for locomotion via K-GRF foot strokes.`);
    }
  }
}

  /**
   * Reset humanoid to spawn point in upright bind pose.
   */
  public resetPose(spawnPoint: { x: number; y: number; z: number }): void {
  Logger.info(`HumanoidPhysicsBinder.resetPose: resetting to (${spawnPoint.x}, ${spawnPoint.y}, ${spawnPoint.z})`);

  if(this.capsuleBody && this.capsuleBody.isValid()) {
  this.capsuleBody.setTranslation(
    { x: spawnPoint.x, y: spawnPoint.y + this.capsuleCenterY, z: spawnPoint.z },
    true
  );
  this.capsuleBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  this.capsuleBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
  this.capsuleBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
  this.capsuleBody.lockRotations(false, true);
}

this.resetToBindPose();
this.syncVisuals();
this.previousFootPositions.clear();
  }

  /** True if capsule root is beyond the world safety radius. */
  public isOutOfWorldBounds(): boolean {
  if (!this.capsuleBody || !this.capsuleBody.isValid()) return false;
  const t = this.capsuleBody.translation();
  const dist = Math.sqrt(t.x * t.x + t.z * t.z);
  return dist > WORLD_BOUNDARY_RADIUS || Math.abs(t.y) > WORLD_BOUNDARY_RADIUS;
}

  /**
   * Reset all bones to their original bind-pose quaternions and clear motor targets.
   */
  public resetToBindPose(): void {
  this.currentTargets.clear();

  // Inject Natural Arms-Down Stance as the new upright preset target
  const armAngleRad = this.restArmAngleDeg * (Math.PI / 180);
  this.currentTargets.set('mixamorigrightarm', { x: armAngleRad, y: 0, z: 0, isQuaternion: false });
  this.currentTargets.set('mixamorigleftarm', { x: armAngleRad, y: 0, z: 0, isQuaternion: false });

  this.boneInfoMap.forEach((info, canonical) => {
    const bindQuat = this.bindPoseQuaternions.get(canonical);
    if (bindQuat) {
      info.bone.quaternion.copy(bindQuat);
    } else {
      info.bone.quaternion.identity();
    }

    // Instantly apply arms down if this is the arm bone so it doesn't lerp down from T-pose on spawn
    // Uses 'ZYX' Euler order: user value [armAngleRad, 0, 0] maps to Z rotation (lower/raise),
    // which matches the convention in updateMotorTargets() where arm bones use 'ZYX'.
    if (canonical === 'mixamorigrightarm' || canonical === 'mixamorigleftarm') {
      const targetEuler = new THREE.Euler(armAngleRad, 0, 0, 'ZYX');
      const targetDeltaQuat = new THREE.Quaternion().setFromEuler(targetEuler);
      if (bindQuat) {
        const finalQuat = bindQuat.clone().multiply(targetDeltaQuat);
        info.bone.quaternion.copy(finalQuat);
      }
    }
  });
}

  /**
   * Console-accessible method to adjust motor stiffness and damping while in STEP D
   */
  public async adjustMotors(stiffness: number, damping: number): Promise < boolean > {
  if(this.buildStep !== 'D') {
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
  public getDiagnostics(): Record < string, any > {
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
  if(this.modelRoot) {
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
      this.physicsEngine.unregisterVelocityClampBody(this.capsuleBody);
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
this.cameraHelpers.forEach(h => this.scene.remove(h));
this.cameraHelpers = [];

this.boneInfoMap.clear();
this.bindPoseQuaternions.clear();
this.skeleton = null;
this.skinnedMesh = null;

this.isLoaded = false;
this.buildStep = null;
this.currentStiffness = 0;
this.currentDamping = 0;
  }
}

/**
 * Builds a physical ragdoll from a body type configuration.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { BodyTypeConfig, JointConfig } from '../../constants/bodyTypes';
import { PhysicsEngine } from './PhysicsEngine';
import { logger as Logger } from '../../utils/logger';

const JOINT_OFFSETS: Record<string, THREE.Vector3> = {
  root: new THREE.Vector3(0, 0, 0),
  pelvis: new THREE.Vector3(0, 0.25, 0),
  lumbar_1: new THREE.Vector3(0, 0.12, 0),
  spine: new THREE.Vector3(0, 0.12, 0),
  lumbar_3: new THREE.Vector3(0, 0.12, 0),
  thoracic_1: new THREE.Vector3(0, 0.12, 0),
  chest: new THREE.Vector3(0, 0.12, 0),
  thoracic_3: new THREE.Vector3(0, 0.08, 0),
  thoracic_4: new THREE.Vector3(0, 0.08, 0),
  cervical_1: new THREE.Vector3(0, 0.08, 0),
  neck: new THREE.Vector3(0, 0.06, 0),
  head: new THREE.Vector3(0, 0.18, 0),
  left_clavicle: new THREE.Vector3(-0.1, 0.0, 0),
  left_shoulder: new THREE.Vector3(-0.15, 0.0, 0),
  left_elbow: new THREE.Vector3(-0.18, -0.12, 0),
  left_forearm_rotation: new THREE.Vector3(-0.15, -0.18, 0),
  left_wrist: new THREE.Vector3(-0.1, -0.25, 0),
  right_clavicle: new THREE.Vector3(0.1, 0.0, 0),
  right_shoulder: new THREE.Vector3(0.15, 0.0, 0),
  right_elbow: new THREE.Vector3(0.18, -0.12, 0),
  right_forearm_rotation: new THREE.Vector3(0.15, -0.18, 0),
  right_wrist: new THREE.Vector3(0.1, -0.25, 0),
  left_hip: new THREE.Vector3(-0.1, -0.15, 0),
  left_knee: new THREE.Vector3(-0.1, -0.33, 0),
  left_ankle: new THREE.Vector3(-0.1, -0.55, 0),
  right_hip: new THREE.Vector3(0.1, -0.15, 0),
  right_knee: new THREE.Vector3(0.1, -0.33, 0),
  right_ankle: new THREE.Vector3(0.1, -0.55, 0),
  left_bigtoe_mtp: new THREE.Vector3(-0.1, -0.58, 0.04),
  left_bigtoe_ip: new THREE.Vector3(-0.1, -0.62, 0.04),
  right_bigtoe_mtp: new THREE.Vector3(0.1, -0.58, 0.04),
  right_bigtoe_ip: new THREE.Vector3(0.1, -0.62, 0.04),
  left_toe2_mtp: new THREE.Vector3(-0.08, -0.58, 0.04),
  left_toe2_pip: new THREE.Vector3(-0.08, -0.62, 0.04),
  left_toe2_dip: new THREE.Vector3(-0.08, -0.66, 0.04),
  right_toe2_mtp: new THREE.Vector3(0.08, -0.58, 0.04),
  right_toe2_pip: new THREE.Vector3(0.08, -0.62, 0.04),
  right_toe2_dip: new THREE.Vector3(0.08, -0.66, 0.04),
};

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
  private currentBuildMask: number = 1;

  constructor(physicsEngine: PhysicsEngine, scene: THREE.Scene) {
    this.physicsEngine = physicsEngine;
    this.world = physicsEngine.getWorld();
    this.scene = scene;
  }

  /**
   * Run completely synchronously inside a single frame execution to guarantee WebAssembly safety.
   */
  public async build(
    config: BodyTypeConfig,
    spawnPoint: THREE.Vector3,
    simplified: boolean = false
  ): Promise<Map<string, RagdollJoint>> {
    const buildId = ++this.currentBuildId;
    
    // Explicitly lock out any incoming animation ticks or stepping loops
    this.physicsEngine.setMutating(true);
    this.physicsEngine.setReady(false);
    // assign a per-build collision mask to keep this ragdoll from self-colliding
    const buildMask = 1 << (buildId % 30);
    this.currentBuildMask = buildMask;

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
            while (parent && !simplifiedJointNames.includes(parent)) {
              const parentConfig = config.joints.find(c => c.name === parent);
              parent = parentConfig?.parent;
            }
            return { ...j, parent };
          });
      }

      // Track dependencies dynamically without splitting code blocks using setTimeout
      let configsToProcess = [...jointConfigs];
      let iterations = 0;
      const maxIterations = configsToProcess.length * 4;

      while (configsToProcess.length > 0 && iterations < maxIterations) {
        iterations++;
        const current = configsToProcess.shift();
        if (!current) continue;

        // Ensure the parent is fully loaded and built in the map first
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
          // Requeue it to build once parent elements exist
          configsToProcess.push(current);
        }
      }

      if (configsToProcess.length > 0) {
        buildFailed = true;
        Logger.error(`RagdollBuilder: ${configsToProcess.length} structural connections skipped due to dependency failures.`);
      }

      if (buildId === this.currentBuildId) {
        if (!buildFailed && joints.size > 0) {
          // Allow joints to settle for a few internal simulation steps before enabling stepping
          try {
            const eq = this.physicsEngine.getEventQueue();
            for (let i = 0; i < 3; i++) {
              try {
                this.world.step(eq);
              } catch (err) {
                Logger.warn('RagdollBuilder: settle step failed safely caught', err);
                break;
              }
            }
            // After settling, zero velocities to reduce initial impulse
            joints.forEach((j) => {
              try {
                if (j.rigidBody && j.rigidBody.isValid()) {
                  j.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
                  j.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
                }
              } catch (e) {
                // ignore per-body failures
              }
            });
          } catch (e) {
            Logger.warn('RagdollBuilder: post-build settle failed', e);
          }

          this.joints = joints;
          this.physicsEngine.setReady(true);
        } else {
          this.physicsEngine.setReady(false);
        }
      }
      return joints;
    } finally {
      // Release memory lock safely
      if (buildId === this.currentBuildId) {
        this.physicsEngine.setMutating(false);
      }
    }
  }

  public applyJointTargets(targets: Record<string, number | [number, number, number]>): void {
    this.joints.forEach((joint, name) => {
      if (!joint.rigidBody || !joint.rigidBody.isValid()) return;
      const target = targets[name];
      if (target === undefined) return;

      if (typeof target === 'number') {
        const impulse = { x: 0, y: target * 0.1, z: 0 };
        joint.rigidBody.applyImpulse(impulse, true);
      } else if (Array.isArray(target)) {
        const impulse = { x: target[0] * 0.1, y: target[1] * 0.1, z: target[2] * 0.1 };
        joint.rigidBody.applyImpulse(impulse, true);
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
        const pos = { x: t.x, y: t.y, z: t.z };
        const rot = { x: r.x, y: r.y, z: r.z, w: r.w };

        joint.mesh.position.set(pos.x, pos.y, pos.z);
        joint.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);

        if (joint.parent && joint.boneMesh && joint.parent.rigidBody?.isValid()) {
          const pt = joint.parent.rigidBody.translation();
          const parentPos = { x: pt.x, y: pt.y, z: pt.z };

          const start = new THREE.Vector3(parentPos.x, parentPos.y, parentPos.z);
          const end = new THREE.Vector3(pos.x, pos.y, pos.z);

          const direction = new THREE.Vector3().subVectors(end, start);
          const length = direction.length();

          joint.boneMesh.position.copy(start).add(direction.clone().multiplyScalar(0.5));
          joint.boneMesh.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            direction.clone().normalize()
          );
          joint.boneMesh.scale.set(1, length / 0.1, 1); 
        }
      });
    } catch (error) {
      Logger.error('RagdollBuilder: Failed to sync visuals', error);
    }
  }

  public resetToSpawn(spawnPoint: THREE.Vector3): void {
    this.joints.forEach((joint) => {
      if (!joint.rigidBody || !joint.rigidBody.isValid()) return;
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

    if (config.parent && !parent) {
      throw new Error(`Parent joint '${config.parent}' was declared but could not be found in active memory elements.`);
    }

    const rbDesc = config.name === 'root'
      ? RAPIER.RigidBodyDesc.kinematicPositionBased()
      : RAPIER.RigidBodyDesc.dynamic()
          .setLinearDamping(0.8)
          .setAngularDamping(0.8);

    const position = spawnPoint.clone();
    if (parent) {
      position.copy(parent.mesh.position).add(this.getJointOffset(config.name));
    }

    rbDesc.setTranslation(position.x, position.y, position.z);
    const rigidBody = this.world.createRigidBody(rbDesc);

    const ALL = 0xFFFFFFFF >>> 0;
    const filter = ALL ^ this.currentBuildMask;
    const colDesc = RAPIER.ColliderDesc.ball(0.03)
      .setCollisionGroups(this.currentBuildMask, filter);
    const collider = this.world.createCollider(colDesc, rigidBody);
    try {
      // Ensure collision events are enabled for external interactions
      (collider as any).setActiveEvents?.(RAPIER.ActiveEvents.COLLISION_EVENTS);
    } catch (e) {
      // ignore if API differs
    }

    const sphereGeo = new THREE.SphereGeometry(0.03);
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const mesh = new THREE.Mesh(sphereGeo, material);
    this.scene.add(mesh);

    let boneMesh: THREE.Mesh | undefined;
    if (parent) {
      const thickness = config.category === 'extremity' ? 0.005 : 0.015;
      const boneGeo = new THREE.CapsuleGeometry(thickness, 0.1); 
      boneMesh = new THREE.Mesh(boneGeo, material);
      this.scene.add(boneMesh);
    }

    if (parent && config.dof > 0) {
      if (!parent.rigidBody || !rigidBody) {
        throw new Error(`Bodies not instantiated fully yet.`);
      }
      if (parent.rigidBody === rigidBody) {
        throw new Error(`Body A and Body B are pointing to the exact same memory handle.`);
      }

      const parentAnchor = {
        x: position.x - parent.mesh.position.x,
        y: position.y - parent.mesh.position.y,
        z: position.z - parent.mesh.position.z,
      };
      const childAnchor = { x: 0, y: 0, z: 0 };

      const jointParams = RAPIER.JointData.spherical(parentAnchor, childAnchor);
      this.world.createImpulseJoint(jointParams, parent.rigidBody, rigidBody, true);
    }

    return { config, rigidBody, collider, mesh, boneMesh, parent };
  }
  private getJointOffset(name: string): THREE.Vector3 {
    return JOINT_OFFSETS[name] ? JOINT_OFFSETS[name].clone() : new THREE.Vector3(0, 0.1, 0);
  }}
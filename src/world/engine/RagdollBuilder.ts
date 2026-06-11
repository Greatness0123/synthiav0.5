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

  constructor(world: RAPIER.World, scene: THREE.Scene) {
    this.world = world;
    this.scene = scene;
  }

  public build(config: BodyTypeConfig, spawnPoint: THREE.Vector3): Map<string, RagdollJoint> {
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

    return joints;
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

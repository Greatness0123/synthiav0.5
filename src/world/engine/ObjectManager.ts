/**
 * Manages spawning, moving, resizing, and deleting world objects.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ObjectPreset, OBJECT_PRESETS } from '../../constants/objectPresets';
import { RAGDOLL_GROUP, ENVIRONMENT_GROUP, getCollisionMask } from '../../constants/physics';
import { AudioEngine } from './AudioEngine';

export interface WorldObject {
  id: string;
  preset: ObjectPreset;
  mesh: THREE.Mesh | THREE.Group;
  rigidBody?: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  onContact?: (other: RAPIER.Collider) => void;
}

export class ObjectManager {
  private world: RAPIER.World;
  private scene: THREE.Scene;
  private objects: Map<string, WorldObject> = new Map();
  private audioEngine: AudioEngine;

  constructor(world: RAPIER.World, scene: THREE.Scene, audioEngine: AudioEngine) {
    this.world = world;
    this.scene = scene;
    this.audioEngine = audioEngine;
  }

  private eventCallback: ((type: string, data: any) => void) | null = null;

  public setEventCallback(cb: (type: string, data: any) => void) {
    this.eventCallback = cb;
  }

  public spawnObject(presetId: string, position: THREE.Vector3): WorldObject | null {
    const preset = OBJECT_PRESETS.find(p => p.id === presetId);
    if (!preset) return null;

    const id = Math.random().toString(36).substring(2, 9);

    if (preset.id === 'piano') {
      return this.spawnPiano(id, preset, position);
    }

    // Standard primitive spawn based on original logic
    const rbDesc = preset.mass > 0 ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed();
    rbDesc.setTranslation(position.x, position.y, position.z);
    const rigidBody = this.world.createRigidBody(rbDesc);

    let geometry: THREE.BufferGeometry;
    let colDesc: RAPIER.ColliderDesc;

    switch (preset.id) {
      case 'sphere':
        geometry = new THREE.SphereGeometry(0.5);
        colDesc = RAPIER.ColliderDesc.ball(0.5);
        break;
      case 'cylinder':
        geometry = new THREE.CylinderGeometry(0.5, 0.5, 1);
        colDesc = RAPIER.ColliderDesc.cylinder(0.5, 0.5);
        break;
      case 'wedge':
      case 'slope':
      case 'ramp':
        geometry = new THREE.BufferGeometry();
        // Create a simple wedge
        const vertices = new Float32Array([
          -0.5, -0.5,  0.5, // 0: front-bottom-left
           0.5, -0.5,  0.5, // 1: front-bottom-right
          -0.5, -0.5, -0.5, // 2: back-bottom-left
           0.5, -0.5, -0.5, // 3: back-bottom-right
          -0.5,  0.5, -0.5, // 4: back-top-left
           0.5,  0.5, -0.5  // 5: back-top-right
        ]);
        const indices = [
          0, 1, 3, 0, 3, 2, // bottom
          0, 1, 5, 0, 5, 4, // slope
          2, 3, 5, 2, 5, 4, // back
          0, 4, 2,          // left
          1, 5, 3           // right
        ];
        geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        colDesc = RAPIER.ColliderDesc.convexHull(vertices) || RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
        break;
      case 'cube':
      default:
        geometry = new THREE.BoxGeometry(1, 1, 1);
        colDesc = RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
        break;
    }

    const material = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(position);
    mesh.userData.isSynthiaPrimitive = true;
    this.scene.add(mesh);

    const collider = this.world.createCollider(colDesc, rigidBody);
    collider.setRestitution(preset.restitution);
    collider.setFriction(preset.friction);
    collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

    // Environment objects belong to ENVIRONMENT_GROUP and collide with RAGDOLL and ENVIRONMENT
    const collisionMask = getCollisionMask(ENVIRONMENT_GROUP, RAGDOLL_GROUP | ENVIRONMENT_GROUP);
    collider.setCollisionGroups(collisionMask);

    const worldObject: WorldObject = {
      id,
      preset,
      mesh,
      rigidBody,
      colliders: [collider]
    };

    this.objects.set(id, worldObject);
    return worldObject;
  }

  private spawnPiano(id: string, preset: ObjectPreset, position: THREE.Vector3): WorldObject {
    const group = new THREE.Group();
    group.position.copy(position);
    group.userData.isSynthiaPrimitive = true;
    this.scene.add(group);

    const rbDesc = RAPIER.RigidBodyDesc.fixed();
    rbDesc.setTranslation(position.x, position.y, position.z);
    const rigidBody = this.world.createRigidBody(rbDesc);

    const colliders: RAPIER.Collider[] = [];

    // Create 88 keys
    for (let i = 0; i < 88; i++) {
      const isBlack = [1, 3, 6, 8, 10].includes((i + 9) % 12);
      const width = isBlack ? 0.012 : 0.022;
      const height = isBlack ? 0.022 : 0.015;
      const depth = isBlack ? 0.08 : 0.12;
      const color = isBlack ? 0x1a1a1a : 0xe8e8e8;

      const geo = new THREE.BoxGeometry(width, height, depth);
      const mat = new THREE.MeshStandardMaterial({ color });
      const mesh = new THREE.Mesh(geo, mat);

      const xOffset = (i - 44) * 0.023; // Simple spacing
      const yOffset = isBlack ? 0.015 : 0;
      const zOffset = isBlack ? -0.02 : 0;

      mesh.position.set(xOffset, yOffset, zOffset);
      group.add(mesh);

      const colDesc = RAPIER.ColliderDesc.cuboid(width / 2, height / 2, depth / 2);
      colDesc.setTranslation(xOffset, yOffset, zOffset);
      colDesc.setSensor(true);
      colDesc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

      const collisionMask = getCollisionMask(ENVIRONMENT_GROUP, RAGDOLL_GROUP | ENVIRONMENT_GROUP);
      colDesc.setCollisionGroups(collisionMask);

      const collider = this.world.createCollider(colDesc, rigidBody);

      // Store note on collider for retrieval during contact
      const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const oct = Math.floor(i / 12);
      const noteName = notes[i % 12] + oct;
      (collider as any)._synthiaNote = noteName;

      colliders.push(collider);
    }

    const worldObject: WorldObject = { id, preset, mesh: group, rigidBody, colliders };
    this.objects.set(id, worldObject);
    return worldObject;
  }

  public deleteObject(id: string): void {
    const obj = this.objects.get(id);
    if (!obj) return;

    this.scene.remove(obj.mesh);
    if (obj.mesh instanceof THREE.Mesh) {
      obj.mesh.geometry.dispose();
      (obj.mesh.material as THREE.Material).dispose();
    } else {
      obj.mesh.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          (child.material as THREE.Material).dispose();
        }
      });
    }

    // Safely remove colliders using WASM bounds checks
    obj.colliders.forEach((collider) => {
      try {
        if (collider.isValid()) {
          this.world.removeCollider(collider, true);
        }
      } catch (e) {
        console.warn('ObjectManager: Collider removal caught', e);
      }
    });

    // Safely remove rigid body using WASM bounds checks
    try {
      if (obj.rigidBody && obj.rigidBody.isValid()) {
        this.world.removeRigidBody(obj.rigidBody);
      }
    } catch (e) {
      console.warn('ObjectManager: RigidBody removal caught', e);
    }

    this.objects.delete(id);
  }

  public getObjects(): Map<string, WorldObject> {
    return this.objects;
  }

  public syncVisuals() {
    this.objects.forEach((obj) => {
      if (obj.rigidBody && obj.rigidBody.isValid() && obj.preset.mass > 0) {
        const pos = obj.rigidBody.translation();
        const rot = obj.rigidBody.rotation();
        obj.mesh.position.set(pos.x, pos.y, pos.z);
        obj.mesh.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      }
    });
  }

  /**
   * Decoupled update loop: Extracts memory handlers safely before processing logic
   */
  public update(eventQueue: RAPIER.EventQueue) {
    const eventsBuffer: { handle1: number; handle2: number }[] = [];

    // Step 1: Drain handles quickly out of WASM space instantly
    try {
      eventQueue.drainCollisionEvents((handle1: number, handle2: number, started: boolean) => {
        if (started) {
          eventsBuffer.push({ handle1, handle2 });
        }
      });
    } catch (error) {
      console.warn('ObjectManager: Collision event drain failed safely caught:', error);
      return;
    }

    // Step 2: Safely read collider properties while loop is unlocked
    const activeColliders: { col1: RAPIER.Collider; col2: RAPIER.Collider }[] = [];
    for (const event of eventsBuffer) {
      try {
        const col1 = this.world.getCollider(event.handle1);
        const col2 = this.world.getCollider(event.handle2);
        if (col1 && col2 && col1.isValid() && col2.isValid()) {
          activeColliders.push({ col1, col2 });
        }
      } catch (error) {
        continue;
      }
    }

    // Step 3: Run standard business logic safely
    for (const pair of activeColliders) {
      const { col1, col2 } = pair;

      const note = (col1 as any)._synthiaNote || (col2 as any)._synthiaNote;
      if (note && this.eventCallback) {
        this.eventCallback('piano_note', { note });
        this.audioEngine.playNote(note);
      }

      // Button flash logic
      this.objects.forEach((obj) => {
        if (
          obj.preset.id === 'button' &&
          (obj.colliders.includes(col1) || obj.colliders.includes(col2))
        ) {
          if (this.eventCallback) this.eventCallback('button_press', { id: obj.id });
          
          if (obj.mesh instanceof THREE.Mesh) {
            obj.mesh.material = new THREE.MeshStandardMaterial({ color: 0xffffff });
            setTimeout(() => {
              if (obj.mesh && obj.mesh instanceof THREE.Mesh) {
                obj.mesh.material = new THREE.MeshStandardMaterial({ color: 0xcc0000 });
              }
            }, 200);
          }
        }
      });
    }
  }
}
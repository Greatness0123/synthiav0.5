/**
 * Manages spawning, moving, resizing, and deleting world objects.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ObjectPreset, OBJECT_PRESETS } from '../../constants/objectPresets';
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

    const id = Math.random().toString(36).substr(2, 9);

    if (preset.id === 'piano') {
      return this.spawnPiano(id, preset, position);
    }

    // Standard primitive spawn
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
    if (obj.rigidBody) this.world.removeRigidBody(obj.rigidBody);
    this.objects.delete(id);
  }

  public getObjects(): Map<string, WorldObject> {
    return this.objects;
  }

  public update(eventQueue: RAPIER.EventQueue) {
    const eventsBuffer: { handle1: number; handle2: number; started: boolean }[] = [];

    eventQueue.drainCollisionEvents((handle1: number, handle2: number, started: boolean) => {
      eventsBuffer.push({ handle1, handle2, started });
    });

    for (const event of eventsBuffer) {
      if (!event.started) continue;

      const col1 = this.world.getCollider(event.handle1);
      const col2 = this.world.getCollider(event.handle2);
      if (!col1 || !col2) continue;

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
          (obj.mesh as THREE.Mesh).material = new THREE.MeshStandardMaterial({ color: 0xffffff });
          setTimeout(() => {
            if (obj.mesh)
              (obj.mesh as THREE.Mesh).material = new THREE.MeshStandardMaterial({
                color: 0xcc0000,
              });
          }, 200);
        }
      });
    }
  }
}

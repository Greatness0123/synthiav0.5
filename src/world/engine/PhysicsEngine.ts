/**
 * Manages the Rapier physics world, stepping, and collider registry.
 */

import RAPIER from '@dimforge/rapier3d-compat';
import { logger as Logger } from '../../utils/logger';

export class PhysicsEngine {
  private world: RAPIER.World | null = null;
  private eventQueue: RAPIER.EventQueue | null = null;
  private initialized = false;
  public isReady = false;
  private isStepping = false;
  private isMutatingWorld = false;
  private isPhysicsBroken = false;

  public async init(): Promise<void> {
    try {
      await RAPIER.init();
      this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      this.world.numSolverIterations = 2;
      this.eventQueue = new RAPIER.EventQueue(true);
      this.initialized = true;
      Logger.info('PhysicsEngine: Rapier initialized');
    } catch (error) {
      Logger.error('PhysicsEngine: Failed to initialize Rapier', error);
      throw error;
    }
  }

  public step(): void {
    if (
      !this.initialized ||
      !this.isReady ||
      !this.world ||
      !this.eventQueue ||
      this.isStepping ||
      this.isMutatingWorld ||
      this.isPhysicsBroken
    ) return;

    this.isStepping = true;
    try {
      this.world.step(this.eventQueue);
    } catch (error) {
      Logger.error('PhysicsEngine: Fatal WASM memory or aliasing fault detected.', error);
      this.isPhysicsBroken = true;
    } finally {
      this.isStepping = false;
    }
  }

  public setMutating(mutating: boolean): void {
    this.isMutatingWorld = mutating;
    Logger.debug(`PhysicsEngine: Mutation lock set to ${mutating}`);
  }

  public setReady(ready: boolean): void {
    this.isReady = ready;
    Logger.info(`PhysicsEngine: Ready state set to ${ready}`);
  }

  public setGravity(y: number): void {
    if (this.world) {
      this.world.gravity = { x: 0, y, z: 0 };
    }
  }

  public getWorld(): RAPIER.World {
    if (!this.world) throw new Error('PhysicsEngine not initialized');
    return this.world;
  }

  public getEventQueue(): RAPIER.EventQueue {
    if (!this.eventQueue) throw new Error('PhysicsEngine not initialized');
    return this.eventQueue;
  }

  public drainEvents(onContact: (handle1: number, handle2: number, started: boolean) => void): void {
    if (this.eventQueue) {
      this.eventQueue.drainCollisionEvents((handle1: number, handle2: number, started: boolean) => {
        onContact(handle1, handle2, started);
      });
    }
  }

  public cleanup(): void {
    this.world?.free();
    this.eventQueue?.free();
    this.world = null;
    this.eventQueue = null;
    this.initialized = false;
    this.isReady = false;
  }
}

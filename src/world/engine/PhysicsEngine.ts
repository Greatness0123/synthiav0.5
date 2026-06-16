/**
 * Manages the Rapier physics world, stepping, and collider registry.
 */

import RAPIER from '@dimforge/rapier3d-compat';
import { logger as Logger } from '../../utils/logger';
import { ENVIRONMENT_GROUP, RAGDOLL_GROUP, getCollisionMask } from '../../constants/physics';

export class PhysicsEngine {
  private static rapierInitPromise: Promise<void> | null = null;
  private static rapierInitialized = false;

  private world: RAPIER.World | null = null;
  private eventQueue: RAPIER.EventQueue | null = null;
  private initialized = false;
  public isReady = false;
  public isStepping = false;
  private isMutatingWorld = false;
  private isPhysicsBroken = false;

  private static async ensureRapierInitialized(): Promise<void> {
    if (PhysicsEngine.rapierInitialized) return;

    if (!PhysicsEngine.rapierInitPromise) {
      PhysicsEngine.rapierInitPromise = (async () => {
        await RAPIER.init();
        PhysicsEngine.rapierInitialized = true;
      })();
    }

    try {
      await PhysicsEngine.rapierInitPromise;
    } catch (error) {
      PhysicsEngine.rapierInitPromise = null;
      throw error;
    }
  }

  public async init(): Promise<void> {
    try {
      await PhysicsEngine.ensureRapierInitialized();
      this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      this.world.numSolverIterations = 16;

      // Create a static ground plane
      const groundRbDesc = RAPIER.RigidBodyDesc.fixed();
      const groundRb = this.world.createRigidBody(groundRbDesc);
      const groundColDesc = RAPIER.ColliderDesc.cuboid(1000, 0.1, 1000);
      groundColDesc.setTranslation(0, -0.1, 0);

      const collisionMask = getCollisionMask(ENVIRONMENT_GROUP, RAGDOLL_GROUP | ENVIRONMENT_GROUP);
      groundColDesc.setCollisionGroups(collisionMask);

      this.world.createCollider(groundColDesc, groundRb);

      this.eventQueue = new RAPIER.EventQueue(true);
      this.initialized = true;
      this.isPhysicsBroken = false;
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
      this.isMutatingWorld || // Instantly drops frames when mutating
      this.isPhysicsBroken
    ) return;

    this.isStepping = true;
    try {
      this.world.step(this.eventQueue);
    } catch (error) {
      Logger.error('PhysicsEngine: Fatal WASM memory or aliasing fault detected.', error);
      this.isPhysicsBroken = true;
      this.isReady = false;
    } finally {
      this.isStepping = false;
    }
  }

  public get isBroken(): boolean {
    return this.isPhysicsBroken;
  }

  public setMutating(mutating: boolean): void {
    this.isMutatingWorld = mutating;
    Logger.info(`PhysicsEngine: Mutation lock set to ${mutating}`);
    if (mutating) {
      // Flush any pending events out of WASM space to avoid aliasing when we mutate the world
      try {
        if (this.eventQueue) {
          this.eventQueue.drainCollisionEvents(() => {});
        }
      } catch (e) {
        Logger.warn('PhysicsEngine: Failed to flush event queue during mutation safe-guard', e);
      }
      // Ensure step loop will not run while we're mutating
      this.isReady = false;
    }
  }

  public get isMutating(): boolean {
    return this.isMutatingWorld;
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
    if (this.eventQueue && !this.isMutatingWorld && !this.isPhysicsBroken) {
      try {
        this.eventQueue.drainCollisionEvents((handle1: number, handle2: number, started: boolean) => {
          onContact(handle1, handle2, started);
        });
      } catch (e) {
        Logger.warn('PhysicsEngine: drainEvents failed safely caught', e);
      }
    }
  }

  /**
   * Forcefully clear any pending events. Safe to call while preparing mutations.
   */
  public flushEventQueue(): void {
    try {
      if (this.eventQueue) this.eventQueue.drainCollisionEvents(() => {});
    } catch (e) {
      Logger.warn('PhysicsEngine: flushEventQueue failed safely caught', e);
    }
  }

  public cleanup(): void {
    this.world?.free();
    this.eventQueue?.free();
    this.world = null;
    this.eventQueue = null;
    this.initialized = false;
    this.isReady = false;
    this.isPhysicsBroken = false;
  }
}
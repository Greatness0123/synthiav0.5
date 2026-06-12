/**
 * Core Three.js scene manager, handling rendering and the main animation loop.
 */

import * as THREE from 'three';
import { PhysicsEngine } from './PhysicsEngine';
import { logger as Logger } from '../../utils/logger';

export class WorldEngine {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private physicsEngine: PhysicsEngine;
  private animationFrameId: number | null = null;
  private container: HTMLElement;
  private isRunning: boolean = false;

  constructor(container: HTMLElement, physicsEngine: PhysicsEngine) {
    this.container = container;
    this.physicsEngine = physicsEngine;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0a0a);

    const width = container.clientWidth;
    const height = container.clientHeight;

    this.camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000);
    this.camera.position.set(5, 5, 5);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.container.appendChild(this.renderer.domElement);

    this.setupLights();
    this.setupEnvironment();

    window.addEventListener('resize', this.onWindowResize);
  }

  private setupLights(): void {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    this.scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(10, 10, 10);
    directionalLight.castShadow = true;
    this.scene.add(directionalLight);
  }

  private setupEnvironment(): void {
    const gridHelper = new THREE.GridHelper(20, 20, 0x2a2a2a, 0x1a1a1a);
    this.scene.add(gridHelper);
  }

  private onWindowResize = (): void => {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private lastTime: number = 0;

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastTime = performance.now();

    const animate = (time: number) => {
      if (!this.isRunning) return;
      this.animationFrameId = requestAnimationFrame(animate);

      // Step physics
      try {
        this.physicsEngine.step();
        if (onStep) onStep();
      } catch (e) {
        // Silently handle Rapier recursion issues for now
      }

      // Cap delta time to avoid physics explosion
      const cappedDt = Math.min(dt, 0.1);

      // Step physics (sub-stepping if needed, but Rapier usually handles this internally)
      try {
        this.physicsEngine.step();
      } catch (e) {
        Logger.error('WorldEngine: Physics step failed', e);
        this.stop();
        return;
      }

      // TODO: Update Three.js objects from physics state

      this.renderer.render(this.scene, this.camera);
    };
    this.animationFrameId = requestAnimationFrame(animate);
    Logger.info('WorldEngine: Animation loop started');
  }

  public stop(): void {
    this.isRunning = false;
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    window.removeEventListener('resize', this.onWindowResize);
    this.renderer.dispose();
    Logger.info('WorldEngine: Animation loop stopped');
  }

  public getScene(): THREE.Scene {
    return this.scene;
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  public getRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }
}

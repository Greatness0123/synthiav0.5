/**
 * Core Three.js scene manager, handling rendering and the main animation loop.
 */

import * as THREE from 'three';
import { PhysicsEngine } from './PhysicsEngine';
import { CameraManager } from './CameraManager';
import { useUIStore } from '../../store/uiStore';
import { logger as Logger } from '../../utils/logger';

export class WorldEngine {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private cameraManager: CameraManager;
  private renderer: THREE.WebGLRenderer;
  private physicsEngine: PhysicsEngine;
  private animationFrameId: number | null = null;
  private container: HTMLElement;
  private pointerDownPosition = new THREE.Vector2();

  private ambientLight!: THREE.AmbientLight;
  private directionalLight!: THREE.DirectionalLight;
  private particles: THREE.Points | null = null;
  private particleTargetTime = 0;
  
  private floorMesh!: THREE.Mesh;
  private gridHelper!: THREE.GridHelper;

  // Offscreen AI frame (448×448 WebP base64, captured each animation frame)
  private lastAIFrame: string = '';
  private _lastPipErrorLog: number = 0;

  constructor(container: HTMLElement, physicsEngine: PhysicsEngine) {
    this.container = container;
    this.physicsEngine = physicsEngine;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0a0a);

    const width = container.clientWidth;
    const height = container.clientHeight;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(window.devicePixelRatio);

    // Clear existing canvas to prevent duplicates
    this.container.querySelectorAll('canvas').forEach(c => c.remove());
    this.container.appendChild(this.renderer.domElement);

    this.cameraManager = new CameraManager(this.renderer, this.scene, this.renderer.domElement);
    this.camera = this.cameraManager.getMainCamera();
    (window as any)._synthia_world_engine = this;

    this.setupLights();
    this.setupEnvironment();

    window.addEventListener('resize', this.onWindowResize);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
  }

  private selectionBox: THREE.BoxHelper | null = null;

  private setupLights(): void {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    this.scene.add(this.ambientLight);

    this.directionalLight = new THREE.DirectionalLight(0xffffff, 1.2);
    this.directionalLight.position.set(10, 10, 10);
    this.directionalLight.castShadow = true;
    this.scene.add(this.directionalLight);
  }

  private setupEnvironment(): void {
    // Grid Helper
    this.gridHelper = new THREE.GridHelper(1000, 100, 0x444444, 0x222222);
    this.scene.add(this.gridHelper);

    // Floor Mesh
    const floorGeometry = new THREE.PlaneGeometry(1000, 1000);
    const floorMaterial = new THREE.MeshStandardMaterial({ 
      color: 0x222222,
      roughness: 0.8,
      metalness: 0.2,
      transparent: true,
      opacity: 0.95
    });
    this.floorMesh = new THREE.Mesh(floorGeometry, floorMaterial);
    this.floorMesh.rotation.x = -Math.PI / 2; // Lay flat
    this.floorMesh.position.y = -0.01; // Slightly below y=0 to avoid z-fighting with objects resting on 0
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);
  }

  public updateFloor(showFloor: boolean, floorColor: string): void {
    if (this.floorMesh) {
      this.floorMesh.visible = showFloor;
      if (showFloor) {
        (this.floorMesh.material as THREE.MeshStandardMaterial).color.set(floorColor);
      }
    }
  }

  public updateGrid(showGrid: boolean): void {
    if (this.gridHelper) {
      this.gridHelper.visible = showGrid;
    }
  }

  private onWindowResize = (): void => {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;

    this.cameraManager.handleResize(width, height);
    this.renderer.setSize(width, height);
  };

  private onPointerDown = (event: PointerEvent): void => {
    this.pointerDownPosition.set(event.clientX, event.clientY);
  };

  private onPointerUp = (event: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    
    // Calculate how far the mouse was dragged between down and up
    const movementDistance = this.pointerDownPosition.distanceTo(new THREE.Vector2(event.clientX, event.clientY));
    if (movementDistance > 5) {
      return; // Ignore if user was dragging (e.g., camera orbiting)
    }

    const coords = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(coords, this.camera);

    // If the user clicked on the TransformControls gizmo helper itself,
    // bail out early so we don't accidentally detach the selection.
    const tc = this.cameraManager.getTransformControls();
    if (tc && tc.object) {
      const helperHits = raycaster.intersectObjects([tc.getHelper()], true);
      if (helperHits.length > 0) return;
    }

    const intersects = raycaster.intersectObjects(this.scene.children, true);
    let targetObject: THREE.Object3D | null = null;

    for (const intersect of intersects) {
      let current: THREE.Object3D | null = intersect.object;

      // Special case: check if it's a bone or mesh of the humanoid
      while (current) {
        if (current.userData.isSynthiaPrimitive || current.name.toLowerCase().includes('mixamo') || current.userData.isBone) {
          // If it's a bone/part of humanoid, select the whole humanoid root if possible
          let root: THREE.Object3D = current;
          while (root.parent && (root.parent.name.toLowerCase().includes('mixamo') || root.parent.userData.isSynthiaPrimitive)) {
            root = root.parent;
          }
          targetObject = root;
          break;
        }
        current = current.parent;
      }
      if (targetObject) break;
    }

    const { setSelectedEntityId, setActiveRightPanelTab } = useUIStore.getState();

    if (targetObject) {
      this.cameraManager.attachTransform(targetObject);
      setSelectedEntityId(targetObject.uuid);
      setActiveRightPanelTab('structure');

      // Add selection highlight
      if (this.selectionBox) this.scene.remove(this.selectionBox);
      this.selectionBox = new THREE.BoxHelper(targetObject, 0x0088ff);
      this.scene.add(this.selectionBox);
    } else {
      this.cameraManager.attachTransform(null);
      setSelectedEntityId(null);
      if (this.selectionBox) {
        this.scene.remove(this.selectionBox);
        this.selectionBox = null;
      }
    }
  };

  public start(onStep?: () => void): void {
    const animate = (time: number) => {
      this.animationFrameId = requestAnimationFrame(animate);

      // Step physics
      if (this.physicsEngine.isReady) {
        this.physicsEngine.step();
        if (!this.physicsEngine.isBroken && onStep) {
          onStep();
        }
      }

      // onStep already calls cameraManager.update(headMatrix, position) for humanoid mode.
      // Do NOT call cameraManager.update() here — it would overwrite the head-locked camera
      // with no-args (falling into the else branch), causing a one-frame flicker.

      // Render AI perception camera into the PiP render target (480×270)
      this.cameraManager.renderHeadCamera(this.scene);

      // Read PiP pixels IMMEDIATELY after rendering to the render target,
      // before any other render calls that could invalidate the GPU buffer.
      let pipFrameRead = false;
      let pipError: string | null = null;
      try {
        const pipCanvas = document.getElementById('model-input-pip-canvas') as HTMLCanvasElement;
        if (!pipCanvas) {
          // PiP canvas may not be mounted yet or is hidden. This is non-critical.
        } else {
          const ctx = pipCanvas.getContext('2d');
          if (!ctx) {
            pipError = 'Could not get 2D context from PiP canvas';
          } else {
            const rt = this.cameraManager.getRenderTarget();
            const width = rt.width;
            const height = rt.height;

            if (width <= 0 || height <= 0) {
              pipError = `Invalid render target dimensions: ${width}x${height}`;
            } else {
              const buffer = new Uint8Array(width * height * 4);
              this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, buffer);

              // Check if the read actually returned data (non-zero pixels)
              let hasNonZero = false;
              for (let i = 0; i < buffer.length; i += 4) {
                if (buffer[i] > 0 || buffer[i + 1] > 0 || buffer[i + 2] > 0) {
                  hasNonZero = true;
                  break;
                }
              }

              const imageData = ctx.createImageData(width, height);
              // Flip vertically since WebGL reads bottom-up but ImageData is top-down
              for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                  const srcIdx = (y * width + x) * 4;
                  const destIdx = ((height - 1 - y) * width + x) * 4;
                  imageData.data[destIdx] = buffer[srcIdx];
                  imageData.data[destIdx + 1] = buffer[srcIdx + 1];
                  imageData.data[destIdx + 2] = buffer[srcIdx + 2];
                  imageData.data[destIdx + 3] = 255;
                }
              }
              ctx.putImageData(imageData, 0, 0);
              pipFrameRead = true;

              if (!hasNonZero) {
                Logger.warn('WorldEngine: PiP read succeeded but all pixels are black — camera may not be positioned yet');
              }

              if ((window as any)._SYNTHIA_DEBUG_PIP) {
                ctx.fillStyle = '#fff';
                ctx.font = '10px monospace';
                ctx.fillText(`LIVE: ${new Date().toLocaleTimeString()}`, 10, 20);
                const frameCount = (window as any)._synthia_frame_count || 0;
                (window as any)._synthia_frame_count = frameCount + 1;
                ctx.fillText(`FRAMES: ${frameCount}`, 10, 40);
              }
            }
          }
        }
      } catch (err) {
        pipError = err instanceof Error ? err.message : String(err);
        Logger.warn('WorldEngine: PiP read failed', err);
      }

      // Always mark frame as available so PiP hides the eye icon,
      // even if the pixel read failed (shows dark frame instead of placeholder).
      // The eye SVG is confusing when the system is actually running.
      {
        const pipCanvas = document.getElementById('model-input-pip-canvas') as any;
        if (pipCanvas) pipCanvas._synthia_has_frame = true;
      }

      // Log PiP errors periodically (not every frame) for debugging
      if (pipError) {
        const now = Date.now();
        if (!this._lastPipErrorLog || now - this._lastPipErrorLog > 10000) {
          this._lastPipErrorLog = now;
          Logger.warn(`WorldEngine: PiP capture issue (will retry each frame): ${pipError}`);
        }
      }

      // Capture AI frame (448×448 WebP) from the dedicated render target
      try {
        this.lastAIFrame = this.cameraManager.captureAIFrame(this.scene);
      } catch (err) {
        Logger.warn('WorldEngine: AI frame capture failed', err);
        // Keep the last successful frame rather than clearing it
      }

      // Update particles
      if (this.particles && time > this.particleTargetTime) {
        this.scene.remove(this.particles);
        this.particles.geometry.dispose();
        (this.particles.material as THREE.Material).dispose();
        this.particles = null;
      } else if (this.particles) {
        const positions = this.particles.geometry.attributes.position.array as Float32Array;
        for (let i = 0; i < positions.length; i += 3) {
          positions[i + 1] += 0.02; // Float up
        }
        this.particles.geometry.attributes.position.needsUpdate = true;
      }

      if (this.selectionBox) {
        this.selectionBox.update();
      }

      // Use active camera from manager and render main view to screen
      this.camera = this.cameraManager.getMainCamera();
      this.renderer.render(this.scene, this.camera);
    };
    animate(performance.now());
    Logger.info('WorldEngine: Animation loop started');
  }

  public stop(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
    }
    window.removeEventListener('resize', this.onWindowResize);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.dispose();
    Logger.info('WorldEngine: Animation loop stopped');
  }

  public getScene(): THREE.Scene {
    return this.scene;
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.cameraManager.getMainCamera();
  }

  public getCameraManager(): CameraManager {
    return this.cameraManager;
  }

  public getRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }

  /**
   * Get the most recently captured AI perception frame (448×448 WebP base64, no prefix).
   * Updated every animation frame by captureAIFrame().
   */
  public getLastAIFrame(): string {
    return this.lastAIFrame;
  }

  public updateLighting(state: 'day' | 'night', transitionProgress: number): void {
    const daySky = new THREE.Color(0x1a1a2e);
    const nightSky = new THREE.Color(0x050508);
    const dayAmbient = 0.4;
    const nightAmbient = 0.05;
    const dayDirect = 1.2;
    const nightDirect = 0.1;

    const skyColor = new THREE.Color();
    const ambientIntensity = THREE.MathUtils.lerp(
      state === 'day' ? nightAmbient : dayAmbient,
      state === 'day' ? dayAmbient : nightAmbient,
      transitionProgress
    );
    const directionalIntensity = THREE.MathUtils.lerp(
      state === 'day' ? nightDirect : dayDirect,
      state === 'day' ? dayDirect : nightDirect,
      transitionProgress
    );

    skyColor.lerpColors(
      state === 'day' ? nightSky : daySky,
      state === 'day' ? daySky : nightSky,
      transitionProgress
    );

    this.scene.background = skyColor;
    this.ambientLight.intensity = ambientIntensity;
    this.directionalLight.intensity = directionalIntensity;
  }

  public spawnParticleBurst(position: THREE.Vector3): void {
    if (this.particles) return;

    const count = 100;
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = position.x + (Math.random() - 0.5) * 0.5;
      positions[i * 3 + 1] = position.y + (Math.random() - 0.5) * 0.5;
      positions[i * 3 + 2] = position.z + (Math.random() - 0.5) * 0.5;
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({ color: 0xffffff, size: 0.05, transparent: true, opacity: 0.8 });
    this.particles = new THREE.Points(geometry, material);
    this.scene.add(this.particles);
    this.particleTargetTime = performance.now() + 800;
  }
}

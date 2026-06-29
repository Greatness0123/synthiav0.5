/**
 * Manages Three.js cameras, modes, and head camera rendering.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { logger as Logger } from '../../utils/logger';

export type CameraMode = 'third_person' | 'first_person' | 'model_input';

export class CameraManager {
  private thirdPersonCamera: THREE.PerspectiveCamera;
  private firstPersonCamera: THREE.PerspectiveCamera;
  private aiPerceptionCamera: THREE.PerspectiveCamera;
  private renderTarget: THREE.WebGLRenderTarget;
  private mode: CameraMode = 'third_person';
  private controls: OrbitControls;
  private transformControls: TransformControls;
  private renderer: THREE.WebGLRenderer;

  public onDragEnd?: (object: THREE.Object3D) => void;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, canvas: HTMLCanvasElement) {
    this.renderer = renderer;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    this.thirdPersonCamera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
    this.thirdPersonCamera.position.set(5, 2, 5);

    this.firstPersonCamera = new THREE.PerspectiveCamera(90, width / height, 0.01, 100);
    this.aiPerceptionCamera = new THREE.PerspectiveCamera(110, 480 / 270, 0.01, 200);

    this.renderTarget = new THREE.WebGLRenderTarget(480, 270);

    this.controls = new OrbitControls(this.thirdPersonCamera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.target.set(0, 1, 0);

    this.transformControls = new TransformControls(this.thirdPersonCamera, canvas);
    scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value;
      if (!event.value && this.transformControls.object && this.onDragEnd) {
        this.onDragEnd(this.transformControls.object);
      }
    });
  }

  public update(headMatrix?: THREE.Matrix4, targetPos?: THREE.Vector3): void {
    if (headMatrix) {
      // Update head camera
      const headPos = new THREE.Vector3();
      const headQuat = new THREE.Quaternion();
      const headScale = new THREE.Vector3();
      headMatrix.decompose(headPos, headQuat, headScale);

      // Always update head-locked cameras using the provided matrix (which already includes eye offset and orientation)
      this.aiPerceptionCamera.position.copy(headPos);
      this.aiPerceptionCamera.quaternion.copy(headQuat);

      this.firstPersonCamera.position.copy(headPos);
      this.firstPersonCamera.quaternion.copy(headQuat);
    } else if (targetPos) {
      // Fallback for non-humanoids: orbit the perception camera slightly above-behind the object
      this.aiPerceptionCamera.position.set(targetPos.x, targetPos.y + 0.8, targetPos.z + 1.5);
      this.aiPerceptionCamera.lookAt(targetPos);
    } else {
      // No head transform available yet — position AI camera at a reasonable default
      // so the PiP always shows *something* rather than a black void at origin
      if (this.aiPerceptionCamera.position.length() < 0.1) {
        this.aiPerceptionCamera.position.set(0, 1.8, 0.5);
        this.aiPerceptionCamera.lookAt(0, 1.0, 10);
      }
    }

    if (this.mode === 'third_person') {
      if (targetPos) {
        if (isFinite(targetPos.x) && isFinite(targetPos.y) && isFinite(targetPos.z)) {
          this.controls.target.lerp(targetPos, 0.1);
        }
      }
      this.controls.update();
    }
  }

  public renderHeadCamera(scene: THREE.Scene): void {
    const currentRenderTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(scene, this.aiPerceptionCamera);
    this.renderer.setRenderTarget(currentRenderTarget);
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    this.controls.enabled = mode === 'third_person';
    Logger.info(`CameraManager: Switched to ${mode}`);
  }

  public handleResize(width: number, height: number): void {
    const aspect = width / height;
    this.thirdPersonCamera.aspect = aspect;
    this.thirdPersonCamera.updateProjectionMatrix();
    this.firstPersonCamera.aspect = aspect;
    this.firstPersonCamera.updateProjectionMatrix();
  }

  public attachTransform(object: THREE.Object3D | null): void {
    if (object) {
      this.transformControls.attach(object);
    } else {
      this.transformControls.detach();
    }
  }

  public getMainCamera(): THREE.PerspectiveCamera {
    switch (this.mode) {
      case 'first_person': return this.firstPersonCamera;
      case 'model_input': return this.aiPerceptionCamera;
      default: return this.thirdPersonCamera;
    }
  }

  public getHeadCamera(): THREE.PerspectiveCamera {
    return this.aiPerceptionCamera;
  }

  public getRenderTarget(): THREE.WebGLRenderTarget {
    return this.renderTarget;
  }

  public getTransformControls(): TransformControls {
    return this.transformControls;
  }
}

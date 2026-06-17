/**
 * Manages Three.js cameras, modes, and head camera rendering.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { logger as Logger } from '../../utils/logger';

export type CameraMode = 'third_person' | 'first_person' | 'model_input';

export class CameraManager {
  private mainCamera: THREE.PerspectiveCamera;
  private headCamera: THREE.PerspectiveCamera;
  private renderTarget: THREE.WebGLRenderTarget;
  private mode: CameraMode = 'third_person';
  private controls: OrbitControls;
  private transformControls: TransformControls;
  private renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, canvas: HTMLCanvasElement) {
    this.renderer = renderer;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    this.mainCamera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
    this.mainCamera.position.set(2, 2, 2);

    this.headCamera = new THREE.PerspectiveCamera(90, 480 / 270, 0.01, 100);

    this.renderTarget = new THREE.WebGLRenderTarget(480, 270);

    this.controls = new OrbitControls(this.mainCamera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;

    this.transformControls = new TransformControls(this.mainCamera, canvas);
    scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value;
    });
  }

  public update(headMatrix?: THREE.Matrix4, targetPos?: THREE.Vector3): void {
    if (headMatrix) {
      // Update head camera
      const headPos = new THREE.Vector3();
      const headQuat = new THREE.Quaternion();
      const headScale = new THREE.Vector3();
      headMatrix.decompose(headPos, headQuat, headScale);

      // Mixamo head convention: Forward is +Z. Offset forward.
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(headQuat);
      const camPos = headPos.clone().add(forward.multiplyScalar(0.15));

      this.headCamera.position.copy(camPos);
      this.headCamera.quaternion.copy(headQuat);

      if (this.mode === 'first_person') {
        this.mainCamera.position.copy(headPos);
        this.mainCamera.quaternion.copy(headQuat);
      }
    }

    if (this.mode === 'third_person') {
      if (targetPos) {
        this.controls.target.lerp(targetPos, 0.1);
      }
      this.controls.update();
    }
  }

  public renderHeadCamera(scene: THREE.Scene): void {
    const currentRenderTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.render(scene, this.headCamera);
    this.renderer.setRenderTarget(currentRenderTarget);
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    this.controls.enabled = mode === 'third_person';
    Logger.info(`CameraManager: Switched to ${mode}`);
  }

  public handleResize(width: number, height: number): void {
    this.mainCamera.aspect = width / height;
    this.mainCamera.updateProjectionMatrix();
  }

  public attachTransform(object: THREE.Object3D | null): void {
    if (object) {
      this.transformControls.attach(object);
    } else {
      this.transformControls.detach();
    }
  }

  public getMainCamera(): THREE.PerspectiveCamera {
    return this.mainCamera;
  }

  public getRenderTarget(): THREE.WebGLRenderTarget {
    return this.renderTarget;
  }
}

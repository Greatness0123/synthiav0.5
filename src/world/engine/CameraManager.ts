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
  private aiRenderTarget: THREE.WebGLRenderTarget;
  private mode: CameraMode = 'third_person';
  private controls: OrbitControls;
  private transformControls: TransformControls;
  private renderer: THREE.WebGLRenderer;

  // Gaze offset system — AI can look around within its field of view
  private gazeOffset: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  private targetGazeOffset: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  private gazeSmoothing: number = 0.1; // lerp factor per frame

  // Dedicated AI frame capture (448×448 for Qwen2.5-VL native tile size)
  private static readonly AI_VIEW_SIZE = 448;

  public onDragEnd?: (object: THREE.Object3D) => void;
  public onDragChanged?: (dragging: boolean, object: THREE.Object3D | null) => void;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, canvas: HTMLCanvasElement) {
    this.renderer = renderer;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    this.thirdPersonCamera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
    this.thirdPersonCamera.position.set(5, 2, 5);

    this.firstPersonCamera = new THREE.PerspectiveCamera(90, width / height, 0.01, 100);
    this.firstPersonCamera.position.set(0, 3, -4);
    this.firstPersonCamera.lookAt(0, 1, 0);
    this.aiPerceptionCamera = new THREE.PerspectiveCamera(110, 480 / 270, 0.01, 200);
    // Default position so the PiP shows something before the humanoid loads
    this.aiPerceptionCamera.position.set(0, 1.8, 0.5);
    this.aiPerceptionCamera.lookAt(0, 1.0, 10);

    // PiP display render target (480×270 for UI preview)
    this.renderTarget = new THREE.WebGLRenderTarget(480, 270);

    // Dedicated AI perception render target (448×448 for model input)
    const size = CameraManager.AI_VIEW_SIZE;
    this.aiRenderTarget = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });

    this.controls = new OrbitControls(this.thirdPersonCamera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.target.set(0, 1, 0);

    this.transformControls = new TransformControls(this.thirdPersonCamera, canvas);
    scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.controls.enabled = !event.value;
      const obj = this.transformControls.object;
      if (this.onDragChanged) {
        this.onDragChanged(!!event.value, obj ?? null);
      }
      if (!event.value && obj && this.onDragEnd) {
        this.onDragEnd(obj);
      }
    });
  }

  public update(headMatrix?: THREE.Matrix4, targetPos?: THREE.Vector3): void {
    // Smoothly interpolate gaze offset toward target
    this.gazeOffset.lerp(this.targetGazeOffset, this.gazeSmoothing);

    if (headMatrix) {
      // Update head camera
      const headPos = new THREE.Vector3();
      const headQuat = new THREE.Quaternion();
      const headScale = new THREE.Vector3();
      headMatrix.decompose(headPos, headQuat, headScale);

      // Apply gaze offset: rotate the offset by the head quaternion
      const rotatedGaze = this.gazeOffset.clone().applyQuaternion(headQuat);

      // AI perception camera: first-person (at the face plane, looking forward)
      this.aiPerceptionCamera.position.copy(headPos).add(rotatedGaze);

      // Look direction: -Z is camera forward in Three.js
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
      const gazeLookTarget = this.aiPerceptionCamera.position.clone().add(forward.clone().multiplyScalar(50));
      this.aiPerceptionCamera.up.set(0, 1, 0);
      this.aiPerceptionCamera.lookAt(gazeLookTarget);

      // User second-person camera: chase cam behind and above the model
      const chasePos = headPos.clone()
        .add(new THREE.Vector3(0, 2.0, 0))                      // 2.0m above head
        .add(forward.clone().negate().multiplyScalar(4));        // 4m behind
      // Snap to chase position if camera was at origin (never positioned yet),
      // otherwise lerp smoothly
      if (this.firstPersonCamera.position.length() < 0.5) {
        this.firstPersonCamera.position.copy(chasePos);
      } else {
        this.firstPersonCamera.position.lerp(chasePos, 0.1);
      }
      this.firstPersonCamera.up.set(0, 1, 0);
      this.firstPersonCamera.lookAt(headPos.x, headPos.y - 0.5, headPos.z);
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

  /**
   * Capture a 448×448 WebP frame from the AI perception camera into an offscreen buffer.
   * Returns base64-only string (no data URL prefix).
   * The image is flipped vertically to correct OpenGL bottom-up read.
   */
  public captureAIFrame(scene: THREE.Scene): string {
    const size = CameraManager.AI_VIEW_SIZE;
    const previousTarget = this.renderer.getRenderTarget();

    try {
      // Render head camera into dedicated AI render target
      this.renderer.setRenderTarget(this.aiRenderTarget);
      this.renderer.render(scene, this.aiPerceptionCamera);

      // Read pixels (bottom-up OpenGL convention)
      const pixelBuffer = new Uint8Array(size * size * 4);
      this.renderer.readRenderTargetPixels(this.aiRenderTarget, 0, 0, size, size, pixelBuffer);

      // Restore the previous render target IMMEDIATELY after pixel read.
      // Canvas operations below don't need the render target, and the main
      // renderer.render() call that follows MUST draw to the screen buffer.
      this.renderer.setRenderTarget(previousTarget);

      // Convert to canvas — flip vertically (OpenGL bottom-up → canvas top-down)
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      const imageData = new ImageData(new Uint8ClampedArray(pixelBuffer), size, size);

      // Flip: translate + scale vertically, then put image data
      ctx.translate(0, size);
      ctx.scale(1, -1);
      ctx.putImageData(imageData, 0, 0);

      // WebP at 0.7 quality — return base64 only, no prefix
      const dataURL = canvas.toDataURL('image/webp', 0.7);
      return dataURL.split(',')[1];
    } catch (err) {
      // Restore render target even on error to prevent GPU state corruption
      this.renderer.setRenderTarget(previousTarget);
      throw err;
    }
  }

  /**
   * Get the dedicated AI render target for PiP texture display.
   */
  public getAIRenderTarget(): THREE.WebGLRenderTarget {
    return this.aiRenderTarget;
  }

  /**
   * Set gaze target as a world-space point the AI wants to look at.
   * The camera will smoothly pan toward this point.
   */
  public setGazeTarget(point: { x: number; y: number; z: number } | null): void {
    if (!point) {
      this.targetGazeOffset.set(0, 0, 0);
      return;
    }
    // Convert world point to a local offset relative to current head position
    // This is approximate — the actual offset depends on head orientation each frame
    this.targetGazeOffset.set(point.x, point.y, point.z);
  }

  /**
   * Set gaze offset directly as relative angles (yaw, pitch) in radians.
   * Yaw: negative = left, positive = right. Pitch: negative = down, positive = up.
   * Clamped to ±0.4 rad (~23°) for natural eye movement.
   */
  public setGazeOffset(yaw: number, pitch: number): void {
    const maxOffset = 0.4;
    const clampedYaw = Math.max(-maxOffset, Math.min(maxOffset, yaw));
    const clampedPitch = Math.max(-maxOffset, Math.min(maxOffset, pitch));
    // Convert yaw/pamp to a 3D offset in the head's local space
    // Forward is Z+, so yaw rotates around Y, pitch rotates around X
    this.targetGazeOffset.set(
      Math.sin(clampedYaw) * 2,
      Math.sin(clampedPitch) * 2,
      Math.cos(clampedYaw) * Math.cos(clampedPitch) * 2
    );
  }

  /**
   * Get the current gaze offset (for debugging or crosshair position).
   */
  public getGazeOffset(): THREE.Vector3 {
    return this.gazeOffset.clone();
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
      // Defensive check: only attach if the object is in the scene graph
      if (object.parent === null) {
        this.transformControls.detach();
        return;
      }
      this.transformControls.attach(object);
    } else {
      this.transformControls.detach();
    }
  }

  public getMainCamera(): THREE.PerspectiveCamera {
    switch (this.mode) {
      case 'first_person': return this.aiPerceptionCamera;
      case 'model_input': return this.firstPersonCamera;
      default: return this.thirdPersonCamera;
    }
  }

  public getHeadCamera(): THREE.PerspectiveCamera {
    return this.aiPerceptionCamera;
  }

  public getCameraData(): Array<{ label: string; position: THREE.Vector3; quaternion: THREE.Quaternion; color: number }> {
    return [
      { label: '1ST', position: this.aiPerceptionCamera.position, quaternion: this.aiPerceptionCamera.quaternion, color: 0xff4444 },
      { label: '2ND', position: this.firstPersonCamera.position, quaternion: this.firstPersonCamera.quaternion, color: 0x44aaff },
      { label: '3RD', position: this.thirdPersonCamera.position, quaternion: this.thirdPersonCamera.quaternion, color: 0x44ff88 },
    ];
  }

  public getRenderTarget(): THREE.WebGLRenderTarget {
    return this.renderTarget;
  }

  public updateTransformControls(): void {
    // three.js r168+ handles TransformControls matrix updates automatically
    // during scene.updateMatrixWorld() — no manual call needed.
  }

  public getTransformControls(): TransformControls {
    return this.transformControls;
  }
}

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
  /** Chase / 3rd-person follow cam — positioned behind & above the head */
  private chaseCam: THREE.PerspectiveCamera;
  /** True first-person eye cam — locked to the head bone, used for AI perception AND the 'model_input' display view */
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
  /** When non-null, gaze is driven by a world-space look target instead of yaw/pitch */
  private gazeWorldTarget: THREE.Vector3 | null = null;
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

    // Chase cam: starts behind/above the model and follows it via lerp
    this.chaseCam = new THREE.PerspectiveCamera(90, width / height, 0.01, 100);
    this.chaseCam.position.set(0, 5, -6);
    this.chaseCam.lookAt(0, 1.5, 0);

    // AI eye cam: locked exactly to head bone every frame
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
    const isValidVector = (v: THREE.Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

    // Smoothly interpolate gaze offset toward target
    this.gazeOffset.lerp(this.targetGazeOffset, this.gazeSmoothing);

    if (headMatrix) {
      // Update head camera
      const headPos = new THREE.Vector3();
      const headQuat = new THREE.Quaternion();
      const headScale = new THREE.Vector3();
      headMatrix.decompose(headPos, headQuat, headScale);

      if (!isValidVector(headPos) || !isValidVector(this.gazeOffset)) {
        Logger.warn('CameraManager.update: invalid head transform or gaze offset detected, skipping update');
      } else {
        // If the AI set a world-space gaze target, compute the correct yaw/pitch
        // relative to the CURRENT head position every frame. This avoids the
        // "rocket launch" bug where a world coord gets stored as a local offset.
        if (this.gazeWorldTarget) {
          const toTarget = new THREE.Vector3().subVectors(this.gazeWorldTarget, headPos);
          const yaw = Math.atan2(toTarget.x, toTarget.z);   // world-space yaw
          const pitch = Math.atan2(toTarget.y, Math.sqrt(toTarget.x ** 2 + toTarget.z ** 2));
          // Clamp to safe eye-movement range and convert to the gaze offset space
          const maxAngle = 0.4;
          const clampedYaw = Math.max(-maxAngle, Math.min(maxAngle, yaw));
          const clampedPitch = Math.max(-maxAngle, Math.min(maxAngle, pitch));
          this.targetGazeOffset.set(
            Math.sin(clampedYaw) * 2,
            Math.sin(clampedPitch) * 2,
            Math.cos(clampedYaw) * Math.cos(clampedPitch) * 2
          );
        }

        // Apply gaze offset: rotate the small directional nudge by the head quaternion
        const rotatedGaze = this.gazeOffset.clone().applyQuaternion(headQuat);

        if (!isValidVector(rotatedGaze)) {
          Logger.warn('CameraManager.update: invalid rotated gaze detected, skipping camera assignment');
        } else {
          // AI perception camera: first-person (at the face plane, looking forward)
          this.aiPerceptionCamera.position.copy(headPos).add(rotatedGaze);

          // The headQuat is from HumanoidPhysicsBinder.getHeadTransform() which builds
          // a proper lookAt matrix from the empirically-computed forward/up vectors.
          this.aiPerceptionCamera.quaternion.copy(headQuat);
          this.aiPerceptionCamera.up.set(0, 1, 0);

          const forwardFromQuat = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
          // Chase cam: follows behind and above the model
          const chasePos = headPos.clone()
            .add(new THREE.Vector3(0, 2.0, 0))                       // 2.0m above head
            .add(forwardFromQuat.clone().negate().multiplyScalar(4)); // 4m behind
          // Snap to chase position if camera was near origin (never positioned yet),
          // otherwise lerp smoothly
          if (isValidVector(chasePos)) {
            if (this.chaseCam.position.length() < 0.5) {
              this.chaseCam.position.copy(chasePos);
            } else {
              this.chaseCam.position.lerp(chasePos, 0.1);
            }
          }
          this.chaseCam.up.set(0, 1, 0);
          this.chaseCam.lookAt(headPos.x, headPos.y - 0.5, headPos.z);
        }
      }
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

      // Manually flip pixels vertically (OpenGL bottom-up → canvas top-down)
      const bytesPerRow = size * 4;
      const flippedBuffer = new Uint8ClampedArray(size * size * 4);
      for (let y = 0; y < size; y++) {
        const srcOffset = y * bytesPerRow;
        const destOffset = (size - 1 - y) * bytesPerRow;
        flippedBuffer.set(pixelBuffer.subarray(srcOffset, srcOffset + bytesPerRow), destOffset);
      }

      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      const imageData = new ImageData(flippedBuffer, size, size);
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
   * The direction is re-computed per frame relative to the current head position,
   * clamped to safe eye-movement angles, so the camera never flies away.
   */
  public setGazeTarget(point: { x: number; y: number; z: number } | null): void {
    if (!point) {
      this.gazeWorldTarget = null;
      this.targetGazeOffset.set(0, 0, 0);
      return;
    }
    // Store the world target — update() converts it to a bounded yaw/pitch each frame
    this.gazeWorldTarget = new THREE.Vector3(point.x, point.y, point.z);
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
    this.transformControls.camera = this.getMainCamera();
    Logger.info(`CameraManager: Switched to ${mode}`);
  }

  public handleResize(width: number, height: number): void {
    const aspect = width / height;
    this.thirdPersonCamera.aspect = aspect;
    this.thirdPersonCamera.updateProjectionMatrix();
    this.chaseCam.aspect = aspect;
    this.chaseCam.updateProjectionMatrix();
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
      // 'first_person' = the AI's true eye view (aiPerceptionCamera, locked to head bone)
      case 'first_person': return this.aiPerceptionCamera;
      // 'model_input' = the chase/follow camera — behind and above the model
      case 'model_input': return this.chaseCam;
      default: return this.thirdPersonCamera;
    }
  }

  /** Returns the chase/follow camera (behind + above model). For debugging or a dedicated 2nd-person viewport. */
  public getChaseCam(): THREE.PerspectiveCamera {
    return this.chaseCam;
  }

  public getHeadCamera(): THREE.PerspectiveCamera {
    return this.aiPerceptionCamera;
  }

  public getCameraData(): Array<{ label: string; position: THREE.Vector3; quaternion: THREE.Quaternion; color: number }> {
    return [
      { label: 'EYE', position: this.aiPerceptionCamera.position, quaternion: this.aiPerceptionCamera.quaternion, color: 0xff4444 },
      { label: 'CHASE', position: this.chaseCam.position, quaternion: this.chaseCam.quaternion, color: 0x44aaff },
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

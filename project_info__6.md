# Camera Chaos Under AI Control — Root Cause Analysis

## Immediate Diagnosis

**The camera system has 3 independent failure modes, each caused by a different data-flow coupling. All three activate simultaneously when the AI starts sending action commands.**

---

## Failure Mode 1: Camera Tracks Bone Positions, Not Capsule Translation (Most Severe)

**File**: `src/world/hooks/useWorld.ts` lines ~97–104
**File**: `src/world/engine/CameraManager.ts` lines ~75–97

### The Data Flow

```
useWorld.ts onStep() {
  humanoidBinder.syncVisuals();          // ← may alter modelRoot.position.y
  humanoidBinder.getHeadTransform();      // ← reads bone WORLD positions = includes visual offsets
  → headMatrix = compose(position, quat, scale)  // position = bone-derived
  → cameraManager.update(headMatrix, headTransform.position)
}
```

### What `getHeadTransform()` Returns

In `HumanoidPhysicsBinder.ts` (~line 580):
```typescript
this.modelRoot.updateMatrixWorld(true);
headBone.getWorldPosition(headPos);  // ← bone position in world space
headBone.getWorldQuaternion(headQuat); // ← bone orientation in world space
```

**The critical issue**: `headBone.getWorldPosition()` traces through `this.modelRoot.position` AND all parent bone rotations. This means the camera position inherits **every visual offset** applied to `modelRoot.position.y`, including:

1. **The Floor Penetration Guard** (line ~390): `this.modelRoot.position.y += correction` — up to +0.04m/frame when bones clip through ground
2. **The Visual Hip-Drop Alignment** (line ~520, just added): `this.modelRoot.position.y -= floatDelta` — can be -0.5m+ when legs are elevated

When the AI issues pose changes, `modelRoot.position.y` can oscillate violently as these two systems fight — penetration guard pushes up, hip-drop pushes down. The head bone's world-Y follows this oscillation, and the camera sees it as vertical jitter.

### Why It Explodes Under AI Control

- **Diagnostic poses run at engine speed (60fps)**: Every frame, the pose is applied synchronously and the model root position settles within 1-2 frames. There's no gap between "pose applied" and "next pose."
- **AI packets arrive stochastically**: Network latency creates frame gaps. The model root bounces up (from previous frame's hip-drop) then snaps back down (when AI packet resets state). This creates vertical oscillation in the camera that appears as screen vibration.

### Evidence in the Camera Code

`CameraManager.update()` line ~87:
```typescript
this.aiPerceptionCamera.position.copy(headPos).add(rotatedGaze);
```
The AI perception camera is **rigidly locked** to `headPos` — every bone-derived jitter passes directly to the AI camera. The chase cam (line ~98):
```typescript
chasePos = headPos.clone().add((0,2,0)).add(forwardFromQuat.negate().multiplyScalar(4));
this.chaseCam.position.lerp(chasePos, 0.1);
```
The 0.1 lerp dampens ~90% of X/Z noise per frame, but Y still inherits the oscillation.

---

## Failure Mode 2: Chase Cam "Behind" Direction Depends on Head Bone Quaternion

**File**: `src/world/engine/CameraManager.ts` lines ~95–100

### The Data Flow

```typescript
const forwardFromQuat = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
const chasePos = headPos.clone()
  .add(new THREE.Vector3(0, 2.0, 0))
  .add(forwardFromQuat.clone().negate().multiplyScalar(4));
```

`headQuat` is derived from `headBone.getWorldQuaternion()` — which includes ALL parent bone rotations (spine, hips, etc.). When the AI sends a spine twist, the head's world quaternion rotates. The chase cam interprets this as "the character is looking in a new direction" and orbits to the new "behind" position.

**Example**: If the AI sets `mixamorigspine.yaw = 90°`, the head bone's world quaternion swings 90°. The forward direction for the chase cam instantly rotates 90°. The chase cam whips around to the character's side in a single frame. Then the next AI packet might undo the rotation, and the camera whips back.

### Why the user's diagnostic poses don't trigger this

Diagnostic poses set bone rotations **gradually** (via `lerpSpeed = 0.12`) in `updateMotorTargets()`: each frame the bone rotation moves 12% toward the target. But the user has `lockRotations(false, true)` on the capsule in `setMode('rigid')` — the capsule can still rotate due to physics forces. When the AI issues torque-like pose changes through the timeline stepper (which calls `setMotorTargets` directly with no lerp), the head quaternion can rotate instantly.

---

## Failure Mode 3: Angular Velocity Spikes Are Not Clamped at AI Entry Points

**File**: `src/world/engine/HumanoidPhysicsBinder.ts` lines ~440–450
**File**: `src/world/engine/PhysicsEngine.ts` lines ~74–94

### The Velocity Clamp System

The `PhysicsEngine` has a per-body velocity clamp:
```typescript
// PhysicsEngine.ts line 74
const scale = MAX_ANGULAR_VELOCITY / angSpeed;
// where MAX_ANGULAR_VELOCITY = 12.0 rad/s (anatomicalLimits.ts line 83)
```

12 rad/s = 688 degrees per second = nearly 2 full rotations per second. This is **not a safety clamp** — it's an upper bound that allows extremely fast spinning.

### Where Angular Velocity Builds Up

The capsule angular damping is set to **10.0** in `createRigidBodiesAndColliders()` (line ~235). This is very high — angular velocity should decay within 1-2 frames. But `setMode('rigid')` reduces it:
```typescript
this.capsuleBody.setAngularDamping(8.0);
```
This is still high, BUT: `lockRotations(false, true)` means rotations are not locked. Any torque from K-GRF (line ~610: `capsuleBody.applyTorqueImpulse(totalTorque, true)`) or from collision with spawned objects can spin the capsule. Once spinning, it takes several frames to stop even at 8.0 damping.

### The Cumulative Effect

1. AI sends pose → capsule stays upright (angular damping 8.0)
2. K-GRF applies torque from foot strokes → capsule gets small angular velocity
3. Next AI packet arrives → resets airborneTimer → K-GRF values change → different torque
4. Angular velocity accumulates → capsule slowly spins → chase cam orbits
5. The angular clamp (12 rad/s) never fires because damping keeps it below that threshold

---

## Summary: Why Diagnostic Poses Work But AI Commands Don't

| Factor | Diagnostic Poses | AI Commands |
|---|---|---|
| **Execution rate** | 60fps, synchronous | Stochastic over WebSocket |
| **modelRoot.position.y** | Settles in 1-2 frames | Oscillates from timer reset + hip-drop |
| **Bone rotation speed** | `lerpSpeed = 0.12` (gradual) | Instant through `setMotorTargets()` in timeline stepper |
| **Angular velocity** | None (capsule not involved) | K-GRF torques from foot stroke deltas |
| **Camera data source** | N/A (no AI running) | Bone world positions + bone quaternions |

---

## Recommended Fixes

### Fix 1: Camera Should Track Capsule Center, Not Head Bone

In `useWorld.ts`'s `onStep()`, instead of passing `headMatrix` (bone-derived) to the camera, pass the **capsule body translation** as a stable target:

```typescript
// Current (unstable):
const headTransform = humanoidBinder.getHeadTransform();
const headMatrix = new THREE.Matrix4().compose(headTransform.position, headTransform.quaternion, ...);
cameraManager.update(headMatrix, headTransform.position);

// Fix: pass capsule translation + head rotation separately
const capsulePos = humanoidBinder.getCapsuleBody()?.translation();
const stableTarget = new THREE.Vector3(capsulePos.x, capsulePos.y, capsulePos.z);
// Use head quaternion only for rotation, not position
```

### Fix 2: Chase Cam Should Use Capsule Forward Direction, Not Head Bone Forward

The head bone's world quaternion includes spine/hip rotations. The capsule's quaternion represents the true heading. Replace:

```typescript
// Current (unstable — head bone quaternion):
const forwardFromQuat = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);

// Fix (stable — capsule quaternion):
if (this.humanoidBinder.getCapsuleBody()) {
  const capsuleRot = this.humanoidBinder.getCapsuleBody()!.rotation();
  const capsuleQuat = new THREE.Quaternion(capsuleRot.x, capsuleRot.y, capsuleRot.z, capsuleRot.w);
  const forwardFromQuat = new THREE.Vector3(0, 0, -1).applyQuaternion(capsuleQuat);
}
```

### Fix 3: Clamp Angular Velocity at AI Entry Points

At the very start of `moveCharacter()`, `executeJump()`, and `executeProgramSequence()`, add:

```typescript
// Clamp angular velocity to prevent spin explosions
const currentAngVel = this.capsuleBody.angvel();
if (Math.abs(currentAngVel.y) > 2.0) {
  this.capsuleBody.setAngvel({ x: 0, y: Math.sign(currentAngVel.y) * 2.0, z: 0 }, true);
}
```

### Fix 4: Reduce MAX_ANGULAR_VELOCITY in anatomicalLimits.ts

Change from 12.0 rad/s to 3.0 rad/s — this prevents the clamp from being a "let anything through" value.

### Fix 5: Make the Visual Hip-Drop Only Apply When Not AI-Controlled

The hip-drop should be gated by the AI activity timer, just like the weariness system:

```typescript
if (isCapsuleOnGround && !aiRecentlyActive) {
  // ... apply hip-drop
}
```

---

## Files That Need Changes

| File | Line(s) | Change |
|---|---|---|
| `src/world/engine/CameraManager.ts` | 85–100 | Make chase cam use capsule quaternion for forward direction, not head quaternion |
| `src/world/hooks/useWorld.ts` | 95–105 | Pass capsule translation as stable camera target, not bone world position |
| `src/world/engine/HumanoidPhysicsBinder.ts` | ~440, ~450, ~610 | Add angular velocity clamping at AI entry points |
| `src/constants/anatomicalLimits.ts` | 83 | Reduce MAX_ANGULAR_VELOCITY from 12.0 to 3.0 |
| `src/world/engine/HumanoidPhysicsBinder.ts` | ~530 | Gate hip-drop behind `!aiRecentlyActive` to prevent visual offset oscillation during AI activity |

---

## Testing Verification

After applying the fixes, verify:

1. **Diagnostic poses still show correct hip-drop**: When no AI activity, static bent-knee poses still have feet grounded
2. **AI commands no longer cause camera jitter**: The camera target stays on capsule center, not bobbing bone positions
3. **Chase cam stays behind character**: When the AI rotates spine, the chase cam doesn't orbit — it stays behind the capsule's actual heading
4. **No angular velocity explosion**: Apply extreme K-GRF or collisions, capsule doesn't spin faster than ~2 rad/s
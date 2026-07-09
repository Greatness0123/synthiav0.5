# Synthia — Deep Diagnostic Report: Walking, Cameras, and Diagnostic Poses

## Summary

This report investigates three specific problems in the Synthia AI humanoid simulation system: (1) the AI doesn't understand walking mechanics despite being told about K-GRF; (2) the AI perception camera and chase camera move when they shouldn't; (3) the diagnostic poses need updating with better-calibrated poses and finger details.

---

## Problem 1: Walking Mechanics — The AI Can't Figure Out How to Walk

### Root Cause: The Living Document Tells the AI the Wrong Story

The system prompt sent to the AI model (both Gemini and OpenAI-compatible providers) contains detailed joint-axis maps and rotation instructions but **never explicitly tells the AI how walking works in this specific simulation**.

**The critical gap**: There's a disconnect between what the `payloadBuilder.buildPerceptionSummary()` method tells the AI (every cycle as user-context) versus what the system prompt tells the AI (set at session start).

**Where the K-GRF explanation lives** — `coordinator/src/payloadBuilder.ts`, lines 131-171:
```
LOCOMOTION PHYSICS — HOW TO MOVE:
• Your body is a single capsule. It moves through Kinematic Ground Reaction Forces (K-GRF).
• When your foot/toe bones are touching the ground AND you move them (by setting joint rotations),
  the system detects foot movement against the ground and applies a proportional impulse to your capsule.
• To move FORWARD: place your toes/feet on the ground, then push them BACKWARD (by rotating
  your hips and knees to stroke backward). The K-GRF system will convert this into forward capsule movement.
• ...
```

This explanation is **correct** for the current architecture — but it's embedded in the `buildPerceptionSummary()` method which generates a user-level text block. The AI sees this text every cycle, but it's treated as situational awareness, not an authoritative system directive.

**Where the AI gets its "canonical" instructions** — `coordinator/src/providers/geminiProvider.ts` and `openaiCompatProvider.ts`. The system prompt in both files says:
```
You inhabit a humanoid body with approximately 80 joints and 120 degrees of freedom...
Your root balance is artificially maintained by an invisible physics capsule. You do not need to constantly balance your core to prevent falling.
```

The system prompt mentions the capsule but **never explains**:
- How the capsule moves
- That magical locomotion commands like "walkforward" no longer work
- That the ONLY way to move is to stroke feet backward against the ground

**The fatal code comment** in `HumanoidPhysicsBinder.ts`, `executeProgramSequence()`:
```typescript
// All other magical locomotion commands (walkforward, strafe, etc) have been removed.
// The AI must now physically drive the capsule forward using ground reaction forces (K-GRF)
// by placing its feet on the floor and stroking backwards.
```

This comment accurately describes the design intent — but the AI never reads code comments. The system prompt doesn't convey this.

### Why the AI Can't Figure It Out

1. **The system prompt tells the AI it CAN use `program_sequence`** with abstract names like `["walkforward"]`, but the engine silently ignores these. The old `executeProgramSequence` method was gutted — only `stand/upright/recover/reorient` and `jump/crouch/fall` still work. All locomotion programs are deleted.

2. **The K-GRF explanation is in the user message** (via `perception_summary`), which carries less weight for the AI than the system prompt. The AI is trained to follow system instructions over user-supplied context.

3. **The system prompt actively trains the AI to NOT walk**: it says "Your root balance is artificially maintained by an invisible physics capsule. You do not need to constantly balance your core to prevent falling." This makes the AI think movement is abstracted away from physics.

4. **The joint axis map only describes rotation directions**, not how rotations at the hip/knee produce ground forces that move the capsule.

### Recommended Fix (for Act Mode)

1. **Add K-GRF and walking explanation to the system prompt** in both `geminiProvider.ts` and `openaiCompatProvider.ts`. Place it right after the "JOINT AXIS MAP" section:

```
LOCOMOTION PHYSICS — GROUND REACTION FORCES:
Your body sits inside an invisible physics capsule. The capsule does NOT move on its own.
To move your body through space, you must generate Kinematic Ground Reaction Forces (K-GRF):
  1. Place your foot/toe bones against the ground (set mixamorigleftupleg/rightupleg and leg/knee angles so the foot contacts the floor).
  2. Push the foot BACKWARD relative to your body (stroke your hips/knees to drag the foot backward along the ground).
  3. The system detects this backward foot motion against the ground and converts it into forward capsule movement.
  4. Switch which foot is pushing to walk continuously: right foot pushes while left foot lifts, then vice versa.
  5. To TURN: push one foot backward more than the other (asymmetric foot stroke). The torque system converts this into rotation.
  6. To STOP: dig your toes forward or hold both feet stationary on the ground.
  
CRITICAL: The old abstract motor programs for walking/strafe/running no longer exist. You cannot say "walk forward" in program_sequence and expect movement. You MUST physically stroke your feet against the ground.
```

2. **Move the K-GRF explanation from `buildPerceptionSummary()` into the canonical system prompt** and keep the user-context version as a reminder.

---

## Problem 2: Camera Movement Diagnosis

### The AI Perception Camera

**Current behavior**: The AI perception camera (`aiPerceptionCamera`) is locked to the head bone's world transform. Every frame in `CameraManager.update()`, it:

```typescript
// CameraManager.ts lines 125-138
if (headMatrix) {
  const headPos = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  headMatrix.decompose(headPos, headQuat, headScale);
  // ...
  this.aiPerceptionCamera.position.copy(headPos).add(rotatedGaze);
  this.aiPerceptionCamera.quaternion.copy(headQuat);
}
```

The `headMatrix` comes from `HumanoidPhysicsBinder.getHeadTransform()` (called in `useWorld.ts` animation step), which returns a position offset 0.5m **forward** from the head bone and an orientation computed via `lookAt()`.

**This is CORRECT design** — the camera follows the head. The user says "the act of it moving when action is sent by the ai is coming from I do not know." The answer: **the AI is rotating the `mixamorighead` bone**, and the camera follows because it's locked to the head bone's world quaternion. If the AI sends `mixamorighead: 30` (30° pitch), the head bone rotates, `getHeadTransform()` picks up the rotated orientation, and the camera rotates with it.

**But there IS a problem**: The `getHeadTransform()` method applies the forward offset using `this.forwardVector` which was computed in `calculateCameraVectors()` from the bind-pose arm vectors and neck-to-head vector. If this computation is wrong (due to the model's bind pose having unusual proportions), the camera will be offset in the wrong direction.

**The real stability issue**: The `getHeadTransform()` calls `modelRoot.updateMatrixWorld(true)` every frame, then gets head bone world position/quaternion. If `syncVisuals()` has NOT been called before `getHeadTransform()` in a given frame, the bone matrices will be stale, and the camera will jump to last frame's position. Looking at the animation loop in `useWorld.ts`:

```typescript
humanoidBinder.updateMotorTargets();  // Step 1: update bone rotations
humanoidBinder.syncVisuals();         // Step 2: sync capsule, call updateMatrixWorld
// ...
const headTransform = humanoidBinder.getHeadTransform();  // Step 3: get fresh head transform
```

This order is correct — `syncVisuals()` updates matrixWorld, then `getHeadTransform()` reads it. So stale transforms shouldn't be an issue.

**The REAL bug with the AI camera**: Look at the `else` branches in `CameraManager.update()`:

```typescript
} else if (targetPos) {
  // Fallback for non-humanoids: orbit the perception camera slightly above-behind the object
  this.aiPerceptionCamera.position.set(targetPos.x, targetPos.y + 0.8, targetPos.z + 1.5);
  this.aiPerceptionCamera.lookAt(targetPos);
} else {
  // No head transform available yet — position AI camera at a reasonable default
  if (this.aiPerceptionCamera.position.length() < 0.1) {
    this.aiPerceptionCamera.position.set(0, 1.8, 0.5);
    this.aiPerceptionCamera.lookAt(0, 1.0, 10);
  }
}
```

If `headMatrix` is null for even a single frame (which shouldn't happen for humanoid mode but could during the first frame after model load before build steps complete), the camera jumps to the fallback position. This causes a one-frame flicker that `captureAIFrame()` or the PiP display might catch.

### The Chase Camera

**Current behavior**: The chase cam (`chaseCam`) is set to a **fixed world-space position** at (0, 5, -6):

```typescript
// CameraManager.ts constructor
this.chaseCamOrigin = new THREE.Vector3(0, 5, -6);
this.chaseLookTarget = new THREE.Vector3(0, 1.5, 0);

// CameraManager.ts update() — every frame
this.chaseCam.position.copy(this.chaseCamOrigin);
this.chaseCam.up.set(0, 1, 0);
this.chaseCam.lookAt(effectiveLookTarget.x, effectiveLookTarget.y - 0.5, effectiveLookTarget.z);
```

**This is FIXED in world space**, not relative to the AI. If the AI walks to position (10, 0, 5), the chase camera stays at (0, 5, -6) and just looks toward the AI's new position. The AI would appear small and distant in the chase cam view.

**The user expects** the chase cam to be in a fixed position **relative to the AI's body** — always behind and above at a constant offset in the AI's local coordinate system.

**Why it appears to "move"**: The `chaseCamOrigin` is never updated based on the AI's position. As the AI moves through the world, the fixed world-space camera provides a less useful view.

**The fix** should compute `chaseCamOrigin` relative to the capsule position:

```typescript
// In update(), compute chaseCamOrigin from capsule position + relative offset
const RELATIVE_OFFSET = new THREE.Vector3(0, 5, -6);
const chasePos = new THREE.Vector3().copy(capsulePos).add(RELATIVE_OFFSET);
this.chaseCam.position.copy(chasePos);
```

### Summary of Camera Issues

| Camera | Current Behavior | Expected Behavior | Bug |
|--------|-----------------|-------------------|-----|
| AI Perception | Locked to head bone, offset forward 0.5m | Same — but should NOT move unless AI rotates head | No bug — follows head as designed. AI rotates head → camera rotates. |
| Chase (spectator) | Fixed at world (0, 5, -6), looks at model | Fixed RELATIVE to AI body (behind & above at constant offset) | Bug: origin is world-space, not AI-relative. As AI walks, camera doesn't follow the AI, making the AI appear to shrink. |

---

## Problem 3: Diagnostic Poses Assessment

### File: `diagnostic_poses.js` — Current State

The file is **already comprehensive** with 6 tiers of poses:

| Tier | Content | Status |
|------|---------|--------|
| 0 | RESET to T-Pose | ✅ Basic |
| 1 | Single-axis isolation (head, spine, arms, elbows, knees, hips) | ✅ Basic |
| 2 | **Finger & hand detail poses** (NEW) — open hand, closed fist, pointing, peace sign, OK sign, thumbs up, half-flexed | ✅ Good |
| 3 | Compound natural poses with finger details — arms-down stance, overhead, reach forward, defensive guard, wave, crouch | ✅ Good |
| 4 | Complex full-body — superhero landing, sprint start, stumble, tree pose | ✅ Good |
| 5 | **Timed chained motion sequences** — walk cycle (4 phases, 800ms), run cycle (3 phases, 500ms), run→jump, spin 360° (5 phases, 1000ms), squat→stand, side-steps, piano playing | ✅ Excellent |
| 6 | Finger wiggle timed sequences — sequential thumb→index→middle→ring→pinky | ✅ Good (partially read) |

### Issues Found

1. **The file was truncated when read** — the remaining finger wiggle sequences and any additional poses after line ~2000 need to be verified.

2. **Walk cycle angles may need tuning**: The walk cycle uses `mixamorigrightupleg: 30°` for the forward step and `mixamorigleftupleg: -10°` for the trailing leg. Actual human walking requires more hip flexion (35-45°) during the swing phase and the knee should bend more as the foot lifts (60-90° knee flexion). The current angles produce a stiff shuffle, not a natural walk.

3. **No toe-off phase**: Human walking has a push-off phase where the ankle/toe extends (plantarflexion) to propel forward. The walk sequence only has 4 phases — a real gait cycle needs 8 phases (heel strike, foot flat, mid-stance, heel-off, toe-off, early swing, mid-swing, late swing).

4. **No weight transfer**: The walk sequence doesn't include lateral hip shift (modeled via spine roll or hip Z rotation) to transfer weight onto the stance leg. Without this, the walk looks robotic.

5. **Running sequence knee angles may be too shallow**: Running with `leftleg: -30°` during the airborne phase doesn't produce enough knee tuck. Real running has knee flexion of 90-120° during the recovery phase.

6. **Finger poses look good** — the tendon synergy constraint (terminal segments 2/3 require base segment 1 to be flexed) is respected in all poses. The constraint exists in `rigConstraints.ts` and is enforced in `HumanoidPhysicsBinder.validateAndApplyTimeline()`.

### Recommended Additions

1. **Proper 8-phase walk cycle** with toe-off and heel-strike at each phase:
   - Frame 0: Heel strike right (leg extended, heel down)
   - Frame 1: Foot flat right (ankle dorsiflexion, weight accepting)
   - Frame 2: Mid-stance right (single leg support, hip extends)
   - Frame 3: Heel-off right (ankle plantarflexion beginning)
   - Frame 4: Toe-off right (powerful push-off, knee bends)
   - Frame 5: Early swing right (knee flexed, foot lifts)
   - Frame 6: Mid-swing right (knee extends, foot passes stance leg)
   - Frame 7: Late swing right (leg extends, preparing for heel strike)

2. **Lateral arm swing** — add slight arm abduction/adduction to the walk cycle for natural counterbalance.

3. **Torso counter-rotation** — add spine Y rotation (yaw) to counterbalance the swinging legs during walking.

4. **Spin with arms** — the current spin sequence only uses asymmetric foot strokes. Add arm position (one arm tucked, one arm extended) for moment-of-inertia control during the spin.

5. **Piano sequence is well done** — the sequential finger presses with time offsets of 100ms each are realistic for moderate tempo playing.

### Specific Angle Corrections Needed

**Walk Cycle Frame 1 (200ms)** — Right leg steps forward:
- Current: `mixamorigrightupleg: 30°` — increase to 40° for larger step
- Current: `mixamorigrightleg: -30°` — keep, this is good knee bend during swing
- Current: `mixamorigleftupleg: -10°` — decrease to -5° (less hip extension, more neutral)
- Missing: `mixamorigrighttoebase: -15°` — add toe extension for toe-off
- Missing: `mixamorigspine1: [3°, 0, 5°]` — add lateral tilt toward stance leg

**Run Cycle Frame 1 (200ms)** — Drive phase:
- Current: `mixamorigleftupleg: 60°` — this is good for forward drive
- Current: `mixamorigleftleg: -40°` — increase to -60° for more knee bend
- Missing: `mixamoriglefttoebase: -20°` — add push-off

**Run → Jump Frame 2 (400ms)** — Jump height phase:
- Current: legs extend to -10° — increase extension to 0° (straight legs) for full jump extension
- Add toes: `mixamoriglefttoebase: -30°, mixamorigrighttoebase: -30°` for last push-off

---

## Summary of All Three Issues

| Issue | Root Cause | Severity | Recommended Action |
|-------|-----------|----------|-------------------|
| AI can't walk | System prompt doesn't explain K-GRF locomotion. The only K-GRF explanation is in a user-context method in payloadBuilder.ts, not in the authoritative system prompt. | **High** | Add walking/K-GRF explanation to provider system prompts. Remove obsolete locomotion program names. |
| AI camera "moves" when AI acts | This is **by design** — the camera is locked to the head bone. When AI rotates `mixamorighead`, the camera follows. This is documented in CameraManager.ts comments. | **Low** (expected behavior) | Document to user: "The AI camera follows the head bone. If the AI rotates its head, the camera rotates. This is intentional." |
| Chase camera "moves" | `chaseCamOrigin` is fixed at WORLD position (0, 5, -6), not relative to the AI's body. As AI walks, camera stays in world-space. | **Medium** | Change to RELATIVE calculation: compute chase cam position from capsule position + fixed offset in AI's local space. |
| Diagnostic poses need improvement | Walk cycle is too shallow (only 4 phases, no toe-off). Run cycle knees need deeper bend. Missing lateral weight shift. | **Medium** | Expand walk cycle to 8 phases with proper gait biomechanics. Add toe-off, heel-strike, and weight transfer. Tune angle values. |

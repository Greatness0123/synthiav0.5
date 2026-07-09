# Synthia — Codebase Diagnosis: Locomotion, Camera, and Diagnostic Poses

## Summary

Analysis of three interconnected problems in the Synthia AI physics sandbox: (1) the AI doesn't understand it must sequentially place feet to generate forward motion via Kinematic Ground Reaction Forces (K-GRF); (2) the chase camera and AI perception camera have unintended movement despite being designed as fixed/head-locked cameras; (3) the `diagnostic_poses.js` file needs enhancement with complete finger-detailed, chained-motion poses.

---

## Problem 1: AI Understanding of Locomotion (How to Move)

### Architecture Detail

The system uses **Kinematic Ground Reaction Forces (K-GRF)** for locomotion. This is NOT a "move forward" command — the AI must physically place its feet on the ground and push backward to generate forward momentum. The old "magical" locomotion commands (walkforward, strafe, etc.) have been **intentionally removed**.

**Key mechanism** (`HumanoidPhysicsBinder.ts`, `applyKinematicGroundReactionForces()`, ~line 310):

1. Every frame, the K-GRF function compares current vs. previous world positions of foot/toe bones
2. When a foot bone is touching the ground (Y <= `groundSurfaceY` + 0.15) AND moves horizontally, an **opposite impulse** is applied to the capsule
3. The multiplier is `KGRF_MULTIPLIER = 150.0` — a foot stroke of 0.1m produces ~15 N·s impulse
4. **Only forward/backward** foot motion generates significant impulse; lateral motion gets a small stabilizing torque only
5. The system also applies **angular velocity safety clamping** at 2.0 rad/s (~115°/s) to prevent capsule whip

**What the AI receives** (`payloadBuilder.ts` lines 146-170):

The payload includes a `LOCOMOTION PHYSICS` block that tells the AI:
- "To move FORWARD: place your toes/feet on the ground, then push them BACKWARD"
- "To TURN: push one foot backward more than the other"
- "K-GRF ONLY works when your foot bones are in contact with the ground surface"
- "Jumping: set both legs to push downward while airborne timer is zero"

**The gap**: The `executeProgramSequence()` method (`HumanoidPhysicsBinder.ts` ~line 1297) contains an `else` branch on line 1338 that **silently does nothing** for any unrecognized program name. If the AI outputs `program_sequence: ["walkforward"]`, it is silently consumed and no movement happens. The comment even says: "All other magical locomotion commands ... have been removed."

**What must change**: The AI must output explicit joint overrides (hip/knee angles) that stroke the toe bones backward along the ground. The payload's locomotion instruction is good but needs a **concrete example**, e.g.:
> "Example: To move forward, set `mixamorigrightupleg` to [-10°, 0, 0] and `mixamorigrightleg` to [-30°] to lift the right foot, then set `mixamorigrightupleg` to [30°, 0, 0] to stroke it backward against the floor."

---

## Problem 2: Camera Position Diagnosis (Why Cameras Move)

### The Chase Camera is CORRECTLY Fixed — Rotates Only

The chase camera (`CameraManager.ts`) is implemented correctly as a fixed spectator camera. Key evidence:

**Lines 25-28 in constructor**:
```typescript
this.chaseCam.position.set(0, 5, -6);
this.chaseCam.lookAt(0, 1.5, 0);
this.chaseCamOrigin = new THREE.Vector3(0, 5, -6);
this.chaseLookTarget = new THREE.Vector3(0, 1.5, 0);
```

**Lines 139-140 in `update()`**:
```typescript
this.chaseCam.position.copy(this.chaseCamOrigin);
```
The position is **always reset to the fixed origin** every frame. It only changes its `lookAt` target to track the capsule. This **appears** as movement because the camera rotates in place, but it is not translating.

### The AI Perception Camera is Correctly Head-Locked

The AI perception camera reads the head bone transform directly:
```typescript
this.aiPerceptionCamera.quaternion.copy(headQuat);
```

When the AI rotates `mixamorighead` via joint overrides, the camera follows. This is **intended and correct** — the AI controls its view by rotating its head bone.

### THE REAL BUG: Two Gaze Pathways Conflict

There are **two competing gaze pathways**:

1. **`synthia:gaze` event** → dispatched by `CoordinatorContext.tsx` line 113:
   ```typescript
   window.dispatchEvent(new CustomEvent('synthia:gaze', { detail: { gazeTarget: data.gazeTarget } }));
   ```
   This calls either `setGazeOffset(yaw, pitch)` or `setGazeTarget(worldPoint)` in `CameraManager.ts`.

2. **Head bone rotation via `setMotorTargets()`** → the AI rotates `mixamorighead` through joint_overrides, and the camera follows via `headQuat`.

**The conflict**: If the AI rotates its head via joint_overrides AND sends a `gaze_target`, the gaze offset adds a small nudge ON TOP of the head rotation. This creates an apparent "camera moving independently" effect because the gaze offset vector is added to the head position:

```typescript
// CameraManager.ts line 99:
this.aiPerceptionCamera.position.copy(headPos).add(rotatedGaze);
```

The gaze offset is clamped to `MAX_GAZE_ANGLE = 0.15` rad (~8.5°) with a magnitude of 0.5m. At extreme values, this produces a ~0.15m camera offset from the head — noticeable as drift.

**Clamp mismatch**: The coordinator (`agentLoop.ts` lines 299-303) clamps gaze_target to ±0.44 rad:
```typescript
gt.yaw = Math.max(-0.44, Math.min(0.44, gt.yaw ?? 0));
```
But `CameraManager.MAX_GAZE_ANGLE = 0.15`. The coordinator sends values up to ±0.44 rad that then get re-clamped to 0.15 rad on the frontend. This inconsistency means the coordinator thinks it's sending 25° offsets but only 8.5° are applied.

**The gaze_world_target path**: When the AI sends a world-space gaze target (x,y,z point), `CameraManager.update()` re-computes the direction from head to target each frame and clamps to 0.15 rad. This creates a **continuous pull** that fights any head rotation the AI does — because the gaze_target is persisted across frames and re-applied.

### Recommendation

Fix the gaze target system by choosing ONE of these approaches:

- **Option A (Simplest)**: Remove the gaze_target system entirely. The AI controls its view via head bone rotation (`mixamorighead`). The `gaze_context` already tells the model: "You control your view by rotating your head."
- **Option B**: Make gaze_target actually set the head bone rotation instead of adding an independent camera offset. This would make gaze_target = head rotation, which is more intuitive.
- **Option C**: Fix the clamp constants — make `CameraManager.MAX_GAZE_ANGLE` match the 0.44 rad used by `agentLoop.ts`, and document that gaze_target is a subtle eye-movement-only system that should NOT be used for looking around (use head rotation instead).

### What Actually Causes the Chase Camera to Appear to Move

The chase camera's `lookAt` target is computed from `capsulePos` (the capsule position) adjusted by `effectiveLookTarget.y - 0.5`. When the capsule moves or rotates, the lookAt target shifts, **rotating** the chase camera. This is correct second-person behavior — the camera stays in one place but faces the AI.

The real issue is that the capsule can move unexpectedly due to:
1. **K-GRF impulses** from foot motion the AI didn't intend
2. **Penetration guard correction** in `syncVisuals()` that shifts the model to prevent floor clipping
3. **Spawn ground alignment** one-shot correction that snaps the capsule to ground level

---

## Problem 3: Diagnostic Poses Enhancement

### Current State

The `diagnostic_poses.js` file is already substantially complete — it contains 30+ static poses and 10 timed sequences organized in 7 tiers:

| Tier | Content | Status |
|------|---------|--------|
| 0 | RESET to T-Pose | Done |
| 1 | Single-axis isolation (head, spine, arms, knees) | Done |
| 2 | Finger detail poses (open hand, fist, point, peace, OK, thumbs up, half-flexed) | **Done** |
| 3 | Compound natural poses with fingers (arms-down, overhead, reach, guard, wave, squat) | **Done** |
| 4 | Complex full-body asymmetric (superhero landing, sprint start, stumble, tree pose) | **Done with fingers** |
| 5 | Timed chained sequences (walk, run, run→jump, spin, squat→stand, side-step, piano) | **Done** |
| 6 | Finger wiggle timed sequence | **Done** |

### Issues Found

**1. Walking cycle lacks foot/ankle overrides (BIG GAP)**

The walk cycle only sets hip (`mixamorigrightupleg`/`leftupleg`) and knee (`mixamorigrightleg`/`leftleg`) pitch. It does NOT set foot or ankle bones (`mixamorigrightfoot`/`leftfoot`). In real walking, the foot must:
- **Lift-off**: ankle plantarflexion (toe pointed down) — `mixamorigrightfoot: -15°` 
- **Swing**: foot dorsiflexion (toe up) to clear the ground
- **Heel strike**: foot flat
- **Stance**: foot stays flat as the body passes over

Without foot rotation, the model's feet will clip through the floor during the swing phase because the toe would point downward at the wrong moment.

**2. Walk cycle cadence is too fast**

At 800ms for a full stride (4 frames × 200ms), that's 2.5 strides/second = 150 steps/minute — which is a **jogging cadence**, not a walk. A natural walk is ~1.0-1.2s per stride (50-60 strides/min). Recommendation: extend to 1000-1200ms per stride.

**3. Spin sequence doesn't actually rotate the capsule**

The spin sequence sets `spine: [0, 10, 0]` → `[0, 45, 5]` degrees — spine yaw is purely a visual rotation of the upper body bones. It does NOT apply any torque to the Rapier capsule. The capsule stays facing the same direction. For a real physics spin, the AI would need asymmetric foot strokes (as the `asymmetric` comment notes), but the diagnostic sequences can only set bone rotations, not apply physics forces.

**4. Missing valuable poses**

The following poses would significantly improve the diagnostic coverage:

- **Walking with ankle/foot detail**: Add `mixamorigrightfoot: [-15*DEG, 0, 0]` for toe-off, `mixamorigrightfoot: [10*DEG, 0, 0]` for swing
- **Free-fall / falling**: Spine arched backward, arms flailing, legs splayed — to test airborne detection
- **Climbing a step**: Hip at 90°, knee at 90°, foot placed on elevated surface, then weight shift
- **Reaching and grasping**: Arm extends forward, hand opens (Tier 2 Open Hand), then fingers curl (Tier 2 Fist)
- **Kicking**: Hip extension + knee extension in sequence
- **Tippy-toes**: Ankle plantarflexion + knees locked straight + arms up for balance
- **Dabbing / celebratory pose**: Arm crosses chest, other arm points up, head turned
- **Sneezing**: Head pitches forward sharply, spine curls, arms come up, then reset
- **Boxing punch**: Shoulder rotates forward, arm extends, fist clenched, opposite arm guards face

**5. All finger poses use correct DOF=1 (X-axis)**

The finger bones (`mixamorigrightthumb1` through `mixamorigrightpinky3`) are correctly specified as single-axis (X) rotation only. The terminal segments (2,3) are correctly flexed to -60°/-80°/-60° which respects the `tendonSynergyLink` constraint in `rigConstraints.ts`.

**6. The `sendPose("RESET", ...)` calls between sequences are essential**

Each RESET calls `programSequence: ['upright_preset']` which triggers `executeProgramSequence()` → kills velocities, snaps capsule to standing height, resets bones to bind pose. Without these, sequences would accumulate joint values.

**7. The "Piano Playing" sequence is the best example of correct finger sequencing**

It demonstrates the correct pattern: finger flex → hold → release → next finger flex. Each finger press is 100ms apart with proper release transitions.

---

## Key Files Reference

| File | Purpose |
|------|---------|
| `src/world/engine/CameraManager.ts` | Three-camera system: orbit (3rd person), chase (fixed spectator), AI perception (head-locked). Gaze offset with 0.15 rad clamp. |
| `src/world/engine/HumanoidPhysicsBinder.ts` | Single capsule physics body. K-GRF foot-stroke locomotion. Joint lerping. Timeline playback. Validate-and-apply pipeline. |
| `diagnostic_poses.js` | 30+ static poses + 10 timed sequences for rig testing. All tiers 0-6 present. |
| `src/world/hooks/useWorld.ts` | React integration hook. Action handler dispatches `synthia:action` events. Camera update loop calls `cameraManager.update(headMatrix, ...)`. |
| `src/world/contexts/CoordinatorContext.tsx` | WebSocket message handler. Dispatches `synthia:action` and `synthia:gaze` events to window. |
| `coordinator/src/agentLoop.ts` | Main AI cycle: builds payload → calls inference → parses action JSON → clamps gaze to ±0.44 rad → sends to frontend. |
| `coordinator/src/payloadBuilder.ts` | Assembles inference payload with locomotion physics instructions, perception summaries, and tactile context. |
| `src/constants/rigConstraints.ts` | Per-bone joint constraints. Defines `dof`, `x/y/z` ranges, `allowance` (locomotionCap, requiresCervicalCoupling, scapulohumeralRatio, tendonSynergyLink). |
| `src/constants/anatomicalLimits.ts` | Anatomical range-of-motion limits: knees (-150° to 0°), elbows (-145° to 0°), fingers (-100° to 0°), etc. |
| `src/types/joint.ts` | Type definitions: `ActionFrame`, `TimelineSequence`, `ValidateResult`, `clampAngle()`, `normalizeBoneKey()`. |

## Conclusions

1. **Locomotion**: The K-GRF system is architecturally correct but the AI can't discover how to use it through trial and error alone. The payload's instruction block needs a **concrete joint-angle example** demonstrating a foot stroke. The silent `else` branch in `executeProgramSequence()` should log a warning when unrecognized program names are received.

2. **Camera**: The chase camera IS correctly fixed (position never changes, only lookAt). The AI perception camera correctly follows the head bone. The apparent "unwanted movement" comes from the **gaze_target system adding an independent offset** on top of head rotation. The fix is to either remove gaze_target (Option A) or make it control the head bone (Option B), and to make the clamp constants consistent (0.15 vs 0.44 rad mismatch).

3. **Diagnostic Poses**: The file is 90% complete. The main gap is that the **walking cycle lacks foot/ankle overrides**, causing foot clipping through the floor. Adding `mixamorigrightfoot: [-15*DEG, 0, 0]` (toe-off) and `mixamorigrightfoot: [10*DEG, 0, 0]` (swing clearance) would fix this. Several additional poses (free-fall, climbing, reaching, kicking, sneezing) would improve coverage.

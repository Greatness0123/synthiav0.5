# Synthia — Grounding Upgrade Analysis: Dynamic Raycast Pad & Stateful Inactivity Weariness Timer

The full analysis has been saved to `project_info__1.md` in the project root. Here's the comprehensive assessment.

## Summary of the Current Grounding System

The existing `HumanoidPhysicsBinder.ts` implements a **single-capsule character controller** with a **binary height-threshold grounding system anchored entirely to Y=0**:

- `GROUND_Y = 0.0` (hardcoded constant)
- `GROUND_SNAP_THRESHOLD = 0.12` — capsule bottom within 12cm of Y=0 = grounded
- The K-GRF system checks `currentPos.y <= GROUND_Y + 0.15` to detect foot contact
- A floor penetration guard pushes the capsule up when bones go below Y=0

**The critical limitation**: If the character stands on a cube at Y=0.5, stairs, or any physics object, the capsule never registers as grounded — it hovers, K-GRF never activates, and the AI gets incorrect force-feedback data. This is the "visual hovering at spawn" and "binary grounding loop" problems described in the task.

---

## Analysis of Each Proposed Step

### Step 1: Stateful Tracking Properties

Adding `lastAiCommandTime`, `airborneTimer`, `groundingMagnetStrength`, and `targetSpawnGrounded` is sound design — makes the state machine explicit. However:

- **`lastAiCommandTime` must be updated in ALL AI entry points**, not just `validateAndApplyTimeline()`. `moveCharacter()`, `executeJump()`, and `executeProgramSequence()` also represent AI intent and should reset the timer. Missing one causes the weariness system to incorrectly activate while the AI is actively moving.
- **Replayed timeline frames in `syncVisuals()`** call `setMotorTargets()` — these should NOT reset the timer, or weariness never accumulates during gait playback. You need a semantic distinction between "AI issued a command" and "replaying an old command."

### Step 2: Dynamic Raycast Ground Detection ⚠️ **CRITICAL ISSUE**

This is the most impactful step — it correctly solves the platform/object grounding problem. However, there is a **critical bug in the proposal**:

- **`solid: true` is wrong.** Rapier's `castRay` with `solid: true` finds the first position where the ray can exist without intersecting any collider. Since the ray origin is *inside* the capsule collider, this will likely hit the capsule itself or produce no useful hit. **You must use `solid: false`** for a conventional raycast that returns the first surface hit.
- **No collision filter.** The ray will hit the character's own capsule collider, returning `groundSurfaceY ~= capsuleTranslation.y - capsuleCenterY` — which is just below the capsule bottom, not the actual floor. You must exclude `RAGDOLL_GROUP` (0x0001) from the raycast query filter, or filter results by collider handle.

### Step 3: Spawn Ground Alignment

This correctly solves spawn hovering. However:
- The proposal uses `mixamorigleftfoot`/`mixamorigrightfoot` (ankle bones, Y≈0.1). **The existing code base uses `mixamoriglefttoebase`/`mixamorigrighttoebase`** (toe base bones, closer to actual foot bottom). You should use the toe base bones for consistency with the existing K-GRF system.
- The `+ 0.1` offset is model-specific and fragile — make it configurable.

### Step 4: Intercept AI Activity

Hooking `validateAndApplyTimeline()` is correct, but incomplete. Also hook: `moveCharacter()`, `executeJump()`, and `executeProgramSequence()`.

### Step 5: Dual-Leg Weariness Loop

The most important design note: **7 seconds is too long.** At 60fps, that's 420 frames of visible hovering. The weariness should start with very low strength almost immediately (subtle settling) and only become dominant after 3-4 seconds. Use an exponential curve, not a hard threshold.

This step also introduces its own **conflict with the existing "Kinematic Floor Clearance Guard"** in `syncVisuals()` — which pushes the capsule UP when bones go below Y=0. When standing on a platform, the weariness pushes the capsule DOWN toward the platform surface, while the clearance guard pushes UP because bones see the flat floor (Y=0) as "below." **The clearance guard must use the dynamically-detected `groundSurfaceY` instead of `GROUND_Y`.**

### Step 6: Single-Leg Proportional Touchdown

This is the most architecturally delicate step. The posture decay modifies `currentTargets` for hip/knee joints toward neutral — but this can **fight the AI's explicitly set joint targets**. The decay should only apply to joints the AI hasn't recently commanded. Use per-joint timestamps or a blend: `finalTarget = lerp(neutral, aiTarget, perJointActivityWeight)`.

Also note: the single-leg decay works by setting bone rotation targets — but the proposal describes it as "decay torque." There are **no physics torque joints on the capsule**; the motor system works purely through direct bone rotation. The decay must operate on `currentTargets`, not on physics joint motors.

---

## Holistic Risk Assessment

| Area | Risk Level | Mitigation |
|------|-----------|------------|
| Raycast filtering out self-collider | **High** — system returns wrong ground | Use `solid: false` + filter collider handle |
| Weariness fighting AI velocity commands | **High** — AI feels unresponsive | Reset weariness in all AI entry points |
| Weariness fighting AI joint targets | **Medium** — input lag or "fighting" | Per-joint timestamps; blend with AI targets |
| Spawn alignment model-specific offset | **Medium** | Use toe base bones; make offset configurable |
| Floor penetration guard vs. weariness | **Medium** — counteracting forces | Use `groundSurfaceY` in penetration guard |
| K-GRF using static GROUND_Y | **Medium** — K-GRF broken on platforms | Replace with dynamic `groundSurfaceY` |
| Performance from per-frame raycast | **Low** — ~10-20µs per query | Profile before optimizing |

## What Stays the Same

No changes needed to: `PhysicsEngine.ts`, `WorldEngine.ts`, `CameraManager.ts`, `ObjectManager.ts`, `MotorProgramExecutor.ts`, `BalanceMonitor.ts`, `PDController.ts`, the WebSocket protocol, coordinator, payload builder. Only `HumanoidPhysicsBinder.ts` and its interaction with `PhysicsEngine.ts` (for the raycast) require modification.

---

## Verdict

**The proposal is architecturally sound** and fixes real problems (spawn hovering, binary grounding loop, platform standing). The core idea — replacing a hardcoded Y=0 floor reference with a dynamic raycast + stateful weariness timer — is the correct approach for a single-capsule character controller that needs to interact with arbitrary environment geometry.

However, there are **5 critical issues that must be addressed before implementation**:
1. Use `solid: false` for the raycast, not `solid: true`
2. Filter out the capsule's own collider from raycast results
3. Reset weariness state in ALL AI entry points, not just `validateAndApplyTimeline()`
4. Replace all `GROUND_Y` references with dynamic `groundSurfaceY` in K-GRF and penetration guard
5. Use an exponential weariness curve instead of a binary 7-second threshold

The implementation is estimated at **+150-250 lines** in `HumanoidPhysicsBinder.ts` with **< 3% per-frame performance impact**.
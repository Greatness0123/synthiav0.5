# Synthia — Grounding Upgrade Analysis: Dynamic Raycast Pad & Stateful Inactivity Weariness Timer

## Summary of the Current Grounding System

The existing `HumanoidPhysicsBinder.ts` implements a **single-capsule character controller** architecture (analogous to Unity's CharacterController or Unreal's Character Movement). The skinned mesh rides atop a Rapier dynamic capsule collider. The AI controls movement through capsule velocity and sets bone rotations directly via `setMotorTargets()` — a lerp-based joint motor system.

**Current grounding is purely height-threshold-based:**
- `GROUND_Y = 0.0` (hardcoded constant)
- `GROUND_SNAP_THRESHOLD = 0.12` (metres above floor = still considered "grounded")
- Every frame in `syncVisuals()`: `capsuleBottomY = capsuleTranslation.y - capsuleCenterY; _isGrounded = capsuleBottomY <= GROUND_Y + GROUND_SNAP_THRESHOLD`
- The K-GRF system uses `GROUND_Y + 0.15` to determine if toes are in contact
- A floor penetration correction in `syncVisuals()` pushes the capsule up if any bone vertex goes below Y=0 (max 0.04m per frame)
- The Rapier physics world has a static ground plane cuboid at Y=-0.1 (1000×1000×0.1)
- The visual floor mesh sits at Y=-0.01

**The critical limitation**: the entire grounding system is anchored to Y=0. If the character stands on a cube at Y=0.5, a stair step, or any physics object that isn't the flat ground plane, the capsule never registers as grounded — it hovers, the K-GRF system never activates (toes are never ≤0.15), and the AI gets incorrect force-feedback data.

---

## Proposed Change — Complete Breakdown

The proposal has 6 steps. I analyze each below, then give holistic consequences.

### Step 1: Add Stateful Tracking Properties

**What's proposed:** Four new instance variables:
- `lastAiCommandTime: number` — timestamp of last AI timeline injection
- `airborneTimer: number` — accumulated time both feet are off ground
- `groundingMagnetStrength: number` — smooth scalar 0→1 for velocity damping
- `targetSpawnGrounded: boolean` — latch to guarantee flush landing at spawn

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| State machine is explicit and debuggable | Four new mutable fields increase the class's surface area. The class already has ~40 private fields. |
| `targetSpawnGrounded` is a clean idempotent latch for spawn | `lastAiCommandTime` needs to be kept in sync with `validateAndApplyTimeline()` **and** any other path that sets motor targets (e.g., `setMotorTargets()` called directly from `executeProgramSequence()` or from the timeline stepper in `syncVisuals()`). If you miss a code path, the accumulator leaks. |
| `airborneTimer` resets on AI activity — this is the core of the "weariness" concept | The 7-second threshold is an opinionated constant. Different locomotion patterns (running vs. standing idle) may need different thresholds. Hardcoding it makes this brittle. |

**Design tension:** The proposal says `lastAiCommandTime` is updated in `validateAndApplyTimeline()` — but the `syncVisuals()` timeline stepper also calls `setMotorTargets()`. If these are considered "AI commands," then every replayed timeline frame also resets the timer. This may prevent weariness from ever accumulating during active gait playback, which is correct behavior. But if the timeline is a long idle sequence (e.g., 10 seconds of standing still), the timer would never trigger weariness during that sequence. You may want to distinguish between "AI issued a command" and "a pre-recorded command is being replayed."

### Step 2: Implement Dynamic Raycast Ground Detection

**What's proposed:** Construct `RAPIER.Ray(origin: capsuleTranslation, direction: {0, -1, 0})`, execute `physicsWorld.castRay(ray, 10.0, true)`, use `hit.toi` to compute `groundSurfaceY = capsuleTranslation.y - hit.toi`.

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| This completely solves the "standing on objects" problem. The character can stand on cubes, stairs, platforms, any collider. | **Performance:** `castRay()` every frame in `syncVisuals()` (which runs in the animation loop, potentially 60fps) adds a ray intersection query to every physics step. Rapier's raycast is fast (BVH traversal), but at 60fps this is non-trivial. If there are many colliders, this adds up. |
| Ray length of 10m is reasonable — won't miss the floor even on stairs | **Solid vs. sensor ray:** The proposal says `castRay(ray, 10.0, true)`. The third parameter in Rapier's `castRay` is `solid: boolean` (whether to treat colliders as solid). For a grounding check, you almost certainly want `solid: false` (treat as hollow) so the ray penetrates through thin objects and hits the first solid surface. With `solid: true`, a thin collider like a plane may be missed if the ray origin is inside the collider. |
| **Layer filtering:** The ray currently has no collision group filter. It will hit **any** collider — including the character's own capsule collider. You must exclude `RAGDOLL_GROUP` (0x0001) from the raycast's query filter, otherwise it may hit the character's own capsule at distance ~capsuleCenterY below origin, giving `groundSurfaceY = capsuleTranslation.y - (capsuleCenterY - epsilon)` which is just below the capsule bottom — not the actual floor. |
| **Capsule vs. ray origin:** The ray origin is at `capsuleTranslation` (the capsule center, at ~0.9m above ground for a 1.8m model). The ray goes down 10m. This is fine for floor detection, but if the character is on a platform at Y=5 and the floor is at Y=0, the ray will hit the platform first. |
| The `groundSurfaceY` calculation `capsuleTranslation.y - hit.toi` is correct: `toi` is the distance along the ray to the hit point. |

**Critical issue — what `solid: true` actually does:** In Rapier, `castRay` with `solid: true` finds the **time-of-impact** where the ray can first be at a position without intersecting any collider. This means it may skip the first surface if the ray origin is already inside a collider. For a grounding ray starting at the capsule center (inside the capsule), the capsule collider itself will likely be hit first, or the solid flag may cause unexpected behavior. **You must use `solid: false`** for this to work correctly.

### Step 3: Initial Spawn Ground Alignment

**What's proposed:** If `!targetSpawnGrounded` and raycast hit detected, find lowest foot bone world Y between left/right foot bones (`mixamorigleftfoot`, `mixamorigrightfoot`), compute offset, adjust capsule until lowest foot sits at `groundSurfaceY + 0.1`, lock latch.

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| Solves the "spawn hovering" problem completely | The `+ 0.1` baseline threshold is a tunable constant tied to the specific model's foot geometry. If the model changes, this may need re-tuning. |
| The latch (`targetSpawnGrounded`) makes this one-shot per session | The proposal says "adjust the Rapier capsule's translation upward or downward until the lowest foot bone vertex sits perfectly flush at groundSurfaceY + 0.1". This is a **position teleport** of the physics body. Rapier's `setTranslation()` on a dynamic body resets the velocity state. If you zero the velocities during this adjustment (which `setCapsulePosition` does), you lose any momentum from spawn. This is acceptable since it happens only once at spawn. |
| **Bone vs. collider alignment:** The proposal uses the **lowest foot bone** world Y to position the capsule. But foot bones in Mixamo are at the ankle joint (approx at Y=0.1 for a standing 1.8m human), not at the bottom of the foot mesh. The actual sole of the foot is lower than the foot bone. The proposal implicitly acknowledges this with `+ 0.1`, but this is a fragile coupling between the bone rig's bind pose and the mesh geometry. If a different model is loaded, this breaks. |
| The existing `hipToFootDistance` calculation looks for `mixamoriglefttoebase`/`mixamorigrighttoebase` — these bones are closer to the actual bottom of the foot. The proposed code uses `mixamorigleftfoot`/`mixamorigrightfoot` which are higher (ankle joint). Consider using the toe base bones instead, which would give a more accurate ground contact point. |

### Step 4: Intercept AI Action/Timeline Activity

**What's proposed:** In `validateAndApplyTimeline()`, update `lastAiCommandTime = Date.now()` and reset `airborneTimer = 0`.

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| Simple, clear signal: "AI is active, don't weariness" | The proposal only hooks `validateAndApplyTimeline()`. But `moveCharacter()` is another AI entry point for locomotion velocity. If the AI sets capsule velocity via `moveCharacter()` but doesn't send a timeline, the timer doesn't reset and weariness may kick in mid-walk. |
| Resetting `airborneTimer` to 0 means if the AI sends an active command while airborne, the weariness timer restarts from scratch. This is correct — the AI is intentionally in the air. | **The `validateAndApplyTimeline()` method validates AND queues a timeline, but doesn't execute it immediately.** The actual execution happens in `syncVisuals()`'s timeline stepper. So the timer reset occurs at validation time (when the AI's message is processed), not at execution time. This is actually correct — you want to reset on AI intent, not on frame execution. |

**Implementation note:** `validateAndApplyTimeline()` currently receives a `targetSkeleton` parameter and validates frames against it. Adding the `lastAiCommandTime` update there is straightforward. But the method already has clear separation between validation and execution — it only queues the timeline, it doesn't run it. The state update (`lastAiCommandTime = Date.now()`, `airborneTimer = 0`) should go at the **end** of the method, after all validation passes, to avoid resetting the timer for invalid/broken sequences.

### Step 5: Dual-Leg Weariness Loop

**What's proposed:** If both feet > groundSurfaceY, increment `airborneTimer` by `deltaTime`. If AI inactive OR `airborneTimer > 7.0`, gradually ramp `groundingMagnetStrength` and apply smooth exponential-decay downward velocity to capsule until landing.

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| This solves the "AI sets a pose that hovers both feet and never comes back to ground" problem. Currently, the capsule has no mechanism to settle — it just floats at whatever height the joint rotations dictate. | **What is `deltaTime`?** `syncVisuals()` does not currently receive a delta-time parameter. It's called from the animation loop's `onStep()` callback. You would need to either: (a) pass frame delta time from the animation loop, (b) compute it from performance.now() inside syncVisuals, or (c) track elapsed via Date.now(). Option (b) is cleanest — cache `lastSyncVisualsTime` as class field. |
| Exponential decay is physically natural and avoids the "binary snap" problem | **Conflict with Kinematic Floor Clearance Guard:** The existing `syncVisuals()` has a floor penetration correction that pushes the capsule up when bones go below Y=0. If the new weariness system is pushing the capsule **down** toward a detected surface, these two systems fight each other when the detected surface is at Y=0 (the flat floor). The penetration guard will detect bones below Y=0 (because the capsule is being pushed down) and push back up. |
| The 7-second threshold allows brief airborne moments (jumps, stair climbing, dynamic poses) to resolve naturally before weariness engages | **7 seconds is very long.** At 60fps, that's 420 frames of hovering. A human would notice the character floating for 7 seconds before it starts settling. Consider making this an exponential curve — weariness starts immediately but with very low strength, and only becomes dominant after ~3-4 seconds. |
| The gradual ramp of `groundingMagnetStrength` (0→1) creates a natural feel | **How does `groundingMagnetStrength` translate into velocity?** The proposal says "smoothly apply an analytical downward velocity modifier directly to the Rapier capsule body using an exponential decay curve." This needs concrete math: something like `desiredVelocity.y = -lerp(0, gravity * 2, groundingMagnetStrength) * (1 - exp(-airborneTimer * decayRate))`. Without explicit code, the exact behavior is unspecified and up to implementation. |
| **What defines "significantly higher"?** The proposal says "If BOTH foot bones are detected significantly higher than the calculated groundSurfaceY". What threshold is "significantly"? This needs definition. Something like `> 0.15m above groundSurfaceY` would be reasonable. |

**Critical design tension — "standing on one foot" vs. "dual-leg hover":** The weariness loop only activates when BOTH feet are above groundSurfaceY. This means the character can stand on one foot indefinitely (e.g., a martial arts pose) and the weariness system won't activate — the other foot can be in the air without triggering the descent. This is correct behavior. But it means the single-leg case (Step 6) must handle all one-foot-in-air scenarios, including ones where the airborne foot is very high (e.g., a high kick pose).

### Step 6: Single-Leg Proportional Touchdown

**What's proposed:** If one foot is above ground, calculate `distanceToSurface`, apply proportional spring correction if < 0.25m, apply posture decay torque to hip/knee joints if > 0.25m and inactivity threshold is exceeded.

**Consequences:**

| Positive | Negative / Risky |
|----------|-----------------|
| The proportional spring (< 0.25m) makes small height discrepancies settle quickly into a stable stance. This is the kind of natural correction that makes the character look physically present. | **The 0.25m threshold is the same magnitude as GROUND_SNAP_THRESHOLD (0.12m) × ~2.** This means the "small" correction and the "grounded" threshold overlap but have different mechanics. The interaction between the proportional spring and the K-GRF system needs careful ordering — K-GRF currently checks `currentPos.y <= GROUND_Y + 0.15`. With dynamic grounding, this check should use `groundSurfaceY` not `GROUND_Y`. |
| Posture decay (relaxing hip/knee joints toward neutral) is a clever way to handle the "foot stuck in air" problem without breaking the joint motor system | **Conflict with current `currentTargets`:** The posture decay modifies joint targets for `UpLeg` and `Leg` bones. These targets might conflict with what the AI has set via `setMotorTargets()`. The decay would need to either: (a) force-override the AI's target (bad — fighting the AI), (b) gently blend the AI's target with the neutral position (good — graceful coexistence), or (c) only apply when the AI hasn't sent targets for that specific joint recently (best — respects AI intent). |
| **What does "relax the corresponding hip and knee joint targets back toward their vertical, neutral bind positions" mean concretely?** The proposal says "soft, continuous recovery decay torque" — but there are no physics torque joints on the capsule! The motor system works by setting bone rotations directly. The decay would need to set `currentTargets` for those bones toward their bind-pose values (or a default standing pose), potentially overwriting the AI's intent. |
| **The proposal specifies "all calculations... natively in RADIANS to protect visual and rotational purity"** — the existing system already uses radians everywhere. This is consistent. |

---

## Holistic Consequences — What Would Change About the System

### Performance Impact

- **Raycast every frame:** `castRay()` with a 10m range on a world that may have dozens of colliders. In practice, Rapier's raycast is O(log n) with BVH — approximately 10-20 microseconds per query on moderate scenes. At 60fps, that's ~1ms total per frame for raycast overhead. Negligible for modern hardware.
- **The airborne timer accumulation** is O(1) per frame — no impact.
- **The weariness velocity damping** modifies capsule velocity — same complexity as existing K-GRF.
- **The posture decay** modifies `currentTargets` entries for 2-4 bones per frame — O(1).

**Overall performance impact: < 3% per frame.** This is fine.

### Code Complexity & Maintenance

- **+150-250 lines of code** to implement the full framework.
- **Risk of hidden state interactions:**
  - `groundingMagnetStrength` interacts with existing `capsuleBody.setLinvel()` calls in `moveCharacter()`. If the AI calls `moveCharacter()` with a Y velocity while weariness is active, which wins? The new system should not fight the AI.
  - `airborneTimer` interacts with the jump system. `executeJump()` clears velocity and applies upward impulse. The timer should reset to 0 when a jump fires, because jumping is an intentional airborne action.
  - `targetSpawnGrounded` is a clean one-shot latch.

### The Most Dangerous Interactions

1. **Weariness velocity vs. AI `moveCharacter()`**: The AI can set capsule velocity directly via `moveCharacter()`. If weariness is actively pushing the capsule down, and the AI says "move up" (or jump), the two velocity modifiers clash. **Solution:** `moveCharacter()` should reset `airborneTimer` to 0 and scale back `groundingMagnetStrength` — treat AI velocity commands as intentional activity, same as timeline commands.

2. **Weariness posture decay vs. `setMotorTargets()`**: The posture decay gradually sets hip/knee targets to neutral. If the AI is actively sending joint targets for those bones, the decay fights the AI. **Solution:** The decay should only be applied to joints that the AI hasn't touched in X seconds — tracked per-joint with a "last AI command timestamp" rather than a global one.

3. **Floor penetration guard vs. dynamic ground surface**: The existing `syncVisuals()` has a `Kinematic Floor Clearance Guard` that pushes the capsule up when bones go below Y=0. With dynamic grounding, this guard should use `groundSurfaceY` instead of `GROUND_Y` — otherwise, when standing on a platform at Y=2, the guard still thinks Y=0 is the floor and pushes the capsule up above the platform.

4. **K-GRF vs. dynamic ground surface**: `applyKinematicGroundReactionForces()` currently checks `currentPos.y <= this.GROUND_Y + 0.15` to determine if a foot is touching the ground. With dynamic grounding, this must become `currentPos.y <= groundSurfaceY + 0.15`. Otherwise, K-GRF never activates when standing on platforms.

5. **The jump-blocking behavior**: `executeJump()` currently blocks jumps when `!_isGrounded`. With the new framework, `_isGrounded` would be computed from `groundSurfaceY` — so jumping while standing on a cube at Y=2 would work correctly. But the raycast must complete before `syncVisuals()` sets `_isGrounded`, otherwise there's a 1-frame window where the ground hasn't been detected yet (especially at spawn).

### The "Hovering" Problem at Spawn — How This Fixes It

The current system spawns the capsule at `capsuleCenterY` (half model height ≈ 0.95m). If the model's bind pose has feet at Y=0 (relative), then the capsule center is at Y=0.95 and the feet are at Y=0 — flush with the floor. **This works correctly for the flat floor.**

But if there's a physics object at the spawn point (e.g., a cube at Y=0.5), the feet spawn embedded in the cube. The Rapier solver pushes them out, but the capsule never sits on top of the cube — it stays at Y=0.95, hovering above the cube.

The proposed fix (Step 3 + Step 2) solves this: the raycast detects the cube surface, the spawn alignment adjusts the capsule so feet rest at `cubeSurfaceY + 0.1`. **This is the most impactful part of the proposal.**

### The "Binary Grounding Loop" Problem — How This Fixes It

The current grounding is binary: `_isGrounded = capsuleBottomY <= 0.12`. If the character is at Y=0.11, it's grounded. If at Y=0.13, it's not. This creates a oscillation loop near the threshold — the character bobs between grounded and airborne every frame, which the K-GRF system amplifies by applying foot-stroke impulses only when "grounded."

The proposed system replaces this with:
- A continuous `groundingMagnetStrength` (0→1) for smooth downward force
- Proportional correction for small foot elevation
- The existing K-GRF stays but now uses `groundSurfaceY` — so it only activates when the toe base bone is near the detected surface

**This eliminates the binary loop** by replacing it with a continuous force-based settling system.

---

## Implementation Recommendations

If you proceed with this change, I strongly recommend:

1. **Use `solid: false` for the raycast** — not `solid: true` as stated in the proposal. The third parameter to `castRay` should be `false` to avoid the ray skipping surfaces due to solid-mode penetration handling.

2. **Add a collision filter to the raycast** — Rapier's `Ray` doesn't support collision groups natively. You need to use `queryPipeline` with `collisionGroups` or iterate through hits and filter manually. At minimum, exclude the character's own capsule collider handle.

3. **Pass `deltaTime` into `syncVisuals()`** — or compute it internally. The animation loop in `WorldEngine.ts` has access to `performance.now()` — use it to compute per-frame delta and pass it through.

4. **Make all thresholds configurable** — `AIRBORNE_WEARINESS_SECONDS = 7.0`, `GROUND_SNAP_DISTANCE = 0.12`, `SINGLE_LEG_SPRING_THRESHOLD = 0.25`, `SPAWN_FOOT_OFFSET = 0.1` — store as class constants or inject via constructor/config. Hardcoding numeric constants in methods is tech debt.

5. **Reset `airborneTimer` and `groundingMagnetStrength` in ALL AI-triggered methods** — not just `validateAndApplyTimeline()`. Also in `moveCharacter()`, `executeJump()`, and `executeProgramSequence()`.

6. **Replace all `GROUND_Y` references** in `syncVisuals()` and `applyKinematicGroundReactionForces()` with the dynamic `groundSurfaceY` — but store `groundSurfaceY` as a class field updated every frame. If no raycast hit is detected, fall back to `GROUND_Y` (0.0).

7. **The 7-second weariness timeout is too long for natural behavior** — test with 3-4 seconds. The weariness should start with very low `groundingMagnetStrength` at ~2 seconds and ramp to full at ~5-6 seconds.

8. **The posture decay for single-leg case needs careful implementation** — don't stomp the AI's joint targets. Track per-joint last-commanded timestamps, or blend: `finalTarget = lerp(decayTarget, aiTarget, perJointActivityWeight)`.

---

## What Would Stay the Same

The following systems would require **no changes**:
- `PhysicsEngine.ts` — the Rapier world, stepping, velocity clamping, and contact force registry
- `WorldEngine.ts` — the animation loop, frame capture, camera management
- `CameraManager.ts` — camera systems
- `ObjectManager.ts` — spawning/despawning objects
- `MotorProgramExecutor.ts`, `BalanceMonitor.ts`, `PDController.ts` — supporting systems
- The WebSocket protocol, coordinator, payload builder — no changes needed
- `useWorld.ts` — the React hook that wires everything together (except possibly the spawn point logic)

---

## Summary of Risk Assessment

| Area | Risk Level | Mitigation |
|------|-----------|------------|
| Raycast filtering out self-collider | **High** — must be done or system always returns wrong ground | Use Rapier `queryPipeline` with collision group filter, or filter hits by collider handle |
| Weariness fighting AI velocity commands | **High** — makes AI feel unresponsive | Reset weariness state in all AI entry points; prioritize AI velocity over weariness velocity |
| Weariness fighting AI joint targets | **Medium** — subtle input lag or "fighting" | Per-joint last-commanded timestamps; blend decay with AI targets |
| Spawn alignment with different models | **Medium** — `+ 0.1` is model-specific | Use toe base bones instead of foot bones; make offset configurable |
| Performance from per-frame raycast | **Low** — Rapier BVH raycast is fast | Profile before worrying; optimize with max-length reduction if needed |
| K-GRF using static GROUND_Y | **Medium** — K-GRF won't work on platforms | Replace `GROUND_Y` with `groundSurfaceY` in all K-GRF comparisons |
| Floor penetration guard fighting weariness | **Medium** — two systems pushing opposite directions | Make penetration guard use `groundSurfaceY` not `GROUND_Y`; disable guard when weariness is active |

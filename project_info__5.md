# Synthia — Visual Hip-Drop Alignment Analysis for `syncVisuals()` in `HumanoidPhysicsBinder.ts`

## Summary

This report analyzes the technical feasibility and precise insertion point for a "Visual Hip-Drop Alignment" fix in `HumanoidPhysicsBinder.syncVisuals()` that addresses the bug where static poses with bent knees (like a frozen sprint) cause the visual mesh to float above the ground surface while the physics capsule correctly rests on the ground.

The current system has **no mechanism to adjust the visual mesh position relative to the capsule based on foot bone heights** — the model root follows the capsule only through the floor penetration guard and spawn alignment, with no per-frame position tracking for foot clearance. The proposed fix adds a simple Y-offset that drops the visual hips when the lowest foot bone is detected floating above the ground despite the capsule being grounded.

---

## The Current `syncVisuals()` End-of-Function Flow (Lines ~490–590)

The final section of `syncVisuals()` executes in this order:

1. **Exponential Weariness Decay** (lines ~431–477): Accumulates `airborneTimer` if both feet are above `groundSurfaceY`, computes `groundingMagnetStrength`, and applies downward velocity if airborne too long.

2. **Kinematic Ground Reaction Forces** (line ~480): Calls `this.applyKinematicGroundReactionForces()` which may shift the capsule via impulses and torques.

3. **`this.modelRoot.updateMatrixWorld(true)`** (line ~485): Force-updates the model's world matrix so downstream reads (e.g., `getHeadTransform()`) see post-physics coordinates.

4. **Timeline Stepper** (lines ~488–520): Applies queued timeline frames as `setMotorTargets()` calls when their `timeOffsetMs` has elapsed.

---

## Where `modelRoot.position` Is Set During `syncVisuals()`

This is the most important finding. Currently, there are only **two** places where `this.modelRoot.position` is modified in `syncVisuals()`:

### Location A: Floor Penetration Guard (lines ~380–400)
```typescript
if (lowestYPoint < this.groundSurfaceY) {
  const penetrationDepth = Math.abs(lowestYPoint - this.groundSurfaceY);
  const MAX_PENETRATION_CORRECTION = 0.04;
  const correction = Math.min(penetrationDepth, MAX_PENETRATION_CORRECTION);
  if (correction > 0.001) {
    this.modelRoot.position.y += correction;
    this.capsuleBody.setTranslation({ x: t.x, y: t.y + correction, z: t.z }, true);
  }
}
```
This pushes `modelRoot.position.y` **up** when bones are below `groundSurfaceY`. It also moves the capsule. This is the **only existing mechanism that couples modelRoot Y to the capsule Y**.

### Important Observation: There is NO Primary Visual Alignment Step

Notice: there is **no** block like:
```typescript
const feetY = t.y - this.capsuleCenterY;
this.modelRoot.position.set(t.x, feetY, t.z);
```

The code computes `const feetY = t.y - this.capsuleCenterY` and `const targetPos = new THREE.Vector3(t.x, feetY, t.z)` at lines ~358–360, but **never assigns this to `this.modelRoot.position`**. The `lastVisualPos` property is initialized as `(this as any).lastVisualPos = targetPos.clone()` but never read or lerped-to.

This means the visual mesh's root position essentially **drifts** — it only updates when the floor penetration guard fires (which happens every frame as a side effect of the capsule being slightly offset from the foot bone tracking). The XZ position of `modelRoot` is never synced to the capsule at all.

---

## Precise Insertion Point for the Hip-Drop Fix

The best insertion point is **immediately after the timeline stepper** (line ~520), at the very end of `syncVisuals()`, right before the method's closing brace. This satisfies the user's requirement that the hip-drop runs "after the visual mesh position has been updated" and runs as a final visual correction.

The insertion point in the source code is:

```
// line ~520 — end of timeline stepper try/catch block
//   } catch (err) { ... }
//   }
// }  <-- end of syncVisuals() method
```

Insert **before** the closing `}` of `syncVisuals()` (line ~522).

---

## Key Variables and Equivalences Needed for the Implementation

### How the Capsule Body Is Referenced
The capsule's rigid body is `this.capsuleBody`, not `this.body`. The user's pseudocode `this.body.translation()` should be `this.capsuleBody.translation()`.

### How Capsule Half-Height Maps to Existing Properties

| Property | Current Name | Value |
|---|---|---|
| Capsule half-height (Rapier cylindrical portion) | Local variable only, not stored | `Math.max(0.1, (this.modelHeight / 2) - this.capsuleRadius)` in `createRigidBodiesAndColliders()` |
| Capsule center Y (midpoint of the full capsule) | `this.capsuleCenterY` | `this.modelHeight / 2` |
| Capsule bottom Y | `capsuleBottomY` (computed locally in syncVisuals) | `t.y - this.capsuleCenterY` |
| Capsule radius | `this.capsuleRadius` | ~0.2 |

**Important**: `capsuleHalfHeight` is NOT stored as a class property. To check if the capsule is on the ground, the user can use the existing local variable `capsuleBottomY` (line ~363: `const capsuleBottomY = t.y - this.capsuleCenterY;`) which already represents the bottom of the capsule physics body. The check becomes:

```typescript
const isCapsuleOnGround = capsuleBottomY <= this.groundSurfaceY + 0.05;
```

This avoids needing to store `capsuleHalfHeight` separately.

### How to Find the Lowest Foot Bone

The foot bones are already accessed in the wearing detection loop (lines ~434–448):

```typescript
const footNames = ['mixamoriglefttoebase', 'mixamorigrighttoebase', 'mixamorigleftfoot', 'mixamorigrightfoot'];
```

For each foot bone name, look it up in `this.boneInfoMap.get(name)`, then call `info.bone.getWorldPosition(worldPos)` to get the current world Y. The world Y accounts for all bone rotations and model root position changes.

Note: `info.bone.getWorldPosition()` already traces through the model's world matrix, which includes `this.modelRoot.position`. So it respects any previous Y-offset adjustments from the floor penetration guard.

---

## Critical Interactions and Edge Cases

### Interaction with Floor Penetration Guard (ANTI-RACE CONDITION)

The floor penetration guard pushes `modelRoot.position.y` UP when bones are below `groundSurfaceY`. The hip-drop fix pushes `modelRoot.position.y` DOWN when feet are above `groundSurfaceY`. These are complementary:

- **Penetration guard**: "Visual bones are underground, push the model up"
- **Hip-drop fix**: "Visual feet are hovering, drop the model down"

**One frame can trigger both** if the model has one foot on the ground (capsule grounded, that foot's bone is slightly below groundSurfaceY → penetration guard fires +0.04m UP) and the other foot is high in the air (hip-drop wants to push -0.25m DOWN). In this scenario:
1. Penetration guard fires first: `modelRoot.position.y += 0.04`
2. Hip-drop fires second: `modelRoot.position.y -= 0.25`
3. Net: `modelRoot.position.y -= 0.21`

This is the correct behavior — the lowest foot should determine the visual height. The `lowestFootWorldY` will come from the foot that's lowest (closest to ground), so if one foot is on the ground, `lowestFootWorldY` might be at or near `groundSurfaceY`, making `floatDelta` near zero, zeroing out the hip-drop effect. **The hip-drop only activates when both feet are above the ground**, which is the intended behavior.

### Interaction with Weariness Magnet

The weariness magnet (lines ~450–475) applies downward capsule velocity when both feet are airborne. This pulls the ENTIRE CAPSULE down (physics), which in turn pulls the visual model down (through the floor penetration guard). The hip-drop fix is a SEPARATE, PURSUELY VISUAL adjustment that doesn't affect the capsule.

If both systems are active simultaneously:
- Weariness pulls capsule down → capsule bottom approaches groundSurfaceY → `isCapsuleOnGround` becomes true
- But the foot bones are still elevated (due to the pose) → hip-drop activates → modelRoot.position drops

This could create a situation where the visual mesh drops below where the physics capsule bottom is, potentially causing visual mesh clipping into the ground. **Action needed**: The hip-drop offset should be limited to avoid pushing the visual mesh's lowest point below `groundSurfaceY - someMargin`.

### Capsule Position Reset during Spawn Alignment

The spawn ground alignment (lines ~330–350) is a one-shot (guarded by `!this.targetSpawnGrounded`). It adjusts the capsule's Y position to align feet with ground surface. This runs early in `syncVisuals()` and only on the first frame. The hip-drop fix runs every frame. If spawn alignment overshoots and the hip-drop then tries to correct, they could fight on frame 1. **Fix**: Initialize `this.targetSpawnGrounded = false` and let spawn alignment run first (it does), then let hip-drop run after.

---

## Implementation Notes for the Developer

### Where to Store lowestFootWorldY

Instead of computing `lowestFootWorldY` separately, reuse the foot bone iteration from the wearing loop (lines ~434–448). However, the wearing loop and the hip-drop fix need the same data. Options:

1. **Duplicate the loop**: Simple but wastes per-frame computation
2. **Extract to a helper method**: `private getLowestFootWorldY(): number`
3. **Cache the result**: Store as a local variable in the wearing loop and reuse

Option 2 is cleanest. The wearing loop and hip-drop both need to iterate foot bones, so centralizing this makes sense.

### The isCapsuleOnGround Check

The user's pseudocode uses `capsuleHalfHeight` which isn't stored. Use `capsuleBottomY` (already computed at line ~363) instead:

```typescript
const capsuleBottomY = t.y - this.capsuleCenterY;      // existing line 363
const isCapsuleOnGround = capsuleBottomY <= this.groundSurfaceY + 0.05;  // new
```

The `+ 0.05` is a small tolerance for floating-point rounding and minor ground noise. This is tighter than `GROUND_SNAP_THRESHOLD (0.12)`, meaning the hip-drop activates only when the capsule is very close to the surface (not during jumps or stair stepping).

### What "floatDelta" Means

`floatDelta = lowestFootWorldY - this.groundSurfaceY` is the distance the lowest foot bone is above the ground surface. If `floatDelta = 0.3m`, the loweest foot is 30cm above the ground. Subtracting this from `modelRoot.position.y` moves the entire visual mesh down by 30cm, putting that foot's bone at `groundSurfaceY`.

**Important**: This is a per-frame absolute assignment, NOT an accumulation. Each frame computes the current `floatDelta` and sets `this.modelRoot.position.y -= floatDelta`. This means:
- If the foot moves higher, the hip drops more → MORE drop
- If the foot moves lower, the hip drops less → LESS drop (model rises)
- If the foot reaches the ground, `floatDelta = 0` → no drop

This is correct and stable (no integration drift).

### The Exact Diff (Lines in Current Source vs. New)

The insertion point is at approximately line 520, after the timeline stepper catch block:

```typescript
// ── Visual Hip-Drop Alignment ──────────────────────────────────
// If the capsule is resting on the ground but a static pose holds
// both feet above the surface, drop the visual model root so the
// lowest foot anchors to groundSurfaceY. This is a pure visual
// correction — the physics capsule is unaffected.
const capsuleBottomY = t.y - this.capsuleCenterY;  // already computed, reuse the variable
const isCapsuleOnGround = capsuleBottomY <= this.groundSurfaceY + 0.05;

if (isCapsuleOnGround) {
  // Find the world Y of the lowest foot bone
  let lowestFootWorldY = Infinity;
  const footBoneNames = ['mixamoriglefttoebase', 'mixamorigrighttoebase', 'mixamorigleftfoot', 'mixamorigrightfoot'];
  for (const name of footBoneNames) {
    const info = this.boneInfoMap.get(name);
    if (info) {
      const worldPos = new THREE.Vector3();
      info.bone.getWorldPosition(worldPos);
      if (worldPos.y < lowestFootWorldY) {
        lowestFootWorldY = worldPos.y;
      }
    }
  }

  if (lowestFootWorldY < Infinity && lowestFootWorldY > this.groundSurfaceY) {
    const floatDelta = lowestFootWorldY - this.groundSurfaceY;
    this.modelRoot.position.y -= floatDelta;
  }
}
// ──────────────────────────────────────────────────────────────
```

**Note**: `capsuleBottomY` is already computed earlier in `syncVisuals()`, so it doesn't need to be recomputed — just reuse the variable from line ~363. However, since you're inserting this after the timeline stepper and the capsule body may have moved during K-GRF or timeline execution, it's safer to recompute it from `this.capsuleBody.translation()` in the final block. The timeline stepper and K-GRF don't directly modify the capsule's position, but `applyKinematicGroundReactionForces()` applies impulses that could change the velocity, and the Rapier step happens BEFORE `syncVisuals()` is called. Inside `syncVisuals()`, `this.capsuleBody.translation()` is cached at the top as `t`. So all references to `t` throughout the method use the same value. Unless there's a `setTranslation` call in between (which there isn't — the only one is in the floor penetration guard which uses the same `t` value), the `t` variable is stable.

---

## What the Developer Must Not Forget

1. **`capsuleHalfHeight` is not stored.** Don't use `this.capsuleHalfHeight` — it doesn't exist. Use `t.y - this.capsuleCenterY` (or `capsuleBottomY`) instead.

2. **Model root XZ is not synced to capsule.** The hip-drop fix only adjusts Y. If the capsule moves in XZ (which it can via `moveCharacter()` or K-GRF), the model root's XZ position will not follow because there's no XZ tracking in `syncVisuals()`. The hip-drop fix doesn't address this — it's a separate issue.

3. **`info.bone.getWorldPosition()` reads post-matrix-update positions.** By the time the hip-drop fix runs, `this.modelRoot.updateMatrixWorld(true)` has been called (line ~485), so bone world positions reflect the latest `modelRoot.position.y`. Good.

4. **The floor penetration guard may have already set `modelRoot.position.y += correction`.** The hip-drop will add its own offset on top. If both fire in the same frame, the net is `correction - floatDelta`. Since `correction` is at most 0.04m, and `floatDelta` could be much larger (0.5m+ for a high kick), the hip-drop dominates.

5. **No guard against negative foot bone heights.** If the lowest foot is BELOW `groundSurfaceY` (e.g., the floor penetration guard didn't fully correct), `lowestFootWorldY > this.groundSurfaceY` is false, so the hip-drop doesn't activate. This is correct — when feet are already below ground, don't drop them further.

6. **No minimum float threshold.** The user's pseudocode applies the offset for any `lowestFootWorldY > this.groundSurfaceY`. Even a 1mm hover would trigger a 1mm drop. This is likely fine but could cause micro-adjustments every frame when the foot bone is oscillating around ground level. Consider adding `floatDelta > 0.01` as a dead zone.

---

## Risks and Mitigation Summary

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Visual mesh clips through ground when hip-drop pushes it too far down | Medium | High | Cap `floatDelta` — never push modelRoot such that lowest bone goes below `groundSurfaceY - 0.05` |
| Hip-drop fights floor penetration guard (anti-race) | Medium | Low | They are complementary — penetration guard pushes UP, hip-drop pushes DOWN. One frame handles both correctly. |
| `capsuleHalfHeight` doesn't exist | High (definite error) | Medium | Use `capsuleBottomY = t.y - this.capsuleCenterY` instead |
| floatDelta causes oscillation (feet bob around ground surface) | Medium | Medium | Add dead zone: `if (floatDelta > 0.01)` |
| Per-frame `bone.getWorldPosition()` generates garbage allocations | Low | Low | Reuse a single `THREE.Vector3` instead of creating new one each loop iteration |
| Model root XZ never tracks capsule | High (pre-existing) | Medium | Separate issue — not addressed by this fix |

---

## Files Affected

| File | Change |
|---|---|
| `src/world/engine/HumanoidPhysicsBinder.ts` | Only file modified. Add ~25 lines at end of `syncVisuals()` after timeline stepper. |
| (No other files) | No changes to `PhysicsEngine.ts`, `WorldEngine.ts`, or any other module. |

---

## Test Scenarios

1. **Frozen sprint pose**: Set bone rotations for `mixamorigleftupleg`, `mixamorigrightupleg`, `mixamorigleftleg`, `mixamorigrightleg` to simulate a sprint-in-place pose. Capsule is grounded. Visually, the lowest foot should now sit at `groundSurfaceY` instead of floating above it.

2. **Casual standing**: Normal upright bind pose with feet on ground. `lowestFootWorldY ≈ groundSurfaceY`, so `floatDelta ≈ 0`. No visual change.

3. **One foot elevated**: Standing on one foot with other knee raised. `lowestFootWorldY` (from the grounded foot) ≈ `groundSurfaceY`. `floatDelta ≈ 0`. No hip-drop applied. Correct — the standing foot is on the ground.

4. **Jumping**: Capsule is airborne. `isCapsuleOnGround = false`. Hip-drop doesn't activate. Correct — jumping shouldn't trigger visual correction.

5. **High kick pose**: Both feet elevated. Capsule grounded via weariness or spawn alignment. Hip-drop activates, visual mesh drops to put high foot closer to ground. The pose's foot height determines the amount of drop.

6. **Lying on ground**: Capsule is on ground. All bone Y values below `groundSurfaceY`. `lowestFootWorldY > this.groundSurfaceY` is false. Hip-drop doesn't activate. Floor penetration guard handles the "under ground" case instead.

---

## Conclusion

The Visual Hip-Drop Alignment fix is architecturally sound and targeted. It adds approximately 25 lines at the end of `syncVisuals()` (after the timeline stepper at line ~520). The only dependency is the capsule's translation (`t`, already cached), `this.capsuleCenterY`, `this.groundSurfaceY`, and the foot bone info from `this.boneInfoMap`.

The most important thing to note: **`capsuleHalfHeight` is NOT a class property** — it exists only as a local variable in `createRigidBodiesAndColliders()`. The developer must use `t.y - this.capsuleCenterY` (aliased as `capsuleBottomY`) instead. A dead zone of `floatDelta > 0.01` is recommended to prevent micro-oscillation.

No other files require changes. This is a purely local, purely visual fix inside a single method.
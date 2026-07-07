## Is the Floating/Hovering Analysis Correct?

**Mostly yes, but with some important nuances.** Let me walk through exactly what happens with the raycast code, using the actual numbers from the codebase.

### The Raycast Math

```typescript
const rayOrigin = { 
  x: t.x, 
  y: t.y + this.capsuleCenterY + this.capsuleRadius + 0.05,   // ≈ t.y + 0.9 + 0.2 + 0.05 = t.y + 1.15
  z: t.z 
};
const rayDir = { x: 0, y: -1, z: 0 };
const rapierRay = new RAPIER.Ray(rayOrigin, rayDir);
const hit = this.physicsEngine.getWorld().castRayAndGetNormal(rapierRay, maxRayDist, true);
//                                                              no filter args → queries ALL colliders
```

The capsule top surface is at: `t.y + capsuleHalfHeight + capsuleRadius ≈ t.y + 0.7 + 0.2 = t.y + 0.9`

The ray starts at `t.y + 1.15` — **0.25m above the capsule's own top surface** — and shoots downward.

### The Critical Bug: Collision Groups Don't Protect Against Raycasts

The collision groups set on the capsule:
```typescript
const collisionMask = getCollisionMask(RAGDOLL_GROUP, ENVIRONMENT_GROUP);
// = (0x0001 << 16) | 0x0002 = 0x00010002
// capsule is in RAGDOLL_GROUP, can only collide with ENVIRONMENT_GROUP
```

These groups **only affect physics simulation contacts**, not raycast queries. The `castRayAndGetNormal` call passes **no filter groups, no exclusion handles, no predicate** — it queries **all colliders** including the character's own capsule.

### What Actually Happens (Frame-by-Frame)

**Frame 1 — the raycast:**
- Ray starts at `t.y + 1.15`, direction `(0, -1, 0)`
- Capsule top is at `t.y + 0.9`
- **The ray hits the capsule's own top shell at TOI = 0.25**
- `groundSurfaceY = rayOrigin.y + (-1) × 0.25 = t.y + 0.9` ← capsule top, NOT the floor

**Spawn Ground Alignment (one-shot):**
- `lowestFootY` (toebase bone) ≈ `t.y - 0.9`
- `delta = groundSurfaceY - lowestFootY = (t.y + 0.9) - (t.y - 0.9) = 1.8m` ← massive error
- Capsule is teleported up by 1.8m! 🚀

**Frame 2+:**
- `targetSpawnGrounded` is now `true`, so spawn alignment doesn't re-fire
- But the **Floor Penetration Guard** fires every frame:
  - `lowestYPoint` (foot bone) ≈ `t.y + 0.9` (after the 1.8m lift, feet are at old center position)
  - `groundSurfaceY` is still `t.y + 0.9` (the capsule top computed from previous frame's raycast)
  - Wait — actually after the lift, the capsule center is at `t.y + 1.8`, so:
    - ray origin at `t.y + 1.8 + 1.15 = t.y + 2.95`
    - capsule top at `t.y + 1.8 + 0.9 = t.y + 2.7`
    - ray hits at TOI = 0.25 → `groundSurfaceY = t.y + 2.7`
  - `penetrationDepth = lowestYPoint - groundSurfaceY ≈ (t.y + 1.8 - 0.9) - (t.y + 2.7) = -1.8` ← actually wait, lowestYPoint < groundSurfaceY?
  
Actually, on re-examination: after the spawn alignment jump, the foot bone is at `(t.y + 1.8) - 0.9 = t.y + 0.9`, and groundSurfaceY is `t.y + 2.7`. So the foot bone (at `t.y + 0.9`) IS below the fake ground surface (at `t.y + 2.7`). The floor penetration guard applies **+0.04m** per frame (capped by `MAX_PENETRATION_CORRECTION`).

This creates a **continuous upward drift of ~2.4 m/s**. The character doesn't hover at a fixed height — it **ascends indefinitely.**

### Details the Feedback Got Wrong

1. **It's not "permanently hovering"** — it's continuously rising at ~2.4 m/s until it hits the world boundary or Rapier's maximum coordinate limit.

2. **The floating is driven by the Floor Penetration Guard** (4cm/frame correction), **not** the wearing/grounding-magnet system. The magnet system is actually **silent** because `bothFeetAirborne` correctly evaluates to `false` (the foot appears "grounded" relative to the fake ground).

3. **`_isGrounded` is permanently `true`** — `capsuleBottomY = t.y - 0.9` is always ≤ `groundSurfaceY + 0.12` because groundSurfaceY is at capsule-top level. This breaks jump detection.

### The Fix

The feedback's suggested approach works but is more complex than needed. The most minimal correct fix:

1. **Keep the ray origin at capsule-center** (not above the capsule) — no need to offset if you're going to filter anyway
2. **Pass the character's collider handle as `filterExcludeCollider`** — Rapier's World API supports this directly

The `castRayAndGetNormal` signature supports:
```typescript
castRayAndGetNormal(
  ray, maxToi, solid, 
  filterFlags?, filterGroups?, 
  filterExcludeCollider?, 
  filterExcludeRigidBody?, 
  filterPredicate?
)
```

So: `world.castRayAndGetNormal(ray, 10.0, true, undefined, undefined, this.capsuleCollider)`

Alternatively, using `solid: false` (as suggested) would also work if the ray starts from INSIDE the capsule — Rapier treats all shapes as hollow when `solid: false`, so an origin inside a shape won't intersect it. But this is fragile; the filter approach is cleaner and more explicit.
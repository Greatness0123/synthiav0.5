# Synthia Arm & Finger Movement — Diagnostic Report

## Summary

This report diagnoses why arm movements produce a "W shape" in poses like "Hands on Hips" and "Thinking Pose", and why finger movements are non-functional. The root causes are (1) a multi-axis Euler angle axis mapping bug that sends arm pitch/up-down to the wrong local axis, and (2) likely missing or incorrectly filtered finger bones in the x-bot.glb model.

---

## Full Pipeline Traced

The diagnostic poses flow through this exact path:

```
diagnostic_poses.js (sendPose)
→ window.dispatchEvent('synthia:action')
→ CoordinatorContext.tsx: WebSocket message from coordinator OR direct dispatch
→ useWorld.ts: handleAction event handler
  → binder.validateAndApplyTimeline(skeleton, sequence)
    → normalizes bone keys (lowercase, remove colons)
    → checks constraint exists in SYNTHIA_RIG_CONSTRAINTS
    → clamps values per joint limits
    → checks scapulohumeral injection
    → checks tendon synergy link
    → stores validated timeline
  → binder.setMotorTargets(frame overrides)
    → resolveJointAlias() (maps human-readable to Mixamo names)
    → normalizeBoneKey() again
    → checks boneInfoMap for existence
    → parses target (scalar, array[3], quaternion[4])
    → checks anatomical limits
    → stores in currentTargets Map
→ WorldEngine animation loop:
  → binder.updateMotorTargets()
    → for each entry in currentTargets:
      → gets bindPoseQuaternion
      → computes current delta quat (bindPose.inv * currentQuat)
      → if scalar: selects axis (Z for arms, X for most others), creates delta quat
      → if array[3]: creates Euler(x, y, z, 'XYZ') → quaternion
      → slerps from current delta toward target delta
      → final quat = bindPose * targetDelta
      → applies to bone
  → binder.syncVisuals()
    → capsule follows physics, floor penetration guard, K-GRF, timeline stepper
```

---

## Root Cause #1: Multi-Axis Euler Mapping Broken for Arms (W-SHAPE)

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `updateMotorTargets()` (line ~930)

The diagnostic pose "Hands on Hips" sends:
```
mixamorigrightarm: [30 * DEG, 0, -30 * DEG]
```

This becomes `parsedTarget = { x: 0.524, y: 0, z: -0.524, isQuaternion: false }` and then:

```javascript
const targetEuler = new THREE.Euler(eulerX, eulerY, eulerZ, 'XYZ');
const desiredDeltaQuat = new THREE.Quaternion().setFromEuler(targetEuler);
```

This rotates **30° around the bone's local X axis**, then **-30° around the new Z axis**.

**The bug:** The scalar-fallback path for arm bones (lines ~900) explicitly uses the Z-axis:

```javascript
if (canonical.includes('arm') && !canonical.includes('forearm')) {
    axis = new THREE.Vector3(0, 0, 1);  // Z axis for primary arm motion
}
```

The code author KNEW that Z is the correct axis for arm up/down motion. But the multi-axis array path always maps `[first, second, third]` to `Euler(first, second, third, 'XYZ')`, which uses X for the first value. For arm bones, the first value (intended as pitch/up-down) should map to Z.

**Symptoms explained by this:**
- Single-axis scalar poses like `"Right Arm: Lower to Side"` work because they take the scalar branch which correctly selects Z axis
- Simple array poses like `[70 * DEG, 0, 0]` may appear to work coincidentally depending on the x-bot bone orientation
- Multi-axis array poses like `[30°, 0, -30°]` produce unexpected compound rotations → **W shape**

---

## Root Cause #2: Finger Bones Not Loadable

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `extractBonePositions()` → `isTerminal()` (line ~280)

The x-bot.glb model (`public/models/x-bot.glb`) is the only model supported. Its actual bone hierarchy is unknown from code inspection, but the name suggests a stylized/robotic character that likely lacks individual finger bone articulation.

Even if finger bones exist with Mixamo naming convention (`mixamorig:RightIndex1`, etc.), the `isTerminal()` method:

```javascript
private isTerminal(bone: THREE.Bone): boolean {
    ...
    if (bone.children.length === 0) return true;  // ← catches finger segment 3
    return false;
}
```

This removes ALL bones without children from `boneInfoMap`. Standard Mixamo finger segment 3 has no children (the tips are separate), so it gets filtered out entirely.

The specific exclusion pattern also hard-blocks any bone name containing `thumb4`, `index4`, `middle4`, `ring4`, `pinky4`, `index_tip`, `middle_tip`.

---

## Root Cause #3: Tendon Synergy Prevents Terminal Segment Movement

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `validateAndApplyTimeline()` (line ~830)

Even if finger bones exist and are loaded, the tendon synergy check:

```javascript
if (constraint.allowance?.tendonSynergyLink) {
    const baseKey = key.replace(/(\d)$/, '1');
    const baseTarget = this.currentTargets.get(baseKey) as any;
    const baseAngle = typeof baseTarget === 'number' ? baseTarget : (baseTarget && baseTarget.x) || 0;
    if (Math.abs(baseAngle) <= 0.01) {
        rejections.push(`tendon_synergy_violation:${key}`);
        continue;
    }
}
```

This checks if the base segment (segment 1) is flexed (>0.01 rad). But `currentTargets` is populated incrementally—if a timeline frame tries to flex segments 1, 2, and 3 simultaneously, the base segment's target hasn't been applied yet when the terminal segments are checked. This produces false rejections.

---

## Root Cause #4: `resetToBindPose()` Uses X-Axis for Arms-Down

**File:** `src/world/engine/HumanoidPhysicsBinder.ts` (line ~1110)

```javascript
this.currentTargets.set('mixamorigrightarm', { x: 75 * (Math.PI / 180), y: 0, z: 0, isQuaternion: false });
```

This stores the arms-down preset as `x=1.309`. When processed through the same broken Euler `Euler(75°, 0, 0, 'XYZ')`, the arm may adopt an unexpected initial rotation.

On initial load, this is followed by an instant-quat override:
```javascript
if (canonical === 'mixamorigrightarm' || canonical === 'mixamorigleftarm') {
    const targetEuler = new THREE.Euler(75 * (Math.PI / 180), 0, 0, 'XYZ');
    const targetDeltaQuat = new THREE.Quaternion().setFromEuler(targetEuler);
    if (bindQuat) {
        const finalQuat = bindQuat.clone().multiply(targetDeltaQuat);
        info.bone.quaternion.copy(finalQuat);
    }
}
```

This applies the rotation INSTANTLY (no lerp) on reset. Same Euler axis issue applies.

---

## Root Cause #5: Fingers Not Sent in AI Perception Payload

**File:** `coordinator/src/payloadBuilder.ts`  
The AI receives `worldState.joints` which comes from `getJointState()`. Since terminal and non-existent finger bones are absent from `boneInfoMap`, they never appear in the data the AI sees. The AI cannot learn to use fingers it doesn't know exist.

---

## Coordinates of All Fix Points

| Priority | File | Line(s) | What to Fix |
|----------|------|---------|-------------|
| **P0** | `HumanoidPhysicsBinder.ts` | ~930 | Multi-axis array: swap X↔Z for arm bones in Euler constructor |
| **P0** | `HumanoidPhysicsBinder.ts` | ~1110 | `resetToBindPose()`: use `z:` not `x:` for arms-down target |
| **P0** | `HumanoidPhysicsBinder.ts` | ~1125 | Instant quaternion override: use Z axis for arms |
| **P1** | `HumanoidPhysicsBinder.ts` | ~280 | `isTerminal()`: preserve terminal bones, only filter explicit ends |
| **P1** | `HumanoidPhysicsBinder.ts` | ~830 | Tendon synergy: batch base+terminal targets or check after all targets set |
| **P2** | `payloadBuilder.ts` | N/A | If model has fingers, ensure they're included in AI joint state |

---

## Verification Protocol (for Act Mode)

1. **Bone audit:** In browser console: `__SYNTHIA_HUMANOID_BINDER__.getDiagnostics().boneCount` and inspect `boneInfoMap` keys for finger bones
2. **Axis test:** Load model → `sendPose("Right Arm: Lower to Side (X=70)")` → observe if arm actually lowers
3. **Hands on Hips test:** `sendPose("Hands on Hips")` → should NOT form W shape after fix
4. **Finger test (if model has bones):** `sendPose("Closed Fist: Right")` → fingers should curl
5. **Rejection check:** Open console and look for `rejections` array in action feedback logs

---

## How to Proceed to Act Mode

I've completed the diagnosis in **Explore Mode**. The report has been saved to `project_info__13.md`. 

To implement these fixes, switch to **Act Mode** using the mode selector at the bottom of the chat. Your exploration findings will carry over as context. The three P0 fixes in `HumanoidPhysicsBinder.ts` will resolve the W-shaped arms issue; the P1 fix for `isTerminal()` will be needed before fingers can work (assuming the model has finger bones).
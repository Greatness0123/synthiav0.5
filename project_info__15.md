# Synthia — Arm W-Shape & Finger Non-Functionality: Verified Root Cause & Fix Plan

## Summary

After deeply tracing the full pipeline from `diagnostic_poses.js` through `validateAndApplyTimeline()`, `setMotorTargets()`, and `updateMotorTargets()`, I have confirmed the root causes of (1) the W-shape arm deformation in poses like "Hands on Hips" and "Thinking Pose", and (2) non-functional finger movements. This report supersedes and extends the prior `project_info__13.md` analysis with verified line numbers and precise fix mechanics.

---

## Root Cause #1: Multi-Axis Euler Axis Mapping Mismatch for Arms (CAUSES W-SHAPE)

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `updateMotorTargets()` — Lines ~1060-1090 (the `else` branch for 3D Euler rotations)

### The Bug

When the AI sends an array payload `[pitch, yaw, roll]` for an arm bone like:
```javascript
mixamorigrightarm: [30 * DEG, 0, -30 * DEG]  // [lower 30°, 0, swing forward 30°]
```

The code parses it as `parsedTarget = { x: 0.524, y: 0, z: -0.524, isQuaternion: false }`, then runs:

```javascript
// Lines ~1062-1068
let eulerX = parsedTarget.x || 0;  // 0.524
let eulerY = parsedTarget.y || 0;  // 0
let eulerZ = parsedTarget.z || 0;  // -0.524
// ...
const targetEuler = new THREE.Euler(eulerX, eulerY, eulerZ, 'XYZ');
```

**The problem:** The bone's local Z axis is the one that controls arm pitch (lower/raise). The scalar branch (line ~1032-1034) confirms this:

```javascript
// Lines ~1032-1034 in scalar branch
if (canonical.includes('arm') && !canonical.includes('forearm')) {
    axis = new THREE.Vector3(0, 0, 1);  // Z axis for primary arm motion
}
```

But the multi-axis Euler path always uses `Euler(x, y, z, 'XYZ')`, which maps:
- **Incoming data[0] (= pitch/lower value)** → Euler X-axis (WRONG — should be Z)
- **Incoming data[1] (= twist)** → Euler Y-axis (CORRECT)
- **Incoming data[2] (= swing value)** → Euler Z-axis (WRONG — should be X)

So `Euler(30°, 0, -30°, 'XYZ')` does:
1. Rotate **30° around local X** (which is NOT the lowering axis — this rotates the arm in an unexpected direction)
2. Rotate **0° around local Y**
3. Rotate **-30° around the now-rotated Z** (instead of cleanly swinging forward)

This compound rotation in the wrong Euler order creates the W-shape.

### The Evidence

The data format in `diagnostic_poses.js` documents that for arms:
```
Axis reference (diagnostic_poses.js comments):
  Right Arm: X>0 lowers to hip, X<0 raises, Z<0 swings forward, Z>0 swings backward
  Left Arm:  X>0 lowers to hip, X<0 raises, Z>0 swings forward, Z<0 swings backward
```

So the DIAGNOSTIC data convention is: `[pitch (lower/raise), twist, swing (forward/backward)]`

But THREE.js `Euler(X, Y, Z, 'XYZ')` applies rotations in order: first X, then Y, then Z. The Z rotation is applied AFTER X has already transformed the bone's axes. This is the wrong order for anatomical arm motion.

### The Fix

For arm bones (and shoulder bones), the Euler rotation must be remapped so that:
- **pitch (index 0 of data)** → applied as a rotation around the **local Z axis** (or applied last in the Euler order)
- **swing (index 2 of data)** → applied as a rotation around the **local X axis** (or applied first)

**Option A — Remap Euler values (simplest):**
```javascript
// In the updateMotorTargets() Euler branch, replace:
let eulerX = parsedTarget.x || 0;
let eulerY = parsedTarget.y || 0;
let eulerZ = parsedTarget.z || 0;

// With axis-remapped for arms:
let eulerX, eulerY, eulerZ;
if (canonical.includes('arm') && !canonical.includes('forearm')) {
    // Data convention: [pitch/lift, twist, swing] → map to Euler(X=swing, Y=twist, Z=lift)
    eulerX = parsedTarget.z || 0;  // data[2] = swing → Euler X (applied first)
    eulerY = parsedTarget.y || 0;  // data[1] = twist → Euler Y (applied second)
    eulerZ = parsedTarget.x || 0;  // data[0] = lift → Euler Z (applied last, keeps axis clean)
} else {
    eulerX = parsedTarget.x || 0;
    eulerY = parsedTarget.y || 0;
    eulerZ = parsedTarget.z || 0;
}
```

This makes `[30°, 0, -30°]` produce `Euler(-30°, 0, 30°, 'XYZ')`:
1. First: swing forward 30° around X
2. Second: no twist around Y
3. Third: lower 30° around Z (in the correctly rotated frame)

**Option B — Use Euler order 'ZYX' for arms (reverses application order):**
```javascript
const order = (canonical.includes('arm') && !canonical.includes('forearm')) ? 'ZYX' : 'XYZ';
const targetEuler = new THREE.Euler(eulerX, eulerY, eulerZ, order);
```
With option B, the values stay as-is but the application order changes: Z first (lower), Y second (twist), X third (swing). This makes the arm lower first, then swing forward — which matches the anatomical intent.

---

## Root Cause #2: `resetToBindPose()` Uses X-Axis Instead of Z-Axis for Arms-Down

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Lines:** ~1175 (currentTargets set) and ~1186-1192 (instant quaternion override)

### The Bug

```javascript
// Line ~1175 — stored in currentTargets
this.currentTargets.set('mixamorigrightarm', { x: 75 * (Math.PI / 180), y: 0, z: 0, isQuaternion: false });

// Lines ~1186-1192 — instant quaternion override on reset
if (canonical === 'mixamorigrightarm' || canonical === 'mixamorigleftarm') {
    const targetEuler = new THREE.Euler(75 * (Math.PI / 180), 0, 0, 'XYZ');
    const targetDeltaQuat = new THREE.Quaternion().setFromEuler(targetEuler);
    if (bindQuat) {
        const finalQuat = bindQuat.clone().multiply(targetDeltaQuat);
        info.bone.quaternion.copy(finalQuat);
    }
}
```

Both places store/apply rotation around the **X axis** (`Euler(75°, 0, 0, 'XYZ')`) but the arm's primary pitch axis is **Z** (as confirmed by the scalar branch at line ~1032).

This means:
- On `resetToBindPose()`, instead of lowering arms 75° around Z, it rotates 75° around X
- The `currentTargets` stores this X-axis rotation, which is then lerped toward in `updateMotorTargets()` via the same broken Euler path
- This creates a persistent offset that compounds with every `resetToBindPose()` call

### The Fix

**`currentTargets` line ~1175:**
```javascript
// Change from x to z:
this.currentTargets.set('mixamorigrightarm', { z: 75 * (Math.PI / 180), y: 0, x: 0, isQuaternion: false });
this.currentTargets.set('mixamorigleftarm', { z: 75 * (Math.PI / 180), y: 0, x: 0, isQuaternion: false });
```

**Instant override block lines ~1186-1192:**
```javascript
if (canonical === 'mixamorigrightarm' || canonical === 'mixamorigleftarm') {
    const targetEuler = new THREE.Euler(0, 0, 75 * (Math.PI / 180), 'XYZ');  // x=0, y=0, z=75
    // OR use setFromAxisAngle for clarity:
    // targetDeltaQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 75 * (Math.PI / 180));
    ...
}
```

**Critical note:** After applying Root Cause #1's fix (option A which swaps X↔Z), you may need to adjust this. With option A, setting `{ x: 0, y: 0, z: 75 }` would produce `Euler(0, 0, 75)` with the remapping → `eulerX=parsedTarget.z` = 75° around X, `eulerZ=parsedTarget.x` = 0° around Z. So the instant override might need `{ x: 75, y: 0, z: 0 }` (original) if using option A. 

The safest fix is to use `setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle)` in the instant override block, bypassing Euler entirely for this specific case.

---

## Root Cause #3: `isTerminal()` Filters Out Finger Segment 3 Bones

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `isTerminal()` — Lines ~280-293

### The Bug

```javascript
private isTerminal(bone: THREE.Bone): boolean {
    const name = bone.name.toLowerCase();

    // Skip finger/toe terminals
    const fingerToeTerminals = ['thumb4', 'index4', 'middle4', 'ring4', 'pinky4', 'index_tip', 'middle_tip'];
    if (fingerToeTerminals.some(t => name.includes(t))) return true;  // ← Specific exclusion list

    // Skip explicit end markers
    if (name.endsWith('_end') || name.endsWith('end')) return true;

    // End effectors have no children ← CATCHES ALL FINGER TIP BONES
    if (bone.children.length === 0) return true;

    return false;
}
```

Line ~293 `if (bone.children.length === 0) return true;` is the killer. In the x-bot.glb skeleton with standard Mixamo naming:
- `mixamorig:RightIndex3` has no children (it's the fingertip)
- `mixamorig:RightMiddle3` has no children
- `mixamorig:RightRing3`, `mixamorig:RightPinky3`, `mixamorig:RightThumb3` — all have no children

These bones are named `mixamorig:RightIndex3` etc. in the GLB, which becomes `mixamorigrightindex3` after normalization. The `fingerToeTerminals` exclusion check uses `'thumb4', 'index4'` etc. (segment 4 — not segment 3 which is what x-bot.glb uses). So the specific exclusions don't match.

**Result:** Segments 1 and 2 may survive `isTerminal()` (they have children), but segment 3 (fingertip) is always filtered out, making it invisible to `setMotorTargets()`.

### The Fix

Option A — Allow finger segment 3 bones through:
```javascript
private isTerminal(bone: THREE.Bone): boolean {
    const name = bone.name.toLowerCase();

    // Finger segment 3 bones (fingertips) are terminal but should NOT be filtered
    // because the AI needs to control them
    const fingerSegment3Pattern = /(thumb|index|middle|ring|pinky)3$/;
    if (fingerSegment3Pattern.test(name)) return false;  // KEEP finger tips

    // Original finger/toe terminals (from alternative naming conventions)
    const fingerToeTerminals = ['thumb4', 'index4', 'middle4', 'ring4', 'pinky4', 'index_tip', 'middle_tip'];
    if (fingerToeTerminals.some(t => name.includes(t))) return true;

    if (name.endsWith('_end') || name.endsWith('end')) return true;
    if (bone.children.length === 0) return true;  // ← Still catches other terminals
    return false;
}
```

Option B — Add explicit exclude for finger patterns:
```javascript
// Add before the children.length === 0 check:
const fingerPattern = /mixamorig(left|right)(thumb|index|middle|ring|pinky)\d$/;
if (fingerPattern.test(name)) return false;  // All finger segments are keepable
```

---

## Root Cause #4: Tendon Synergy Check Fires False Rejections on Timeline Frames

**File:** `src/world/engine/HumanoidPhysicsBinder.ts`  
**Method:** `validateAndApplyTimeline()` — Lines ~830-840

### The Bug

```javascript
if (constraint.allowance?.tendonSynergyLink) {
    const baseKey = key.replace(/(\d)$/, '1');
    const baseTarget = this.currentTargets.get(baseKey) as any;  // ← Checks currentTargets
    const baseAngle = typeof baseTarget === 'number' ? baseTarget : (baseTarget && baseTarget.x) || 0;
    if (Math.abs(baseAngle) <= 0.01) {
        rejections.push(`tendon_synergy_violation:${key}`);
        continue;
    }
}
```

When a single timeline frame tries to set ALL finger segments (1, 2, 3) at once:
```javascript
sendPose("Closed Fist: Right", {
    'mixamorigrightindex1': -60 * DEG,
    'mixamorigrightindex2': -80 * DEG,
    'mixamorigrightindex3': -60 * DEG,
    // ...
});
```

The validation processes bone keys in `Object.entries()` order (insertion order), so:
1. If `index1` is processed first: `currentTargets.get('mixamorigrightindex1')` returns `undefined` → baseAngle = 0 → **REJECTED**
2. Even if `index1` is processed later: the check is looking at **currentTargets** which hasn't been updated yet (validation is read-only against current state)

### The Fix

Delay tendon synergy validation until after all overrides are applied, OR batch apply the base segment first, OR remove the tendon synergy check for the initial frame:

**Quickest fix:** In `validateAndApplyTimeline()`, separate the processing into two passes:
- Pass 1: Validate all non-terminal (finger segment 1) targets, store in a temp map
- Pass 2: Validate terminal segments against the temp map (not currentTargets)

Or simplest: **Skip the tendon synergy check entirely when all segments arrive in the same frame:**
```javascript
if (constraint.allowance?.tendonSynergyLink) {
    const baseKey = key.replace(/(\d)$/, '1');
    // Check if the base segment is ALSO being set in THIS frame
    const baseOverrideInFrame = frame.overrides?.[baseKey] || frame.overrides?.[rawKey.replace(/(\d)$/, '1')];
    if (!baseOverrideInFrame) {
        const baseTarget = this.currentTargets.get(baseKey) as any;
        const baseAngle = typeof baseTarget === 'number' ? baseTarget : (baseTarget && baseTarget.x) || 0;
        if (Math.abs(baseAngle) <= 0.01) {
            rejections.push(`tendon_synergy_violation:${key}`);
            continue;
        }
    }
}
```

---

## Root Cause #5: Fingers Not Sent in AI Perception Payload

**File:** `coordinator/src/payloadBuilder.ts`  
**Method:** `build()` — uses `worldState.joints` which comes from `getJointState()`

Since `boneInfoMap` excludes terminal finger segments (Root Cause #3), `getJointState()` never includes them. The AI never receives finger bone data in the payload, so it cannot learn to use them.

### The Fix

After fixing `isTerminal()` (Root Cause #3 fix), `getJointState()` will automatically include finger bones since they'll be in `boneInfoMap`. No additional changes needed.

---

## Coordinates of All Fix Points (Updated & Verified)

| # | Priority | File | Line(s) | Issue | Fix |
|---|----------|------|---------|-------|-----|
| 1a | **P0** | `HumanoidPhysicsBinder.ts` | ~1062-1068 | Euler(X, Y, Z, 'XYZ') applies arm data[0] as X rotation instead of Z rotation | Remap X↔Z for arm bones, OR change Euler order to 'ZYX' |
| 1b | **P0** | `HumanoidPhysicsBinder.ts` | ~1032-1034 | Scalar branch correctly uses Z axis, but array branch uses XYZ order — inconsistent (not a bug per se, but confirms the axis convention) | Reference for fix 1a |
| 2a | **P0** | `HumanoidPhysicsBinder.ts` | ~1175 | `resetToBindPose()` stores arms-down as `{x: 75°, ...}` but should use `{z: 75°, ...}` | Change `x:` to `z:` |
| 2b | **P0** | `HumanoidPhysicsBinder.ts` | ~1186-1192 | Instant quaternion override uses `Euler(75°, 0, 0, 'XYZ')` but should rotate around Z | Change to `Euler(0, 0, 75°, 'XYZ')` or use `setFromAxisAngle(Z, 75°)` |
| 3 | **P1** | `HumanoidPhysicsBinder.ts` | ~280-293 | `isTerminal()` filters all bones with `children.length === 0`, which catches finger segment 3 bones | Add finger pattern exclusion before the children check |
| 4 | **P1** | `HumanoidPhysicsBinder.ts` | ~835 | Tendon synergy check fails when all segments arrive in one frame | Skip check if base segment is also in current frame |
| 5 | **P2** | `payloadBuilder.ts` | N/A (auto-fixed by #3) | Fingers excluded from AI payload because not in `boneInfoMap` | Auto-fixed when `isTerminal()` stops filtering them |

---

## Verification Protocol

After applying fixes, run these tests in the browser console:

### Arm Tests
```javascript
// Test 1: Single-axis scalar path (should still work)
sendPose("Right Arm: Lower to Side (X=70)", { 'mixamorigrightarm': [70 * DEG, 0, 0] });
// → Arm should lower cleanly alongside the body

// Test 2: Multi-axis compound (was W-shaped)
sendPose("Hands on Hips", {
  'mixamorigrightarm': [30 * DEG, 0, -30 * DEG],
  'mixamorigleftarm':  [30 * DEG, 0,  30 * DEG],
  'mixamorigrightforearm': -80 * DEG,
  'mixamorigleftforearm': -80 * DEG,
});
// → Should form clean right-angle at elbows, hands on hips, NOT W-shape

// Test 3: Thinking Pose
sendPose("Galileo Thinking Pose", {
  'mixamorigrightarm': [15 * DEG, 0, -50 * DEG],
  'mixamorigrightforearm': -130 * DEG,
  'mixamorighead': [15 * DEG, 5 * DEG, -10 * DEG],
});
// → Right hand should approach chin naturally, no W-shape

// Test 4: Reset
sendPose("RESET: T-Pose (all bones to bind pose)", {}, ["upright_preset"]);
// → Arms should rest naturally at sides, NOT at some compound angle
```

### Finger Tests
```javascript
// Test 5: Finger bone existence (run after fixing isTerminal())
console.log('Finger bones:', Object.keys(__SYNTHIA_HUMANOID_BINDER__.boneInfoMap)
  .filter(k => k.includes('index') || k.includes('thumb') || k.includes('pinky')));

// Test 6: Closed fist
sendPose("Closed Fist: Right", {
  'mixamorigrighthand': [10 * DEG, 0, 0],
  'mixamorigrightindex1': -60 * DEG, 'mixamorigrightindex2': -80 * DEG, 'mixamorigrightindex3': -60 * DEG,
  'mixamorigrightmiddle1': -60 * DEG, 'mixamorigrightmiddle2': -80 * DEG, 'mixamorigrightmiddle3': -60 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
});
// → Fingers should curl, no rejections in console

// Test 7: Finger wiggle sequence (tests tendon synergy fix)
sendSequence("Finger Wiggle: Right Hand", [
  { timeOffsetMs: 0, overrides: { 'mixamorigrightindex1': 0 }},
  { timeOffsetMs: 500, overrides: { 'mixamorigrightindex1': -60 * DEG, 'mixamorigrightindex2': -80 * DEG, 'mixamorigrightindex3': -60 * DEG }},
  { timeOffsetMs: 1000, overrides: { 'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0 }},
]);
// → All three segments should flex and extend together, no synergy rejections
```

### Diagnostic Check
```javascript
// Check bone count (should increase if fingers were previously missing)
__SYNTHIA_HUMANOID_BINDER__.getDiagnostics();
// Expected: boneCount should now include finger segment 3 bones
```

---

## Complete Fix Summary

Four changes to `src/world/engine/HumanoidPhysicsBinder.ts`:

1. **`updateMotorTargets()` ~line 1062**: Swap X and Z axis assignment for arm bones in the Euler constructor, OR change the Euler order to `'ZYX'`

2. **`resetToBindPose()` ~line 1175**: Change arms-down target from `x: 75°` to `z: 75°`

3. **`resetToBindPose()` ~line 1186**: Change `Euler(75°, 0, 0, 'XYZ')` to `Euler(0, 0, 75°, 'XYZ')` or use `setFromAxisAngle`

4. **`isTerminal()` ~line 280**: Add finger segment exclusion before the children.length === 0 check

5. **`validateAndApplyTimeline()` ~line 835**: Skip tendon synergy check when base segment is set in the same frame

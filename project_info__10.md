# Synthia — Deep Diagnostic Report: Walking, Cameras, and Diagnostic Poses

## Summary

This report investigates three specific problems in the Synthia AI humanoid simulation system: (1) the AI doesn't understand walking mechanics despite being told about K-GRF; (2) the AI perception camera and chase camera move when they shouldn't; (3) the diagnostic poses need updating with better-calibrated poses and finger details.

The full report has been saved to **`project_info__9.md`** in the project root.

---

## Problem 1: Walking Mechanics — The AI Can't Figure Out How to Walk

**Root Cause: The system prompt tells the AI the wrong story.**

The K-GRF (Kinematic Ground Reaction Forces) explanation that correctly describes how walking works lives in `coordinator/src/payloadBuilder.ts` inside the `buildPerceptionSummary()` method. This method generates a **user-level text block** that gets appended to every inference cycle's user message.

But the **authoritative system prompt** (in both `geminiProvider.ts` and `openaiCompatProvider.ts`) contains:
- Detailed joint-axis maps
- Rotation instructions  
- A note that "your balance is artificially maintained by an invisible physics capsule"

The system prompt **never explains**:
- How the capsule actually moves
- That old abstract locomotion programs like "walkforward" have been removed
- That the ONLY way to move is to stroke feet backward against the ground

Meanwhile, in `HumanoidPhysicsBinder.ts`, the `executeProgramSequence()` method has this revealing comment:
```typescript
// All other magical locomotion commands (walkforward, strafe, etc) have been removed.
// The AI must now physically drive the capsule forward using ground reaction forces (K-GRF)
// by placing its feet on the floor and stroking backwards.
```

**The AI never reads code comments.** It follows its system prompt, which doesn't mention K-GRF at all. The correct explanation is in the user context message, which carries less weight than system instructions. The result: the AI keeps trying `program_sequence: ["walkforward"]`, which silently does nothing, because that program was gutted.

**Fix**: Move the K-GRF explanation from `buildPerceptionSummary()` into the system prompts in both provider files. Add explicit walking instructions: "You MUST stroke your feet backward against the ground. Abstract programs no longer work."

---

## Problem 2: Camera Movement Diagnosis

### AI Perception Camera — NOT broken (contrary to suspicion)

The AI perception camera (`aiPerceptionCamera`) is **correctly designed** to follow the head bone. The code in `CameraManager.ts` explicitly locks it:
```typescript
this.aiPerceptionCamera.quaternion.copy(headQuat);
```

When the AI sends `mixamorighead: 30` (30° pitch), the head bone rotates, `getHeadTransform()` picks up the new orientation, and the camera rotates with it. **This is intentional.** The comments in `CameraManager.ts` explain this clearly.

The user perceives the camera "moving when action is sent" — that IS the design working. The AI controls its view by rotating its head.

**Minor bug**: If `headMatrix` is null for even a single frame (possible during first frame after model load before build steps complete), the camera jumps to a fallback position. This could cause a one-frame flicker in `captureAIFrame()`.

### Chase Camera — ACTUALLY broken

The chase cam (`chaseCam`) has `chaseCamOrigin` set to an **absolute world position** `(0, 5, -6)`:

```typescript
this.chaseCam.position.copy(this.chaseCamOrigin);
```

This means: as the AI walks around the world, the chase camera **stays fixed at (0, 5, -6)** and just rotates to face the AI. The AI gets smaller in the frame as it walks away. The user expects the chase camera to follow the AI body at a constant relative offset (like a true chase cam).

**Fix**: Compute `chaseCamOrigin` from capsule position + fixed relative offset each frame:
```typescript
const chasePos = new THREE.Vector3().copy(capsulePos).add(RELATIVE_OFFSET);
this.chaseCam.position.copy(chasePos);
```

---

## Problem 3: Diagnostic Poses Assessment

The `diagnostic_poses.js` file is **already comprehensive** across 6 tiers:

| Tier | Content | Status |
|------|---------|--------|
| 0 | RESET | ✅ |
| 1 | Single-axis isolation | ✅ Basic |
| 2 | Finger & hand details (fist, point, peace, OK, thumbs up) | ✅ Good |
| 3 | Compound poses with fingers (arms-down, defensive guard, Galileo thinking) | ✅ Good |
| 4 | Complex full-body (superhero landing, sprint start, stumble, tree pose) | ✅ Good |
| 5 | Timed sequences (walk, run, run→jump, spin, squat→stand, side-steps, piano) | ✅ Excellent |
| 6 | Finger wiggle sequences (thumb→pinky flex) | ✅ Good |

### Issues Found in Diagnostic Poses

1. **Walk cycle is too shallow**: Only 4 phases with no toe-off phase. Real walking has 8 phases (heel strike, foot flat, mid-stance, heel-off, toe-off, early swing, mid-swing, late swing). Current angles produce a stiff shuffle.

2. **No weight transfer**: No lateral hip shift (spine roll or hip Z rotation) to transfer weight onto the stance leg. Without this, the walk looks robotic.

3. **Run cycle knees too shallow**: Running with `leftleg: -30°` during airborne phase doesn't produce enough knee tuck. Real running has 90-120° knee flexion during recovery.

4. **Missing toe involvement**: No `mixamorigrighttoebase` or `mixamoriglefttoebase` entries in walk/run cycles. The push-off phase requires toe extension.

5. **Finger poses respect tendon synergy**: Good — the constraint (terminal segments 2/3 require base segment 1 to be flexed) is enforced in both `rigConstraints.ts` and `validateAndApplyTimeline()`.

### Recommended Angle Corrections

- **Walk cycle**: Increase hip flexion to 40° for forward step. Add toe extension (-15° for toe-off). Add lateral spine tilt (5° roll toward stance leg). Add torso counter-rotation (spine Y yaw).
- **Run cycle**: Increase knee bend to -60° during drive phase. Add toe push-off (-20°).
- **Run→Jump**: Fully extend legs to 0° at jump apex. Add toe push-off (-30°).
- **Spin**: Add arm positioning (one tucked, one extended) for moment-of-inertia control.

---

## Recommended Todo List

- [ ] **Fix 1a**: Edit `coordinator/src/providers/geminiProvider.ts` — add K-GRF walking explanation to system prompt
- [ ] **Fix 1b**: Edit `coordinator/src/providers/openaiCompatProvider.ts` — add same K-GRF walking explanation
- [ ] **Fix 1c**: Remove obsolete locomotion programs ("walkforward", "strafe") from any prompt hints
- [ ] **Fix 2a**: Edit `src/world/engine/CameraManager.ts` — change `chaseCamOrigin` from world-fixed to AI-relative computation
- [ ] **Fix 2b**: Add null-guard for `headMatrix` in `update()` to prevent fallback flicker
- [ ] **Fix 3a**: Edit `diagnostic_poses.js` — expand walk cycle from 4 to 8 phases with toe-off and heel-strike
- [ ] **Fix 3b**: Add lateral weight shift and torso counter-rotation to walk cycle
- [ ] **Fix 3c**: Deepen run cycle knee bend angles
- [ ] **Fix 3d**: Add toe bone overrides to all gait sequences
- [ ] **Verify**: Test walk cycle produces visible forward capsule movement via K-GRF
- [ ] **Verify**: Chase camera follows AI body at constant relative offset
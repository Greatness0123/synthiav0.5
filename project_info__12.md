## Synthia — Codebase Diagnosis Complete

I've saved the full diagnosis to **`project_info__11.md`**. Here's a summary of the three problems:

---

### Problem 1: AI Doesn't Understand Sequential Foot Placement

**Root Cause**: The K-GRF (Kinematic Ground Reaction Forces) system requires the AI to physically stroke its foot bones backward against the ground to generate forward capsule momentum. The old "walkforward" / "strafe" magical commands have been removed (intentionally), but `executeProgramSequence()` silently ignores any unknown program name — so if the AI outputs `program_sequence: ["walkforward"]`, nothing happens and no warning is logged.

**Fix Needed**: The payload's locomotion instruction block needs a **concrete joint-angle example** showing how to stroke a foot backward. The silent `else` branch should at minimum log a warning.

---

### Problem 2: Chase Camera Appears to Move, AI Camera Has Drift

**Key Finding**: The **chase camera IS correctly fixed** — its position is always reset to `(0, 5, -6)` every frame. It only rotates to track the capsule. This rotation *looks* like movement but isn't.

**THE REAL BUG**: There are **two competing gaze pathways** that fight each other:
1. Head bone rotation via joint_overrides (correct — AI rotates `mixamorighead` and camera follows)
2. Gaze_target system (dispatched as `synthia:gaze` event) — adds an **independent offset** ON TOP of the head rotation

When the AI rotates its head AND sends a gaze_target, the offset nudges the camera away from the head bone by up to 0.15m. There's also a **clamp mismatch**: `CameraManager.ts` clamps to ±0.15 rad (8.5°), but `agentLoop.ts` clamps to ±0.44 rad (25°).

**Fix Options**:
- Option A (Simplest): Remove gaze_target entirely — AI controls view via head rotation
- Option B: Make gaze_target actually rotate the head bone
- Option C: Fix clamp constants to match (0.44 rad both sides)

---

### Problem 3: Diagnostic Poses Enhancement

**Current State**: The `diagnostic_poses.js` is already **90% complete** — 30+ static poses and 10 timed sequences across all 7 tiers, including finger details, compound poses, and chained motions.

**Main Gap**: The **walking cycle lacks foot/ankle overrides**. Without setting `mixamorigrightfoot` / `leftfoot`, the model's feet clip through the floor during swing phase. Need to add:
- Toe-off: `mixamorigrightfoot: [-15*DEG, 0, 0]`
- Swing clearance: `mixamorigrightfoot: [10*DEG, 0, 0]`

**Other missing poses**: Free-fall, climbing a step, reaching & grasping, kicking, tippy-toes, sneezing, boxing punch.

**Cadence Issue**: Walk cycle is 800ms/stride (jogging pace) — should be 1000-1200ms for a real walk.
# PHASE 2 — Three.js World + Physics + Skeleton

## Overview
Phase 2 implements the core simulation engine using Three.js for rendering and Rapier for physics. It introduces a detailed humanoid skeleton, PD controllers for joint stability, a balance monitor, and an audio engine for interactive objects like the piano.

## WorldEngine API
The `WorldEngine` manages the Three.js scene, renderer, and animation loop.
- `start()`: Begins the animation loop.
- `stop()`: Stops the loop and cleans up resources.
- `getScene()`, `getCamera()`, `getRenderer()`: Access to internal Three.js objects.

## PhysicsEngine API
The `PhysicsEngine` wraps Rapier to provide physics simulation.
- `init()`: Asynchronously loads Rapier WASM.
- `step()`: Advances the simulation.
- `setGravity(y)`: Updates world gravity.
- `drainEvents(onContact)`: Processes contact events.

## RagdollBuilder Format
The `RagdollBuilder` creates physical bodies from `BodyTypeConfig`.
- Joints are rendered as white spheres (0.03m).
- Bones are rendered as capsules (0.015m for spine/limbs, 0.005m for extremities).

## Motor Program JSON Schema
```json
{
  "id": "string",
  "bodyType": "string",
  "tier": "primitive | learned",
  "description": "string",
  "totalDurationMs": number,
  "phases": [
    {
      "phaseIndex": number,
      "label": "string",
      "startMs": number,
      "endMs": number,
      "jointTargets": { "jointName": { "x": number, "y": number, "z": number } },
      "breakSignal": { "condition": "string", "timeoutMs": number }
    }
  ]
}
```

## BreakSignal Reference
- `foot_contact`: Returns true if any foot joint is in contact with the ground.
- `com_stable`: Returns true if CoM velocity < 0.05 m/s.
- `joint_reached:[name]`: Returns true if joint is within 0.05 rad of target.

## How to add a new Body Type
1. Define the joint hierarchy in `src/constants/bodyTypes.ts`.
2. Add the body type ID to the `BodyType` type in `src/types/world.ts`.
3. Rebuild the ragdoll using `RagdollBuilder`.

## How to add a new Object Preset
1. Add a new entry to `OBJECT_PRESETS` in `src/constants/objectPresets.ts`.
2. Update `ObjectManager.ts` if a custom spawning logic is required.

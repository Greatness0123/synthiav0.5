# SYNTHIA Bug Fixes & Integration Log

This file documents the fixes applied to the frontend and coordinator to ensure successful end-to-end integration.

## Frontend Fixes
- Added `ExportFormat` to `src/types/export.ts` to fix missing export in `ExportModal.tsx`.
- Changed `Tone.MediaStreamDestination` to `any` in `AudioEngine.ts` due to missing export in Tone.js types.
- Fixed `PhysicsEngine.ts` to use `drainContactForceEvents` instead of `drainContactEvents` (Rapier type mismatch).
- Removed unused imports and variables in `BalanceMonitor.ts`, `BreakSignalEvaluator.ts`, `MotorProgramExecutor.ts`, and `ObjectManager.ts`.
- Installed missing devDependencies (`vite`, etc.) and ran `npm install`.

## Coordinator Fixes
- Removed `.js` extensions from imports in `src/*.ts` to fix `MODULE_NOT_FOUND` errors when running with `ts-node`.
- Fixed `EADDRINUSE` by ensuring port 3001 is clear before starting.

## Integration Fixes
- Fixed React StrictMode double-initialization bug in `useWorld.ts` by adding an `isMounted` flag and proper cleanup.
- Fixed Rapier WASM double-initialization error by making `RAPIER.init()` a static singleton call in `PhysicsEngine.ts`.
- Improved `WorldEngine.ts` animation loop to handle delta time and prevent physics crashes if the loop is called before full initialization.

## Needs User Input

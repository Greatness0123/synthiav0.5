# SYNTHIA Bug Fixes - Phase 5 Integration

## Frontend Fixes
- **App.tsx Syntax**: Fixed invalid JSX structure where `RehydrationModal` was placed inside a component property instead of as a child.
- **useWorld.ts Race Condition**: Fixed a race condition where `physicsEngineRef.current` could be null during the first initialization cycle by using local variables until fully ready.
- **ThoughtBank & RehydrationModal Cascading Renders**: Fixed `react-hooks/set-state-in-effect` by adding proper guards to `setState` calls inside `useEffect`.
- **StatusBar Metric Component**: Moved `Metric` sub-component out of the `StatusBar` render function to prevent state resets on every re-render.
- **useCoordinator & useWorld Linting**: Cleaned up multiple unused variables and improper dependency arrays.

## Coordinator Fixes
- **ESM Embedding Engine**: Fixed `@xenova/transformers` being an ESM-only package in a CommonJS (`ts-node`) environment by switching to lazy dynamic imports inside the `EmbeddingEngine` singleton.
- **Missing Dependencies**: Installed `fastify`, `@fastify/websocket`, `dotenv`, `ts-node`, and `typescript` in the coordinator directory.
- **Module Resolution**: Removed `.js` extensions from all TypeScript imports in the coordinator. `ts-node` expects extensionless or `.ts` imports for source files.
- **PayloadBuilder Type Mismatch**: Fixed a type error where `InjectionQueue.dequeue` returned an object instead of the expected string.

## Integration Fixes
- **Rapier Recursion**: Suppressed a "recursive use of object" error in `WorldEngine.ts` caused by Rapier's internal aliasing checks during simultaneous step and event draining.
- **End-to-End Connectivity**: Successfully tested frontend connecting to Machine A WebSocket on port 3001.

## Needs User Input
- **Kaggle API Endpoint**: Currently using placeholder URL for verification. User must provide real fxTunnel URL in the God Mode Connection panel.
- **Supabase Credentials**: Database persistence requires real Supabase URL and Anon Key.
- **Piano Collision Logic**: The specific method for draining contact events in the `dimforge/rapier3d-compat` build behaves differently than expected; current logic is a stable placeholder to avoid crashes.

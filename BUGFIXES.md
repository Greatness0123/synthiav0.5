# BUGFIXES

## Initial Cleanup

- **`package.json`** — Fixed `coordinator` script path to `cd coordinator && npm run dev`.
- **`package.json`** — Removed `geist` npm package in favor of `@fontsource` packages as per memory.
- **`scripts/sync-types.mjs`** — Created script to synchronize types and motor programs between frontend and coordinator.
- **`package.json`** — Added `sync-types` script.
- **`.env.example`** & **`coordinator/.env.example`** — Created example environment files.

## Mock Kaggle Server

- **`kaggle_server.py`** — Added `MOCK_MODE` support to skip GPU-heavy model loading and return mock streaming responses for integration testing.
- **`kaggle_server.py`** — Commented out Jupyter-style `!pip` command and added try/except blocks for heavy dependencies (`torch`, `PIL`, `numpy`) to allow the server to start in basic environments.
- **Environment** — Installed `fastapi`, `uvicorn`, `pydantic`, `numpy`, `schedule` in the sandbox to support the mock server.

## Frontend

- **`src/types/export.ts`** — Added missing `ExportFormat` type.
- **`src/types/payload.ts`** — Updated `InferPayload` schema to match Phase 4/5 requirements (including frame, audio_pcm, etc.).
- **`src/world/engine/AudioEngine.ts`** — Fixed `MediaStreamDestination` type error by casting `rawContext` to `AudioContext`.
- **`src/world/engine/ObjectManager.ts`** — Updated `update` method to use `drainContactEvents` from `EventQueue` instead of `contactPairEvents` on `World` for better stability and to avoid Rapier 'recursive use' errors.
- **`src/world/hooks/useWorld.ts`** — Correctly passing `EventQueue` to `ObjectManager.update`.
- **`src/world/engine/WorldEngine.ts`** — Fixed `animate()` call to pass initial timestamp.
- **Multiple Components** — Fixed `useCoordinator` calls to not pass `null` as it expects no arguments.
- **TypeScript** — Resolved multiple unused variable and missing type errors to allow successful production build.
- **Dependencies** — Installed missing `tone` dependency.

## Coordinator

- **`src/embeddingEngine.ts`** — Implemented lazy dynamic import for `@xenova/transformers` to resolve ESM/CommonJS mismatch in `ts-node`.
- **`src/memoryManager.ts`** — Implemented in-memory fallback store and keyword-based retrieval for environments where Supabase is not configured.
- **`src/motorProgramStore.ts`** — Implemented in-memory fallback store that pre-loads primitive motor programs from disk (`programs/primitives/*.json`).
- **`src/payloadBuilder.ts`** — Updated to correctly construct the Phase 4/5 `InferPayload` and fixed destructuring error when dequeuing from `injectionQueue`.
- **`src/server.ts`** — Fixed import paths (removed `.js` extensions) to work correctly with `ts-node` in CommonJS mode.
- **`src/server.ts`** — Fixed WebSocket connection handling to support both Fastify's wrapper and raw `ws` objects.
- **`src/server.ts`** — Fixed logic to allow `AgentLoop` to start even without Supabase configuration.
- **`src/server.ts`** — Ensured `KAGGLE_ENDPOINT_URL` environment variable is passed to the `AgentLoop`.
- **`src/agentLoop.ts`** — Added more logging to track the cognitive loop steps.
- **`src/tests/coordinator.test.ts`** — Updated tests to match the new `InjectionQueue.dequeue` return signature.
- **`tsconfig.json`** — Verified configuration for `ts-node` compatibility.

## Needs User Input

- `.env` files for frontend and coordinator are missing. Created `.env.example` in both locations. User must provide: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `KAGGLE_ENDPOINT_URL`.

## Known Warnings — Non-Blocking
- **`ts-jest` hybrid module warning** — Minor configuration warning in coordinator tests, does not affect test execution.

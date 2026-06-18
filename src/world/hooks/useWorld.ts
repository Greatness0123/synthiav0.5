/**
 * React hook to initialize and manage the World Engine.
 */

import { useEffect, useRef, useState } from "react";
import { WorldEngine } from "../engine/WorldEngine";
import { PhysicsEngine } from "../engine/PhysicsEngine";
import { AudioEngine } from "../engine/AudioEngine";
import { ObjectManager } from "../engine/ObjectManager";
import { RagdollBuilder } from "../engine/RagdollBuilder";
import { HumanoidPhysicsBinder } from "../engine/HumanoidPhysicsBinder";
import { BODY_TYPE_CONFIGS } from "../../constants/bodyTypes";
import { useWorldStore } from "../../store/worldStore";
import { useAgentStore } from "../../store/agentStore";
import { useConnectionStore } from "../../store/connectionStore";
import { synthiaToast } from "../../components/ui/Toast";
import { debouncedToast } from "../../utils/toastUtils";
import { STRINGS } from "../../constants/strings";
import { logger as Logger } from "../../utils/logger";
import * as THREE from "three";

export const useWorld = (containerRef: React.RefObject<HTMLDivElement>) => {
  const [isReady, setIsReady] = useState(false);
  const worldEngineRef = useRef<WorldEngine | null>(null);
  const physicsEngineRef = useRef<PhysicsEngine | null>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const objectManagerRef = useRef<ObjectManager | null>(null);
  const ragdollBuilderRef = useRef<RagdollBuilder | null>(null);
  const humanoidPhysicsBinderRef = useRef<HumanoidPhysicsBinder | null>(null);

  const worldStore = useWorldStore();
  const agentStore = useAgentStore();
  const pendingOutcomesRef = useRef<any[]>([]);
  const lastJointStateRef = useRef<Record<string, any>>({});

  useEffect(() => {
    if (!containerRef.current) return;

    let cancelled = false;

    const init = async () => {
      try {
        Logger.info("useWorld: Initializing physics...");
        const physicsEngine = new PhysicsEngine();
        physicsEngineRef.current = physicsEngine;
        await physicsEngine.init();
        if (cancelled) {
          physicsEngine.cleanup();
          return;
        }

        Logger.info("useWorld: Initializing audio...");
        const audioEngine = new AudioEngine();
        audioEngineRef.current = audioEngine;
        audioEngine
          .init()
          .catch((err) => Logger.error("Audio init failed", err));

        (window as any)._synthia_audio_engine = audioEngine;
        (window as any)._synthia_connection_store_metrics =
          useConnectionStore.getState().setMetrics;

        Logger.info("useWorld: Initializing world engine...");
        const worldEngine = new WorldEngine(
          containerRef.current!,
          physicsEngine,
        );
        worldEngineRef.current = worldEngine;

        const objectManager = new ObjectManager(
          physicsEngine.getWorld(),
          worldEngine.getScene(),
          audioEngine,
        );
        objectManagerRef.current = objectManager;
        if (cancelled) {
          physicsEngine.cleanup();
          return;
        }

        objectManager.setEventCallback((type, data) => {
          if (type === "piano_note") {
            pendingOutcomesRef.current.push({
              type: "outcome",
              data: {
                success: true,
                reward: 1.0,
                description: `Played piano note: ${data.note}`,
              },
            });
          } else if (type === "button_press") {
            pendingOutcomesRef.current.push({
              type: "outcome",
              data: {
                success: true,
                reward: 0.5,
                description: `Pressed button: ${data.id}`,
              },
            });
          }
        });

        const ragdollBuilder = new RagdollBuilder(
          physicsEngine,
          worldEngine.getScene(),
        );
        ragdollBuilderRef.current = ragdollBuilder;

        const humanoidPhysicsBinder = new HumanoidPhysicsBinder(
          physicsEngine,
          worldEngine.getScene()
        );
        humanoidPhysicsBinderRef.current = humanoidPhysicsBinder;

        // Expose humanoid binder to window for step-by-step testing
        (window as any).__SYNTHIA_HUMANOID_BINDER__ = humanoidPhysicsBinder;
        (window as any).__SYNTHIA_PHYSICS_ENGINE__ = physicsEngine;

        // Print step progression guide to console
        console.log(`
╔════════════════════════════════════════════════════════════════════════════╗
║  HUMANOID PHYSICS BINDER - STEP-BY-STEP DEBUG INTERFACE                   ║
╠════════════════════════════════════════════════════════════════════════════╣
║                                                                            ║
║  STEP A (Current): Bones loaded with debug spheres - NO PHYSICS YET      ║
║                                                                            ║
║  To progress through steps, use console:                                  ║
║                                                                            ║
║    await __SYNTHIA_HUMANOID_BINDER__.nextStep()                           ║
║      → A→B: Creates rigid bodies + colliders (no joints)                  ║
║      → B→C: Adds spherical joints with ZERO motors (floppy ragdoll)       ║
║      → C→D: Activates motors with LOW stiffness (20/5)                    ║
║                                                                            ║
║  Once in STEP D, tune stiffness/damping incrementally:                    ║
║                                                                            ║
║    await __SYNTHIA_HUMANOID_BINDER__.adjustMotors(stiffness, damping)     ║
║      Try: 20/5 → 50/8 → 100/10 → 150/12                                   ║
║                                                                            ║
║  View diagnostics:                                                         ║
║                                                                            ║
║    __SYNTHIA_HUMANOID_BINDER__.getDiagnostics()                           ║
║                                                                            ║
║  Get motor settings:                                                       ║
║                                                                            ║
║    __SYNTHIA_HUMANOID_BINDER__.getMotorSettings()                         ║
║                                                                            ║
╚════════════════════════════════════════════════════════════════════════════╝
        `);

        Logger.info("useWorld: Starting animation loop...");
        worldEngineRef.current.start(() => {
          const physics = physicsEngineRef.current;
          const ragdoll = ragdollBuilderRef.current;
          const humanoidBinder = humanoidPhysicsBinderRef.current;

          // ABORT IMMEDIATELY IF RAGDOLL IS BUILDING/REBUILDING
          if (!physics || physics.isStepping || physics.isMutating) {
            return;
          }

          const eq = physics.getEventQueue();
          if (eq) {
            try {
              objectManagerRef.current?.update(eq);
              objectManagerRef.current?.syncVisuals();
            } catch (error) {
              console.warn("ObjectManager update error caught safely", error);
            }
          }

          if (worldStore.bodyType === 'humanoid' && humanoidBinder) {
            try {
              humanoidBinder.syncVisuals();
              const state = humanoidBinder.getJointState();
              lastJointStateRef.current = state;

              const headTransform = humanoidBinder.getHeadTransform();
              if (headTransform) {
                const headMatrix = new THREE.Matrix4().compose(
                  headTransform.position,
                  headTransform.quaternion,
                  new THREE.Vector3(1, 1, 1)
                );
                // Forward is +Z in Mixamo head convention
                worldEngineRef.current?.getCameraManager().update(headMatrix, headTransform.position);
              }
            } catch (error) {
              console.warn('HumanoidPhysicsBinder sync failed:', error);
            }
          } else if (ragdoll) {
            try {
              ragdoll.syncVisuals();
              const state = ragdoll.getJointState();
              lastJointStateRef.current = state;

              const pelvis = state.pelvis;
              if (pelvis) {
                const pos = new THREE.Vector3(pelvis.position[0], pelvis.position[1], pelvis.position[2]);
                worldEngineRef.current?.getCameraManager().update(undefined, pos);
              }
            } catch (error) {
              console.warn('Ragdoll state pipeline execution deferred safely:', error);
            }
          }
        });

        setIsReady(true);
        // Mark rehydration/loading as complete so the startup modal will close.
        agentStore.setHasRehydrated(true);
        Logger.info('useWorld: Initialization complete.');
      } catch (error) {
        Logger.error("useWorld: Initialization failed", error);
        debouncedToast("physics-init-fail", () => {
          synthiaToast.error(STRINGS.TOASTS.RAPIER_LOAD_FAIL);
        });
      }
    };

    init();

    return () => {
      cancelled = true;
      worldEngineRef.current?.stop();
      physicsEngineRef.current?.cleanup();
    };
  }, [containerRef]);

  useEffect(() => {
    if (physicsEngineRef.current) {
      physicsEngineRef.current.setGravity(worldStore.gravity);
    }
  }, [worldStore.gravity]);

  useEffect(() => {
    if (humanoidPhysicsBinderRef.current) {
      // @ts-ignore - reaching into private for sync
      humanoidPhysicsBinderRef.current.friction = worldStore.globalFriction;
    }
  }, [worldStore.globalFriction]);

  useEffect(() => {
    if (humanoidPhysicsBinderRef.current) {
      humanoidPhysicsBinderRef.current.renderDebugSpheres(worldStore.showDebugJoints);
    }
  }, [worldStore.showDebugJoints]);

  useEffect(() => {
    if (worldStore.bodyType === 'humanoid' && humanoidPhysicsBinderRef.current) {
      humanoidPhysicsBinderRef.current.setMode(worldStore.bodyMode);
    } else if (ragdollBuilderRef.current) {
      ragdollBuilderRef.current.setMode(worldStore.bodyMode);
    }
  }, [worldStore.bodyMode, worldStore.bodyType]);

  useEffect(() => {
    const handlePush = (e: any) => {
      const { partName, impulse } = e.detail;
      if (worldStore.bodyType === 'humanoid' && humanoidPhysicsBinderRef.current) {
        humanoidPhysicsBinderRef.current.push(partName, new THREE.Vector3(impulse.x, impulse.y, impulse.z));
      } else if (ragdollBuilderRef.current) {
        ragdollBuilderRef.current.push(partName, new THREE.Vector3(impulse.x, impulse.y, impulse.z));
      }
    };

    window.addEventListener('synthia:push', handlePush);
    return () => window.removeEventListener('synthia:push', handlePush);
  }, [worldStore.bodyType]);

  useEffect(() => {
    const handleAction = (e: any) => {
      const { jointOverrides } = e.detail;
      if (worldStore.bodyType === 'humanoid' && humanoidPhysicsBinderRef.current) {
        humanoidPhysicsBinderRef.current.applyJointTargets(jointOverrides);
      }
    };

    window.addEventListener('synthia:action', handleAction);
    return () => window.removeEventListener('synthia:action', handleAction);
  }, [worldStore.bodyType]);

  useEffect(() => {
    if (!isReady) return;

    const build = async () => {
      const spawnPoint = new THREE.Vector3(
        worldStore.spawnPoint.x,
        worldStore.spawnPoint.y,
        worldStore.spawnPoint.z
      );

      if (worldStore.bodyType === 'humanoid' && humanoidPhysicsBinderRef.current) {
        ragdollBuilderRef.current?.cleanup();
        // For now, only load and visualize bind pose (STEP A)
        // TODO: Migrate through STEP B, C, D once Step A is verified stable
        await humanoidPhysicsBinderRef.current.loadAndVisualizeBindPose(spawnPoint);
        humanoidPhysicsBinderRef.current.renderDebugSpheres(worldStore.showDebugJoints);
      } else if (ragdollBuilderRef.current) {
        humanoidPhysicsBinderRef.current?.cleanup();
        const config = BODY_TYPE_CONFIGS[worldStore.bodyType];
        if (config) {
          await ragdollBuilderRef.current.build(
            config,
            spawnPoint,
            worldStore.simplifiedSkeleton,
          );
        }
      }
    };

    build();
  }, [
    isReady,
    worldStore.bodyType,
    worldStore.simplifiedSkeleton,
    worldStore.spawnPoint,
  ]);

  useEffect(() => {
    if (!isReady || !worldEngineRef.current) return;

    const interval = setInterval(() => {
      const nextState = worldStore.lightState === "day" ? "night" : "day";
      worldStore.setLightState(nextState);
    }, worldStore.dayNightCycleMs);

    return () => clearInterval(interval);
  }, [isReady, worldStore.dayNightCycleMs, worldStore.lightState, worldStore]);

  useEffect(() => {
    if (!worldEngineRef.current) return;

    const startTime = Date.now();
    const duration = 30000;

    const update = () => {
      const elapsed = Date.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      worldEngineRef.current?.updateLighting(worldStore.lightState, progress);

      if (progress < 1) {
        requestAnimationFrame(update);
      }
    };

    update();
  }, [worldStore.lightState]);

  return {
    isReady,
    getRagdoll: () => ragdollBuilderRef.current,
    spawnObject: (presetId: string, pos: THREE.Vector3) =>
      objectManagerRef.current?.spawnObject(presetId, pos),
    deleteObject: (id: string) => objectManagerRef.current?.deleteObject(id),
    push: (partName: string, impulse: THREE.Vector3) => {
      if (worldStore.bodyType === 'humanoid' && modelRigBinderRef.current) {
        modelRigBinderRef.current.push(partName, impulse);
      } else if (ragdollBuilderRef.current) {
        ragdollBuilderRef.current.push(partName, impulse);
      }
    },
    captureWorldState: async () => {
      if (
        !worldEngineRef.current ||
        (!ragdollBuilderRef.current && !modelRigBinderRef.current) ||
        !audioEngineRef.current
      )
        return null;

      const renderer = worldEngineRef.current.getRenderer();
      const scene = worldEngineRef.current.getScene();
      const camera = worldEngineRef.current.getCamera();

      renderer.render(scene, camera);
      const frame = renderer.domElement.toDataURL("image/jpeg", 0.7);

      const base64Length = frame.length - (frame.indexOf(",") + 1);
      const padding =
        frame.charAt(frame.length - 2) === "="
          ? 2
          : frame.charAt(frame.length - 1) === "="
            ? 1
            : 0;
      const fileSize = base64Length * 0.75 - padding;
      
      (window as any)._synthia_connection_store_metrics?.({
        frameSize: fileSize,
      });

      const joints = lastJointStateRef.current;
      const audioBuffer = await audioEngineRef.current.getBuffer();
      const audioPcm = audioBuffer ? btoa(String.fromCharCode(...new Uint8Array(audioBuffer.buffer))) : "";

      return {
        frame,
        joints,
        audio_pcm: audioPcm,
        lightState: worldStore.lightState,
        timestamp: Date.now(),
      };
    },
    detectOutcomes: () => {
      const outcomes = [...pendingOutcomesRef.current];
      pendingOutcomesRef.current = [];

      if (agentStore.status === "falling") {
        outcomes.push({
          type: "outcome",
          data: { success: false, reward: -1.0, description: "Agent fell" },
        });
      }

      return outcomes;
    },
  };
};

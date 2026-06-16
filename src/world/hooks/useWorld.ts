/**
 * React hook to initialize and manage the World Engine.
 */

import { useEffect, useRef, useState } from "react";
import { WorldEngine } from "../engine/WorldEngine";
import { PhysicsEngine } from "../engine/PhysicsEngine";
import { AudioEngine } from "../engine/AudioEngine";
import { ObjectManager } from "../engine/ObjectManager";
import { RagdollBuilder } from "../engine/RagdollBuilder";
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

  const worldStore = useWorldStore();
  const agentStore = useAgentStore();
  const pendingOutcomesRef = useRef<any[]>([]);
  const lastJointStateRef = useRef<Record<string, any>>({});

  useEffect(() => {
    if (!containerRef.current) return;

    const init = async () => {
      try {
        Logger.info("useWorld: Initializing physics...");
        physicsEngineRef.current = new PhysicsEngine();
        await physicsEngineRef.current.init();

        Logger.info("useWorld: Initializing audio...");
        audioEngineRef.current = new AudioEngine();
        // Don't await audio if it's blocking simulation init in some environments
        audioEngineRef.current
          .init()
          .catch((err) => Logger.error("Audio init failed", err));

        // Global access for interaction-based initialization
        (window as any)._synthia_audio_engine = audioEngineRef.current;
        (window as any)._synthia_connection_store_metrics =
          useConnectionStore.getState().setMetrics;

        Logger.info("useWorld: Initializing world engine...");
        worldEngineRef.current = new WorldEngine(
          containerRef.current!,
          physicsEngineRef.current,
        );

        objectManagerRef.current = new ObjectManager(
          physicsEngineRef.current.getWorld(),
          worldEngineRef.current.getScene(),
          audioEngineRef.current,
        );

        objectManagerRef.current.setEventCallback((type, data) => {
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

        ragdollBuilderRef.current = new RagdollBuilder(
          physicsEngineRef.current,
          worldEngineRef.current.getScene(),
        );

        Logger.info("useWorld: Starting animation loop...");
        worldEngineRef.current.start(() => {
          if (physicsEngineRef.current?.isStepping) {
            return; // Defer extraction to the next frame tick to avoid memory collisions
          }

          const eq = physicsEngineRef.current?.getEventQueue();
          if (eq) {
            // Drain events safely
            try {
              objectManagerRef.current?.update(eq);
            } catch (error) {
              
              console.warn("ObjectManager update error", error);
            }
          }
          if (ragdollBuilderRef.current) {
              try {
                ragdollBuilderRef.current.syncVisuals();
                lastJointStateRef.current = ragdollBuilderRef.current.getJointState();

                // Update camera to follow pelvis
                const pelvis = lastJointStateRef.current.pelvis;
                if (pelvis) {
                  const pos = new THREE.Vector3(pelvis.position[0], pelvis.position[1], pelvis.position[2]);
                  worldEngineRef.current?.getCameraManager().update(undefined, pos);
                }
              } catch (error) {
                // FIX 2: Changed from Logger.debug to console.warn or Logger.info
                console.warn('Ragdoll joint state capture error', error);
              }
            }
          });
          setIsReady(true);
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
      worldEngineRef.current?.stop();
      physicsEngineRef.current?.cleanup();
    };
  }, [containerRef]);

  // Sync worldStore gravity and friction
  useEffect(() => {
    if (physicsEngineRef.current) {
      physicsEngineRef.current.setGravity(worldStore.gravity);
    }
  }, [worldStore.gravity]);

  // Handle Ragdoll Building/Rebuilding
  useEffect(() => {
    if (!isReady || !ragdollBuilderRef.current) return;

    const build = async () => {
      const config = BODY_TYPE_CONFIGS[worldStore.bodyType];
      if (config) {
        await ragdollBuilderRef.current?.build(
          config,
          new THREE.Vector3(
            worldStore.spawnPoint.x,
            worldStore.spawnPoint.y,
            worldStore.spawnPoint.z,
          ),
          worldStore.simplifiedSkeleton,
        );
      }
    };

    build();
  }, [
    isReady,
    worldStore.bodyType,
    worldStore.simplifiedSkeleton,
    worldStore.spawnPoint,
  ]);

  // Day/Night Cycle
  useEffect(() => {
    if (!isReady || !worldEngineRef.current) return;

    const interval = setInterval(() => {
      const nextState = worldStore.lightState === "day" ? "night" : "day";
      worldStore.setLightState(nextState);
    }, worldStore.dayNightCycleMs);

    return () => clearInterval(interval);
  }, [isReady, worldStore.dayNightCycleMs, worldStore.lightState, worldStore]);

  // Lighting Transition
  useEffect(() => {
    if (!worldEngineRef.current) return;

    const startTime = Date.now();
    const duration = 30000; // 30s transition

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
    captureWorldState: async () => {
      if (
        !worldEngineRef.current ||
        !ragdollBuilderRef.current ||
        !audioEngineRef.current
      )
        return null;

      const renderer = worldEngineRef.current.getRenderer();
      const scene = worldEngineRef.current.getScene();
      const camera = worldEngineRef.current.getCamera();

      // Capture frame as JPEG
      renderer.render(scene, camera);
      const frame = renderer.domElement.toDataURL("image/jpeg", 0.7);

      // Store frame size in store
      const base64Length = frame.length - (frame.indexOf(",") + 1);
      const padding =
        frame.charAt(frame.length - 2) === "="
          ? 2
          : frame.charAt(frame.length - 1) === "="
            ? 1
            : 0;
      const fileSize = base64Length * 0.75 - padding;
      // Using global access for store since it's used in a callback that might have stale closure
      (window as any)._synthia_connection_store_metrics?.({
        frameSize: fileSize,
      });

      // Get joints safely from the last state captured in the animation loop
      const joints = lastJointStateRef.current;

      // Get audio buffer
      const audioBuffer = await audioEngineRef.current.getBuffer();

      return {
        frame,
        joints,
        audioBuffer,
        lightState: worldStore.lightState,
        timestamp: Date.now(),
      };
    },
    detectOutcomes: () => {
      const outcomes = [...pendingOutcomesRef.current];
      pendingOutcomesRef.current = [];

      // Example fall detection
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

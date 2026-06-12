/**
 * React hook to initialize and manage the World Engine.
 */

import { useEffect, useRef, useState } from 'react';
import { WorldEngine } from '../engine/WorldEngine';
import { PhysicsEngine } from '../engine/PhysicsEngine';
import { AudioEngine } from '../engine/AudioEngine';
import { ObjectManager } from '../engine/ObjectManager';
import { RagdollBuilder } from '../engine/RagdollBuilder';
import { useWorldStore } from '../../store/worldStore';
import { synthiaToast } from '../../components/ui/Toast';
import { STRINGS } from '../../constants/strings';
import { logger as Logger } from '../../utils/logger';
import * as THREE from 'three';

export const useWorld = (containerRef: React.RefObject<HTMLDivElement>) => {
  const [isReady, setIsReady] = useState(false);
  const worldEngineRef = useRef<WorldEngine | null>(null);
  const physicsEngineRef = useRef<PhysicsEngine | null>(null);
  const audioEngineRef = useRef<AudioEngine | null>(null);
  const objectManagerRef = useRef<ObjectManager | null>(null);
  const ragdollBuilderRef = useRef<RagdollBuilder | null>(null);

  const worldStore = useWorldStore();

  useEffect(() => {
    if (!containerRef.current) return;
    let isMounted = true;

    const init = async () => {
      try {
        Logger.info('useWorld: Initializing physics...');
        const physics = new PhysicsEngine();
        await physics.init();
        physicsEngineRef.current = physics;

        Logger.info('useWorld: Initializing audio...');
        const audio = new AudioEngine();
        audioEngineRef.current = audio;
        // Don't await audio if it's blocking simulation init in some environments
        audio.init().catch(err => Logger.error('Audio init failed', err));

        Logger.info('useWorld: Initializing world engine...');
        const world = new WorldEngine(containerRef.current!, physics);
        worldEngineRef.current = world;

        const world = physicsEngineRef.current.getWorld();
        objectManagerRef.current = new ObjectManager(
          world,
          worldEngineRef.current.getScene(),
          audioEngineRef.current
        );
        objectManagerRef.current = objects;

        const ragdoll = new RagdollBuilder(
          physics.getWorld(),
          world.getScene()
        );
        ragdollBuilderRef.current = ragdoll;

        Logger.info('useWorld: Starting animation loop...');
        world.start();

        if (isMounted) {
          setIsReady(true);
          Logger.info('useWorld: Initialization complete.');
        }
      } catch (error) {
        if (isMounted) {
          Logger.error('useWorld: Initialization failed', error);
          synthiaToast.error(STRINGS.TOASTS.RAPIER_LOAD_FAIL);
        }
      }
    };

    init();

    return () => {
      isMounted = false;
      worldEngineRef.current?.stop();
      physicsEngineRef.current?.cleanup();
      worldEngineRef.current = null;
      physicsEngineRef.current = null;
    };
  }, [containerRef]);

  // Sync worldStore gravity and friction
  useEffect(() => {
    if (physicsEngineRef.current) {
      physicsEngineRef.current.setGravity(worldStore.gravity);
    }
  }, [worldStore.gravity]);

  return {
    isReady,
    spawnObject: (presetId: string, pos: THREE.Vector3) => objectManagerRef.current?.spawnObject(presetId, pos),
    deleteObject: (id: string) => objectManagerRef.current?.deleteObject(id),
  };
};

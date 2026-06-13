/**
 * Calculates Centre of Mass (CoM), support polygon, and detects falls.
 */

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RagdollJoint } from './RagdollBuilder';

export interface BalanceState {
  isFalling: boolean;
  isGrounded: boolean;
  comPosition: THREE.Vector3;
  comVelocity: THREE.Vector3;
}

export class BalanceMonitor {
  private lastComPosition: THREE.Vector3 = new THREE.Vector3();
  private stableTimer: number = 0;

  public update(joints: Map<string, RagdollJoint>): BalanceState {
    const comPosition = new THREE.Vector3();
    let totalMass = 0;

    joints.forEach(joint => {
      const mass = joint.rigidBody.mass();
      const pos = joint.rigidBody.translation();
      comPosition.add(new THREE.Vector3(pos.x, pos.y, pos.z).multiplyScalar(mass));
      totalMass += mass;
    });

    if (totalMass > 0) {
      comPosition.divideScalar(totalMass);
    }

    const comVelocity = comPosition.clone().sub(this.lastComPosition).multiplyScalar(60); // Assuming 60fps
    this.lastComPosition.copy(comPosition);

    // Support Polygon (Simplified: Convex hull of foot contact points)
    // For now, check if CoM XZ is within a threshold of the root/pelvis
    const pelvis = joints.get('pelvis');
    const isFalling = pelvis ? Math.abs(comPosition.x - pelvis.rigidBody.translation().x) > 0.5 : false;
    const isGrounded = pelvis ? pelvis.rigidBody.translation().y < 0.5 : true;

    return {
      isFalling,
      isGrounded,
      comPosition,
      comVelocity
    };
  }

  // Gift-wrapping algorithm for convex hull
  public static getConvexHull(points: THREE.Vector2[]): THREE.Vector2[] {
    if (points.length <= 3) return points;

    const hull: THREE.Vector2[] = [];
    let l = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].x < points[l].x) l = i;
    }

    let p = l, q;
    do {
      hull.push(points[p]);
      q = (p + 1) % points.length;
      for (let i = 0; i < points.length; i++) {
        if (this.orientation(points[p], points[i], points[q]) === 2) q = i;
      }
      p = q;
    } while (p !== l);

    return hull;
  }

  private static orientation(p: THREE.Vector2, q: THREE.Vector2, r: THREE.Vector2): number {
    const val = (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
    if (val === 0) return 0;
    return (val > 0) ? 1 : 2;
  }
}

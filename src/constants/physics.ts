/**
 * Physics-related constants for the simulation.
 */

export const RAGDOLL_GROUP = 0x0001;
export const ENVIRONMENT_GROUP = 0x0002;

/**
 * Rapier collision groups use a 32-bit mask:
 * - High 16 bits: membership (what group this collider belongs to)
 * - Low 16 bits: filter (what groups it collides with)
 */
export const getCollisionMask = (membership: number, filter: number): number => {
  return (membership << 16) | filter;
};

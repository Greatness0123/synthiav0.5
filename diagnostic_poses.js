/**
 * Synthia Diagnostic Poses — Precision Rewrite V4
 *
 * COMPLETE POSE CATALOG with finger bones, timed chained motion sequences,
 * foot/ankle overrides, and fully detailed poses at every joint level.
 *
 * Mixamo Local-Space Axis Reference (Verified):
 * ─────────────────────────────────────────────────────────────
 *  HEAD / SPINE:
 *    X = Pitch  → positive = bend forward (chin to chest / bow)
 *    Y = Yaw    → positive = turn left
 *    Z = Roll   → positive = tilt right (right ear to right shoulder)
 *
 *  ARMS (from T-Pose):
 *    Right Arm:  X>0 lowers to hip, X<0 raises, Z<0 swings forward, Z>0 swings backward
 *    Left Arm:   X>0 lowers to hip, X<0 raises, Z>0 swings forward, Z<0 swings backward
 *
 *  ELBOWS (Forearms): X<0 bends inward (natural), X>0 breaks backward (clamped to 0)
 *  HIPS  (UpLegs):    X>0 kicks forward, X<0 kicks backward, Z spreads legs
 *  KNEES (Legs):      X<0 bends knee backward (natural flexion)
 *
 *  FEET (Ankles):     X>0 toes up (dorsiflexion), X<0 toes down (plantarflexion)
 *
 *  FINGERS:
 *    Each phalanx is DOF=1 (X axis only). X<0 flexes, X=0 is extended.
 *    Terminal segments (2,3) require base segment (1) to be flexed (tendon synergy).
 *    Naming: mixamorig{left|right}{thumb|index|middle|ring|pinky}{1|2|3}
 *    Wrist: mixamorig{left|right}hand — X=flex/extension, Z=deviation
 *
 * Usage: paste individual sendPose() or sendSequence() calls into the browser console.
 *        Call sendPose("RESET") between different poses to return to bind pose.
 */

const DEG = Math.PI / 180;
function sendPose(name, jointOverrides, programSequence = []) {
  console.log(`[DIAGNOSTIC] Pose: "${name}"`);
  window.dispatchEvent(new CustomEvent('synthia:action', {
    detail: { jointOverrides, programSequence }
  }));
}
function sendSequence(name, frames, options = {}) {
  console.log(`[DIAGNOSTIC] Sequence: "${name}" (${frames.length} frames over ${frames[frames.length-1]?.timeOffsetMs || 0}ms)`);
  window.dispatchEvent(new CustomEvent('synthia:action', {
    detail: {
      jointOverrides: {}, 
      sequence: frames,
      activeGaitPhase: !!options.activeGaitPhase,
      programSequence: options.programSequence || [],
    }
  }));
}

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 0: RESET
// ═══════════════════════════════════════════════════════════════════════════════
sendPose("RESET: T-Pose (all bones to bind pose)", {}, ["upright_preset"]);

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 1: SINGLE AXIS ISOLATION
// ═══════════════════════════════════════════════════════════════════════════════

sendPose("Head: Pitch Forward", { 'mixamorighead': 30 * DEG });

sendPose("Spine: Pitch Forward", {
  'mixamorigspine': 15 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorigspine2': 5 * DEG,
});

sendPose("Right Arm: Lower to Side (X=70)", { 'mixamorigrightarm': [70 * DEG, 0, 0] });

sendPose("Right Arm: Swing Forward (Z=-90)", { 'mixamorigrightarm': [0, 0, -90 * DEG] });

sendPose("Right Elbow: 90° Flex", {
  'mixamorigrightarm': [70 * DEG, 0, 0],
  'mixamorigrightforearm': -90 * DEG
});

sendPose("Left Arm: Swing Forward (Z=90)", { 'mixamorigleftarm': [0, 0, 90 * DEG] });

sendPose("Left Elbow: 90° Flex", {
  'mixamorigleftarm': [70 * DEG, 0, 0],
  'mixamorigleftforearm': -90 * DEG
});

sendPose("Right Knee: 90° Bend", { 'mixamorigrightleg': -90 * DEG });

sendPose("Right Hip: Forward Kick (X=+45)", { 'mixamorigrightupleg': 45 * DEG });

sendPose("Right Foot: Plantarflexion (toe down)", { 'mixamorigrightfoot': -20 * DEG });

sendPose("Right Foot: Dorsiflexion (toe up)", { 'mixamorigrightfoot': 15 * DEG });

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 2: FINGER & HAND DETAIL POSES
// ═══════════════════════════════════════════════════════════════════════════════
// NOTE: Terminal finger segments (2,3) require base segment (1) to be flexed
// due to tendonSynergyLink constraint. Always set segment 1 first.

sendPose("RESET (before finger tests)", {}, ["upright_preset"]);

// Open Hand — all fingers fully extended (0°), wrist neutral
sendPose("Open Hand: Right", {
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightthumb1': 0, 'mixamorigrightthumb2': 0, 'mixamorigrightthumb3': 0,
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
  'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
  'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
  'mixamorigrightarm': [75 * DEG, 0, 0], // Arm at side
});

sendPose("Open Hand: Left", {
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftthumb1': 0, 'mixamorigleftthumb2': 0, 'mixamorigleftthumb3': 0,
  'mixamorigleftindex1': 0, 'mixamorigleftindex2': 0, 'mixamorigleftindex3': 0,
  'mixamorigleftmiddle1': 0, 'mixamorigleftmiddle2': 0, 'mixamorigleftmiddle3': 0,
  'mixamorigleftring1': 0, 'mixamorigleftring2': 0, 'mixamorigleftring3': 0,
  'mixamorigleftpinky1': 0, 'mixamorigleftpinky2': 0, 'mixamorigleftpinky3': 0,
  'mixamorigleftarm': [75 * DEG, 0, 0],
});

// Closed Fist — all fingers flexed tightly
sendPose("Closed Fist: Right", {
  'mixamorigrighthand': [10 * DEG, 0, 0], // Slight wrist flex
  'mixamorigrightthumb1': -30 * DEG,
  'mixamorigrightthumb2': -45 * DEG,
  'mixamorigrightthumb3': -30 * DEG,
  'mixamorigrightindex1': -60 * DEG, 'mixamorigrightindex2': -80 * DEG, 'mixamorigrightindex3': -60 * DEG,
  'mixamorigrightmiddle1': -60 * DEG, 'mixamorigrightmiddle2': -80 * DEG, 'mixamorigrightmiddle3': -60 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  'mixamorigrightarm': [75 * DEG, 0, 0],
});

sendPose("Closed Fist: Left", {
  'mixamoriglefthand': [10 * DEG, 0, 0],
  'mixamorigleftthumb1': -30 * DEG,
  'mixamorigleftthumb2': -45 * DEG,
  'mixamorigleftthumb3': -30 * DEG,
  'mixamorigleftindex1': -60 * DEG, 'mixamorigleftindex2': -80 * DEG, 'mixamorigleftindex3': -60 * DEG,
  'mixamorigleftmiddle1': -60 * DEG, 'mixamorigleftmiddle2': -80 * DEG, 'mixamorigleftmiddle3': -60 * DEG,
  'mixamorigleftring1': -60 * DEG, 'mixamorigleftring2': -80 * DEG, 'mixamorigleftring3': -60 * DEG,
  'mixamorigleftpinky1': -60 * DEG, 'mixamorigleftpinky2': -80 * DEG, 'mixamorigleftpinky3': -60 * DEG,
  'mixamorigleftarm': [75 * DEG, 0, 0],
});

// Pointing — index extended, all others flexed
sendPose("Point: Right Index", {
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamorigrightthumb1': 0, 'mixamorigrightthumb2': 0, 'mixamorigrightthumb3': 0,
  'mixamorigrightmiddle1': -60 * DEG, 'mixamorigrightmiddle2': -80 * DEG, 'mixamorigrightmiddle3': -60 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  'mixamorigrightarm': [60 * DEG, 0, -60 * DEG], // Arm forward
  'mixamorigrightforearm': -20 * DEG,
});

// Peace Sign — index + middle extended, ring + pinky flexed
sendPose("Peace Sign: Right", {
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
  'mixamorigrightthumb1': -20 * DEG, 'mixamorigrightthumb2': -30 * DEG, 'mixamorigrightthumb3': -20 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  'mixamorigrightarm': [60 * DEG, 0, -50 * DEG],
  'mixamorigrightforearm': -10 * DEG,
});

// "OK" Sign — thumb + index form circle, others extended
sendPose("OK Sign: Right", {
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightthumb1': -40 * DEG, 'mixamorigrightthumb2': -60 * DEG, 'mixamorigrightthumb3': -40 * DEG,
  'mixamorigrightindex1': -30 * DEG, 'mixamorigrightindex2': -50 * DEG, 'mixamorigrightindex3': -40 * DEG,
  'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
  'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
  'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
  'mixamorigrightarm': [70 * DEG, 0, -30 * DEG],
  'mixamorigrightforearm': -30 * DEG,
});

// Thumbs Up
sendPose("Thumbs Up: Right", {
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightthumb1': -90 * DEG, 'mixamorigrightthumb2': 0, 'mixamorigrightthumb3': 0,
  'mixamorigrightindex1': -60 * DEG, 'mixamorigrightindex2': -80 * DEG, 'mixamorigrightindex3': -60 * DEG,
  'mixamorigrightmiddle1': -60 * DEG, 'mixamorigrightmiddle2': -80 * DEG, 'mixamorigrightmiddle3': -60 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  'mixamorigrightarm': [60 * DEG, 0, -30 * DEG],
  'mixamorigrightforearm': -20 * DEG,
});

// Fingers Half-Flexed (gradient thumb→pinky)
sendPose("Fingers Half-Flexed: Right", {
  'mixamorigrighthand': [5 * DEG, 0, 0],
  'mixamorigrightthumb1': -20 * DEG, 'mixamorigrightthumb2': -30 * DEG, 'mixamorigrightthumb3': -20 * DEG,
  'mixamorigrightindex1': -15 * DEG, 'mixamorigrightindex2': -20 * DEG, 'mixamorigrightindex3': -15 * DEG,
  'mixamorigrightmiddle1': -15 * DEG, 'mixamorigrightmiddle2': -20 * DEG, 'mixamorigrightmiddle3': -15 * DEG,
  'mixamorigrightring1': -10 * DEG, 'mixamorigrightring2': -15 * DEG, 'mixamorigrightring3': -10 * DEG,
  'mixamorigrightpinky1': -5 * DEG, 'mixamorigrightpinky2': -10 * DEG, 'mixamorigrightpinky3': -5 * DEG,
  'mixamorigrightarm': [75 * DEG, 0, 0],
});

sendPose("Fingers Half-Flexed: Left", {
  'mixamoriglefthand': [5 * DEG, 0, 0],
  'mixamorigleftthumb1': -20 * DEG, 'mixamorigleftthumb2': -30 * DEG, 'mixamorigleftthumb3': -20 * DEG,
  'mixamorigleftindex1': -15 * DEG, 'mixamorigleftindex2': -20 * DEG, 'mixamorigleftindex3': -15 * DEG,
  'mixamorigleftmiddle1': -15 * DEG, 'mixamorigleftmiddle2': -20 * DEG, 'mixamorigleftmiddle3': -15 * DEG,
  'mixamorigleftring1': -10 * DEG, 'mixamorigleftring2': -15 * DEG, 'mixamorigleftring3': -10 * DEG,
  'mixamorigleftpinky1': -5 * DEG, 'mixamorigleftpinky2': -10 * DEG, 'mixamorigleftpinky3': -5 * DEG,
  'mixamorigleftarm': [75 * DEG, 0, 0],
});

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 3: COMPOUND NATURAL POSES (with finger details)
// ═══════════════════════════════════════════════════════════════════════════════

sendPose("Natural Arms-Down Stance", {
  'mixamorigrightarm': [75 * DEG, 0, 0],
  'mixamorigleftarm':  [75 * DEG, 0, 0],
  'mixamorigrighthand': [5 * DEG, 0, 0],
  'mixamorigrightindex1': -5 * DEG, 'mixamorigrightindex2': -5 * DEG,
  'mixamorigrightmiddle1': -5 * DEG, 'mixamorigrightmiddle2': -5 * DEG,
  'mixamorigrightring1': -5 * DEG, 'mixamorigrightring2': -5 * DEG,
  'mixamorigrightpinky1': -5 * DEG, 'mixamorigrightpinky2': -5 * DEG,
  'mixamoriglefthand': [5 * DEG, 0, 0],
  'mixamorigleftindex1': -5 * DEG, 'mixamorigleftindex2': -5 * DEG,
  'mixamorigleftmiddle1': -5 * DEG, 'mixamorigleftmiddle2': -5 * DEG,
  'mixamorigleftring1': -5 * DEG, 'mixamorigleftring2': -5 * DEG,
  'mixamorigleftpinky1': -5 * DEG, 'mixamorigleftpinky2': -5 * DEG,
});

sendPose("Arms Overhead", {
  'mixamorigrightarm': [-100 * DEG, 0, 0],
  'mixamorigleftarm':  [-100 * DEG, 0, 0],
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
  'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
  'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftindex1': 0, 'mixamorigleftindex2': 0, 'mixamorigleftindex3': 0,
  'mixamorigleftmiddle1': 0, 'mixamorigleftmiddle2': 0, 'mixamorigleftmiddle3': 0,
  'mixamorigleftring1': 0, 'mixamorigleftring2': 0, 'mixamorigleftring3': 0,
  'mixamorigleftpinky1': 0, 'mixamorigleftpinky2': 0, 'mixamorigleftpinky3': 0,
});

sendPose("Both Arms Reach Forward", {
  'mixamorigrightarm': [10 * DEG, 0, -80 * DEG],
  'mixamorigleftarm':  [10 * DEG, 0,  80 * DEG],
  'mixamorigspine': 10 * DEG,
  'mixamorigrighthand': [10 * DEG, 0, 0],
  'mixamorigrightindex1': -10 * DEG, 'mixamorigrightindex2': -10 * DEG,
  'mixamorigrightmiddle1': -10 * DEG, 'mixamorigrightmiddle2': -10 * DEG,
  'mixamoriglefthand': [10 * DEG, 0, 0],
  'mixamorigleftindex1': -10 * DEG, 'mixamorigleftindex2': -10 * DEG,
  'mixamorigleftmiddle1': -10 * DEG, 'mixamorigleftmiddle2': -10 * DEG,
});

sendPose("Defensive Guard", {
  'mixamorigrightarm': [20 * DEG, 0, -60 * DEG],
  'mixamorigleftarm':  [20 * DEG, 0,  60 * DEG],
  'mixamorigrightforearm': -100 * DEG,
  'mixamorigleftforearm':  -100 * DEG,
  'mixamorigspine': 5 * DEG,
  'mixamorighead': 10 * DEG,
  'mixamorigrighthand': [15 * DEG, 0, 0],
  'mixamorigrightindex1': -70 * DEG, 'mixamorigrightindex2': -90 * DEG, 'mixamorigrightindex3': -70 * DEG,
  'mixamorigrightmiddle1': -70 * DEG, 'mixamorigrightmiddle2': -90 * DEG, 'mixamorigrightmiddle3': -70 * DEG,
  'mixamorigrightring1': -70 * DEG, 'mixamorigrightring2': -90 * DEG, 'mixamorigrightring3': -70 * DEG,
  'mixamorigrightpinky1': -70 * DEG, 'mixamorigrightpinky2': -90 * DEG, 'mixamorigrightpinky3': -70 * DEG,
  'mixamoriglefthand': [15 * DEG, 0, 0],
  'mixamorigleftindex1': -70 * DEG, 'mixamorigleftindex2': -90 * DEG, 'mixamorigleftindex3': -70 * DEG,
  'mixamorigleftmiddle1': -70 * DEG, 'mixamorigleftmiddle2': -90 * DEG, 'mixamorigleftmiddle3': -70 * DEG,
  'mixamorigleftring1': -70 * DEG, 'mixamorigleftring2': -90 * DEG, 'mixamorigleftring3': -70 * DEG,
  'mixamorigleftpinky1': -70 * DEG, 'mixamorigleftpinky2': -90 * DEG, 'mixamorigleftpinky3': -70 * DEG,
});

sendPose("Wave Right Hand", {
  'mixamorigrightarm': [-30 * DEG, 0, 0],
  'mixamorigrightforearm': -60 * DEG,
  'mixamorighead': [10 * DEG, -15 * DEG, 0],
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
  'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
  'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
});

sendPose("Crouch / Squat", {
  'mixamorigspine': 15 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorigrightupleg': [70 * DEG, 0, -10 * DEG],
  'mixamorigleftupleg':  [70 * DEG, 0,  10 * DEG],
  'mixamorigrightleg': -110 * DEG,
  'mixamorigleftleg':  -110 * DEG,
  'mixamorigrightarm': [50 * DEG, 0, -40 * DEG],
  'mixamorigleftarm':  [50 * DEG, 0,  40 * DEG],
  'mixamorigrightforearm': -30 * DEG,
  'mixamorigleftforearm': -30 * DEG,
  'mixamorigrighthand': [15 * DEG, 0, 0],
  'mixamorigrightindex1': -20 * DEG, 'mixamorigrightindex2': -30 * DEG,
  'mixamorigrightmiddle1': -20 * DEG, 'mixamorigrightmiddle2': -30 * DEG,
  'mixamoriglefthand': [15 * DEG, 0, 0],
  'mixamorigleftindex1': -20 * DEG, 'mixamorigleftindex2': -30 * DEG,
  'mixamorigleftmiddle1': -20 * DEG, 'mixamorigleftmiddle2': -30 * DEG,
});

// Galileo Thinking Pose — with specific finger placement near chin
sendPose("Galileo Thinking Pose", {
  'mixamorighead': [15 * DEG, 5 * DEG, -10 * DEG],
  'mixamorigspine': 8 * DEG,
  'mixamorigspine1': 4 * DEG,
  'mixamorigrightarm': [15 * DEG, 0, -50 * DEG],
  'mixamorigrightforearm': -130 * DEG,
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightthumb1': -30 * DEG, 'mixamorigrightthumb2': -50 * DEG, 'mixamorigrightthumb3': -30 * DEG,
  'mixamorigrightindex1': -25 * DEG, 'mixamorigrightindex2': -40 * DEG, 'mixamorigrightindex3': -30 * DEG,
  'mixamorigrightmiddle1': -40 * DEG, 'mixamorigrightmiddle2': -60 * DEG, 'mixamorigrightmiddle3': -40 * DEG,
  'mixamorigrightring1': -50 * DEG, 'mixamorigrightring2': -70 * DEG, 'mixamorigrightring3': -50 * DEG,
  'mixamorigrightpinky1': -60 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  'mixamorigleftarm': [75 * DEG, 0, 0],
  'mixamorigleftforearm': -10 * DEG,
  'mixamoriglefthand': [5 * DEG, 0, 0],
  'mixamorigleftindex1': -10 * DEG, 'mixamorigleftindex2': -15 * DEG,
  'mixamorigleftmiddle1': -10 * DEG, 'mixamorigleftmiddle2': -15 * DEG,
  'mixamorigleftring1': -10 * DEG, 'mixamorigleftring2': -15 * DEG,
  'mixamorigleftpinky1': -10 * DEG, 'mixamorigleftpinky2': -15 * DEG,
});

sendPose("Hands Forward, Fingers Extended", {
  'mixamorigrightarm': [15 * DEG, 0, -80 * DEG],
  'mixamorigleftarm':  [15 * DEG, 0,  80 * DEG],
  'mixamorigrightforearm': -5 * DEG,
  'mixamorigleftforearm': -5 * DEG,
  'mixamorigspine': 5 * DEG,
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightthumb1': -15 * DEG, 'mixamorigrightthumb2': -20 * DEG, 'mixamorigrightthumb3': -10 * DEG,
  'mixamorigrightindex1': -20 * DEG, 'mixamorigrightindex2': -25 * DEG, 'mixamorigrightindex3': -15 * DEG,
  'mixamorigrightmiddle1': -15 * DEG, 'mixamorigrightmiddle2': -20 * DEG, 'mixamorigrightmiddle3': -10 * DEG,
  'mixamorigrightring1': -10 * DEG, 'mixamorigrightring2': -15 * DEG, 'mixamorigrightring3': -10 * DEG,
  'mixamorigrightpinky1': -5 * DEG, 'mixamorigrightpinky2': -10 * DEG, 'mixamorigrightpinky3': -5 * DEG,
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftthumb1': -15 * DEG, 'mixamorigleftthumb2': -20 * DEG, 'mixamorigleftthumb3': -10 * DEG,
  'mixamorigleftindex1': -20 * DEG, 'mixamorigleftindex2': -25 * DEG, 'mixamorigleftindex3': -15 * DEG,
  'mixamorigleftmiddle1': -15 * DEG, 'mixamorigleftmiddle2': -20 * DEG, 'mixamorigleftmiddle3': -10 * DEG,
  'mixamorigleftring1': -10 * DEG, 'mixamorigleftring2': -15 * DEG, 'mixamorigleftring3': -10 * DEG,
  'mixamorigleftpinky1': -5 * DEG, 'mixamorigleftpinky2': -10 * DEG, 'mixamorigleftpinky3': -5 * DEG,
});

sendPose("Hands on Hips", {
  'mixamorigrightarm': [30 * DEG, 0, -30 * DEG],
  'mixamorigleftarm':  [30 * DEG, 0,  30 * DEG],
  'mixamorigrightforearm': -80 * DEG,
  'mixamorigleftforearm': -80 * DEG,
  'mixamorigrighthand': [10 * DEG, 0, 0],
  'mixamorigrightindex1': -60 * DEG, 'mixamorigrightindex2': -50 * DEG, 'mixamorigrightindex3': -30 * DEG,
  'mixamorigrightmiddle1': -60 * DEG, 'mixamorigrightmiddle2': -50 * DEG, 'mixamorigrightmiddle3': -30 * DEG,
  'mixamorigrightring1': -60 * DEG, 'mixamorigrightring2': -50 * DEG, 'mixamorigrightring3': -30 * DEG,
  'mixamorigrightpinky1': -50 * DEG, 'mixamorigrightpinky2': -40 * DEG, 'mixamorigrightpinky3': -20 * DEG,
  'mixamoriglefthand': [10 * DEG, 0, 0],
  'mixamorigleftindex1': -60 * DEG, 'mixamorigleftindex2': -50 * DEG, 'mixamorigleftindex3': -30 * DEG,
  'mixamorigleftmiddle1': -60 * DEG, 'mixamorigleftmiddle2': -50 * DEG, 'mixamorigleftmiddle3': -30 * DEG,
  'mixamorigleftring1': -60 * DEG, 'mixamorigleftring2': -50 * DEG, 'mixamorigleftring3': -30 * DEG,
  'mixamorigleftpinky1': -50 * DEG, 'mixamorigleftpinky2': -40 * DEG, 'mixamorigleftpinky3': -20 * DEG,
});

sendPose("Arms Crossed", {
  'mixamorigrightarm': [15 * DEG, 0, -30 * DEG],
  'mixamorigleftarm':  [15 * DEG, 0,  30 * DEG],
  'mixamorigrightforearm': -130 * DEG,
  'mixamorigleftforearm': -130 * DEG,
  'mixamorigrighthand': [5 * DEG, 0, 0],
  'mixamorigrightindex1': -30 * DEG, 'mixamorigrightindex2': -40 * DEG,
  'mixamorigrightmiddle1': -30 * DEG, 'mixamorigrightmiddle2': -40 * DEG,
  'mixamorigrightring1': -30 * DEG, 'mixamorigrightring2': -40 * DEG,
  'mixamorigrightpinky1': -30 * DEG, 'mixamorigrightpinky2': -40 * DEG,
  'mixamoriglefthand': [5 * DEG, 0, 0],
  'mixamorigleftindex1': -30 * DEG, 'mixamorigleftindex2': -40 * DEG,
  'mixamorigleftmiddle1': -30 * DEG, 'mixamorigleftmiddle2': -40 * DEG,
  'mixamorigleftring1': -30 * DEG, 'mixamorigleftring2': -40 * DEG,
  'mixamorigleftpinky1': -30 * DEG, 'mixamorigleftpinky2': -40 * DEG,
});

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 4: COMPLEX FULL-BODY ASYMMETRIC POSES (with fingers)
// ═══════════════════════════════════════════════════════════════════════════════

sendPose("Superhero Landing", {
  'mixamorigspine': 25 * DEG,
  'mixamorigspine1': 15 * DEG,
  'mixamorighead': -20 * DEG,
  'mixamorigrightarm': [40 * DEG, 0, -60 * DEG],
  'mixamorigrightforearm': -20 * DEG,
  'mixamorigleftarm': [10 * DEG, 0, -45 * DEG],
  'mixamorigrightupleg': [80 * DEG, 0, -10 * DEG],
  'mixamorigrightleg': -130 * DEG,
  'mixamorigleftupleg': [-10 * DEG, 0, 10 * DEG],
  'mixamorigleftleg': -30 * DEG,
  'mixamorigrighthand': [30 * DEG, 0, 0],
  'mixamorigrightindex1': -50 * DEG, 'mixamorigrightindex2': -60 * DEG, 'mixamorigrightindex3': -40 * DEG,
  'mixamorigrightmiddle1': -50 * DEG, 'mixamorigrightmiddle2': -60 * DEG, 'mixamorigrightmiddle3': -40 * DEG,
  'mixamorigrightring1': -50 * DEG, 'mixamorigrightring2': -60 * DEG, 'mixamorigrightring3': -40 * DEG,
  'mixamorigrightpinky1': -50 * DEG, 'mixamorigrightpinky2': -60 * DEG, 'mixamorigrightpinky3': -40 * DEG,
  'mixamoriglefthand': [30 * DEG, 0, 0],
  'mixamorigleftindex1': -50 * DEG, 'mixamorigleftindex2': -60 * DEG, 'mixamorigleftindex3': -40 * DEG,
  'mixamorigleftmiddle1': -50 * DEG, 'mixamorigleftmiddle2': -60 * DEG, 'mixamorigleftmiddle3': -40 * DEG,
  'mixamorigleftring1': -50 * DEG, 'mixamorigleftring2': -60 * DEG, 'mixamorigleftring3': -40 * DEG,
  'mixamorigleftpinky1': -50 * DEG, 'mixamorigleftpinky2': -60 * DEG, 'mixamorigleftpinky3': -40 * DEG,
});

sendPose("Sprint Start", {
  'mixamorigspine': 20 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorighead': -10 * DEG,
  'mixamorigrightarm': [0, 0, -60 * DEG],
  'mixamorigrightforearm': -80 * DEG,
  'mixamorigleftarm': [10 * DEG, 0, -60 * DEG],
  'mixamorigleftforearm': -30 * DEG,
  'mixamorigrightupleg': [50 * DEG, 0, 0],
  'mixamorigrightleg': -40 * DEG,
  'mixamorigleftupleg': [-20 * DEG, 0, 0],
  'mixamorigleftleg': -60 * DEG,
  'mixamorigrighthand': [15 * DEG, 0, 0],
  'mixamorigrightindex1': -70 * DEG, 'mixamorigrightindex2': -90 * DEG, 'mixamorigrightindex3': -70 * DEG,
  'mixamorigrightmiddle1': -70 * DEG, 'mixamorigrightmiddle2': -90 * DEG, 'mixamorigrightmiddle3': -70 * DEG,
  'mixamorigrightring1': -70 * DEG, 'mixamorigrightring2': -90 * DEG, 'mixamorigrightring3': -70 * DEG,
  'mixamorigrightpinky1': -70 * DEG, 'mixamorigrightpinky2': -90 * DEG, 'mixamorigrightpinky3': -70 * DEG,
  'mixamoriglefthand': [15 * DEG, 0, 0],
  'mixamorigleftindex1': -70 * DEG, 'mixamorigleftindex2': -90 * DEG, 'mixamorigleftindex3': -70 * DEG,
  'mixamorigleftmiddle1': -70 * DEG, 'mixamorigleftmiddle2': -90 * DEG, 'mixamorigleftmiddle3': -70 * DEG,
  'mixamorigleftring1': -70 * DEG, 'mixamorigleftring2': -90 * DEG, 'mixamorigleftring3': -70 * DEG,
  'mixamorigleftpinky1': -70 * DEG, 'mixamorigleftpinky2': -90 * DEG, 'mixamorigleftpinky3': -70 * DEG,
});

sendPose("Stumble", {
  'mixamorigspine': [-10 * DEG, 15 * DEG, 10 * DEG],
  'mixamorigspine1': [-5 * DEG, 10 * DEG, 5 * DEG],
  'mixamorighead': [20 * DEG, -20 * DEG, 0],
  'mixamorigrightarm': [-50 * DEG, 0, -30 * DEG],
  'mixamorigleftarm': [-30 * DEG, 0, -40 * DEG],
  'mixamorigrightforearm': -40 * DEG,
  'mixamorigleftforearm': -20 * DEG,
  'mixamorigleftupleg': [20 * DEG, 0, 5 * DEG],
  'mixamorigleftleg': -30 * DEG,
  'mixamorigrighthand': [-20 * DEG, 0, 10 * DEG],
  'mixamorigrightindex1': -10 * DEG, 'mixamorigrightindex2': -10 * DEG, 'mixamorigrightindex3': -5 * DEG,
  'mixamorigrightmiddle1': -10 * DEG, 'mixamorigrightmiddle2': -10 * DEG, 'mixamorigrightmiddle3': -5 * DEG,
  'mixamorigrightring1': -5 * DEG, 'mixamorigrightring2': -5 * DEG, 'mixamorigrightring3': -5 * DEG,
  'mixamorigrightpinky1': -5 * DEG, 'mixamorigrightpinky2': -5 * DEG, 'mixamorigrightpinky3': -5 * DEG,
  'mixamoriglefthand': [-20 * DEG, 0, -10 * DEG],
  'mixamorigleftindex1': -10 * DEG, 'mixamorigleftindex2': -10 * DEG, 'mixamorigleftindex3': -5 * DEG,
  'mixamorigleftmiddle1': -10 * DEG, 'mixamorigleftmiddle2': -10 * DEG, 'mixamorigleftmiddle3': -5 * DEG,
  'mixamorigleftring1': -5 * DEG, 'mixamorigleftring2': -5 * DEG, 'mixamorigleftring3': -5 * DEG,
  'mixamorigleftpinky1': -5 * DEG, 'mixamorigleftpinky2': -5 * DEG, 'mixamorigleftpinky3': -5 * DEG,
});

// Yoga: Tree Pose
sendPose("Yoga: Tree Pose", {
  'mixamorigspine': 5 * DEG,
  'mixamorigspine1': 0 * DEG,
  'mixamorigspine2': -5 * DEG,
  'mixamorighead': [5 * DEG, 0, 0],
  'mixamorigrightupleg': [0, 0, 0],
  'mixamorigrightleg': 0,
  'mixamorigleftupleg': [80 * DEG, 0, 45 * DEG],
  'mixamorigleftleg': -100 * DEG,
  'mixamorigrightarm': [-130 * DEG, 0, 0],
  'mixamorigleftarm':  [-130 * DEG, 0, 0],
  'mixamorigrightforearm': -30 * DEG,
  'mixamorigleftforearm': 30 * DEG,
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': -30 * DEG, 'mixamorigrightindex2': -20 * DEG, 'mixamorigrightindex3': -10 * DEG,
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftindex1': -30 * DEG, 'mixamorigleftindex2': -20 * DEG, 'mixamorigleftindex3': -10 * DEG,
});

// Boxing Punch (NEW)
sendPose("Boxing Punch: Right Cross", {
  'mixamorigrightarm': [-10 * DEG, 0, -80 * DEG],
  'mixamorigrightforearm': -30 * DEG,
  'mixamorigleftarm': [30 * DEG, 0, 50 * DEG],
  'mixamorigleftforearm': -100 * DEG,
  'mixamorigspine': [10 * DEG, -10 * DEG, 5 * DEG],
  'mixamorighead': [5 * DEG, -15 * DEG, 0],
  'mixamorigrightupleg': [15 * DEG, 0, -5 * DEG],
  'mixamorigleftupleg': [-5 * DEG, 0, 5 * DEG],
  'mixamorigrighthand': [15 * DEG, 0, 0],
  'mixamorigrightindex1': -70 * DEG, 'mixamorigrightindex2': -90 * DEG, 'mixamorigrightindex3': -70 * DEG,
  'mixamorigrightmiddle1': -70 * DEG, 'mixamorigrightmiddle2': -90 * DEG, 'mixamorigrightmiddle3': -70 * DEG,
  'mixamorigrightring1': -70 * DEG, 'mixamorigrightring2': -90 * DEG, 'mixamorigrightring3': -70 * DEG,
  'mixamorigrightpinky1': -70 * DEG, 'mixamorigrightpinky2': -90 * DEG, 'mixamorigrightpinky3': -70 * DEG,
  'mixamoriglefthand': [15 * DEG, 0, 0],
  'mixamorigleftindex1': -70 * DEG, 'mixamorigleftindex2': -90 * DEG, 'mixamorigleftindex3': -70 * DEG,
  'mixamorigleftmiddle1': -70 * DEG, 'mixamorigleftmiddle2': -90 * DEG, 'mixamorigleftmiddle3': -70 * DEG,
  'mixamorigleftring1': -70 * DEG, 'mixamorigleftring2': -90 * DEG, 'mixamorigleftring3': -70 * DEG,
  'mixamorigleftpinky1': -70 * DEG, 'mixamorigleftpinky2': -90 * DEG, 'mixamorigleftpinky3': -70 * DEG,
});

// Free-Fall (NEW) — tests airborne detection
sendPose("Free Fall", {
  'mixamorigspine': [-20 * DEG, 0, 0],
  'mixamorigspine1': [-15 * DEG, 0, 0],
  'mixamorighead': [30 * DEG, 0, 0],
  'mixamorigrightarm': [-80 * DEG, 0, -45 * DEG],
  'mixamorigrightforearm': -40 * DEG,
  'mixamorigleftarm': [-80 * DEG, 0, 45 * DEG],
  'mixamorigleftforearm': -40 * DEG,
  'mixamorigrightupleg': [20 * DEG, 0, -10 * DEG],
  'mixamorigrightleg': -20 * DEG,
  'mixamorigleftupleg': [20 * DEG, 0, 10 * DEG],
  'mixamorigleftleg': -20 * DEG,
  'mixamorigrighthand': [-15 * DEG, 0, 15 * DEG],
  'mixamorigrightindex1': -20 * DEG, 'mixamorigrightindex2': -30 * DEG, 'mixamorigrightindex3': -20 * DEG,
  'mixamorigrightmiddle1': -20 * DEG, 'mixamorigrightmiddle2': -30 * DEG, 'mixamorigrightmiddle3': -20 * DEG,
  'mixamoriglefthand': [-15 * DEG, 0, -15 * DEG],
  'mixamorigleftindex1': -20 * DEG, 'mixamorigleftindex2': -30 * DEG, 'mixamorigleftindex3': -20 * DEG,
  'mixamorigleftmiddle1': -20 * DEG, 'mixamorigleftmiddle2': -30 * DEG, 'mixamorigleftmiddle3': -20 * DEG,
});

// Tippy-Toes (NEW) — ankle plantarflexion + knees locked + arms up for balance
sendPose("Tippy Toes", {
  'mixamorigrightupleg': [0, 0, 0],
  'mixamorigleftupleg': [0, 0, 0],
  'mixamorigrightleg': 0,
  'mixamorigleftleg': 0,
  'mixamorigrightfoot': -30 * DEG,
  'mixamorigleftfoot': -30 * DEG,
  'mixamorigrightarm': [-60 * DEG, 0, -20 * DEG],
  'mixamorigleftarm': [-60 * DEG, 0, 20 * DEG],
  'mixamorigspine': 5 * DEG,
  'mixamorighead': [5 * DEG, 0, 0],
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftindex1': 0, 'mixamorigleftindex2': 0, 'mixamorigleftindex3': 0,
});

// Sneezing (NEW) — fast forward pitch of head + spine curl
sendPose("Sneeze", {
  'mixamorighead': [45 * DEG, 0, 0],
  'mixamorigspine': [25 * DEG, 0, 0],
  'mixamorigspine1': [20 * DEG, 0, 0],
  'mixamorigrightarm': [40 * DEG, 0, -40 * DEG],
  'mixamorigrightforearm': -90 * DEG,
  'mixamorigleftarm': [40 * DEG, 0, 40 * DEG],
  'mixamorigleftforearm': -90 * DEG,
  'mixamorigrighthand': [0, 0, 0],
  'mixamorigrightindex1': -30 * DEG, 'mixamorigrightindex2': -40 * DEG, 'mixamorigrightindex3': -30 * DEG,
  'mixamorigrightmiddle1': -30 * DEG, 'mixamorigrightmiddle2': -40 * DEG, 'mixamorigrightmiddle3': -30 * DEG,
  'mixamorigrightring1': -30 * DEG, 'mixamorigrightring2': -40 * DEG, 'mixamorigrightring3': -30 * DEG,
  'mixamorigrightpinky1': -30 * DEG, 'mixamorigrightpinky2': -40 * DEG, 'mixamorigrightpinky3': -30 * DEG,
  'mixamoriglefthand': [0, 0, 0],
  'mixamorigleftindex1': -30 * DEG, 'mixamorigleftindex2': -40 * DEG, 'mixamorigleftindex3': -30 * DEG,
  'mixamorigleftmiddle1': -30 * DEG, 'mixamorigleftmiddle2': -40 * DEG, 'mixamorigleftmiddle3': -30 * DEG,
  'mixamorigleftring1': -30 * DEG, 'mixamorigleftring2': -40 * DEG, 'mixamorigleftring3': -30 * DEG,
  'mixamorigleftpinky1': -30 * DEG, 'mixamorigleftpinky2': -40 * DEG, 'mixamorigleftpinky3': -30 * DEG,
  'mixamorigrightupleg': [10 * DEG, 0, 0],
  'mixamorigleftupleg': [10 * DEG, 0, 0],
  'mixamorigrightleg': -15 * DEG,
  'mixamorigleftleg': -15 * DEG,
});

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 5: TIMED CHAINED MOTION SEQUENCES
// ═══════════════════════════════════════════════════════════════════════════════
// These use the sequence[] timeline format with timeOffsetMs for scheduled playback.
// The timeline stepper in HumanoidPhysicsBinder.syncVisuals() executes frames
// at the correct wall-clock offsets.

// Walking Cycle (4 phases, ~1000ms per stride — natural cadence)
// Includes foot/ankle overrides to prevent floor clipping:
//   - Toe-off (plantarflexion) at lift
//   - Dorsiflexion (toe up) during swing for ground clearance
//   - Foot flat at heel strike
// Uses activeGaitPhase to apply locomotionCap angle limits
sendSequence("Walk Cycle: 2 Steps", [
  // Frame 0: Neutral stance
  { timeOffsetMs: 0, overrides: {
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightleg': 0,
    'mixamorigleftleg': 0,
    'mixamorigrightfoot': 0,
    'mixamorigleftfoot': 0,
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  // Frame 1 (250ms): Right leg lifts for forward step, left arm swings forward
  // Toe-off: right foot plantarflexes (toe down) for push-off
  // Left foot stays flat (stance)
  { timeOffsetMs: 250, overrides: {
    'mixamorigrightupleg': [25 * DEG, 0, 0],
    'mixamorigrightleg': -25 * DEG,
    'mixamorigrightfoot': -10 * DEG, // Toe-off: plantarflexion
    'mixamorigleftupleg': [-5 * DEG, 0, 0],
    'mixamorigleftleg': -5 * DEG,
    'mixamorigleftfoot': 0,          // Stance foot flat
    'mixamorigrightarm': [0, 0, -30 * DEG],
    'mixamorigleftarm': [0, 0, 30 * DEG],
    'mixamorigspine': 3 * DEG,
  }},
  // Frame 2 (500ms): Mid-stride — right leg swings through, foot dorsiflexes for clearance
  // Left leg trails behind, left foot still flat
  { timeOffsetMs: 500, overrides: {
    'mixamorigrightupleg': [5 * DEG, 0, 0],
    'mixamorigrightleg': -5 * DEG,
    'mixamorigrightfoot': 10 * DEG,  // Swing: dorsiflexion (toe up) for ground clearance
    'mixamorigleftupleg': [-15 * DEG, 0, 0],
    'mixamorigleftleg': -25 * DEG,
    'mixamorigleftfoot': -5 * DEG,   // Toe-off on trailing foot
    'mixamorigrightarm': [10 * DEG, 0, 0],
    'mixamorigleftarm': [10 * DEG, 0, 0],
    'mixamorigspine': 3 * DEG,
  }},
  // Frame 3 (750ms): Left leg steps forward, right arm swings forward
  // Right foot flat (now stance), left toes off
  { timeOffsetMs: 750, overrides: {
    'mixamorigrightupleg': [-10 * DEG, 0, 0],
    'mixamorigrightleg': -15 * DEG,
    'mixamorigrightfoot': 0,         // Stance: foot flat after heel strike
    'mixamorigleftupleg': [30 * DEG, 0, 0],
    'mixamorigleftleg': -30 * DEG,
    'mixamorigleftfoot': -10 * DEG,  // Toe-off on left
    'mixamorigrightarm': [0, 0, 30 * DEG],
    'mixamorigleftarm': [0, 0, -30 * DEG],
    'mixamorigspine': 3 * DEG,
  }},
  // Frame 4 (1000ms): Return to neutral (completes stride)
  { timeOffsetMs: 1000, overrides: {
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightleg': 0,
    'mixamorigleftleg': 0,
    'mixamorigrightfoot': 0,
    'mixamorigleftfoot': 0,
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
    'mixamorigspine': 0,
  }},
], { activeGaitPhase: true });

sendPose("RESET (after walk)", {}, ["upright_preset"]);

// Running Cycle (3 phases, ~400ms per stride, with airborne phase)
// Added foot overrides: toes pointed down during drive (push-off), dorsiflexed during airborne
sendSequence("Run Cycle: 2 Strides", [
  // Frame 0: Crouched start
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 15 * DEG,
    'mixamorigspine1': 10 * DEG,
    'mixamorigrightupleg': [45 * DEG, 0, 0],
    'mixamorigrightleg': -20 * DEG,
    'mixamorigrightfoot': -15 * DEG,
    'mixamorigleftupleg': [-15 * DEG, 0, 0],
    'mixamorigleftleg': -50 * DEG,
    'mixamorigleftfoot': -10 * DEG,
    'mixamorigrightarm': [0, 0, -50 * DEG],
    'mixamorigleftarm': [10 * DEG, 0, -30 * DEG],
    'mixamorighead': -10 * DEG,
  }},
  // Frame 1 (150ms): Drive phase — right leg pushes back, left leg drives forward
  { timeOffsetMs: 150, overrides: {
    'mixamorigspine': 20 * DEG,
    'mixamorigspine1': 15 * DEG,
    'mixamorigrightupleg': [-20 * DEG, 0, 0],
    'mixamorigrightleg': -30 * DEG,
    'mixamorigrightfoot': -20 * DEG, // Powerful toe push-off
    'mixamorigleftupleg': [60 * DEG, 0, 0],
    'mixamorigleftleg': -40 * DEG,
    'mixamorigleftfoot': -10 * DEG,
    'mixamorigrightarm': [10 * DEG, 0, 20 * DEG],
    'mixamorigleftarm': [0, 0, -60 * DEG],
    'mixamorighead': -10 * DEG,
  }},
  // Frame 2 (400ms): Airborne — both feet off ground, legs tucked
  { timeOffsetMs: 400, overrides: {
    'mixamorigspine': 15 * DEG,
    'mixamorigspine1': 10 * DEG,
    'mixamorigrightupleg': [40 * DEG, 0, 0],
    'mixamorigrightleg': -40 * DEG,
    'mixamorigrightfoot': 10 * DEG,  // Dorsiflexion for ground clearance during airborne
    'mixamorigleftupleg': [30 * DEG, 0, 0],
    'mixamorigleftleg': -30 * DEG,
    'mixamorigleftfoot': 10 * DEG,   // Dorsiflexion for ground clearance
    'mixamorigrightarm': [10 * DEG, 0, -40 * DEG],
    'mixamorigleftarm': [10 * DEG, 0, 30 * DEG],
    'mixamorighead': -5 * DEG,
  }},
], { activeGaitPhase: true, programSequence: ['jump'] });

sendPose("RESET (after run)", {}, ["upright_preset"]);

// Run → Jump transition (running start leading to jump)
sendSequence("Run → Jump Transition", [
  // Frame 0: Running stance
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 15 * DEG,
    'mixamorigspine1': 10 * DEG,
    'mixamorigrightupleg': [30 * DEG, 0, 0],
    'mixamorigrightleg': -20 * DEG,
    'mixamorigrightfoot': -10 * DEG,
    'mixamorigleftupleg': [-10 * DEG, 0, 0],
    'mixamorigleftleg': -40 * DEG,
    'mixamorigleftfoot': -10 * DEG,
    'mixamorigrightarm': [0, 0, -40 * DEG],
    'mixamorigleftarm': [10 * DEG, 0, 30 * DEG],
    'mixamorighead': -5 * DEG,
  }},
  // Frame 1 (200ms): Gather — legs together, arms down
  { timeOffsetMs: 200, overrides: {
    'mixamorigspine': 10 * DEG,
    'mixamorigrightupleg': [10 * DEG, 0, 0],
    'mixamorigrightleg': -15 * DEG,
    'mixamorigrightfoot': 0,
    'mixamorigleftupleg': [10 * DEG, 0, 0],
    'mixamorigleftleg': -15 * DEG,
    'mixamorigleftfoot': 0,
    'mixamorigrightarm': [40 * DEG, 0, -20 * DEG],
    'mixamorigleftarm': [40 * DEG, 0, 20 * DEG],
  }},
  // Frame 2 (400ms): Jump — legs extend, arms swing up
  { timeOffsetMs: 400, overrides: {
    'mixamorigspine': 5 * DEG,
    'mixamorigspine1': 0,
    'mixamorigrightupleg': [-10 * DEG, 0, 0],
    'mixamorigrightleg': 0,
    'mixamorigrightfoot': -15 * DEG, // Pointed toes during jump
    'mixamorigleftupleg': [-10 * DEG, 0, 0],
    'mixamorigleftleg': 0,
    'mixamorigleftfoot': -15 * DEG,
    'mixamorigrightarm': [-60 * DEG, 0, -10 * DEG], // Arms up
    'mixamorigleftarm': [-60 * DEG, 0, 10 * DEG],
  }},
], { activeGaitPhase: true, programSequence: ['jump'] });

sendPose("RESET (after run→jump)", {}, ["upright_preset"]);

// Spin in Place (asymmetric foot stroking to generate rotational torque)
sendSequence("Spin: 360° Turn (Asymmetric Feet)", [
  // Frame 0: Stance
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  // Frame 1 (200ms): Right foot pushes back-left (generates CW torque)
  { timeOffsetMs: 200, overrides: {
    'mixamorigrightupleg': [-20 * DEG, 0, -10 * DEG],
    'mixamorigrightleg': -10 * DEG,
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigspine': [0, 10 * DEG, 0],
  }},
  // Frame 2 (400ms): Left foot pushes forward-right
  { timeOffsetMs: 400, overrides: {
    'mixamorigrightupleg': [10 * DEG, 0, 0],
    'mixamorigleftupleg': [-10 * DEG, 0, 10 * DEG],
    'mixamorigleftleg': -10 * DEG,
    'mixamorigspine': [0, 20 * DEG, 0],
  }},
  // Frame 3 (600ms): Right foot pushes again
  { timeOffsetMs: 600, overrides: {
    'mixamorigrightupleg': [-15 * DEG, 0, -10 * DEG],
    'mixamorigrightleg': -15 * DEG,
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigspine': [0, 30 * DEG, 0],
  }},
  // Frame 4 (800ms): Left foot pushes again
  { timeOffsetMs: 800, overrides: {
    'mixamorigrightupleg': [10 * DEG, 0, 0],
    'mixamorigleftupleg': [-15 * DEG, 0, 10 * DEG],
    'mixamorigleftleg': -15 * DEG,
    'mixamorigspine': [0, 45 * DEG, 5 * DEG],
  }},
  // Frame 5 (1000ms): Return to center
  { timeOffsetMs: 1000, overrides: {
    'mixamorigspine': [0, 0, 0],
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightleg': 0,
    'mixamorigleftleg': 0,
  }},
]);

sendPose("RESET (after spin)", {}, ["upright_preset"]);

// Squat → Stand transition
sendSequence("Squat → Stand", [
  // Frame 0: Deep squat
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 20 * DEG,
    'mixamorigspine1': 15 * DEG,
    'mixamorigrightupleg': [75 * DEG, 0, -10 * DEG],
    'mixamorigleftupleg': [75 * DEG, 0, 10 * DEG],
    'mixamorigrightleg': -120 * DEG,
    'mixamorigleftleg': -120 * DEG,
    'mixamorigrightarm': [50 * DEG, 0, -40 * DEG],
    'mixamorigleftarm': [50 * DEG, 0, 40 * DEG],
    'mixamorigrightforearm': -30 * DEG,
    'mixamorigleftforearm': -30 * DEG,
  }},
  // Frame 1 (300ms): Rise halfway
  { timeOffsetMs: 300, overrides: {
    'mixamorigspine': 10 * DEG,
    'mixamorigspine1': 5 * DEG,
    'mixamorigrightupleg': [40 * DEG, 0, -5 * DEG],
    'mixamorigleftupleg': [40 * DEG, 0, 5 * DEG],
    'mixamorigrightleg': -60 * DEG,
    'mixamorigleftleg': -60 * DEG,
    'mixamorigrightarm': [40 * DEG, 0, -20 * DEG],
    'mixamorigleftarm': [40 * DEG, 0, 20 * DEG],
  }},
  // Frame 2 (600ms): Stand upright
  { timeOffsetMs: 600, overrides: {
    'mixamorigspine': 0,
    'mixamorigspine1': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightleg': 0,
    'mixamorigleftleg': 0,
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
]);

sendPose("RESET (after squat)", {}, ["upright_preset"]);

// Side-step Left
sendSequence("Side-Step Left", [
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  { timeOffsetMs: 200, overrides: {
    'mixamorigleftupleg': [0, 0, 30 * DEG],
    'mixamorigrightupleg': [0, 0, -10 * DEG],
    'mixamorigrightarm': [75 * DEG, 0, -10 * DEG],
    'mixamorigleftarm': [75 * DEG, 0, 10 * DEG],
  }},
  // Frame 2 (400ms): Shift weight, bring right foot in
  { timeOffsetMs: 400, overrides: {
    'mixamorigleftupleg': [0, 0, 15 * DEG],
    'mixamorigrightupleg': [0, 0, 15 * DEG],
    'mixamorigspine': [0, 0, 5 * DEG],
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  // Frame 3 (600ms): Stand
  { timeOffsetMs: 600, overrides: {
    'mixamorigspine': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
  }},
]);

sendPose("RESET (after sidestep)", {}, ["upright_preset"]);

// Side-step Right
sendSequence("Side-Step Right", [
  { timeOffsetMs: 0, overrides: {
    'mixamorigspine': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  { timeOffsetMs: 200, overrides: {
    'mixamorigrightupleg': [0, 0, -30 * DEG],
    'mixamorigleftupleg': [0, 0, 10 * DEG],
    'mixamorigrightarm': [75 * DEG, 0, 10 * DEG],
    'mixamorigleftarm': [75 * DEG, 0, -10 * DEG],
  }},
  { timeOffsetMs: 400, overrides: {
    'mixamorigrightupleg': [0, 0, -15 * DEG],
    'mixamorigleftupleg': [0, 0, -15 * DEG],
    'mixamorigspine': [0, 0, -5 * DEG],
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigleftarm': [75 * DEG, 0, 0],
  }},
  { timeOffsetMs: 600, overrides: {
    'mixamorigspine': 0,
    'mixamorigrightupleg': [0, 0, 0],
    'mixamorigleftupleg': [0, 0, 0],
  }},
]);

// Piano Playing (sequential finger presses on a surface)
sendSequence("Piano: C-E-G-C Scale Run (Right Hand)", [
  // Frame 0: Hand above keys
  { timeOffsetMs: 0, overrides: {
    'mixamorigrightarm': [10 * DEG, 0, -60 * DEG],
    'mixamorigrightforearm': -80 * DEG,
    'mixamorigrighthand': [10 * DEG, 0, 0],
    'mixamorigrightthumb1': -10 * DEG, 'mixamorigrightthumb2': -10 * DEG, 'mixamorigrightthumb3': -5 * DEG,
    'mixamorigrightindex1': -10 * DEG, 'mixamorigrightindex2': -10 * DEG, 'mixamorigrightindex3': -5 * DEG,
    'mixamorigrightmiddle1': -10 * DEG, 'mixamorigrightmiddle2': -10 * DEG, 'mixamorigrightmiddle3': -5 * DEG,
    'mixamorigrightring1': -10 * DEG, 'mixamorigrightring2': -10 * DEG, 'mixamorigrightring3': -5 * DEG,
    'mixamorigrightpinky1': -10 * DEG, 'mixamorigrightpinky2': -10 * DEG, 'mixamorigrightpinky3': -5 * DEG,
  }},
  // Frame 1 (100ms): Thumb presses C
  { timeOffsetMs: 100, overrides: {
    'mixamorigrighthand': [15 * DEG, 0, 0],
    'mixamorigrightthumb1': -50 * DEG, 'mixamorigrightthumb2': -60 * DEG, 'mixamorigrightthumb3': -40 * DEG,
  }},
  // Frame 2 (200ms): Index presses E, thumb releases
  { timeOffsetMs: 200, overrides: {
    'mixamorigrighthand': [15 * DEG, 0, 0],
    'mixamorigrightthumb1': -10 * DEG, 'mixamorigrightthumb2': -10 * DEG, 'mixamorigrightthumb3': -5 * DEG,
    'mixamorigrightindex1': -50 * DEG, 'mixamorigrightindex2': -60 * DEG, 'mixamorigrightindex3': -40 * DEG,
  }},
  // Frame 3 (300ms): Middle presses G, index releases
  { timeOffsetMs: 300, overrides: {
    'mixamorigrighthand': [15 * DEG, 0, 0],
    'mixamorigrightindex1': -10 * DEG, 'mixamorigrightindex2': -10 * DEG, 'mixamorigrightindex3': -5 * DEG,
    'mixamorigrightmiddle1': -50 * DEG, 'mixamorigrightmiddle2': -60 * DEG, 'mixamorigrightmiddle3': -40 * DEG,
  }},
  // Frame 4 (400ms): Ring presses high C, middle releases
  { timeOffsetMs: 400, overrides: {
    'mixamorigrighthand': [15 * DEG, 0, 0],
    'mixamorigrightmiddle1': -10 * DEG, 'mixamorigrightmiddle2': -10 * DEG, 'mixamorigrightmiddle3': -5 * DEG,
    'mixamorigrightring1': -50 * DEG, 'mixamorigrightring2': -60 * DEG, 'mixamorigrightring3': -40 * DEG,
  }},
  // Frame 5 (500ms): Pinky presses highest C, ring releases
  { timeOffsetMs: 500, overrides: {
    'mixamorigrighthand': [15 * DEG, 0, 5 * DEG],
    'mixamorigrightring1': -10 * DEG, 'mixamorigrightring2': -10 * DEG, 'mixamorigrightring3': -5 * DEG,
    'mixamorigrightpinky1': -50 * DEG, 'mixamorigrightpinky2': -60 * DEG, 'mixamorigrightpinky3': -40 * DEG,
  }},
  // Frame 6 (600ms): Release
  { timeOffsetMs: 600, overrides: {
    'mixamorigrighthand': [10 * DEG, 0, 0],
    'mixamorigrightpinky1': -10 * DEG, 'mixamorigrightpinky2': -10 * DEG, 'mixamorigrightpinky3': -5 * DEG,
  }},
]);

// ═══════════════════════════════════════════════════════════════════════════════
// TIER 6: FINGER WIGGLE TIMED SEQUENCES
// ═══════════════════════════════════════════════════════════════════════════════

// Consecutive finger wiggle: thumb → index → middle → ring → pinky
sendSequence("Finger Wiggle: Right Hand (Sequential)", [
  { timeOffsetMs: 0, overrides: {
    'mixamorigrightarm': [75 * DEG, 0, 0],
    'mixamorigrightforearm': -10 * DEG,
    'mixamorigrighthand': [10 * DEG, 0, 0],
    'mixamorigrightthumb1': 0, 'mixamorigrightthumb2': 0, 'mixamorigrightthumb3': 0,
    'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
    'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
    'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
    'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
  }},
  // Frame 1 (200ms): Thumb flexes
  { timeOffsetMs: 200, overrides: {
    'mixamorigrightthumb1': -60 * DEG, 'mixamorigrightthumb2': -70 * DEG, 'mixamorigrightthumb3': -50 * DEG,
  }},
  // Frame 2 (350ms): Thumb extends, index flexes
  { timeOffsetMs: 350, overrides: {
    'mixamorigrightthumb1': 0, 'mixamorigrightthumb2': 0, 'mixamorigrightthumb3': 0,
    'mixamorigrightindex1': -70 * DEG, 'mixamorigrightindex2': -80 * DEG, 'mixamorigrightindex3': -60 * DEG,
  }},
  // Frame 3 (500ms): Index extends, middle flexes
  { timeOffsetMs: 500, overrides: {
    'mixamorigrightindex1': 0, 'mixamorigrightindex2': 0, 'mixamorigrightindex3': 0,
    'mixamorigrightmiddle1': -70 * DEG, 'mixamorigrightmiddle2': -80 * DEG, 'mixamorigrightmiddle3': -60 * DEG,
  }},
  // Frame 4 (650ms): Middle extends, ring flexes
  { timeOffsetMs: 650, overrides: {
    'mixamorigrightmiddle1': 0, 'mixamorigrightmiddle2': 0, 'mixamorigrightmiddle3': 0,
    'mixamorigrightring1': -70 * DEG, 'mixamorigrightring2': -80 * DEG, 'mixamorigrightring3': -60 * DEG,
  }},
  // Frame 5 (800ms): Ring extends, pinky flexes
  { timeOffsetMs: 800, overrides: {
    'mixamorigrightring1': 0, 'mixamorigrightring2': 0, 'mixamorigrightring3': 0,
    'mixamorigrightpinky1': -70 * DEG, 'mixamorigrightpinky2': -80 * DEG, 'mixamorigrightpinky3': -60 * DEG,
  }},
  // Frame 6 (950ms): All relax
  { timeOffsetMs: 950, overrides: {
    'mixamorigrightpinky1': 0, 'mixamorigrightpinky2': 0, 'mixamorigrightpinky3': 0,
  }},
]);

sendPose("RESET (after finger wiggle)", {}, ["upright_preset"]);

// ═══════════════════════════════════════════════════════════════════════════════
// END OF DIAGNOSTIC POSES
// ═══════════════════════════════════════════════════════════════════════════════
// Ready for use. Copy individual sendPose() or sendSequence() calls
// and paste them into the browser console.
//
// Anatomy reference:
//   mixamorighead — [pitch, yaw, roll] — look around
//   mixamorigspine/spine1/spine2 — [pitch, yaw, roll] — torso
//   mixamorigrightarm/leftarm — [pitch, roll, yaw (Z)] — shoulder
//   mixamorigrightforearm/leftforearm — flex (scalar) — elbow
//   mixamorigrighthand/lefthand — [flex, dev, 0] — wrist
//   mixamorigrightupleg/leftupleg — [pitch, roll, yaw (Z)] — hip
//   mixamorigrightleg/leftleg — flex (scalar) — knee
//   mixamorigrightfoot/leftfoot — [flex, 0, 0] — ankle
//   mixamorigrighttoebase/lefttoebase — [flex, 0, 0] — toe
//   mixamorigright{thumb|index|middle|ring|pinky}{1|2|3} — flex (scalar) — fingers

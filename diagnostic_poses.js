/**
 * Synthia Diagnostic Poses — Precision Rewrite V2
 *
 * Mixamo Local-Space Axis Reference (Verified):
 * ─────────────────────────────────────────────────────────────
 *  HEAD / SPINE:
 *    X = Pitch  → positive = bend forward (chin to chest / bow)
 *    Y = Yaw    → positive = turn left
 *    Z = Roll   → positive = tilt right (right ear to right shoulder)
 *
 *  ARMS (from T-Pose):
 *    Right Arm:
 *      X: >0 lowers down to hip, <0 raises up to sky
 *      Z: <0 swings forward, >0 swings backward
 *    Left Arm:
 *      X: >0 lowers down to hip, <0 raises up to sky
 *      Z: >0 swings forward, <0 swings backward
 *
 *  ELBOWS (Forearms):
 *    X: <0 bends the elbow inward normally (0 to -145° limit). >0 breaks it backwards (clamped to 0).
 *
 *  HIPS (UpLegs):
 *    X: >0 kicks forward, <0 kicks backward
 *    Z: spreads legs sideways (Abduction)
 *
 *  KNEES (Legs):
 *    X: <0 bends the knee naturally backwards.
 *
 * Usage: paste individual sendPose() calls into the browser console.
 */

const DEG = Math.PI / 180;

function sendPose(name, jointOverrides, programSequence = []) {
  console.log(`[DIAGNOSTIC] Pose: "${name}"`);
  window.dispatchEvent(new CustomEvent('synthia:action', {
    detail: { jointOverrides, programSequence }
  }));
}

// ─── RESET ──────────────────────────────────────────────────────────────────
// Always run this first to return to T-pose before each test.
sendPose("RESET: T-Pose", {}, ["upright_preset"]);

// ─── TIER 1: SINGLE AXIS ISOLATION ──────────────────────────────────────────

// HEAD — X axis (Pitch)
// Expected: head nods forward (chin tilts down toward chest)
sendPose("Head: Pitch Forward", { 'mixamorighead': 30 * DEG });

// SPINE — X axis (Pitch)
// Expected: torso leans forward from the hips, upper body forward
sendPose("Spine: Pitch Forward", {
  'mixamorigspine': 15 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorigspine2': 5 * DEG,
});

// RIGHT ARM — X axis only (Lower to side)
// Expected: right arm lowers from T-pose to hang at the hip
sendPose("Right Arm: Lower to Side (X=70)", { 'mixamorigrightarm': [70 * DEG, 0, 0] });

// RIGHT ARM — Z axis only (Swing Forward)
// Expected: right arm swings FORWARD from T-pose (pointing straight ahead)
sendPose("Right Arm: Swing Forward (Z=-90)", { 'mixamorigrightarm': [0, 0, -90 * DEG] });

// RIGHT ELBOW — X axis (Flexion)
// Expected: right arm is at side, elbow bends up 90°
sendPose("Right Elbow: 90° Flex", {
  'mixamorigrightarm': [70 * DEG, 0, 0],
  'mixamorigrightforearm': -90 * DEG
});

// LEFT ARM — Z axis only (Swing Forward)
// Expected: left arm swings FORWARD from T-pose
sendPose("Left Arm: Swing Forward (Z=90)", { 'mixamorigleftarm': [0, 0, 90 * DEG] });

// LEFT ELBOW — X axis (Flexion)
// Expected: left arm at side, elbow bends up 90°
sendPose("Left Elbow: 90° Flex", {
  'mixamorigleftarm': [70 * DEG, 0, 0],
  'mixamorigleftforearm': -90 * DEG
});

// RIGHT KNEE — X axis (Flexion)
// Expected: right knee bends backward (calf moves back, like taking a step)
sendPose("Right Knee: 90° Bend", { 'mixamorigrightleg': -90 * DEG });

// RIGHT HIP — X axis (Forward kick)
// Expected: right leg kicks forward from the hip
sendPose("Right Hip: Forward Kick (X=+45)", { 'mixamorigrightupleg': 45 * DEG });


// ─── TIER 2: COMPOUND NATURAL POSES ─────────────────────────────────────────

// Arms-at-sides rest stance (both arms lowered from T-pose)
sendPose("Natural Arms-Down Stance", {
  'mixamorigrightarm': [75 * DEG, 0, 0],
  'mixamorigleftarm':  [75 * DEG, 0, 0],
});

// Both arms raised overhead (like a victory pose)
sendPose("Arms Overhead", {
  'mixamorigrightarm': [-100 * DEG, 0, 0],
  'mixamorigleftarm':  [-100 * DEG, 0, 0],
});

// Reach forward with both arms (like reaching for something)
// Arms point straight ahead (X=0 to keep horizontal, Z to swing forward)
sendPose("Both Arms Reach Forward", {
  'mixamorigrightarm': [10 * DEG, 0, -80 * DEG], // Slight drop, swung forward
  'mixamorigleftarm':  [10 * DEG, 0,  80 * DEG],
  'mixamorigspine': 10 * DEG,
});

// Defensive Guard (boxing guard)
// Arms slightly lowered, swung forward, elbows bent 90 degrees up
sendPose("Defensive Guard", {
  'mixamorigrightarm': [20 * DEG, 0, -60 * DEG],
  'mixamorigleftarm':  [20 * DEG, 0,  60 * DEG],
  'mixamorigrightforearm': -100 * DEG,
  'mixamorigleftforearm':  -100 * DEG,
  'mixamorigspine': 5 * DEG,
  'mixamorighead': 10 * DEG,
});

// Wave (right hand high, wrist bent)
// Arm raised, elbow bent
sendPose("Wave Right Hand", {
  'mixamorigrightarm': [-30 * DEG, 0, 0], // Raised up
  'mixamorigrightforearm': -60 * DEG,      // Elbow bent
  'mixamorighead': [10 * DEG, -15 * DEG, 0],
});

// Crouch (parallel squat)
sendPose("Crouch / Squat", {
  'mixamorigspine': 15 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorigrightupleg': [70 * DEG, 0, -10 * DEG],
  'mixamorigleftupleg':  [70 * DEG, 0,  10 * DEG],
  'mixamorigrightleg': -110 * DEG,
  'mixamorigleftleg':  -110 * DEG,
  // Arms resting on knees (lowered and swung forward)
  'mixamorigrightarm': [50 * DEG, 0, -40 * DEG],
  'mixamorigleftarm':  [50 * DEG, 0,  40 * DEG],
  'mixamorigrightforearm': -30 * DEG,
  'mixamorigleftforearm': -30 * DEG,
});

// Thinking Pose (right hand near chin, head slightly bowed and tilted)
sendPose("Thinking Pose", {
  'mixamorighead': [15 * DEG, 0, -10 * DEG],
  // Right arm at chest level, swung forward, elbow sharply bent
  'mixamorigrightarm': [10 * DEG, 0, -60 * DEG],
  'mixamorigrightforearm': -120 * DEG,
  'mixamorigleftarm': [75 * DEG, 0, 0], // Left arm resting at side
  'mixamorigspine': 8 * DEG,
});


// ─── TIER 3: COMPLEX FULL-BODY ASYMMETRIC POSES ──────────────────────────────

// Superhero Landing (deep single-leg crouch, one arm forward, lean forward)
sendPose("Superhero Landing", {
  'mixamorigspine': 25 * DEG,
  'mixamorigspine1': 15 * DEG,
  'mixamorighead': -20 * DEG, // Look up
  // Right arm: bracing hand on knee (lowered and forward)
  'mixamorigrightarm': [40 * DEG, 0, -60 * DEG],
  'mixamorigrightforearm': -20 * DEG,
  // Left arm: swept back for balance (raised slightly, swung backward)
  'mixamorigleftarm': [10 * DEG, 0, -45 * DEG], // Left arm Z<0 is backward!
  // Right leg: deep crouch
  'mixamorigrightupleg': [80 * DEG, 0, -10 * DEG],
  'mixamorigrightleg': -130 * DEG,
  // Left leg: extended back / trailing
  'mixamorigleftupleg': [-10 * DEG, 0, 10 * DEG],
  'mixamorigleftleg': -30 * DEG,
});

// Sprint Start (explosive start position)
sendPose("Sprint Start", {
  'mixamorigspine': 20 * DEG,
  'mixamorigspine1': 10 * DEG,
  'mixamorighead': -10 * DEG,
  // Right arm swings FORWARD (Z < 0)
  'mixamorigrightarm': [0, 0, -60 * DEG],
  'mixamorigrightforearm': -80 * DEG,
  // Left arm swings BACKWARD (Z < 0)
  'mixamorigleftarm': [10 * DEG, 0, -60 * DEG], 
  'mixamorigleftforearm': -30 * DEG,
  // Legs: stride position
  'mixamorigrightupleg': [50 * DEG, 0, 0],
  'mixamorigrightleg': -40 * DEG,
  'mixamorigleftupleg': [-20 * DEG, 0, 0],
  'mixamorigleftleg': -60 * DEG,
});

// Stumble / Off-balance (spine twisted, arms flailing)
sendPose("Stumble", {
  'mixamorigspine': [-10 * DEG, 15 * DEG, 10 * DEG],
  'mixamorigspine1': [-5 * DEG, 10 * DEG, 5 * DEG],
  'mixamorighead': [20 * DEG, -20 * DEG, 0],
  // Flailing upward and randomly
  'mixamorigrightarm': [-50 * DEG, 0, -30 * DEG], // Raised, slightly forward
  'mixamorigleftarm': [-30 * DEG, 0, -40 * DEG],  // Raised, slightly backward
  'mixamorigrightforearm': -40 * DEG,
  'mixamorigleftforearm': -20 * DEG,
  'mixamorigleftupleg': [20 * DEG, 0, 5 * DEG],
  'mixamorigleftleg': -30 * DEG,
});

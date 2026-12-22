/**
 * Anatomical Vector Illustrations & Muscle-Intensity Hue Engine.
 * - Interactive Male / Female Front + Back SVG body picker for #library
 * - Vitruvian-style Front + Back muscle intensity overlay for 3D animations
 * - Textbook Bezier muscle geometry for all 18 canonical muscles (Male & Female)
 * - Zero external dependencies, browser-safe ES module
 */

import { getExerciseMetadata } from "./exercise-metadata.mjs";
import { CANONICAL_MUSCLE_IDS, MUSCLE_TAXONOMY } from "./science.mjs";

export const ANATOMY_SEX_OPTIONS = Object.freeze(["male", "female"]);

/**
 * Concise, unambiguous anatomical short names for HUD legends & compact tags
 * (prevents collisions like "Anterior Deltoids" vs "Anterior Core" -> "Anterior").
 */
export const MUSCLE_SHORT_LABELS = Object.freeze({
  finger_flexors: "Finger Flexors",
  forearm_extensors_pronators: "Forearms",
  lats_teres: "Lats",
  upper_back_scapular: "Upper Back",
  biceps_brachialis: "Biceps",
  pecs: "Pecs",
  anterior_delts: "Front Delts",
  lateral_posterior_delts: "Side/Rear Delts",
  triceps: "Triceps",
  core_anterior: "Abs",
  core_obliques: "Obliques",
  lower_back_erectors: "Lower Back",
  glutes: "Glutes",
  quads: "Quads",
  hamstrings: "Hamstrings",
  hip_flexors_adductors: "Hip Flexors",
  calves_achilles: "Calves",
  tibialis_foot: "Tibialis",
});

/**
 * Which figure view(s) visibly display each canonical muscle on the surface map.
 */
export const ANATOMY_MUSCLE_VIEWS = Object.freeze({
  pecs: "front",
  anterior_delts: "front",
  lateral_posterior_delts: "both",
  upper_back_scapular: "both",
  lats_teres: "both",
  biceps_brachialis: "front",
  triceps: "back",
  forearm_extensors_pronators: "both",
  finger_flexors: "front",
  core_anterior: "front",
  core_obliques: "both",
  lower_back_erectors: "back",
  glutes: "both",
  hip_flexors_adductors: "front",
  quads: "front",
  hamstrings: "back",
  calves_achilles: "both",
  tibialis_foot: "front",
});

export function getMuscleShortLabel(muscleId) {
  return MUSCLE_SHORT_LABELS[muscleId] || MUSCLE_TAXONOMY[muscleId]?.label || String(muscleId || "");
}

export function normalizeAnatomySex(value) {
  return String(value || "").toLowerCase() === "female" ? "female" : "male";
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmt(n) {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Continuous intensity [0..1] -> HSL color:
 * Piecewise-linear strictly monotonic hue curve for clear Primary vs Secondary contrast:
 * - Low (0.16..0.35): cool teal-cyan (~158 -> 119 deg)
 * - Moderate (0.36..0.55): mint-chartreuse to warm gold (~116 -> 58 deg)
 * - High (0.60..0.79): rich amber-orange (~51 -> 28 deg)
 * - Peak (0.80..1.00): vivid orange-coral to crimson (~27 -> 5 deg)
 */
const HUE_STOPS = [
  [0.0, 178],
  [0.2, 152],
  [0.4, 108],
  [0.52, 62],
  [0.68, 40],
  [0.84, 22],
  [1.0, 5],
];

function interpolateHue(t) {
  for (let i = 1; i < HUE_STOPS.length; i += 1) {
    const [t0, h0] = HUE_STOPS[i - 1];
    const [t1, h1] = HUE_STOPS[i];
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return Math.round(h0 + (h1 - h0) * f);
    }
  }
  return 5;
}

export function intensityToMuscleColor(intensity) {
  const t = clamp(Number(intensity) || 0, 0, 1);
  const hue = interpolateHue(t);
  const sat = Math.round(70 + t * 20);
  const light = Math.round(54 - t * 5);
  const opacity = Number((0.46 + t * 0.48).toFixed(2));
  const tier =
    t >= 0.8 ? "peak" : t >= 0.6 ? "high" : t >= 0.36 ? "moderate" : "low";
  return {
    hue,
    fill: `hsl(${hue} ${sat}% ${light}%)`,
    stroke: `hsl(${hue} ${Math.min(96, sat + 6)}% ${Math.max(28, light - 16)}%)`,
    opacity,
    tier,
  };
}

/**
 * Compute per-muscle normalized intensity [0..1] for an exercise based on:
 * - Primary (1.0x) vs Secondary (0.5x) role
 * - Exercise difficulty (1-10) & tissue demand (cnsDemand, eccentricLoad, tendonLoad)
 * - Active difficultyScalePct (-50..+50) and optional targetRpe (5..10)
 */
export function computeExerciseMuscleIntensities(
  exerciseOrId,
  { difficultyScalePct = 0, targetRpe = null } = {},
) {
  const id =
    typeof exerciseOrId === "string" ? exerciseOrId : exerciseOrId?.id || "";
  const meta = getExerciseMetadata(id) || {
    difficulty: 4,
    cnsDemand: 2,
    eccentricLoad: 2,
    tendonLoad: 2,
    primaryMuscles: Array.isArray(exerciseOrId?.primaryMuscles)
      ? exerciseOrId.primaryMuscles
      : [],
    secondaryMuscles: Array.isArray(exerciseOrId?.secondaryMuscles)
      ? exerciseOrId.secondaryMuscles
      : [],
  };

  const diffFactor = clamp(((meta.difficulty || 4) - 1) / 9, 0, 1);
  const tissueFactor = clamp(
    ((meta.cnsDemand || 2) +
      (meta.eccentricLoad || 2) +
      (meta.tendonLoad || 2)) /
      15,
    0,
    1,
  );
  const scaleShift = clamp((Number(difficultyScalePct) || 0) / 50, -1, 1) * 0.18;
  const rpeShift =
    targetRpe != null && Number.isFinite(Number(targetRpe))
      ? clamp((Number(targetRpe) - 7.5) / 2.5, -1, 1) * 0.1
      : 0;

  const baseDemand = clamp(
    0.46 + diffFactor * 0.34 + tissueFactor * 0.18 + scaleShift + rpeShift,
    0.25,
    1.0,
  );

  const muscles = {};
  const primary = Array.isArray(meta.primaryMuscles) ? meta.primaryMuscles : [];
  const secondary = Array.isArray(meta.secondaryMuscles)
    ? meta.secondaryMuscles
    : [];

  for (const mId of primary) {
    if (!CANONICAL_MUSCLE_IDS.includes(mId)) continue;
    const intensity = Number(clamp(baseDemand, 0.42, 1.0).toFixed(3));
    const label = MUSCLE_TAXONOMY[mId]?.label || mId;
    const shortLabel = getMuscleShortLabel(mId);
    muscles[mId] = {
      id: mId,
      role: "primary",
      intensity,
      label,
      shortLabel,
      color: intensityToMuscleColor(intensity),
    };
  }

  for (const mId of secondary) {
    if (!CANONICAL_MUSCLE_IDS.includes(mId) || muscles[mId]) continue;
    const intensity = Number(clamp(baseDemand * 0.52, 0.16, 0.58).toFixed(3));
    const label = MUSCLE_TAXONOMY[mId]?.label || mId;
    const shortLabel = getMuscleShortLabel(mId);
    muscles[mId] = {
      id: mId,
      role: "secondary",
      intensity,
      label,
      shortLabel,
      color: intensityToMuscleColor(intensity),
    };
  }

  const ranked = Object.values(muscles).sort((a, b) => {
    if (b.intensity !== a.intensity) return b.intensity - a.intensity;
    if (a.role !== b.role) return a.role === "primary" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
  return {
    exerciseId: id,
    difficulty: meta.difficulty || 4,
    muscles,
    ranked,
  };
}

/* ============================================================================
 * Bilateral Mirroring SVG Path Engine
 * Coordinates are defined once on the anatomical left side using horizontal
 * offset `dx >= 0` from figure centerline (`cx = 70` front, `cx = 220` back).
 * ========================================================================== */

function renderOneSide(cx, sign, cmds, close = true) {
  const parts = [];
  for (const cmd of cmds) {
    const op = cmd[0];
    if (op === "Z") {
      parts.push("Z");
      continue;
    }
    const coords = [];
    for (let i = 1; i < cmd.length; i += 2) {
      coords.push(`${fmt(cx + sign * cmd[i])},${fmt(cmd[i + 1])}`);
    }
    parts.push(`${op}${coords.join(" ")}`);
  }
  if (close && parts[parts.length - 1] !== "Z") parts.push("Z");
  return parts.join(" ");
}

function mirrorPair(cx, cmds, close = true) {
  return `${renderOneSide(cx, -1, cmds, close)} ${renderOneSide(cx, 1, cmds, close)}`;
}

function mirrorClosedCenter(cx, halfCmds) {
  const forward = renderOneSide(cx, -1, halfCmds, false);
  const segments = [];
  let cur = null;
  for (const cmd of halfCmds) {
    const op = cmd[0];
    if (op === "M") {
      cur = [cmd[1], cmd[2]];
    } else if (op === "L") {
      const end = [cmd[1], cmd[2]];
      segments.push({ op: "L", start: cur, end });
      cur = end;
    } else if (op === "Q") {
      const end = [cmd[3], cmd[4]];
      segments.push({ op: "Q", start: cur, cp: [cmd[1], cmd[2]], end });
      cur = end;
    } else if (op === "C") {
      const end = [cmd[5], cmd[6]];
      segments.push({
        op: "C",
        start: cur,
        cp1: [cmd[1], cmd[2]],
        cp2: [cmd[3], cmd[4]],
        end,
      });
      cur = end;
    }
  }
  const rev = [];
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const s = segments[i];
    if (s.op === "L") {
      rev.push(`L${fmt(cx + s.start[0])},${fmt(s.start[1])}`);
    } else if (s.op === "Q") {
      rev.push(
        `Q${fmt(cx + s.cp[0])},${fmt(s.cp[1])} ${fmt(cx + s.start[0])},${fmt(s.start[1])}`,
      );
    } else if (s.op === "C") {
      rev.push(
        `C${fmt(cx + s.cp2[0])},${fmt(s.cp2[1])} ${fmt(cx + s.cp1[0])},${fmt(s.cp1[1])} ${fmt(cx + s.start[0])},${fmt(s.start[1])}`,
      );
    }
  }
  return `${forward} ${rev.join(" ")} Z`;
}

function buildMaleHalfSilhouette(isBack) {
  return [
    ["M", 0, 10.0],
    // Cranium, cheek, jaw, muscular neck
    ["C", 6.8, 10.0, 11.2, 14.4, 11.0, 21.4],
    ["C", 10.8, 26.8, 9.2, 32.0, 6.8, 34.8],
    ["C", 6.6, 37.8, 7.1, 40.8, 7.9, 43.2],
    // Upper trap slope -> acromion -> rounded lateral deltoid
    ["C", 13.8, 45.2, 21.8, 46.8, 27.8, 49.5],
    ["C", 32.8, 51.8, 35.4, 56.8, 35.8, 64.0],
    // Outer upper arm -> brachioradialis forearm -> wrist
    ["C", 36.4, 72.5, 38.0, 81.5, 40.0, 91.0],
    ["C", 42.6, 98.5, 45.4, 107.0, 47.4, 116.5],
    // Anatomical position hand (natural thumb & fingers)
    ["C", 48.2, 119.4, 49.4, 121.6, 51.2, 123.8],
    ["C", 52.0, 124.8, 51.4, 126.2, 49.6, 125.8],
    ["C", 50.2, 129.4, 49.6, 134.4, 47.6, 135.6],
    ["C", 45.8, 136.4, 44.2, 133.8, 43.2, 129.6],
    ["C", 42.3, 126.2, 41.5, 122.4, 40.8, 118.8],
    // Inner forearm flexor belly -> antecubital crease -> inner upper arm -> axilla
    ["C", 38.2, 110.5, 35.4, 102.0, 33.0, 94.0],
    ["C", 30.8, 86.5, 28.6, 78.5, 26.2, 70.2],
    ["C", 25.0, 67.0, 23.6, 65.8, 22.8, 67.6],
    // Broad athletic lat/ribcage V-taper -> waist -> iliac crest -> hip
    ["C", 22.4, 74.8, 20.6, 82.8, 18.2, 90.8],
    ["C", 17.2, 94.2, 17.4, 98.4, 18.8, 103.6],
    ["C", 20.8, 109.6, 22.2, 115.8, 22.6, 123.5],
    // Sweeping outer thigh -> knee -> lateral gastroc -> lateral malleolus
    ["C", 23.0, 133.5, 22.2, 146.0, 20.4, 158.0],
    ["C", 19.2, 165.5, 18.6, 170.5, 19.0, 176.0],
    ["C", 20.6, 183.5, 20.8, 191.5, 18.6, 200.5],
    ["C", 17.0, 206.8, 16.4, 210.8, 16.8, 214.0],
    // Foot (front: natural slight forefoot turnout; back: heel/calcaneus contour)
    ...(isBack
      ? [
          ["C", 17.6, 217.5, 19.0, 220.4, 18.8, 222.6],
          ["C", 18.5, 224.2, 15.6, 224.6, 13.0, 224.3],
          ["C", 10.6, 224.0, 9.6, 222.6, 9.8, 220.2],
        ]
      : [
          ["C", 18.4, 217.6, 21.6, 220.4, 21.8, 222.6],
          ["C", 21.9, 224.3, 18.0, 224.9, 14.4, 224.4],
          ["C", 11.4, 224.0, 9.6, 222.8, 9.8, 220.4],
        ]),
    // Inner ankle -> lower medial gastroc -> medial knee -> inner thigh -> crotch
    ["C", 10.2, 216.5, 10.8, 212.8, 10.6, 209.0],
    ["C", 9.6, 201.5, 7.4, 193.0, 7.6, 184.5],
    ["C", 7.8, 178.5, 8.8, 173.5, 8.6, 168.5],
    ["C", 6.8, 158.0, 4.4, 145.0, 2.0, 132.5],
    ["C", 1.2, 129.8, 0.6, 128.8, 0, 128.8],
  ];
}

function buildFemaleHalfSilhouette(isBack) {
  return [
    ["M", 0, 11.8],
    // Sleeker cranium, softer jaw, slender neck
    ["C", 6.2, 11.8, 10.2, 16.0, 10.0, 22.8],
    ["C", 9.8, 28.0, 8.0, 33.0, 5.8, 35.6],
    ["C", 5.6, 38.4, 5.9, 41.4, 6.6, 44.0],
    // Graceful sloped traps -> narrower shoulders -> contoured deltoid
    ["C", 11.5, 46.0, 17.8, 47.8, 22.8, 50.5],
    ["C", 27.2, 52.6, 29.4, 57.4, 29.8, 64.2],
    // Athletic slender upper arm -> forearm -> wrist
    ["C", 30.6, 72.5, 32.4, 81.8, 34.4, 91.0],
    ["C", 37.0, 98.5, 39.8, 106.8, 41.8, 116.0],
    // Anatomical position hand
    ["C", 42.5, 118.9, 43.6, 121.0, 45.2, 123.2],
    ["C", 45.9, 124.2, 45.3, 125.5, 43.8, 125.1],
    ["C", 44.3, 128.5, 43.8, 133.2, 41.9, 134.3],
    ["C", 40.3, 135.0, 38.9, 132.6, 38.0, 128.6],
    ["C", 37.2, 125.4, 36.5, 121.8, 36.0, 118.2],
    // Inner forearm -> inner upper arm -> axilla
    ["C", 33.8, 110.2, 31.2, 101.8, 28.8, 93.8],
    ["C", 26.8, 86.5, 24.8, 78.5, 22.4, 70.5],
    ["C", 21.2, 67.5, 19.8, 66.4, 19.0, 68.2],
    // Ribcage -> defined athletic waist -> wider iliac/hip/glute flare
    ["C", 18.6, 74.8, 16.6, 82.8, 14.0, 91.0],
    ["C", 13.6, 94.6, 15.0, 99.4, 18.6, 105.2],
    ["C", 22.4, 111.0, 24.4, 117.6, 24.8, 125.5],
    // Natural outer thigh -> Q-angle taper to knee -> sculpted calf -> ankle
    ["C", 24.8, 135.5, 23.0, 147.8, 20.2, 159.5],
    ["C", 18.4, 166.5, 17.6, 171.0, 17.8, 176.2],
    ["C", 19.2, 183.5, 19.2, 191.5, 17.0, 200.5],
    ["C", 15.6, 206.8, 15.0, 210.8, 15.4, 214.0],
    // Foot
    ...(isBack
      ? [
          ["C", 16.2, 217.4, 17.4, 220.2, 17.2, 222.4],
          ["C", 17.0, 223.9, 14.6, 224.3, 12.2, 224.0],
          ["C", 10.2, 223.8, 9.2, 222.4, 9.4, 220.2],
        ]
      : [
          ["C", 16.8, 217.5, 19.6, 220.2, 19.8, 222.4],
          ["C", 19.9, 224.0, 16.6, 224.6, 13.4, 224.2],
          ["C", 10.6, 223.8, 9.2, 222.6, 9.4, 220.4],
        ]),
    // Inner leg -> crotch
    ["C", 9.8, 216.5, 10.4, 212.8, 10.2, 209.0],
    ["C", 9.2, 201.5, 7.4, 193.0, 7.6, 184.5],
    ["C", 7.8, 178.5, 8.6, 173.5, 8.2, 168.5],
    ["C", 6.4, 158.0, 4.0, 145.5, 1.8, 133.5],
    ["C", 1.0, 130.8, 0.5, 129.8, 0, 129.8],
  ];
}

/**
 * Distinct Male / Female Front & Back anatomical body silhouettes + subtle atlas guide lines.
 * ViewBox: 0 0 290 242 (Front cx=70, Back cx=220).
 */
function getSilhouettePaths(sex) {
  const isFemale = sex === "female";
  const halfFront = isFemale
    ? buildFemaleHalfSilhouette(false)
    : buildMaleHalfSilhouette(false);
  const halfBack = isFemale
    ? buildFemaleHalfSilhouette(true)
    : buildMaleHalfSilhouette(true);

  const FCX = 70;
  const BCX = 220;

  const clavOuter = isFemale ? 21.8 : 26.8;
  const clavY = isFemale ? 50.4 : 49.4;
  const patCx = isFemale ? 13.0 : 13.6;
  const scapOuter = isFemale ? 18.6 : 22.6;

  const frontGuides = [
    // Sternocleidomastoid V-lines on neck
    mirrorPair(FCX, [["M", 5.6, 37.2], ["Q", 3.4, 43.2, 1.4, 48.0]], false),
    // S-curved clavicles meeting suprasternal notch
    mirrorPair(
      FCX,
      [
        ["M", 1.8, clavY + 0.8],
        ["C", 7.5, clavY - 1.4, clavOuter * 0.65, clavY + 0.8, clavOuter, clavY - 0.5],
      ],
      false,
    ),
    // Sternum + linea alba centerline down to pubis
    `M${FCX},${fmt(clavY + 2.2)} L${FCX},119.5`,
    // Subtle costal arch (lower rib border)
    mirrorPair(
      FCX,
      [["M", 2.2, 74.5], ["Q", 8.8, 76.2, isFemale ? 14.0 : 17.2, 83.2]],
      false,
    ),
    // Navel landmark
    `M${FCX - 1.1},98.8 Q${FCX},100.2 ${FCX + 1.1},98.8`,
    // Subtle ASIS / inguinal ligament crease
    mirrorPair(
      FCX,
      [["M", isFemale ? 17.0 : 17.6, 108.5], ["Q", 11.2, 114.2, 4.2, 119.2]],
      false,
    ),
    // Patella (kneecap) oval contours
    mirrorPair(
      FCX,
      [
        ["M", patCx, 168.4],
        ["C", patCx + 2.6, 168.4, patCx + 3.0, 175.4, patCx, 175.6],
        ["C", patCx - 2.8, 175.4, patCx - 2.5, 168.4, patCx, 168.4],
      ],
      true,
    ),
    // Subtle anterior tibial crest line (keeps medial shin bone visually readable!)
    mirrorPair(
      FCX,
      [
        ["M", patCx - 0.6, 176.8],
        ["Q", patCx - 1.6, 194.0, patCx - 1.2, 211.0],
      ],
      false,
    ),
  ].join(" ");

  const backGuides = [
    // Occiput base / C7 landmark + central vertebral spinal furrow to sacrum
    `M${BCX - 4.2},${isFemale ? 38.8 : 37.8} Q${BCX},${isFemale ? 40.4 : 39.4} ${BCX + 4.2},${isFemale ? 38.8 : 37.8}`,
    `M${BCX},${isFemale ? 42.5 : 41.5} L${BCX},112.5`,
    // Scapular spines (paired diagonal ridges across upper back)
    mirrorPair(
      BCX,
      [
        ["M", 6.0, 57.6],
        ["Q", scapOuter * 0.56, 55.6, scapOuter - 1.0, 53.0],
      ],
      false,
    ),
    // Subtle iliac crest / sacral triangle cue
    mirrorPair(
      BCX,
      [["M", 2.8, 111.5], ["Q", 8.8, 108.5, isFemale ? 17.0 : 16.5, 108.0]],
      false,
    ),
    // Popliteal fossa knee creases (behind knees)
    mirrorPair(
      BCX,
      [["M", patCx - 3.6, 172.2], ["Q", patCx, 173.4, patCx + 3.6, 172.2]],
      false,
    ),
    // Achilles tendon & calcaneus outline cue
    mirrorPair(
      BCX,
      [
        ["M", patCx - 1.2, 206.0],
        ["L", patCx - 0.8, 220.2],
        ["M", patCx + 1.2, 206.0],
        ["L", patCx + 0.8, 220.2],
      ],
      false,
    ),
  ].join(" ");

  return {
    frontBody: mirrorClosedCenter(FCX, halfFront),
    backBody: mirrorClosedCenter(BCX, halfBack),
    frontGuides,
    backGuides,
  };
}

/**
 * Build ALL 18 canonical anatomical muscle regions across Front (cx=70) & Back (cx=220).
 * Every path is sculpted with smooth Bezier contours aligned >=99% INSIDE the Male/Female
 * silhouettes, with crisp inter-muscular grooves (0 overlap traps) and authentic multi-view mapping.
 */
function buildMuscleRegions(sex) {
  const f = sex === "female";
  const FCX = 70;
  const BCX = 220;

  // Upper torso / shoulder geometry
  const neckW = f ? 6.5 : 7.8;
  const trapY0 = f ? 43.4 : 42.4;
  const trapOutX = f ? 21.4 : 26.6;
  const trapOutY = f ? 49.4 : 48.6;

  // Deltopectoral groove & deltoid cap geometry (clean 1.2u separation between pecs & anterior delts!)
  const pecOuterX = f ? 15.6 : 19.2;
  const adMedX = f ? 17.6 : 21.6;
  const adLatX = f ? 24.4 : 29.8;
  const deltOuterX = f ? 29.0 : 34.8;
  const deltBotY = f ? 68.4 : 68.8;

  // Arm envelope strictly INSIDE the silhouette curve at every vertical station:
  // Male sil:   y=71 (26.5..36.2), y=82 (29.8..38.0), y=93 (32.8..40.2), y=105 (36.4..44.4), y=117 (40.5..47.4)
  // Female sil: y=71 (22.6..30.4), y=82 (25.8..32.5), y=93 (28.6..34.8), y=105 (32.1..38.8), y=117 (35.8..41.8)
  const armInTop = f ? 23.6 : 27.4;
  const armOutTop = f ? 29.4 : 35.0;
  const armInMid = f ? 26.8 : 30.8;
  const armOutMid = f ? 31.6 : 37.2;
  const armInElb = f ? 29.4 : 33.8;
  const armOutElb = f ? 33.6 : 39.2;

  // Forearm envelope strictly INSIDE silhouette (y=96..118)
  const faInTop = f ? 30.8 : 35.0;
  const faOutTop = f ? 35.0 : 40.4;
  const faInMid = f ? 33.8 : 38.0;
  const faOutMid = f ? 38.0 : 43.6;
  const faMidX = f ? 36.2 : 41.2; // diagonal radial/ulnar divider mid-forearm
  const faInWr = f ? 36.9 : 41.7;
  const faOutWr = f ? 40.6 : 46.1;

  // Hand palm + fingers strictly INSIDE silhouette (y=119..133.5)
  const hIn = f ? 37.8 : 42.4;
  const hOut = f ? 42.5 : 48.2;
  const hThumbX = f ? 44.1 : 49.8;
  const hTipX = f ? 41.4 : 46.9;
  const hTipY = f ? 132.4 : 133.6;

  // Chest / Torso
  const pecTopY = f ? 51.6 : 50.8;
  const pecBotY = f ? 70.2 : 70.4;
  const axillaX = f ? 18.6 : 22.4;

  // Core / Waist / Obliques
  const absW = f ? 7.6 : 9.2;
  const absBotW = f ? 6.2 : 7.4;
  const obInX = absW + 1.3;
  const obTopOutX = f ? 16.0 : 19.2;
  const obWaistX = f ? 13.4 : 16.8;
  const obHipX = f ? 17.6 : 18.5;

  // Lower body / Pelvis / Thigh / Knee / Calf / Shin
  const hipMaxX = f ? 24.0 : 21.8;
  const thighOutMid = f ? 22.8 : 21.6;
  const kneeOut = f ? 17.4 : 18.4;
  const kneeIn = f ? 8.6 : 9.2;
  const patCx = f ? 13.0 : 13.6;

  // ---- 1. PECS (Front) — clean sternal cleft, curved inferior border, crisp deltopectoral separation ----
  const pecsFront = mirrorPair(FCX, [
    ["M", 1.4, pecTopY + 1.2],
    ["C", 6.0, pecTopY - 0.6, pecOuterX * 0.72, pecTopY, pecOuterX, pecTopY + 2.2],
    ["C", pecOuterX + 1.0, pecTopY + 6.0, pecOuterX + 0.6, pecTopY + 11.4, pecOuterX - 0.8, pecBotY - 2.4],
    [
      "C",
      pecOuterX - 3.2,
      pecBotY + (f ? 2.2 : 0.9),
      f ? 6.4 : 7.2,
      pecBotY + (f ? 2.0 : 0.7),
      1.4,
      pecBotY - (f ? 2.0 : 1.0),
    ],
  ]);
  const pecsDetail = mirrorPair(
    FCX,
    [["M", 2.2, pecTopY + 5.8], ["Q", pecOuterX * 0.56, pecTopY + 5.0, pecOuterX - 0.6, pecTopY + 6.6]],
    false,
  );

  // ---- 2. ANTERIOR DELTS (Front) — zero overlap with pecs or lateral delts ----
  const anteriorDeltsFront = mirrorPair(FCX, [
    ["M", adMedX, pecTopY - 0.2],
    ["C", adMedX + 2.6, pecTopY - 0.8, adLatX - 0.6, pecTopY + 0.8, adLatX + 0.4, pecTopY + 4.4],
    ["C", adLatX + 1.4, pecTopY + 9.2, adLatX + 1.0, deltBotY - 3.4, adLatX - 0.6, deltBotY],
    ["C", adLatX - 2.8, deltBotY - 1.2, adMedX + 1.0, deltBotY - 5.2, adMedX + 0.2, pecTopY + 11.2],
    ["C", adMedX - 0.4, pecTopY + 6.4, adMedX - 0.4, pecTopY + 2.4, adMedX, pecTopY - 0.2],
  ]);

  // ---- 3. LATERAL & POSTERIOR DELTS (Front outer acromial cap + Back full lateral/spinal head) ----
  const lateralDeltsFront = mirrorPair(FCX, [
    ["M", adLatX + 1.2, pecTopY + 1.2],
    ["C", deltOuterX - 0.5, pecTopY + 2.8, deltOuterX + 0.2, pecTopY + 8.0, deltOuterX - 0.2, deltBotY - 3.4],
    ["C", deltOuterX - 0.8, deltBotY - 0.4, adLatX + 2.6, deltBotY + 1.2, adLatX + 0.8, deltBotY + 0.2],
    ["C", adLatX + 2.2, deltBotY - 3.8, adLatX + 2.2, pecTopY + 8.6, adLatX + 1.2, pecTopY + 1.2],
  ]);
  const posteriorDeltsBack = mirrorPair(BCX, [
    ["M", adMedX + 0.2, pecTopY - 0.2],
    ["C", adLatX + 1.2, pecTopY + 0.4, deltOuterX - 0.2, pecTopY + 4.4, deltOuterX - 0.2, deltBotY - 3.0],
    ["C", deltOuterX - 0.6, deltBotY + 0.8, adLatX + 1.6, deltBotY + 2.0, adLatX - 1.0, deltBotY + 0.2],
    ["C", adMedX + 2.4, deltBotY - 2.2, adMedX + 0.4, pecTopY + 11.2, adMedX + 0.2, pecTopY - 0.2],
  ]);

  // ---- 4. UPPER BACK & SCAPULAR STABILIZERS (Front upper trap ridge + Back kite trapezius & scapulae) ----
  const upperTrapsFront = mirrorPair(FCX, [
    ["M", neckW - 0.4, trapY0],
    ["C", neckW + 4.2, trapY0 + 2.6, trapOutX - 3.8, trapOutY - 1.2, trapOutX, trapOutY],
    ["C", trapOutX - 4.8, trapOutY + 0.6, neckW + 3.4, trapY0 + 5.8, neckW + 0.2, trapY0 + 4.6],
    ["C", neckW - 0.8, trapY0 + 3.2, neckW - 0.8, trapY0 + 1.4, neckW - 0.4, trapY0],
  ]);
  const upperBackKite = mirrorClosedCenter(BCX, [
    ["M", 0, trapY0 - 1.6],
    ["C", 3.6, trapY0 - 1.4, neckW - 0.4, trapY0 - 0.2, neckW + 0.6, trapY0 + 1.2],
    // Upper trapezius slope out to acromion
    ["C", neckW + 5.0, trapY0 + 3.2, trapOutX - 4.2, trapOutY - 1.0, adMedX - 1.0, pecTopY - 0.2],
    // Contoured posterior scapular / infraspinatus / teres minor lateral edge
    ["C", adMedX - 1.4, pecTopY + 5.4, adMedX - 0.6, 62.0, adMedX - 2.2, 66.8],
    // Lower trapezius diagonal V converging cleanly to T12
    ["C", adMedX - 5.8, 71.8, 6.2, 78.6, 0, 84.2],
  ]);
  const upperBackDetail = mirrorPair(
    BCX,
    [
      // Subtle medial scapular border & mid-trap contour
      ["M", 5.8, 56.8],
      ["Q", 6.2, 64.0, 9.6, 69.8],
    ],
    false,
  );

  // ---- 5. LATS & TERES MAJOR (Back sweeping V-wing + Front lateral under-axilla V-wing) ----
  const latsFrontWing = mirrorPair(FCX, [
    ["M", axillaX - 0.6, 67.8],
    ["C", axillaX - 0.8, 73.2, obTopOutX + 1.2, 79.4, obTopOutX - 0.4, 83.8],
    ["C", obTopOutX - 2.2, 80.8, pecOuterX - 0.6, 75.8, pecOuterX + 0.8, 71.2],
    ["C", pecOuterX + 2.0, 69.0, axillaX - 1.4, 67.4, axillaX - 0.6, 67.8],
  ]);
  const erectorsW = f ? 8.0 : 9.2;
  const latMedLumbar = erectorsW + 1.8; // clean 1.8u groove outside erector columns!
  const latsBack = mirrorPair(BCX, [
    ["M", axillaX - 0.8, 67.8],
    // Sweep laterally down ribcage tapering cleanly toward waist
    ["C", axillaX - 1.2, 74.8, obTopOutX + 0.4, 83.2, obWaistX + 0.2, 92.2],
    // Clean inferior thoracolumbar border (stays above back oblique flank!)
    ["C", obWaistX - 1.8, 97.4, latMedLumbar + 1.8, 101.6, latMedLumbar + 0.4, 102.2],
    // Medial border curving cleanly OUTSIDE lumbar erectors up toward T12
    ["C", latMedLumbar + 0.2, 96.4, latMedLumbar + 0.4, 90.0, 4.2, 85.4],
    // Upper medial border hugging the lower trapezius V up to teres major / posterior axilla
    ["C", 8.8, 80.4, adMedX - 4.4, 73.2, adMedX - 1.2, 68.4],
    ["C", adMedX + 0.6, 67.4, axillaX - 1.4, 67.0, axillaX - 0.8, 67.8],
  ]);

  // ---- 6. BICEPS & BRACHIALIS (Front anterior upper arm — 100% inside silhouette!) ----
  const bicepsFront = mirrorPair(FCX, [
    ["M", armInTop + 0.2, 71.0],
    ["C", armInTop + 2.6, 69.8, armOutTop - 0.6, 70.4, armOutTop - 0.4, 72.0],
    ["C", armOutMid + 0.2, 78.8, armOutMid + 0.8, 86.2, armOutElb - 0.4, 92.8],
    ["C", armOutElb - 1.8, 94.6, armInElb + 1.8, 94.6, armInElb + 0.4, 92.8],
    ["C", armInMid - 0.2, 85.8, armInTop - 0.4, 77.8, armInTop + 0.2, 71.0],
  ]);

  // ---- 7. TRICEPS BRACHII (Back posterior upper arm horseshoe — 100% inside silhouette!) ----
  const tricepsBack = mirrorPair(BCX, [
    ["M", armInTop + 0.2, 70.6],
    ["C", armInTop + 2.6, 70.2, armOutTop - 0.4, 71.0, armOutTop - 0.2, 72.6],
    ["C", armOutMid + 0.4, 79.2, armOutMid + 1.0, 86.4, armOutElb - 0.4, 93.4],
    ["C", armOutElb - 1.8, 95.0, armInElb + 1.8, 94.8, armInElb + 0.4, 92.8],
    ["C", armInMid - 0.2, 85.8, armInTop - 0.4, 77.8, armInTop + 0.2, 70.6],
  ]);
  const tricepsDetail = mirrorPair(
    BCX,
    [
      // Classic triceps horseshoe tendon arch above olecranon
      ["M", (armInMid + armOutMid) * 0.5, 76.0],
      ["Q", (armInMid + armOutMid) * 0.5 + 1.0, 81.6, (armInElb + armOutElb) * 0.5 - 0.6, 85.2],
      ["M", armInMid + 1.4, 86.8],
      ["Q", (armInElb + armOutElb) * 0.5, 83.6, armOutMid - 0.4, 87.2],
    ],
    false,
  );

  // ---- 8. FOREARM EXTENSORS & PRONATORS (Front lateral/radial brachioradialis + Back full dorsal forearm) ----
  const forearmExtFront = mirrorPair(FCX, [
    ["M", faOutTop - 0.6, 95.8],
    ["C", faOutMid + 0.3, 102.2, faOutWr - 0.1, 109.6, faOutWr - 0.1, 117.0],
    ["C", faOutWr - 0.8, 117.8, faOutWr - 1.5, 117.5, faOutWr - 1.7, 116.4],
    ["C", faMidX + 1.0, 109.0, faMidX - 0.8, 101.8, faOutTop - 2.2, 96.6],
  ]);
  const forearmExtBack = mirrorPair(BCX, [
    ["M", faInTop + 0.2, 96.4],
    ["C", faInTop + 2.4, 95.4, faOutTop - 0.4, 95.8, faOutTop, 97.6],
    ["C", faOutMid + 0.4, 104.0, faOutWr - 0.2, 110.8, faOutWr - 0.2, 118.2],
    ["C", faOutWr - 1.8, 119.4, faInWr + 1.8, 119.4, faInWr + 0.2, 118.2],
    ["C", faInMid - 0.2, 111.0, faInTop - 0.4, 103.6, faInTop + 0.2, 96.4],
  ]);

  // ---- 9. FINGER FLEXORS (Front anterior/palmar/ulnar forearm belly + palmar hand/fingers — 100% inside!) ----
  const fingerFlexorsFront = mirrorPair(FCX, [
    // Anterior-ulnar forearm flexor belly (FDS/FDP)
    ["M", faInTop + 0.2, 96.4],
    ["C", faInTop + 1.8, 96.0, faMidX - 2.2, 99.0, faMidX - 1.0, 106.4],
    ["C", faMidX + 0.1, 111.6, faOutWr - 3.1, 116.0, faOutWr - 2.6, 118.8],
    // Carpal tunnel into open palm, thumb pad, and fingers (cleanly inside hand silhouette!)
    ["C", hOut - 1.0, 120.6, hThumbX - 0.4, 122.4, hThumbX - 0.2, 124.2],
    ["C", hThumbX - 0.8, 125.2, hOut - 0.4, 124.8, hOut - 0.2, 126.8],
    ["C", hOut - 0.4, 130.0, hTipX + 0.8, hTipY - 0.2, hTipX - 0.4, hTipY + 0.2],
    ["C", hTipX - 2.0, hTipY, hIn + 1.4, 129.8, hIn + 0.4, 125.0],
    ["C", hIn - 0.2, 122.2, faInWr - 0.1, 120.0, faInWr + 0.2, 117.8],
    ["C", faInMid - 0.2, 110.8, faInTop - 0.4, 103.4, faInTop + 0.2, 96.4],
  ]);

  // ---- 10. ANTERIOR CORE / RECTUS ABDOMINIS (Front sculpted paired columns) ----
  const coreAnteriorFront = mirrorPair(FCX, [
    ["M", 1.2, 74.2],
    ["C", 3.6, 73.6, absW - 1.4, 74.2, absW, 76.2],
    ["C", absW + 0.4, 79.8, absW - 0.2, 83.2, absW - 0.6, 85.4],
    ["C", absW + 0.1, 88.8, absW - 0.4, 93.0, absW - 1.0, 95.8],
    ["C", absW - 0.4, 99.6, absW - 1.0, 104.2, absBotW + 0.4, 108.4],
    ["C", absBotW - 0.6, 113.2, 4.2, 117.6, 1.2, 119.0],
    ["L", 1.2, 74.2],
  ]);
  const coreDetail = mirrorPair(
    FCX,
    [
      ["M", 1.8, 84.8],
      ["Q", absW * 0.54, 85.4, absW - 0.8, 85.0],
      ["M", 1.8, 95.4],
      ["Q", absW * 0.52, 96.0, absW - 1.2, 95.4],
      ["M", 1.8, 106.2],
      ["Q", absBotW * 0.54, 106.8, absBotW + 0.2, 106.4],
    ],
    false,
  );

  // ---- 11. OBLIQUES (Front sweeping flank + Back narrow lateral waist flank — zero lat overlap!) ----
  const obliquesFront = mirrorPair(FCX, [
    ["M", obInX, 76.4],
    ["C", obInX + 3.0, 77.2, obTopOutX - 1.0, 82.0, obTopOutX - 0.6, 86.6],
    ["C", obWaistX + 0.2, 91.6, obWaistX + 0.1, 96.6, obHipX - 0.4, 104.4],
    ["C", obHipX - 2.6, 108.4, obInX + 2.8, 112.0, obInX - 0.6, 112.4],
    ["C", obInX - 0.2, 101.8, obInX + 0.4, 89.2, obInX, 76.4],
  ]);
  const obliquesBackFlank = mirrorPair(BCX, [
    ["M", obWaistX + 0.4, 95.4],
    ["C", obWaistX + 1.0, 99.0, obHipX + 0.2, 102.6, obHipX + 0.2, 105.6],
    ["C", obHipX - 2.6, 106.4, latMedLumbar + 1.4, 106.0, latMedLumbar + 0.8, 104.6],
    ["C", latMedLumbar + 2.4, 102.2, obWaistX - 1.0, 99.0, obWaistX + 0.4, 95.4],
  ]);

  // ---- 12. LOWER BACK ERECTORS (Back paired lumbar columns — clean spinal furrow & zero lat overlap!) ----
  const erectorsBack = mirrorPair(BCX, [
    ["M", 1.4, 86.8],
    ["C", 4.4, 87.2, erectorsW - 1.0, 89.4, erectorsW, 93.0],
    ["C", erectorsW + 0.4, 98.0, erectorsW + 0.2, 103.6, erectorsW - 0.8, 107.6],
    ["C", erectorsW - 3.0, 109.2, 4.2, 111.0, 1.4, 111.4],
    ["L", 1.4, 86.8],
  ]);

  // ---- 13. GLUTES (Back Maximus + Medius + Front subtle lateral glute medius edge) ----
  const gluteSubY = f ? 135.4 : 133.4;
  const glutesBack = mirrorPair(BCX, [
    ["M", 1.3, 112.8],
    ["C", 6.2, 110.2, 13.2, 107.6, obHipX + 1.0, 107.6],
    ["C", hipMaxX + 0.2, 112.4, hipMaxX + 0.4, 120.2, hipMaxX - 0.2, 128.4],
    ["C", hipMaxX - 2.2, gluteSubY + 0.6, 10.6, gluteSubY + 1.6, 1.8, gluteSubY - 2.6],
    ["C", 1.2, 127.0, 1.2, 119.5, 1.3, 112.8],
  ]);
  const gluteMedFront = mirrorPair(FCX, [
    ["M", obHipX + 0.2, 106.8],
    ["C", hipMaxX - 0.4, 111.0, hipMaxX + 0.2, 117.0, hipMaxX - 0.2, 122.4],
    ["C", hipMaxX - 2.6, 121.6, obHipX + 0.2, 117.4, obHipX - 1.0, 113.4],
    ["C", obHipX - 1.4, 110.6, obHipX - 0.6, 108.0, obHipX + 0.2, 106.8],
  ]);

  // ---- 14. HIP FLEXORS & ADDUCTORS (Front inguinal hip flexor crease + medial thigh adductor fan) ----
  const hipFlexorsFront = mirrorPair(FCX, [
    ["M", obHipX - 1.8, 110.8],
    ["C", obHipX - 1.0, 115.2, (f ? 13.8 : 13.4), 120.6, (f ? 11.4 : 11.2), 126.4],
    ["C", (f ? 9.8 : 9.8), 135.4, (f ? 8.8 : 9.0), 145.6, (f ? 7.6 : 7.8), 153.6],
    ["C", 5.8, 150.6, 3.8, 141.6, 2.2, 131.6],
    ["C", 1.6, 127.6, 2.2, 123.4, 4.6, 120.0],
    ["C", 8.2, 117.2, obHipX - 4.8, 113.2, obHipX - 1.8, 110.8],
  ]);

  // ---- 15. QUADRICEPS (Front rectus femoris + vastus lateralis + VMO teardrop with patella cutout!) ----
  const quadsFront = mirrorPair(FCX, [
    ["M", hipMaxX - 0.4, 124.0],
    ["C", thighOutMid + 1.0, 134.5, thighOutMid + 0.2, 147.0, kneeOut + 1.0, 159.4],
    ["C", kneeOut + 0.2, 163.8, kneeOut - 0.4, 167.2, patCx + 3.4, 168.4],
    // Crisp arched patella (kneecap) cutout
    ["C", patCx + 2.2, 166.2, patCx - 2.0, 166.2, patCx - 3.4, 168.8],
    // Lower-medial VMO teardrop
    ["C", kneeIn + 0.4, 168.6, kneeIn - 0.8, 164.6, kneeIn - 0.8, 158.8],
    ["C", (f ? 9.4 : 9.6), 148.6, (f ? 10.6 : 10.6), 136.6, (f ? 12.6 : 12.4), 126.6],
    ["C", (f ? 15.4 : 15.2), 122.4, hipMaxX - 3.2, 122.2, hipMaxX - 0.4, 124.0],
  ]);
  const quadsDetail = mirrorPair(
    FCX,
    [
      // Subtle rectus femoris / vastus lateralis & VMO separation contours
      ["M", patCx + 2.6, 128.0],
      ["Q", patCx + 4.0, 146.0, patCx + 2.4, 163.5],
      ["M", patCx - 1.2, 132.0],
      ["Q", patCx - 2.4, 149.0, patCx - 2.2, 164.0],
    ],
    false,
  );

  // ---- 16. HAMSTRINGS (Back biceps femoris + semitendinosus/membranosus with popliteal cutout!) ----
  const hamstringsBack = mirrorPair(BCX, [
    ["M", hipMaxX - 1.0, gluteSubY + 0.8],
    ["C", thighOutMid + 0.6, 145.6, thighOutMid - 0.6, 155.8, kneeOut + 0.6, 166.8],
    ["C", kneeOut - 0.6, 170.2, patCx + 3.2, 170.8, patCx + 2.6, 169.4],
    // Arched popliteal fossa cutout behind knee
    ["C", patCx + 1.2, 166.2, patCx - 1.4, 166.2, patCx - 2.8, 169.4],
    ["C", kneeIn + 0.4, 170.8, kneeIn - 0.4, 169.2, kneeIn - 0.8, 165.6],
    ["C", 5.8, 154.6, 4.0, 144.6, 3.0, gluteSubY + 0.2],
    ["C", 9.6, gluteSubY + 2.8, hipMaxX - 4.8, gluteSubY + 2.4, hipMaxX - 1.0, gluteSubY + 0.8],
  ]);
  const hamstringsDetail = mirrorPair(
    BCX,
    [
      // Subtle biceps femoris (lateral) vs semitendinosus (medial) division
      ["M", patCx, gluteSubY + 4.6],
      ["Q", patCx + 0.4, 154.0, patCx - 0.2, 165.5],
    ],
    false,
  );

  // ---- 17. CALVES & ACHILLES (Back twin gastroc heads w/ lower medial head + soleus + Achilles; Front medial gastroc edge) ----
  const calfOut = f ? 18.6 : 20.0;
  const calfIn = f ? 8.0 : 8.0;
  const calvesBack = mirrorPair(BCX, [
    ["M", patCx + 1.0, 176.4],
    ["C", calfOut - 1.2, 176.6, calfOut + 0.4, 181.8, calfOut, 188.8],
    ["C", calfOut - 0.8, 195.8, calfOut - 2.4, 202.4, patCx + 2.4, 208.2],
    ["C", patCx + 1.6, 212.6, patCx + 1.8, 217.2, patCx + 2.0, 220.8],
    ["C", patCx + 0.8, 222.2, patCx - 0.8, 222.2, patCx - 2.0, 220.8],
    ["C", patCx - 1.8, 217.2, patCx - 1.6, 212.6, patCx - 2.4, 208.2],
    // Lower medial soleus & distinctly lower medial gastroc belly!
    ["C", calfIn + 1.6, 202.8, calfIn - 0.2, 196.4, calfIn, 189.2],
    ["C", calfIn + 0.2, 182.2, calfIn + 2.2, 177.0, patCx - 1.0, 176.4],
    ["C", patCx - 0.4, 178.4, patCx + 0.4, 178.4, patCx + 1.0, 176.4],
  ]);
  const calvesFrontEdge = mirrorPair(FCX, [
    ["M", calfIn + 1.6, 180.0],
    ["C", calfIn + 0.2, 184.4, calfIn - 0.2, 191.2, calfIn + 1.0, 198.2],
    ["C", calfIn + 2.2, 201.4, calfIn + 3.2, 201.4, calfIn + 3.2, 198.2],
    ["C", calfIn + 2.8, 191.4, calfIn + 2.6, 184.6, calfIn + 1.6, 180.0],
  ]);
  const calfDetail = mirrorPair(
    BCX,
    [
      ["M", patCx, 178.4],
      ["Q", patCx - 0.4, 186.5, patCx - 0.2, 193.5],
      ["M", patCx - 0.2, 193.5],
      ["Q", patCx + 2.6, 195.8, calfOut - 1.4, 194.2],
      ["M", patCx - 0.2, 193.5],
      ["Q", patCx - 2.6, 197.4, calfIn + 1.4, 197.4],
    ],
    false,
  );

  // ---- 18. TIBIALIS & INTRINSIC FOOT (Front anterior-lateral shin belly + dorsal foot extensor zone) ----
  const tibOuter = f ? 18.4 : 19.8;
  const tibMed = patCx - 0.6;
  const tibialisFront = mirrorPair(FCX, [
    ["M", tibMed + 0.8, 177.6],
    ["C", tibOuter - 1.4, 178.0, tibOuter + 0.2, 183.6, tibOuter - 0.4, 191.6],
    ["C", tibOuter - 1.4, 199.4, patCx + 2.6, 206.4, patCx + 1.4, 211.2],
    ["C", patCx + 0.2, 212.0, tibMed - 0.4, 211.2, tibMed, 208.4],
    ["C", tibMed - 0.4, 199.2, tibMed - 0.2, 187.4, tibMed + 0.8, 177.6],
    ["Z"],
    ["M", patCx - 1.2, 214.2],
    ["C", patCx + 1.4, 213.6, patCx + 3.4, 215.6, (f ? 18.6 : 20.6), 220.4],
    ["C", (f ? 19.0 : 21.0), 222.6, (f ? 15.8 : 17.4), 223.6, (f ? 12.6 : 13.6), 223.2],
    ["C", (f ? 10.6 : 11.2), 222.6, (f ? 10.2 : 10.6), 220.6, patCx - 1.2, 214.2],
  ]);

  return [
    { id: "upper_back_scapular", view: "both", d: `${upperTrapsFront} ${upperBackKite}`, detail: upperBackDetail },
    { id: "pecs", view: "front", d: pecsFront, detail: pecsDetail },
    { id: "anterior_delts", view: "front", d: anteriorDeltsFront },
    { id: "lateral_posterior_delts", view: "both", d: `${lateralDeltsFront} ${posteriorDeltsBack}` },
    { id: "lats_teres", view: "both", d: `${latsFrontWing} ${latsBack}` },
    { id: "biceps_brachialis", view: "front", d: bicepsFront },
    { id: "triceps", view: "back", d: tricepsBack, detail: tricepsDetail },
    { id: "forearm_extensors_pronators", view: "both", d: `${forearmExtFront} ${forearmExtBack}` },
    { id: "finger_flexors", view: "front", d: fingerFlexorsFront },
    { id: "core_anterior", view: "front", d: coreAnteriorFront, detail: coreDetail },
    { id: "core_obliques", view: "both", d: `${obliquesFront} ${obliquesBackFlank}` },
    { id: "lower_back_erectors", view: "back", d: erectorsBack },
    { id: "glutes", view: "both", d: `${gluteMedFront} ${glutesBack}` },
    { id: "hip_flexors_adductors", view: "front", d: hipFlexorsFront },
    { id: "quads", view: "front", d: quadsFront, detail: quadsDetail },
    { id: "hamstrings", view: "back", d: hamstringsBack, detail: hamstringsDetail },
    { id: "calves_achilles", view: "both", d: `${calvesFrontEdge} ${calvesBack}`, detail: calfDetail },
    { id: "tibialis_foot", view: "front", d: tibialisFront },
  ];
}

function normalizeMuscleCountEntry(raw) {
  if (raw && typeof raw === "object") {
    const primary = Number(raw.primary ?? 0);
    const secondary = Number(raw.secondary ?? 0);
    const total = Number(raw.total ?? primary + secondary);
    return { total, primary, secondary, hasBreakdown: true };
  }
  const total = Number(raw ?? 0);
  return { total, primary: total, secondary: 0, hasBreakdown: false };
}

/**
 * Interactive Front + Back Male/Female muscle picker for the Exercise Library.
 * Accepts either numeric `muscleCounts[id]` or `{ total, primary, secondary }`.
 */
export function renderLibraryAnatomyPickerSVG({
  sex = "male",
  selectedMuscles = [],
  muscleCounts = {},
  roleFilter = "all",
} = {}) {
  const normSex = normalizeAnatomySex(sex);
  const selectedSet = new Set(Array.isArray(selectedMuscles) ? selectedMuscles : []);
  const sil = getSilhouettePaths(normSex);
  const regions = buildMuscleRegions(normSex);

  const regionsSvg = regions
    .map((reg) => {
      const label = MUSCLE_TAXONOMY[reg.id]?.label || reg.id;
      const shortLabel = getMuscleShortLabel(reg.id);
      const countInfo = normalizeMuscleCountEntry(muscleCounts?.[reg.id]);
      const shownCount =
        roleFilter === "primary" && countInfo.hasBreakdown
          ? countInfo.primary
          : countInfo.total;
      const isSelected = selectedSet.has(reg.id);
      const isEmpty = countInfo.hasBreakdown && shownCount === 0;
      const countDesc = countInfo.hasBreakdown
        ? `${countInfo.primary} primary · ${countInfo.secondary} secondary`
        : `${shownCount} exercises`;
      const detailPath = reg.detail
        ? `<path class="anatomy-muscle-detail" d="${reg.detail}" pointer-events="none" />`
        : "";
      return `<g class="anatomy-muscle-region${isSelected ? " is-selected" : ""}${isEmpty ? " is-empty" : ""}" data-anatomy-muscle="${escapeXml(reg.id)}" data-selected="${isSelected ? "true" : "false"}" data-muscle-label="${escapeXml(label)}" data-muscle-short="${escapeXml(shortLabel)}" data-count-total="${countInfo.total}" data-count-primary="${countInfo.primary}" data-count-secondary="${countInfo.secondary}" role="button" tabindex="0" aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeXml(label)} (${escapeXml(countDesc)})">
        <title>${escapeXml(label)} · ${escapeXml(countDesc)}</title>
        <path class="anatomy-muscle-fill" d="${reg.d}" />
        ${detailPath}
      </g>`;
    })
    .join("");

  return `<svg class="anatomy-picker-svg" viewBox="0 0 290 242" data-sex="${normSex}" role="group" aria-label="Interactive ${normSex} muscle selector (front and back)">
    <g class="anatomy-guides" fill="none" stroke="currentColor" stroke-width="0.65" opacity="0.14">
      <circle cx="70" cy="118" r="109" stroke-dasharray="2 3" />
      <circle cx="220" cy="118" r="109" stroke-dasharray="2 3" />
      <line x1="70" y1="6" x2="70" y2="228" />
      <line x1="220" y1="6" x2="220" y2="228" />
    </g>
    <g class="anatomy-silhouettes">
      <path class="anatomy-body-outline" d="${sil.frontBody}" />
      <path class="anatomy-body-outline" d="${sil.backBody}" />
    </g>
    <g class="anatomy-atlas-lines" fill="none" pointer-events="none">
      <path d="${sil.frontGuides}" />
      <path d="${sil.backGuides}" />
    </g>
    <g class="anatomy-muscles-layer">
      ${regionsSvg}
    </g>
    <text class="anatomy-view-label" x="70" y="238" text-anchor="middle">FRONT</text>
    <text class="anatomy-view-label" x="220" y="238" text-anchor="middle">BACK</text>
  </svg>`;
}

/**
 * Vitruvian-style Front + Back muscle intensity overlay for 3D exercise animations.
 * Colors each active muscle with intensity-to-hue mapping (teal -> gold -> amber -> coral-crimson)
 * with crisp Primary vs Secondary weight distinction and clean anatomical short labels.
 */
export function renderVitruvianMuscleOverlaySVG(
  exerciseOrId,
  { sex = "male", difficultyScalePct = 0, targetRpe = null, compact = false } = {},
) {
  const normSex = normalizeAnatomySex(sex);
  const { muscles, ranked, difficulty } = computeExerciseMuscleIntensities(exerciseOrId, {
    difficultyScalePct,
    targetRpe,
  });
  const sil = getSilhouettePaths(normSex);
  const regions = buildMuscleRegions(normSex);

  const regionsSvg = regions
    .map((reg) => {
      const hit = muscles[reg.id];
      if (!hit) {
        return `<path class="vitruvian-muscle-idle" data-muscle="${escapeXml(reg.id)}" d="${reg.d}" />`;
      }
      const { fill, stroke, opacity, tier } = hit.color;
      const isPrimary = hit.role === "primary";
      const fillOp = isPrimary
        ? Number(clamp(opacity + 0.08, 0.72, 0.96).toFixed(2))
        : Number(clamp(opacity * 0.84, 0.42, 0.68).toFixed(2));
      const strokeW = isPrimary ? "0.95" : "0.6";
      const detail = reg.detail
        ? `<path class="vitruvian-muscle-detail" d="${reg.detail}" stroke="${stroke}" stroke-width="0.45" fill="none" opacity="${isPrimary ? "0.46" : "0.26"}" pointer-events="none" />`
        : "";
      return `<path class="vitruvian-muscle-active is-${hit.role}" data-muscle="${escapeXml(reg.id)}" data-role="${hit.role}" data-intensity="${hit.intensity.toFixed(2)}" data-tier="${tier}" d="${reg.d}" fill="${fill}" fill-opacity="${fillOp}" stroke="${stroke}" stroke-width="${strokeW}">
        <title>${escapeXml(hit.label)} (${hit.role}) · ${Math.round(hit.intensity * 100)}% intensity</title>
      </path>${detail}`;
    })
    .join("");

  const topSummary = ranked
    .slice(0, compact ? 2 : 3)
    .map((m) => `${m.shortLabel || getMuscleShortLabel(m.id)} ${Math.round(m.intensity * 100)}%`)
    .join(" · ");

  return `<div class="vitruvian-hud-inner${compact ? " is-compact" : ""}" data-sex="${normSex}" data-difficulty="${difficulty}">
    <svg class="vitruvian-muscle-svg" viewBox="0 0 290 242" role="img" aria-label="Vitruvian ${normSex} muscle activation map (front and back)">
      <g class="vitruvian-geometry" fill="none" stroke="currentColor" stroke-width="0.6" opacity="0.22">
        <circle cx="145" cy="118" r="114" />
        <rect x="31" y="10" width="228" height="216" rx="2" stroke-dasharray="2 2.5" />
        <line x1="145" y1="6" x2="145" y2="230" opacity="0.5" />
        <line x1="28" y1="118" x2="262" y2="118" opacity="0.32" />
      </g>
      <g class="vitruvian-silhouettes">
        <path class="vitruvian-body-outline" d="${sil.frontBody}" />
        <path class="vitruvian-body-outline" d="${sil.backBody}" />
      </g>
      <g class="vitruvian-atlas-lines" fill="none" pointer-events="none">
        <path d="${sil.frontGuides}" />
        <path d="${sil.backGuides}" />
      </g>
      <g class="vitruvian-muscles-layer">
        ${regionsSvg}
      </g>
      <text class="vitruvian-view-label" x="70" y="238" text-anchor="middle">FRONT</text>
      <text class="vitruvian-view-label" x="220" y="238" text-anchor="middle">BACK</text>
    </svg>
    <div class="vitruvian-legend">
      <div class="vitruvian-scale-bar" aria-hidden="true"></div>
      <div class="vitruvian-scale-labels">
        <span>Low</span>
        <span title="${escapeXml(topSummary)}">${escapeXml(topSummary || `Diff ${difficulty}/10`)}</span>
        <span>Peak</span>
      </div>
    </div>
  </div>`;
}

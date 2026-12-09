/**
 * Anatomical Vector Illustrations & Muscle-Intensity Hue Engine.
 * - Interactive Male / Female Front + Back SVG body picker for #library
 * - Vitruvian-style Front + Back muscle intensity overlay for 3D animations
 * - Zero external dependencies, browser-safe ES module
 */

import { getExerciseMetadata } from "./exercise-metadata.mjs";
import { CANONICAL_MUSCLE_IDS, MUSCLE_TAXONOMY } from "./science.mjs";

export const ANATOMY_SEX_OPTIONS = Object.freeze(["male", "female"]);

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

/**
 * Continuous intensity [0..1] -> HSL color:
 * - Low (0.15): cool teal-cyan (~150 deg)
 * - Moderate (0.50): warm chartreuse/gold (~90 deg -> 58 deg)
 * - High (0.78): amber-orange (~43 deg)
 * - Peak (1.00): vivid coral-crimson (~6 deg)
 */
export function intensityToMuscleColor(intensity) {
  const t = clamp(Number(intensity) || 0, 0, 1);
  const hue = Math.round(175 - t * 169);
  const sat = Math.round(72 + t * 16);
  const light = Math.round(54 - t * 4);
  const opacity = Number((0.46 + t * 0.48).toFixed(2));
  const tier =
    t >= 0.8 ? "peak" : t >= 0.6 ? "high" : t >= 0.36 ? "moderate" : "low";
  return {
    hue,
    fill: `hsl(${hue} ${sat}% ${light}%)`,
    stroke: `hsl(${hue} ${Math.min(96, sat + 8)}% ${Math.max(30, light - 14)}%)`,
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
    muscles[mId] = {
      id: mId,
      role: "primary",
      intensity,
      label,
      color: intensityToMuscleColor(intensity),
    };
  }

  for (const mId of secondary) {
    if (!CANONICAL_MUSCLE_IDS.includes(mId) || muscles[mId]) continue;
    const intensity = Number(clamp(baseDemand * 0.52, 0.16, 0.58).toFixed(3));
    const label = MUSCLE_TAXONOMY[mId]?.label || mId;
    muscles[mId] = {
      id: mId,
      role: "secondary",
      intensity,
      label,
      color: intensityToMuscleColor(intensity),
    };
  }

  const ranked = Object.values(muscles).sort((a, b) => b.intensity - a.intensity);
  return {
    exerciseId: id,
    difficulty: meta.difficulty || 4,
    muscles,
    ranked,
  };
}

/**
 * Distinct Male / Female Front & Back anatomical body silhouettes + muscle regions.
 * ViewBox per figure: 0..140 (Front at x=0..140, Back at x=150..290 -> total 290x236).
 */
function getSilhouettePaths(sex) {
  if (sex === "female") {
    return {
      // Narrower shoulders, contoured waist, curved iliac/hip/glute silhouette
      frontBody:
        "M70,12 C62,12 57,18 57,26 C57,33 61,38 65,40 L63,46 C50,49 41,55 37,66 L26,101 L20,124 C19,128 24,130 27,126 L35,103 L43,75 L46,91 C47,99 51,105 49,114 C44,125 41,137 42,150 L45,190 L48,220 C49,224 55,224 57,220 L59,188 L64,152 L70,145 L76,152 L81,188 L83,220 C85,224 91,224 92,220 L95,190 L98,150 C99,137 96,125 91,114 C89,105 93,99 94,91 L97,75 L105,103 L113,126 C116,130 121,128 120,124 L114,101 L103,66 C99,55 90,49 77,46 L75,40 C79,38 83,33 83,26 C83,18 78,12 70,12 Z",
      backBody:
        "M220,12 C212,12 207,18 207,26 C207,33 211,38 215,40 L213,46 C200,49 191,55 187,66 L176,101 L170,124 C169,128 174,130 177,126 L185,103 L193,75 L196,91 C197,99 201,105 199,114 C194,125 191,137 192,150 L195,190 L198,220 C199,224 205,224 207,220 L209,188 L214,152 L220,145 L226,152 L231,188 L233,220 C235,224 241,224 242,220 L245,190 L248,150 C249,137 246,125 241,114 C239,105 243,99 244,91 L247,75 L255,103 L263,126 C266,130 271,128 270,124 L264,101 L253,66 C249,55 240,49 227,46 L225,40 C229,38 233,33 233,26 C233,18 228,12 220,12 Z",
      chestWidth: 16,
      waistHalf: 13,
      hipHalf: 22,
      shoulderX: 25,
    };
  }
  // Male: broader biacromial shoulders, straighter waist, fuller upper torso
  return {
    frontBody:
      "M70,11 C61,11 56,18 56,26 C56,33 60,38 64,40 L61,46 C44,49 34,55 30,67 L21,103 L15,126 C14,130 20,132 23,127 L31,104 L39,74 L43,93 C44,101 47,108 46,118 C43,128 43,139 44,151 L46,190 L48,220 C49,224 55,224 57,220 L60,188 L64,152 L70,145 L76,152 L80,188 L83,220 C85,224 91,224 92,220 L94,190 L96,151 C97,139 97,128 94,118 C93,108 96,101 97,93 L101,74 L109,104 L117,127 C120,132 126,130 125,126 L119,103 L110,67 C106,55 96,49 79,46 L76,40 C80,38 84,33 84,26 C84,18 79,11 70,11 Z",
    backBody:
      "M220,11 C211,11 206,18 206,26 C206,33 210,38 214,40 L211,46 C194,49 184,55 180,67 L171,103 L165,126 C164,130 170,132 173,127 L181,104 L189,74 L193,93 C194,101 197,108 196,118 C193,128 193,139 194,151 L196,190 L198,220 C199,224 205,224 207,220 L210,188 L214,152 L220,145 L226,152 L230,188 L233,220 C235,224 241,224 242,220 L244,190 L246,151 C247,139 247,128 244,118 C243,108 246,101 247,93 L251,74 L259,104 L267,127 C270,132 276,130 275,126 L269,103 L260,67 C256,55 246,49 229,46 L226,40 C230,38 234,33 234,26 C234,18 229,11 220,11 Z",
    chestWidth: 20,
    waistHalf: 16,
    hipHalf: 20,
    shoulderX: 30,
  };
}

/**
 * Build anatomical muscle path descriptors across Front (cx=70) & Back (cx=220).
 * Every canonical muscle ID is represented in either Front or Back (or both for forearms/fingers).
 */
function buildMuscleRegions(sex) {
  const isFemale = sex === "female";
  const sx = isFemale ? 27 : 31; // front shoulder offset
  const cw = isFemale ? 17 : 20; // pec width
  const ow = isFemale ? 14 : 17; // oblique offset
  const qw = isFemale ? 19 : 18; // quad outer edge

  return [
    // ---- FRONT (x center = 70) ----
    {
      id: "anterior_delts",
      view: "front",
      d: `M${70 - sx - 4},52 Q${70 - sx - 9},58 ${70 - sx - 6},69 L${70 - sx + 3},68 L${70 - sx + 4},54 Z M${70 + sx + 4},52 Q${70 + sx + 9},58 ${70 + sx + 6},69 L${70 + sx - 3},68 L${70 + sx - 4},54 Z`,
    },
    {
      id: "pecs",
      view: "front",
      d: `M70,52 L${70 - cw},53 Q${70 - cw - 2},63 ${70 - cw + 3},71 L70,69 Z M70,52 L${70 + cw},53 Q${70 + cw + 2},63 ${70 + cw - 3},71 L70,69 Z`,
    },
    {
      id: "biceps_brachialis",
      view: "front",
      d: `M${70 - sx - 6},71 L${70 - sx - 10},93 L${70 - sx - 2},94 L${70 - sx + 2},71 Z M${70 + sx + 6},71 L${70 + sx + 10},93 L${70 + sx + 2},94 L${70 + sx - 2},71 Z`,
    },
    {
      id: "forearm_extensors_pronators",
      view: "both",
      d: `M${70 - sx - 11},96 L${70 - sx - 16},117 L${70 - sx - 9},118 L${70 - sx - 3},96 Z M${70 + sx + 11},96 L${70 + sx + 16},117 L${70 + sx + 9},118 L${70 + sx + 3},96 Z M${220 - sx - 11},96 L${220 - sx - 16},117 L${220 - sx - 9},118 L${220 - sx - 3},96 Z M${220 + sx + 11},96 L${220 + sx + 16},117 L${220 + sx + 9},118 L${220 + sx + 3},96 Z`,
    },
    {
      id: "finger_flexors",
      view: "both",
      d: `M${70 - sx - 17},119 L${70 - sx - 20},130 L${70 - sx - 12},131 L${70 - sx - 10},120 Z M${70 + sx + 17},119 L${70 + sx + 20},130 L${70 + sx + 12},131 L${70 + sx + 10},120 Z M${220 - sx - 17},119 L${220 - sx - 20},130 L${220 - sx - 12},131 L${220 - sx - 10},120 Z M${220 + sx + 17},119 L${220 + sx + 20},130 L${220 + sx + 12},131 L${220 + sx + 10},120 Z`,
    },
    {
      id: "core_anterior",
      view: "front",
      d: "M61,72 L79,72 L78,113 L62,113 Z",
    },
    {
      id: "core_obliques",
      view: "front",
      d: `M${70 - ow - 4},74 L60,74 L61,111 L${70 - ow - 3},109 Z M${70 + ow + 4},74 L80,74 L79,111 L${70 + ow + 3},109 Z`,
    },
    {
      id: "hip_flexors_adductors",
      view: "front",
      d: "M58,115 L70,115 L68,144 L58,139 Z M70,115 L82,115 L82,139 L72,144 Z",
    },
    {
      id: "quads",
      view: "front",
      d: `M${70 - qw - 4},126 L58,130 L59,174 L${70 - qw + 1},174 Z M${70 + qw + 4},126 L82,130 L81,174 L${70 + qw - 1},174 Z`,
    },
    {
      id: "tibialis_foot",
      view: "front",
      d: "M48,179 L57,179 L55,221 L47,221 Z M83,179 L92,179 L93,221 L85,221 Z",
    },

    // ---- BACK (x center = 220) ----
    {
      id: "upper_back_scapular",
      view: "back",
      d: "M212,46 L228,46 L236,68 L220,78 L204,68 Z",
    },
    {
      id: "lateral_posterior_delts",
      view: "back",
      d: `M${220 - sx - 4},52 Q${220 - sx - 9},58 ${220 - sx - 6},69 L${220 - sx + 3},68 L${220 - sx + 4},54 Z M${220 + sx + 4},52 Q${220 + sx + 9},58 ${220 + sx + 6},69 L${220 + sx - 3},68 L${220 + sx - 4},54 Z`,
    },
    {
      id: "lats_teres",
      view: "back",
      d: `M203,69 L219,79 L213,100 L${220 - ow - 4},92 Z M237,69 L221,79 L227,100 L${220 + ow + 4},92 Z`,
    },
    {
      id: "triceps",
      view: "back",
      d: `M${220 - sx - 6},71 L${220 - sx - 10},93 L${220 - sx - 2},94 L${220 - sx + 2},71 Z M${220 + sx + 6},71 L${220 + sx + 10},93 L${220 + sx + 2},94 L${220 + sx - 2},71 Z`,
    },
    {
      id: "lower_back_erectors",
      view: "back",
      d: "M212,82 L228,82 L227,114 L213,114 Z",
    },
    {
      id: "glutes",
      view: "back",
      d: `M${220 - qw - 3},114 L220,114 L219,142 L${220 - qw - 4},137 Z M220,114 L${220 + qw + 3},114 L${220 + qw + 4},137 L221,142 Z`,
    },
    {
      id: "hamstrings",
      view: "back",
      d: `M${220 - qw - 3},141 L217,144 L214,176 L${220 - qw},176 Z M223,144 L${220 + qw + 3},141 L${220 + qw},176 L226,176 Z`,
    },
    {
      id: "calves_achilles",
      view: "back",
      d: "M198,180 L209,180 L206,219 L198,219 Z M231,180 L242,180 L242,219 L234,219 Z",
    },
  ];
}

/**
 * Interactive Front + Back Male/Female muscle picker for the Exercise Library.
 */
export function renderLibraryAnatomyPickerSVG({
  sex = "male",
  selectedMuscles = [],
  muscleCounts = {},
} = {}) {
  const normSex = normalizeAnatomySex(sex);
  const selectedSet = new Set(Array.isArray(selectedMuscles) ? selectedMuscles : []);
  const sil = getSilhouettePaths(normSex);
  const regions = buildMuscleRegions(normSex);

  const regionsSvg = regions
    .map((reg) => {
      const label = MUSCLE_TAXONOMY[reg.id]?.label || reg.id;
      const count = Number(muscleCounts?.[reg.id] ?? 0);
      const isSelected = selectedSet.has(reg.id);
      return `<g class="anatomy-muscle-region${isSelected ? " is-selected" : ""}" data-anatomy-muscle="${escapeXml(reg.id)}" data-selected="${isSelected ? "true" : "false"}" role="button" tabindex="0" aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeXml(label)} (${count} exercises)">
        <title>${escapeXml(label)} · ${count} exercises</title>
        <path d="${reg.d}" />
      </g>`;
    })
    .join("");

  return `<svg class="anatomy-picker-svg" viewBox="0 0 290 242" data-sex="${normSex}" role="group" aria-label="Interactive ${normSex} muscle selector (front and back)">
    <g class="anatomy-guides" fill="none" stroke="currentColor" stroke-width="0.7" opacity="0.16">
      <circle cx="70" cy="118" r="110" stroke-dasharray="2 3" />
      <circle cx="220" cy="118" r="110" stroke-dasharray="2 3" />
      <line x1="70" y1="6" x2="70" y2="228" />
      <line x1="220" y1="6" x2="220" y2="228" />
    </g>
    <g class="anatomy-silhouettes">
      <path class="anatomy-body-outline" d="${sil.frontBody}" />
      <path class="anatomy-body-outline" d="${sil.backBody}" />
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
 * Colors each active muscle with intensity-to-hue mapping (teal -> gold -> amber -> coral-crimson).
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
      return `<path class="vitruvian-muscle-active" data-muscle="${escapeXml(reg.id)}" data-role="${hit.role}" data-intensity="${hit.intensity.toFixed(2)}" data-tier="${tier}" d="${reg.d}" fill="${fill}" fill-opacity="${opacity}" stroke="${stroke}" stroke-width="0.9">
        <title>${escapeXml(hit.label)} (${hit.role}) · ${Math.round(hit.intensity * 100)}% intensity</title>
      </path>`;
    })
    .join("");

  const topSummary = ranked
    .slice(0, compact ? 2 : 3)
    .map((m) => `${m.label.split(" ")[0]} ${Math.round(m.intensity * 100)}%`)
    .join(" · ");

  return `<div class="vitruvian-hud-inner${compact ? " is-compact" : ""}" data-sex="${normSex}" data-difficulty="${difficulty}">
    <svg class="vitruvian-muscle-svg" viewBox="0 0 290 242" role="img" aria-label="Vitruvian ${normSex} muscle activation map (front and back)">
      <g class="vitruvian-geometry" fill="none" stroke="currentColor" stroke-width="0.65" opacity="0.24">
        <circle cx="145" cy="118" r="114" />
        <rect x="31" y="10" width="228" height="216" rx="2" stroke-dasharray="2 2.5" />
        <line x1="145" y1="6" x2="145" y2="230" opacity="0.55" />
        <line x1="28" y1="118" x2="262" y2="118" opacity="0.35" />
      </g>
      <g class="vitruvian-silhouettes">
        <path class="vitruvian-body-outline" d="${sil.frontBody}" />
        <path class="vitruvian-body-outline" d="${sil.backBody}" />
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
        <span>${escapeXml(topSummary || `Diff ${difficulty}/10`)}</span>
        <span>Peak</span>
      </div>
    </div>
  </div>`;
}

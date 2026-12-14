/**
 * AI Coach Tool Definitions (OpenAI function-calling schema) & Deterministic Executors.
 * Every tool mutates a scoped turn context and passes changes through validator.mjs.
 */

import {
  plans,
  equipment,
  sessionVariants,
  effortLevels,
  fingerWorkouts,
  VEST_UPPER_IDS,
  VEST_LOWER_IDS,
  VEST_EFFORT_UPPER,
  VEST_EFFORT_LOWER,
  WEIGHTED_EXERCISE_SPECS,
  decorateExerciseWithLoad,
  getExerciseCatalog,
  getExerciseById,
  getExercisePrescription,
  getAvailableLoads,
  snapLoadToInventory,
  formatLoadDisplay,
  formatPlateRecipe,
} from "../engine.mjs";
import {
  TRAINING_GOALS,
  EXPERIENCE_TIERS,
  BODY_ZONES,
  EXERCISE_PROFILES,
  computeReadiness,
  buildAdaptiveSession,
  computeAnalytics,
  generateMesocycle,
  materializePlannedMicrocycle,
  parseSetsAndTargetsFromDose,
  resolveMesocycleCurrentWeek,
} from "../adaptive.mjs";
import {
  BODY_REGIONS,
  CANONICAL_MUSCLES,
  PRIMARY_STIMULI,
  getExerciseMetadata,
} from "../exercise-metadata.mjs";
import {
  LITERATURE_CITATIONS,
  SCIENTIFIC_METHODS_REGISTRY,
  clampDifficultyScalePct,
  computeDifficultyScaleAdjustment,
  computeMultiSystemLoadModel,
  computeMuscleVolumeAndRecovery,
  difficultyScalePctToEffortId,
  estimateAthleteCapacityState,
} from "../science.mjs";
import { getStoredOrchestratedPlan } from "./sztabOrchestrator.mjs";
import {
  sanitizeSessionPatch,
  sanitizeCheckInPatch,
  isExerciseCompatibleWithGear,
  findSafeReplacement,
  validateAndRepairTailoring,
  ensureRequestedEquipmentInSession,
  inferRequiredEquip,
  isFingerHangExercise,
} from "./validator.mjs";
import { summarizePeerLoadForFieldwork } from "./crossApp.mjs";

export const BOX_MENTION_RE =
  /\b(?:plyo\s*box(?:es)?|40\s*[x×]\s*50\s*[x×]\s*60(?:\s*cm)?(?:\s*(?:plyo\s*)?box(?:es)?)?|box-(?:squat|step-up|bulgarian-split-squat|incline-push-up|decline-push-up|dip|jump|depth-drop|lateral-step-over)s?|box\s+(?:squat|step|bulgarian|incline|decline|push|dip|jump|depth|lateral)[a-z-]*|\bbox(?:es)?\b)/;

const NEGATION_COMPOUND_RE = /\b(?:no-[a-z0-9-]+|[a-z0-9-]+-free)\b/gi;

const NEG_AUX_VERB = "(?:have|got|own|use|using|want|wanting|need|needing|include|including|add|adding|with)";
const NEG_NEVER_VERB = "(?:use|using|include|including|add|adding|have|having|want|wanting|need|needing|with)";
const NEG_GERUND_VERB = "(?:use|using|include|including|add|adding|have|having)";

const NEGATION_TRIGGER_SRC =
  "(?:" +
    `\\bno\\s+longer\\s+(?:${NEG_AUX_VERB}(?:\\s+(?:or|and)\\s+${NEG_AUX_VERB})?\\s+)?|` +
    "\\b(?:no|neither|minus)\\s+|" +
    `\\b(?:without|exclude|excluding|skip|skipping|omit|omitting|drop|dropping|remove|removing|avoid|avoiding)\\s+(?:${NEG_GERUND_VERB}(?:\\s+(?:or|and)\\s+${NEG_GERUND_VERB})?\\s+)?|` +
    "\\bleave\\s+out\\s+|" +
    `\\bnever\\s+(?:${NEG_NEVER_VERB}(?:\\s+(?:or|and)\\s+${NEG_NEVER_VERB})?\\s+)?|` +
    `\\b(?:don['’]t|do\\s+not|doesn['’]t|does\\s+not|didn['’]t|did\\s+not|haven['’]t|have\\s+not|hasn['’]t|has\\s+not|can['’]t|cannot|won['’]t|will\\s+not|aren['’]t|are\\s+not|isn['’]t|is\\s+not|not)\\s+(?:${NEG_AUX_VERB}(?:\\s+(?:or|and)\\s+${NEG_AUX_VERB})?\\s+)?` +
  ")(?:access\\s+to\\s+)?";

const NEGATION_TRIGGER_START_RE = new RegExp(`^${NEGATION_TRIGGER_SRC}`, "i");

const NEGATION_DETERMINER_RE = /^(?:a|an|the|my|your|our|their|any)\s+/;
const NEGATION_TOKEN_RE = /^[a-z0-9×/-]+/;
const NEGATION_CONNECTOR_RE = /^(?:,\s*(?:(?:or|nor|and)\s+)?|\s+(?:or|nor|and|\/)\s+)/;
const NEGATION_STOP_WORDS = new Set([
  "i", "me", "we", "us", "you", "they", "them", "he", "she", "it",
  "there", "here", "this", "that", "these", "those", "which", "who", "where", "when",
  "if", "whether", "because", "since", "so", "then", "than", "while", "whereas", "although", "though",
  "am", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "got", "own",
  "use", "using", "used", "want", "wanting", "wanted", "need", "needing", "needed",
  "include", "including", "included", "add", "adding", "added",
  "keep", "keeping", "kept", "do", "does", "did", "doing",
  "can", "could", "will", "would", "should", "may", "might", "must",
  "try", "trying", "build", "make", "give", "let", "prefer", "like", "love",
  "feel", "feeling", "think", "know", "guess", "work", "working",
  "but", "only", "just", "except", "instead", "however", "also", "plus", "still", "yet",
  "today", "tonight", "tomorrow", "now", "please", "maybe", "perhaps",
  "sure", "ready", "able", "bad", "good", "great",
  "pain", "sore", "soreness", "injury", "injured", "time", "problem", "problems", "worries", "worry", "issue", "issues", "doubt", "hesitation",
  "for", "to", "at", "from", "into", "during", "after", "before", "with", "without",
  "or", "nor", "and",
]);

function isNegationTriggerStart(slice) {
  return NEGATION_TRIGGER_START_RE.test(slice);
}

function readNegatedItem(msg, startPos) {
  let pos = startPos;
  const det = msg.slice(pos).match(NEGATION_DETERMINER_RE);
  if (det) pos += det[0].length;
  let tokens = 0;
  let itemEnd = pos;
  while (tokens < 8 && pos < msg.length) {
    const rest = msg.slice(pos);
    if (tokens > 0) {
      const ws = rest.match(/^\s+/);
      if (!ws) break;
      const afterWs = rest.slice(ws[0].length);
      if (isNegationTriggerStart(afterWs)) break;
      const tokMatch = afterWs.match(NEGATION_TOKEN_RE);
      if (!tokMatch) break;
      const tok = tokMatch[0];
      if (NEGATION_STOP_WORDS.has(tok)) break;
      pos += ws[0].length + tok.length;
      itemEnd = pos;
      tokens += 1;
    } else {
      if (isNegationTriggerStart(rest)) break;
      const tokMatch = rest.match(NEGATION_TOKEN_RE);
      if (!tokMatch) break;
      const tok = tokMatch[0];
      if (NEGATION_STOP_WORDS.has(tok)) break;
      pos += tok.length;
      itemEnd = pos;
      tokens += 1;
    }
  }
  return tokens > 0 ? itemEnd : -1;
}

export function collectNegatedSpans(text = "") {
  const msg = String(text || "").toLowerCase();
  const spans = [];

  const triggerRe = new RegExp(NEGATION_TRIGGER_SRC, "gi");
  let match;
  while ((match = triggerRe.exec(msg)) !== null) {
    let itemEnd = readNegatedItem(msg, match.index + match[0].length);
    if (itemEnd === -1) continue;

    while (itemEnd < msg.length) {
      const conn = msg.slice(itemEnd).match(NEGATION_CONNECTOR_RE);
      if (!conn) break;
      const afterConnPos = itemEnd + conn[0].length;
      const isBareComma = conn[0].startsWith(",") && !/\b(?:or|nor|and)\b/.test(conn[0]);
      const nextEnd = readNegatedItem(msg, afterConnPos);
      if (nextEnd === -1) break;
      if (isBareComma && !/^(?:,|\s+(?:or|nor|and|\/)\b)/.test(msg.slice(nextEnd))) {
        break;
      }
      itemEnd = nextEnd;
    }

    spans.push({ start: match.index, end: itemEnd, text: msg.slice(match.index, itemEnd) });
    triggerRe.lastIndex = itemEnd;
  }

  const triggerSpanCount = spans.length;
  let spanIdx = 0;
  const compoundRe = new RegExp(NEGATION_COMPOUND_RE.source, "gi");
  while ((match = compoundRe.exec(msg)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    while (spanIdx < triggerSpanCount && spans[spanIdx].end <= start) {
      spanIdx += 1;
    }
    const insideTriggerSpan =
      spanIdx < triggerSpanCount && start >= spans[spanIdx].start && end <= spans[spanIdx].end;
    if (!insideTriggerSpan) {
      spans.push({ start, end, text: match[0] });
    }
  }

  spans.sort((a, b) => a.start - b.start);
  let stripped = "";
  let cursor = 0;
  for (const s of spans) {
    if (s.start > cursor) stripped += msg.slice(cursor, s.start);
    stripped += " ";
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < msg.length) stripped += msg.slice(cursor);

  return { msg, spans, stripped };
}

export function analyzeEquipmentIntent(textOrCtx = "", targetRe, { maskRe = null } = {}) {
  const ctx =
    typeof textOrCtx === "object" && textOrCtx !== null && "msg" in textOrCtx
      ? textOrCtx
      : collectNegatedSpans(textOrCtx);
  const applyMask = (s) => (maskRe ? s.replace(maskRe, " ") : s);
  const negates = ctx.spans.some((s) => targetRe.test(applyMask(s.text)));
  const wants = targetRe.test(applyMask(ctx.stripped));
  return { negates, wants };
}

export function analyzeBoxIntent(textOrCtx = "") {
  const { negates, wants } = analyzeEquipmentIntent(textOrCtx, BOX_MENTION_RE);
  return { negatesBox: negates, wantsBox: wants };
}

const BOX_PUSHUP_MASK_RE = /(?:\bbox[-\s]+)?\b(?:incline|decline)(?:[-\s]+box)?[-\s]+push-?ups?\b/g;

export function analyzeAllEquipmentIntents(textOrCtx = "") {
  const negCtx =
    typeof textOrCtx === "object" && textOrCtx !== null && "msg" in textOrCtx
      ? textOrCtx
      : collectNegatedSpans(textOrCtx);
  const bm2000 = analyzeEquipmentIntent(negCtx, /\b(?:bm\s*2000|beastmaker\s*2000)\b/);
  const bm1000 = analyzeEquipmentIntent(negCtx, /\b(?:bm\s*1000|beastmaker\s*1000)\b/);
  if (analyzeEquipmentIntent(negCtx, /\bbeastmaker\b(?!\s*(?:1000|2000)\b)/).negates) {
    if (!bm2000.wants) bm2000.negates = true;
    if (!bm1000.wants) bm1000.negates = true;
  }
  const pinch = analyzeEquipmentIntent(negCtx, /\bpinch(?:\s*block)?\b/);
  const bench = analyzeEquipmentIntent(
    negCtx,
    /\b(?:bench|incline|decline|chest-?supported|hip\s*thrust|dragon\s*flag)\b/,
    { maskRe: BOX_PUSHUP_MASK_RE },
  );
  const kettlebells = analyzeEquipmentIntent(negCtx, /\b(?:kettlebells?|kb)\b/);
  const dumbbells = analyzeEquipmentIntent(negCtx, /\b(?:dumbbells?|db)\b/);
  const bar = analyzeEquipmentIntent(negCtx, /\b(?:pull-?up\s*bar|bar)\b/);
  const band = analyzeEquipmentIntent(negCtx, /\b(?:resistance\s*band|band)\b/);
  const plates = analyzeEquipmentIntent(negCtx, /\b(?:weight\s*plates?|plates)\b/);
  const vest = analyzeEquipmentIntent(negCtx, /\b(?:weighted\s*vest|vest)\b/);
  const pulley = analyzeEquipmentIntent(negCtx, /\bpulley\b/);
  const { negatesBox, wantsBox } = analyzeBoxIntent(negCtx);
  const box = { negates: negatesBox, wants: wantsBox };

  return {
    negCtx,
    bm2000,
    bm1000,
    pinch,
    bench,
    kettlebells,
    dumbbells,
    bar,
    band,
    plates,
    vest,
    pulley,
    box,
    entries: [
      ["bm2000", bm2000],
      ["bm1000", bm1000],
      ["pinch", pinch],
      ["bench", bench],
      ["kettlebells", kettlebells],
      ["dumbbells", dumbbells],
      ["bar", bar],
      ["band", band],
      ["plates", plates],
      ["vest", vest],
      ["pulley", pulley],
      ["box", box],
    ],
  };
}

export const COACH_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_athlete_context",
      description:
        "Read the athlete's profile, current readiness & soreness, current session stations, recent 5 workouts, and tendon status.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "assess_readiness",
      description:
        "Update the athlete's readiness check-in (sleep 1-5, energy 1-5, motivation 1-5, and soreness 0-3 per body zone) and recompute readiness score.",
      parameters: {
        type: "object",
        properties: {
          sleep: { type: "integer", minimum: 1, maximum: 5 },
          energy: { type: "integer", minimum: 1, maximum: 5 },
          motivation: { type: "integer", minimum: 1, maximum: 5 },
          soreness: {
            type: "object",
            description: "Map of body zone ID (fingers, wrists, elbows, shoulders, upper_back, lower_back, hips, knees, ankles_calves) to 0..3.",
            additionalProperties: { type: "integer", minimum: 0, maximum: 3 },
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_exercises",
      description:
        "Search the 149-movement 3D library for safe exercises matching a keyword, movement pattern, or available equipment.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keyword like push-up, pull, core, hip, hang, mobility" },
          pattern: {
            type: "string",
            enum: ["push", "pull", "hinge", "squat", "core", "grip", "mobility", "conditioning"],
          },
          muscle: {
            type: "string",
            enum: [...CANONICAL_MUSCLES],
            description: "Filter by canonical primary or secondary target muscle.",
          },
          bodyRegion: {
            type: "string",
            enum: [...BODY_REGIONS],
            description: "Filter by body region (upper, lower, core, full).",
          },
          minDifficulty: { type: "integer", minimum: 1, maximum: 10 },
          maxDifficulty: { type: "integer", minimum: 1, maximum: 10 },
          stimulus: {
            type: "string",
            enum: [...PRIMARY_STIMULI],
            description: "Filter by primary training stimulus.",
          },
          bodyweightOnly: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 15 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "build_tailored_session",
      description:
        "Configure and build today's session (discipline, duration, effort, style, equipment, climbingGrade) with full adaptive & tendon safety validation. When user asks for Beastmaker 2000, pass equipmentIds with 'bm2000' and NOT 'bm1000'. Pass any requested gear (like 'pinch', 'bm2000') in mustIncludeGear too.",
      parameters: {
        type: "object",
        properties: {
          planId: { type: "string", enum: plans.map((p) => p.id) },
          climbFocus: { type: "string", enum: ["full", "fingers"] },
          minutes: { type: "integer", minimum: 15, maximum: 90 },
          effortId: { type: "string", enum: effortLevels.map((l) => l.id) },
          difficultyScalePct: {
            type: "number",
            minimum: -50,
            maximum: 50,
            description: "Continuous difficulty scaling (-50 to +50%, snapped to 5% steps).",
          },
          variantId: { type: "string", enum: sessionVariants.map((v) => v.id) },
          fingerWorkoutId: { type: "string", enum: fingerWorkouts.map((f) => f.id) },
          climbingGrade: { type: "string" },
          gearMode: { type: "string", enum: ["bodyweight", "equipment"] },
          equipmentIds: {
            type: "array",
            items: { type: "string", enum: equipment.map((e) => e.id) },
          },
          mustIncludeGear: {
            type: "array",
            items: { type: "string", enum: equipment.map((e) => e.id) },
            description: "Equipment IDs explicitly requested by the athlete that should appear in the main block.",
          },
          reason: { type: "string", description: "Short plain-English reason for the athlete." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "swap_station_exercise",
      description:
        "Replace a specific station in the current workout with another valid exercise ID from search_exercises (or an automatic safe alternative).",
      parameters: {
        type: "object",
        properties: {
          stationIndex: { type: "integer", minimum: 0, description: "0-based flat station index across warm-up, main, cool-down." },
          fromExerciseId: { type: "string", description: "Optional current exercise ID to match." },
          toExerciseId: { type: "string", description: "Target exercise ID from the 149-movement library." },
          reason: { type: "string", description: "Brief explanation shown on the station card." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "adjust_station_dose",
      description:
        "Adjust sets, target RPE, or target load (kg) on a specific station.",
      parameters: {
        type: "object",
        properties: {
          stationIndex: { type: "integer", minimum: 0 },
          sets: { type: "integer", minimum: 1, maximum: 8 },
          targetRpe: { type: "number", minimum: 5, maximum: 9.5 },
          targetLoadKg: { type: "number" },
          reason: { type: "string" },
        },
        required: ["stationIndex"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_session_exercise",
      description:
        "Add a new exercise to the current session (defaulting to the Main block) WITHOUT erasing or altering existing/completed exercises.",
      parameters: {
        type: "object",
        properties: {
          exerciseId: { type: "string", description: "Optional valid exercise ID from search_exercises." },
          query: { type: "string", description: "Keyword like 'pull-up', 'pull-up bar', 'pinch', 'core'." },
          equipmentId: {
            type: "string",
            enum: equipment.map((e) => e.id),
            description: "Optional equipment ID required/requested (e.g. 'bar' for pull-up bar).",
          },
          block: { type: "string", enum: ["warmup", "main", "cooldown"], description: "Target block (default main)." },
          reason: { type: "string", description: "Short explanation shown on the station card." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_athlete_profile",
      description: "Update the athlete's goal, experience level, weekly frequency, climbing grade, or bodyweight.",
      parameters: {
        type: "object",
        properties: {
          goal: { type: "string", enum: TRAINING_GOALS.map((g) => g.id) },
          experience: { type: "string", enum: EXPERIENCE_TIERS.map((e) => e.id) },
          weeklyFrequency: { type: "integer", minimum: 1, maximum: 7 },
          climbingGrade: { type: "string" },
          bodyweightKg: { type: "number", minimum: 35, maximum: 180 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_progress_insights",
      description: "Read workout KPIs, timeframe trends, PRs, streak, and recovery status for plain-English coaching feedback.",
      parameters: {
        type: "object",
        properties: {
          timeframe: { type: "string", enum: ["7d", "30d", "all"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_cross_app_context",
      description:
        "Inspect the athlete's recent 7–14 day BiegaTak running load (distance, elevation, lower-body/cardio fatigue) and active peer notes left by the BiegaTak AI Coach.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "acknowledge_peer_coach_note",
      description:
        "Mark an active peer coach note from BiegaTak as acknowledged after factoring it into today's Fieldwork plan.",
      parameters: {
        type: "object",
        properties: {
          noteId: { type: "string" },
        },
        required: ["noteId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "leave_peer_coach_note",
      description:
        "Leave a prioritized handoff note for the BiegaTak Running Coach or CruxLab Climbing Coach (e.g. heavy lower-body strength, fingerboard fatigue, or joint caution).",
      parameters: {
        type: "object",
        properties: {
          toApp: {
            type: "string",
            enum: ["biegatak", "cruxlab"],
            description: "Target coaching lab (defaults to biegatak).",
          },
          category: {
            type: "string",
            enum: [
              "fatigue_warning",
              "volume_adjustment",
              "injury_caution",
              "schedule_conflict",
              "recovery_clear",
              "goal_alignment",
            ],
          },
          priority: { type: "string", enum: ["low", "medium", "high"] },
          message: { type: "string" },
          ttlHours: { type: "number" },
        },
        required: ["category", "priority", "message"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_planned_training",
      description:
        "Inspect the materialized upcoming microcycle, 5-week mesocycle overview, muscle MEV/MAV/MRV volume status, difficulty curve, Sztab directive status, and active scientific methods/citations.",
      parameters: {
        type: "object",
        properties: {
          weekNumber: { type: "integer", minimum: 1, maximum: 5 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "scale_training_difficulty",
      description:
        "Scale today's training difficulty by an absolute percentage (-50..+50) or relative deltaPct, rebuilding the session and explaining RIR/load/sets/rest, progression swaps, and Stimulus/Fatigue changes.",
      parameters: {
        type: "object",
        properties: {
          difficultyScalePct: { type: "number", minimum: -50, maximum: 50 },
          deltaPct: { type: "number", minimum: -50, maximum: 50 },
          reason: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "adjust_planned_microcycle",
      description:
        "Adjust the planned microcycle/mesocycle: shift lower-body eccentric days away from BiegaTak quality runs, boost under-MEV muscles, reduce over-MRV or high-ACWR volume, or update weekly difficulty bias.",
      parameters: {
        type: "object",
        properties: {
          weekNumber: { type: "integer", minimum: 1, maximum: 5 },
          boostMuscles: { type: "array", items: { type: "string", enum: [...CANONICAL_MUSCLES] } },
          reduceMuscles: { type: "array", items: { type: "string", enum: [...CANONICAL_MUSCLES] } },
          shiftLowerBodyAwayFromRunDates: { type: "boolean" },
          reduceHighAcwrVolume: { type: "boolean" },
          weeklyDifficultyBiasPct: { type: "number", minimum: -50, maximum: 50 },
          reason: { type: "string" },
        },
      },
    },
  },
];

function flattenSessionStations(session) {
  const flat = [];
  (session?.blocks || []).forEach((b, bIdx) => {
    (b.exercises || []).forEach((ex, eIdx) => {
      flat.push({ ...ex, bIdx, eIdx, flatIdx: flat.length });
    });
  });
  return flat;
}

export function rebuildWorkingSession(ctx, { preserveLayout = false } = {}) {
  const effectiveGear = ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds;
  let sessionWithExtras;
  if (preserveLayout && ctx.session && Array.isArray(ctx.session.blocks)) {
    sessionWithExtras = ctx.session;
  } else {
    const raw = buildAdaptiveSession({
      profile: ctx.state.profile,
      mesocycle: ctx.state.mesocycle,
      checkIn: ctx.checkIn,
      history: ctx.state.sessions,
      exerciseState: ctx.state.exerciseState,
      planId: ctx.sessionConfig.planId,
      climbFocus: ctx.sessionConfig.climbFocus,
      minutes: ctx.sessionConfig.minutes,
      variantId: ctx.sessionConfig.variantId,
      effortId: ctx.sessionConfig.effortId,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct,
      fingerWorkoutId: ctx.sessionConfig.fingerWorkoutId,
      climbingGrade: ctx.sessionConfig.climbingGrade,
      sessionEquipment: effectiveGear,
      now: ctx.now,
      crossAppContext: ctx.crossAppContext || null,
    });

    sessionWithExtras = raw;
    if (Array.isArray(ctx.addedExercises) && ctx.addedExercises.length > 0) {
      const activeGearSet = new Set(effectiveGear);
      sessionWithExtras = {
        ...raw,
        blocks: raw.blocks.map((b, bIdx) => {
          const extras = ctx.addedExercises
            .filter((item) => item.blockIdx === bIdx)
            .map((item) => item.exercise)
            .filter((ex) => isExerciseCompatibleWithGear(ex, activeGearSet))
            .filter((ex) => !(b.exercises || []).some((e) => e.id === ex.id));
          return extras.length ? { ...b, exercises: [...(b.exercises || []), ...extras] } : b;
        }),
      };
    }
  }

  const validated = validateAndRepairTailoring({
    session: sessionWithExtras,
    stationOverrides: ctx.stationOverrides,
    state: ctx.state,
    sessionGear: effectiveGear,
    checkIn: ctx.checkIn,
    now: ctx.now,
  });

  ctx.session = validated.session;
  ctx.stationOverrides = validated.stationOverrides;
  for (const g of validated.guardrailsApplied) {
    if (!ctx.guardrailsApplied.includes(g)) ctx.guardrailsApplied.push(g);
  }
  for (const c of validated.changes) {
    if (!ctx.changes.some((x) => x.title === c.title && x.detail === c.detail)) {
      ctx.changes.push(c);
    }
  }
  return validated;
}

export function executeCoachTool(name, args = {}, ctx) {
  const safeArgs = args && typeof args === "object" ? args : {};

  if (name === "get_athlete_context") {
    const session = ctx.session || rebuildWorkingSession(ctx).session;
    const flat = flattenSessionStations(session);
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now, ctx.crossAppContext);
    const crossAppRuns = Array.isArray(ctx.crossAppContext?.peerLoad)
      ? ctx.crossAppContext.peerLoad
      : Array.isArray(ctx.crossAppContext?.recentLoad)
        ? ctx.crossAppContext.recentLoad.filter((e) => (e?.source_app ?? e?.sourceApp) === "biegatak")
        : [];
    const multiSystemLoad = computeMultiSystemLoadModel(ctx.state.sessions, ctx.now, crossAppRuns);
    const capacityEstimates = estimateAthleteCapacityState(ctx.state.sessions, ctx.state.profile, ctx.now);
    const tier =
      ctx.state.profile.experience === "beginner"
        ? "foundation"
        : ctx.state.profile.experience === "advanced"
          ? "advanced"
          : "intermediate";
    const mainExercises = Array.isArray(session?.blocks?.[1]?.exercises) ? session.blocks[1].exercises : [];
    const muscleVolumeStatus = computeMuscleVolumeAndRecovery(
      ctx.state.sessions,
      [{ exercises: mainExercises }],
      tier,
      getExerciseMetadata,
      ctx.now,
    );
    const difficultyScalePct = clampDifficultyScalePct(
      ctx.sessionConfig.difficultyScalePct ?? ctx.state.profile.difficultyScalePct ?? 0,
    );
    const orchestratedPlan = getStoredOrchestratedPlan(ctx.state);
    return {
      profile: {
        goal: ctx.state.profile.goal,
        experience: ctx.state.profile.experience,
        primaryPlan: ctx.state.profile.primaryPlan,
        weeklyFrequency: ctx.state.profile.weeklyFrequency,
        climbingGrade: ctx.state.profile.climbingGrade,
        bodyweightKg: ctx.state.profile.benchmarks?.bodyweightKg,
        difficultyScalePct,
      },
      difficultyScalePct,
      sessionConfig: {
        ...ctx.sessionConfig,
        difficultyScalePct,
        gearMode: ctx.gearMode,
        equipmentIds: ctx.equipmentIds,
      },
      readiness: {
        score: readiness.score,
        band: readiness.band,
        soreness: ctx.checkIn.soreness || {},
        tendonGuardrail: readiness.tendonGuardrail,
      },
      planIntelligence: session.planIntelligence || null,
      multiSystemLoad,
      muscleVolumeStatus,
      capacityEstimates,
      orchestratedPlan,
      activeStationIndex: ctx.activeStationIndex ?? null,
      stations: flat.map((st) => ({
        stationIndex: st.flatIdx,
        block: st.bIdx === 0 ? "warm-up" : st.bIdx === 1 ? "main" : "cool-down",
        id: st.id,
        name: st.name,
        gear: st.gear,
        dose: st.dose,
        targetRpe: st.targetRpe,
        targetLoadKg: st.targetLoadKg,
      })),
      recentSessions: (ctx.state.sessions || []).slice(-5).map((s) => ({
        date: new Date(s.date).toISOString().slice(0, 10),
        plan: s.plan,
        minutes: Math.round((s.seconds || 0) / 60),
        rpe: s.sessionRpe ?? null,
      })),
    };
  }

  if (name === "assess_readiness") {
    ctx.checkIn = sanitizeCheckInPatch(safeArgs, ctx.checkIn);
    ctx.checkinChanged = true;
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now, ctx.crossAppContext);
    rebuildWorkingSession(ctx);
    ctx.changes.push({
      kind: "readiness",
      title: `Readiness ${readiness.score}/100 (${readiness.band})`,
      detail: Object.keys(ctx.checkIn.soreness || {}).length
        ? `Protected: ${Object.keys(ctx.checkIn.soreness).join(", ")}`
        : "Check-in updated",
    });
    return {
      score: readiness.score,
      band: readiness.band,
      soreness: ctx.checkIn.soreness,
      tendonGuardrail: readiness.tendonGuardrail,
    };
  }

  if (name === "search_exercises") {
    const q = String(safeArgs.query || "").trim().toLowerCase();
    const pattern = safeArgs.pattern || null;
    const muscle = safeArgs.muscle || null;
    const bodyRegion = safeArgs.bodyRegion || null;
    const minDifficulty = safeArgs.minDifficulty != null ? Number(safeArgs.minDifficulty) : null;
    const maxDifficulty = safeArgs.maxDifficulty != null ? Number(safeArgs.maxDifficulty) : null;
    const stimulus = safeArgs.stimulus || null;
    const bwOnly = Boolean(safeArgs.bodyweightOnly);
    const limit = Math.max(1, Math.min(15, Number(safeArgs.limit) || 8));
    const activeGearSet = new Set(bwOnly || ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds);
    const soreZones = new Set(
      Object.entries(ctx.checkIn?.soreness || {})
        .filter(([, lvl]) => Number(lvl) >= 2)
        .map(([z]) => z),
    );

    const matches = getExerciseCatalog()
      .filter((ex) => {
        if (!isExerciseCompatibleWithGear(ex, activeGearSet)) return false;
        const prof = EXERCISE_PROFILES[ex.id];
        const meta = getExerciseMetadata(ex.id);
        if (pattern && prof?.pattern !== pattern) return false;
        if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
        if (muscle) {
          const allMuscles = [...(meta?.primaryMuscles || []), ...(meta?.secondaryMuscles || [])];
          if (!allMuscles.includes(muscle)) return false;
        }
        if (bodyRegion && (ex.bodyRegion || meta?.bodyRegion) !== bodyRegion) return false;
        const diff = ex.difficulty ?? meta?.difficulty ?? 5;
        if (minDifficulty != null && Number.isFinite(minDifficulty) && diff < minDifficulty) return false;
        if (maxDifficulty != null && Number.isFinite(maxDifficulty) && diff > maxDifficulty) return false;
        if (stimulus && (ex.primaryStimulus || meta?.primaryStimulus) !== stimulus) return false;
        if (q) {
          const hay = `${ex.id} ${ex.name} ${ex.cue || ""} ${prof?.pattern || ""} ${(meta?.primaryMuscles || []).join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((ex) => {
        const meta = getExerciseMetadata(ex.id);
        return {
          id: ex.id,
          name: ex.name,
          gear: ex.gear,
          pattern: EXERCISE_PROFILES[ex.id]?.pattern || "general",
          difficulty: ex.difficulty ?? meta?.difficulty ?? null,
          bodyRegion: ex.bodyRegion ?? meta?.bodyRegion ?? null,
          primaryMuscles: ex.primaryMuscles || meta?.primaryMuscles || [],
          secondaryMuscles: ex.secondaryMuscles || meta?.secondaryMuscles || [],
          primaryStimulus: ex.primaryStimulus || meta?.primaryStimulus || null,
          stimulusToFatigueRatio: ex.stimulusToFatigueRatio ?? meta?.stimulusToFatigueRatio ?? null,
          cue: ex.cue,
        };
      });
    return { count: matches.length, exercises: matches };
  }

  if (name === "build_tailored_session") {
    const patch = sanitizeSessionPatch(safeArgs);
    if (patch.planId) ctx.sessionConfig.planId = patch.planId;
    if (patch.climbFocus) ctx.sessionConfig.climbFocus = patch.climbFocus;
    if (patch.minutes) ctx.sessionConfig.minutes = patch.minutes;
    if (patch.effortId) ctx.sessionConfig.effortId = patch.effortId;
    if (patch.difficultyScalePct != null) {
      ctx.sessionConfig.difficultyScalePct = patch.difficultyScalePct;
      if (!patch.effortId) {
        ctx.sessionConfig.effortId = difficultyScalePctToEffortId(patch.difficultyScalePct);
      }
      ctx.state = {
        ...ctx.state,
        profile: { ...ctx.state.profile, difficultyScalePct: patch.difficultyScalePct },
      };
      ctx.profileChanged = true;
    }
    if (patch.variantId) ctx.sessionConfig.variantId = patch.variantId;
    if (patch.fingerWorkoutId) ctx.sessionConfig.fingerWorkoutId = patch.fingerWorkoutId;
    if (patch.climbingGrade) {
      ctx.sessionConfig.climbingGrade = patch.climbingGrade;
      ctx.state = {
        ...ctx.state,
        profile: { ...ctx.state.profile, climbingGrade: patch.climbingGrade },
      };
      ctx.profileChanged = true;
    }
    if (patch.gearMode) ctx.gearMode = patch.gearMode;
    if (patch.equipmentIds) {
      let nextEq = [...patch.equipmentIds];
      if (nextEq.includes("bm2000") && !nextEq.includes("bm1000")) {
        nextEq = ["bm2000", ...nextEq.filter((id) => id !== "bm2000" && id !== "bm1000")];
      } else if (nextEq.includes("bm1000") && !nextEq.includes("bm2000")) {
        nextEq = ["bm1000", ...nextEq.filter((id) => id !== "bm1000" && id !== "bm2000")];
      }
      ctx.equipmentIds = nextEq;
      if (!patch.gearMode) {
        ctx.gearMode = nextEq.length > 0 ? "equipment" : "bodyweight";
      }
    }
    ctx.sessionConfigChanged = true;
    // Clear manual station overrides and prior added exercises when rebuilding entire session
    ctx.stationOverrides = {};
    ctx.addedExercises = [];
    ctx.newlyAddedExercises = [];
    let validated = rebuildWorkingSession(ctx);

    const mustInclude = Array.isArray(safeArgs.mustIncludeGear)
      ? safeArgs.mustIncludeGear
      : ctx.gearMode === "equipment"
        ? ctx.equipmentIds.filter((id) => id === "pinch" || id === "bm2000" || id === "bm1000" || id === "box")
        : [];
    if (ctx.gearMode === "equipment" && mustInclude.length > 0) {
      const ensured = ensureRequestedEquipmentInSession({
        session: validated.session,
        stationOverrides: ctx.stationOverrides,
        requestedGear: mustInclude,
        effortId: ctx.sessionConfig.effortId,
        variantId: ctx.sessionConfig.variantId,
        state: ctx.state,
        sessionGear: ctx.equipmentIds,
        checkIn: ctx.checkIn,
        now: ctx.now,
      });
      if (ensured.addedChanges.length > 0) {
        ctx.stationOverrides = ensured.stationOverrides;
        validated = rebuildWorkingSession(ctx);
        for (const c of ensured.addedChanges) ctx.changes.push(c);
      }
    }

    const flat = flattenSessionStations(validated.session);
    ctx.changes.push({
      kind: "session",
      title: `${validated.session.planName || ctx.sessionConfig.planId} · ${ctx.sessionConfig.minutes} min`,
      detail: safeArgs.reason || `${ctx.gearMode === "bodyweight" ? "Bodyweight" : "Equipment"} · ${ctx.sessionConfig.effortId}`,
    });
    return {
      planId: ctx.sessionConfig.planId,
      minutes: ctx.sessionConfig.minutes,
      climbingGrade: ctx.sessionConfig.climbingGrade,
      gearMode: ctx.gearMode,
      equipmentIds: ctx.equipmentIds,
      effortId: ctx.sessionConfig.effortId,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct ?? ctx.state.profile.difficultyScalePct ?? 0,
      stationCount: flat.length,
      stations: flat.map((st) => ({ stationIndex: st.flatIdx, id: st.id, name: st.name, gear: st.gear, dose: st.dose })),
      guardrailsApplied: validated.guardrailsApplied,
    };
  }

  if (name === "swap_station_exercise") {
    const session = ctx.session || rebuildWorkingSession(ctx).session;
    const flat = flattenSessionStations(session);
    let targetSt =
      Number.isInteger(safeArgs.stationIndex) && flat[safeArgs.stationIndex]
        ? flat[safeArgs.stationIndex]
        : null;
    if (!targetSt && safeArgs.fromExerciseId) {
      targetSt = flat.find((s) => s.id === safeArgs.fromExerciseId) || null;
    }
    if (!targetSt && Number.isInteger(ctx.activeStationIndex)) {
      targetSt = flat[ctx.activeStationIndex] || null;
    }
    if (!targetSt) {
      return { ok: false, error: "Station not found." };
    }

    const activeGearSet = new Set(ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds);
    const soreZones = Object.entries(ctx.checkIn?.soreness || {})
      .filter(([, lvl]) => Number(lvl) >= 2)
      .map(([z]) => z);
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now, ctx.crossAppContext);
    const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || (ctx.checkIn?.soreness?.fingers || 0) >= 2);

    let nextId = safeArgs.toExerciseId;
    if (!nextId || !getExerciseById(nextId)) {
      nextId = findSafeReplacement({
        exerciseId: targetSt.id,
        soreZones,
        activeGearSet,
        tendonBlocked,
        excludeIds: new Set(flat.map((s) => s.id)),
      });
    }

    const key = `${targetSt.bIdx}:${targetSt.eIdx}`;
    ctx.stationOverrides[key] = {
      ...(ctx.stationOverrides[key] || {}),
      replaceId: nextId,
      reason: safeArgs.reason || `Coach swap from ${targetSt.name}`,
    };
    const validated = rebuildWorkingSession(ctx, { preserveLayout: true });
    const updatedFlat = flattenSessionStations(validated.session);
    const updatedSt = updatedFlat[targetSt.flatIdx];
    if (updatedSt && Array.isArray(ctx.addedExercises)) {
      const addedIdx = ctx.addedExercises.findIndex(
        (item) => item?.blockIdx === targetSt.bIdx && item?.exercise?.id === targetSt.id,
      );
      if (addedIdx >= 0) {
        ctx.addedExercises[addedIdx] = { ...ctx.addedExercises[addedIdx], exercise: { ...updatedSt } };
      }
    }
    ctx.changes.push({
      kind: "swap",
      title: `Swapped ${targetSt.name}`,
      detail: `Now ${updatedSt?.name || nextId}`,
    });
    return {
      ok: true,
      stationIndex: targetSt.flatIdx,
      previousId: targetSt.id,
      newId: updatedSt?.id,
      newName: updatedSt?.name,
      guardrailsApplied: validated.guardrailsApplied,
    };
  }

  if (name === "adjust_station_dose") {
    const session = ctx.session || rebuildWorkingSession(ctx).session;
    const flat = flattenSessionStations(session);
    const idx = Number.isInteger(safeArgs.stationIndex)
      ? safeArgs.stationIndex
      : ctx.activeStationIndex ?? 0;
    const targetSt = flat[idx];
    if (!targetSt) return { ok: false, error: "Station index out of range." };

    const key = `${targetSt.bIdx}:${targetSt.eIdx}`;
    ctx.stationOverrides[key] = {
      ...(ctx.stationOverrides[key] || {}),
      ...(safeArgs.sets != null ? { sets: safeArgs.sets } : {}),
      ...(safeArgs.targetRpe != null ? { targetRpe: safeArgs.targetRpe } : {}),
      ...(safeArgs.targetLoadKg != null ? { targetLoadKg: safeArgs.targetLoadKg } : {}),
      reason: safeArgs.reason || "Coach dose adjustment",
    };
    const validated = rebuildWorkingSession(ctx, { preserveLayout: true });
    const updatedSt =
      validated.session?.blocks?.[targetSt.bIdx]?.exercises?.[targetSt.eIdx] ||
      flattenSessionStations(validated.session)[idx];
    if (updatedSt && Array.isArray(ctx.addedExercises)) {
      const addedIdx = ctx.addedExercises.findIndex(
        (item) => item?.blockIdx === targetSt.bIdx && item?.exercise?.id === targetSt.id,
      );
      if (addedIdx >= 0) {
        ctx.addedExercises[addedIdx] = { ...ctx.addedExercises[addedIdx], exercise: { ...updatedSt } };
      }
    }
    ctx.changes.push({
      kind: "dose",
      title: `Adjusted ${updatedSt?.name || targetSt.name}`,
      detail: safeArgs.reason || "Updated sets/effort",
    });
    return {
      ok: true,
      stationIndex: idx,
      blockIdx: targetSt.bIdx,
      inBlockIdx: targetSt.eIdx,
      id: updatedSt?.id,
      name: updatedSt?.name,
      targetSets: updatedSt?.targetSets,
      targetRpe: updatedSt?.targetRpe,
      targetLoadKg: updatedSt?.targetLoadKg,
      recommendedLoadKg: updatedSt?.recommendedLoadKg,
      recommendedLoadPctBw: updatedSt?.recommendedLoadPctBw,
      loadDisplay: updatedSt?.loadDisplay,
      loadRecipe: updatedSt?.loadRecipe,
      dose: updatedSt?.dose,
    };
  }

  if (name === "add_session_exercise") {
    const session = ctx.session || rebuildWorkingSession(ctx).session;
    const blockIdx = safeArgs.block === "warmup" ? 0 : safeArgs.block === "cooldown" ? 2 : 1;
    const rawQuery = String(safeArgs.query || "").trim().toLowerCase();
    const queryNegCtx = collectNegatedSpans(rawQuery);
    const positiveQuery = queryNegCtx.stripped;
    const queryIntents = analyzeAllEquipmentIntents(queryNegCtx);

    const excludedEqSet = new Set(Array.isArray(safeArgs.excludeEquipmentIds) ? safeArgs.excludeEquipmentIds : []);
    for (const [id, intent] of queryIntents.entries) {
      if (intent.negates && !intent.wants) {
        excludedEqSet.add(id);
      }
    }

    let inferredEq = safeArgs.equipmentId || null;
    if (inferredEq && excludedEqSet.has(inferredEq)) {
      inferredEq = null;
    }
    if (!inferredEq && rawQuery) {
      if (queryIntents.box.wants && !excludedEqSet.has("box")) inferredEq = "box";
      else if (queryIntents.bench.wants && !excludedEqSet.has("bench")) inferredEq = "bench";
      else if (/\b(pulley|cable)\b/.test(positiveQuery) && !excludedEqSet.has("pulley")) inferredEq = "pulley";
      else if (/\b(weighted\s*vest|vest)\b/.test(positiveQuery) && !excludedEqSet.has("vest")) inferredEq = "vest";
      else if (/\b(pull-?up|pullup|chin-?up|frenchies|bar|dip|hanging)\b/.test(positiveQuery) && !excludedEqSet.has("bar")) inferredEq = "bar";
      else if (/\b(pinch)\b/.test(positiveQuery) && !excludedEqSet.has("pinch")) inferredEq = "pinch";
      else if (/\b(plates?|weight\s*plates?)\b/.test(positiveQuery) && !excludedEqSet.has("plates")) inferredEq = "plates";
      else if (/\b(kettlebells?|kb)\b/.test(positiveQuery) && !excludedEqSet.has("kettlebells")) inferredEq = "kettlebells";
      else if (/\b(dumbbells?|db)\b/.test(positiveQuery) && !excludedEqSet.has("dumbbells")) inferredEq = "dumbbells";
      else if (/\b(band)\b/.test(positiveQuery) && !excludedEqSet.has("band")) inferredEq = "band";
      else if (/\b(bm\s*2000|beastmaker\s*2000)\b/.test(positiveQuery) && !excludedEqSet.has("bm2000")) inferredEq = "bm2000";
      else if (/\b(bm\s*1000|beastmaker\s*1000)\b/.test(positiveQuery) && !excludedEqSet.has("bm1000")) inferredEq = "bm1000";
    }

    if (inferredEq) {
      ctx.gearMode = "equipment";
      if (!ctx.equipmentIds.includes(inferredEq)) {
        ctx.equipmentIds = [...ctx.equipmentIds, inferredEq];
      }
      const barNegatedInQuery = queryIntents.bar.negates && !queryIntents.bar.wants;
      if (
        inferredEq === "vest" &&
        !excludedEqSet.has("bar") &&
        !barNegatedInQuery &&
        /\b(pull-?up|pullup|chin-?up|frenchies|bar|dip|hanging)\b/.test(positiveQuery) &&
        !ctx.equipmentIds.includes("bar")
      ) {
        ctx.equipmentIds = [...ctx.equipmentIds, "bar"];
      }
      if (
        inferredEq === "bench" &&
        !excludedEqSet.has("dumbbells") &&
        queryIntents.dumbbells.wants &&
        !ctx.equipmentIds.includes("dumbbells")
      ) {
        ctx.equipmentIds = [...ctx.equipmentIds, "dumbbells"];
      }
      ctx.sessionConfigChanged = true;
    }

    const activeGearSet = new Set(ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds);
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now, ctx.crossAppContext);
    const fingerSore = Number(ctx.checkIn?.soreness?.fingers || 0) >= 2;
    const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || fingerSore);
    const soreZones = new Set(
      Object.entries(ctx.checkIn?.soreness || {})
        .filter(([, lvl]) => Number(lvl) >= 2)
        .map(([z]) => z),
    );
    const existingIds = new Set(flattenSessionStations(session).map((s) => s.id));

    const isSafeAndMatch = (ex) => {
      if (!ex) return false;
      if (tendonBlocked && isFingerHangExercise(ex.id)) return false;
      const prof = EXERCISE_PROFILES[ex.id];
      if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
      const req = inferRequiredEquip(ex);
      const loadEq = ex.loadEquipment || prof?.loadEquipment || null;
      if (loadEq && excludedEqSet.has(loadEq)) return false;
      if (loadEq && loadEq !== "vest" && !activeGearSet.has(loadEq)) return false;
      if (req.some((r) => r !== "bm1000" && r !== "bm2000" && excludedEqSet.has(r))) return false;
      if (isFingerHangExercise(ex.id) || req.includes("bm1000") || req.includes("bm2000")) {
        const hasNonExcludedBoard =
          (activeGearSet.has("bm1000") && !excludedEqSet.has("bm1000")) ||
          (activeGearSet.has("bm2000") && !excludedEqSet.has("bm2000"));
        if (!hasNonExcludedBoard) return false;
      }
      if (!isExerciseCompatibleWithGear(ex, activeGearSet)) return false;
      if (inferredEq === "vest") {
        return VEST_UPPER_IDS.has(ex.id) || VEST_LOWER_IDS.has(ex.id);
      }
      if (inferredEq === "bm1000" || inferredEq === "bm2000") {
        return isFingerHangExercise(ex.id) || req.includes("bm1000") || req.includes("bm2000");
      }
      if (inferredEq && !req.includes(inferredEq)) return false;
      return true;
    };

    let chosen = safeArgs.exerciseId ? getExerciseById(safeArgs.exerciseId) : null;
    if (chosen && !isSafeAndMatch(chosen)) {
      if (safeArgs.exerciseId && !safeArgs.query) {
        return { ok: false, error: `${chosen.name} is not compatible with your active equipment or safety constraints.` };
      }
      chosen = null;
    }

    if (!chosen) {
      const catalog = getExerciseCatalog();
      const PREFERRED_BY_EQ = {
        bm1000: ["bm-max-hang", "board-hang", "bm-density-hang", "bm-sloper-hang"],
        bm2000: ["bm-max-hang", "board-hang", "bm-density-hang", "bm-sloper-hang"],
        bar: ["strict-pull-up", "scapular-pull-up", "lock-off-pull-up", "chin-up", "hanging-knee-to-bar", "bar-dip"],
        pinch: ["pinch-lift", "pinch-hold", "plate-pinch"],
        bench: ["bench-dip", "bench-hip-thrust", "bench-reverse-crunch", "bench-dragon-flag", "decline-bench-crunch"],
        box: ["box-squat", "box-step-up", "box-dip", "box-jump", "box-incline-push-up", "box-lateral-step-over"],
        plates: ["plate-goblet-squat", "plate-sit-up", "plate-halo"],
        pulley: ["pulley-lat-pulldown", "pulley-cable-row"],
        vest: ["push-up", "bulgarian-split-squat", "split-squat", "reverse-lunge", "bodyweight-squat", "tempo-push-up"],
      };

      const STOP_WORDS = new Set([
        "add", "append", "include", "to", "this", "the", "a", "an", "my", "for",
        "with", "into", "on", "in", "of", "at", "by", "or", "is", "it", "please",
        "can", "you", "exercise", "exercises", "drill", "drills", "movement",
        "movements", "session", "workout", "today", "some", "another", "new", "one",
      ]);
      const EQ_PHRASE_BY_ID = {
        box: [/\b40\s*[x×]\s*50\s*[x×]\s*60(?:\s*cm)?\b/g, /\b(?:40|50|60)\s*cm\b/g, /\bplyo\s*box(?:es)?\b/g, /\bbox(?:es)?\b/g],
        bar: [/\bpull-?up\s*bar\b/g, /\bbar\b/g],
        pinch: [/\bpinch\s*block\b/g],
        kettlebells: [/\b(?:kettlebells?|kb)\b/g],
        dumbbells: [/\b(?:dumbbells?|db)\b/g],
        band: [/\b(?:resistance\s*)?band\b/g],
        plates: [/\b(?:weight\s*)?plates?\b/g],
        bench: [/\b(?:training\s*)?bench\b/g],
        vest: [/\b(?:weighted\s*)?vest\b/g],
        pulley: [/\bpulley\b/g],
        bm1000: [/\b(?:bm\s*1000|beastmaker\s*1000)\b/g],
        bm2000: [/\b(?:bm\s*2000|beastmaker\s*2000)\b/g],
      };

      let cleanedQuery = positiveQuery;
      if (inferredEq && EQ_PHRASE_BY_ID[inferredEq]) {
        for (const re of EQ_PHRASE_BY_ID[inferredEq]) {
          cleanedQuery = cleanedQuery.replace(re, " ");
        }
      }
      const specificTokens = cleanedQuery
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/[\s-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

      const preferredOrder = inferredEq && PREFERRED_BY_EQ[inferredEq] ? PREFERRED_BY_EQ[inferredEq] : [];

      const scoreExercise = (ex) => {
        if (!specificTokens.length) return 0;
        const idWords = ex.id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        const nameWords = ex.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        const targetWords = new Set([...idWords, ...nameWords]);
        const targetText = `${ex.id} ${ex.name}`.toLowerCase();
        let nameHits = 0;
        for (const tk of specificTokens) {
          const singular = tk.length > 3 && tk.endsWith("s") ? tk.slice(0, -1) : tk;
          if (
            targetWords.has(tk) ||
            targetWords.has(singular) ||
            (tk.length >= 4 && (targetText.includes(tk) || targetText.includes(singular)))
          ) {
            nameHits += 1;
          }
        }
        if (nameHits > 0) {
          const coverage = nameHits / Math.max(1, idWords.length);
          const prefIdx = preferredOrder.indexOf(ex.id);
          const prefBonus = prefIdx >= 0 ? (preferredOrder.length - prefIdx) * 0.01 : 0;
          return nameHits * 100 + coverage * 10 + prefBonus;
        }
        const secondary = `${ex.cue || ""} ${EXERCISE_PROFILES[ex.id]?.pattern || ""}`.toLowerCase();
        let secHits = 0;
        for (const tk of specificTokens) {
          const singular = tk.length > 3 && tk.endsWith("s") ? tk.slice(0, -1) : tk;
          if (tk.length >= 3 && (secondary.includes(tk) || secondary.includes(singular))) secHits += 1;
        }
        return secHits;
      };

      if (specificTokens.length > 0) {
        let best = null;
        let bestScore = 0;
        for (const ex of catalog) {
          if (existingIds.has(ex.id) || !isSafeAndMatch(ex)) continue;
          const sc = scoreExercise(ex);
          if (sc > bestScore) {
            bestScore = sc;
            best = ex;
          }
        }
        if (best && (bestScore >= 100 || (!inferredEq && bestScore > 0))) {
          chosen = best;
        } else {
          let bestAny = null;
          let bestAnyScore = 0;
          for (const ex of catalog) {
            if (!isSafeAndMatch(ex)) continue;
            const sc = scoreExercise(ex);
            if (sc > bestAnyScore) {
              bestAnyScore = sc;
              bestAny = ex;
            }
          }
          if (bestAny && bestAnyScore >= 100) {
            chosen = bestAny;
          }
        }
      }

      if (!chosen && preferredOrder.length > 0) {
        for (const prefId of preferredOrder) {
          const item = getExerciseById(prefId);
          if (item && !existingIds.has(item.id) && isSafeAndMatch(item)) {
            chosen = item;
            break;
          }
        }
      }

      if (!chosen && (inferredEq || specificTokens.length === 0)) {
        chosen =
          catalog.find((ex) => !existingIds.has(ex.id) && isSafeAndMatch(ex)) ||
          catalog.find((ex) => isSafeAndMatch(ex));
      }
    }

    if (!chosen) {
      return { ok: false, error: "Could not find a safe matching exercise to add." };
    }

    const preferredBoardId =
      inferredEq === "bm1000" || inferredEq === "bm2000"
        ? inferredEq
        : ctx.equipmentIds.find((id) => (id === "bm1000" || id === "bm2000") && !excludedEqSet.has(id));
    const boardName = preferredBoardId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000";
    const slotSeconds = blockIdx === 1 ? 240 : 120;
    const rx = getExercisePrescription(
      chosen.id,
      slotSeconds,
      boardName,
      ctx.sessionConfig.climbingGrade || ctx.state.profile.climbingGrade || "7a",
      ctx.state.profile.benchmarks?.bodyweightKg || 70,
    );
    let rawExercise = {
      ...chosen,
      ...(rx || {}),
      id: chosen.id,
      ...(isFingerHangExercise(chosen.id) && preferredBoardId ? { gear: boardName } : {}),
      seconds: slotSeconds,
      restSec: rx?.intervals?.setRestSec ?? rx?.intervals?.restSec ?? 60,
      rationale: safeArgs.reason || "Added by AI Coach",
    };
    const effortId = ctx.sessionConfig.effortId || "standard";
    const inv = ctx.state.profile?.inventory;
    if (
      isFingerHangExercise(chosen.id) &&
      rawExercise.recommendedLoadKg > 0 &&
      (activeGearSet.has("vest") || activeGearSet.has("plates"))
    ) {
      const loadRecipe = formatPlateRecipe(rawExercise.recommendedLoadKg, inv, activeGearSet);
      if (loadRecipe) rawExercise.loadRecipe = loadRecipe;
    }
    const weightedSpec = WEIGHTED_EXERCISE_SPECS[chosen.id];
    if (weightedSpec) {
      const opts = { singlePlate: Boolean(weightedSpec.singlePlate), pair: Boolean(weightedSpec.pair) };
      const desired = weightedSpec.effortKg[effortId] ?? weightedSpec.effortKg.standard;
      const availableLoadsKg = getAvailableLoads(weightedSpec.loadEquipment, inv, opts);
      const loadKg = snapLoadToInventory(desired, weightedSpec.loadEquipment, inv, opts);
      rawExercise = decorateExerciseWithLoad(rawExercise, weightedSpec.loadEquipment, loadKg, availableLoadsKg, opts, false);
    } else if (inferredEq === "vest" && (VEST_UPPER_IDS.has(chosen.id) || VEST_LOWER_IDS.has(chosen.id))) {
      const desired = VEST_LOWER_IDS.has(chosen.id)
        ? (VEST_EFFORT_LOWER[effortId] ?? 8)
        : (VEST_EFFORT_UPPER[effortId] ?? 7);
      const availableLoadsKg = getAvailableLoads("vest", inv);
      const loadKg = snapLoadToInventory(desired, "vest", inv);
      rawExercise = decorateExerciseWithLoad(rawExercise, "vest", loadKg, availableLoadsKg, {}, true);
      if (rawExercise.gear && !String(rawExercise.gear).toLowerCase().includes("weighted vest")) {
        rawExercise.gear = `${rawExercise.gear} + Weighted vest`;
      }
    }
    const parsedTargets = parseSetsAndTargetsFromDose(rawExercise);
    const baseRir = Math.max(1, Math.min(5, 3 + (readiness?.modifiers?.rirOffset || 0)));
    const targetRpe = blockIdx === 1 ? Math.max(5, Math.min(9.5, 10 - baseRir)) : 6;
    const newExercise = {
      ...rawExercise,
      targetSets: parsedTargets.targetSets,
      targetReps: parsedTargets.targetReps,
      targetHoldSec: parsedTargets.targetHoldSec,
      targetRpe,
      pattern: parsedTargets.profile?.pattern || EXERCISE_PROFILES[chosen.id]?.pattern || "mobility",
      restSec: parsedTargets.restSec || rawExercise.restSec,
    };

    const nextBlocks = session.blocks.map((b, idx) =>
      idx === blockIdx ? { ...b, exercises: [...(b.exercises || []), newExercise] } : b,
    );
    ctx.session = { ...session, blocks: nextBlocks };
    if (!Array.isArray(ctx.addedExercises)) ctx.addedExercises = [];
    ctx.addedExercises.push({ blockIdx, exercise: newExercise });
    if (!Array.isArray(ctx.newlyAddedExercises)) ctx.newlyAddedExercises = [];
    ctx.newlyAddedExercises.push({ blockIdx, exercise: newExercise });
    if (!Array.isArray(ctx.changes)) ctx.changes = [];
    ctx.changes.push({
      kind: "session",
      title: `Added ${newExercise.name}`,
      detail: blockIdx === 0 ? "Warm-up" : blockIdx === 2 ? "Cool-down" : "Main block",
    });

    return {
      ok: true,
      blockIdx,
      exerciseId: newExercise.id,
      name: newExercise.name,
      gear: newExercise.gear,
      dose: newExercise.dose,
    };
  }

  if (name === "update_athlete_profile") {
    const p = { ...ctx.state.profile };
    if (safeArgs.goal && TRAINING_GOALS.some((g) => g.id === safeArgs.goal)) p.goal = safeArgs.goal;
    if (safeArgs.experience && EXPERIENCE_TIERS.some((e) => e.id === safeArgs.experience)) {
      p.experience = safeArgs.experience;
    }
    if (Number.isFinite(Number(safeArgs.weeklyFrequency))) {
      p.weeklyFrequency = Math.max(1, Math.min(7, Math.round(Number(safeArgs.weeklyFrequency))));
    }
    if (typeof safeArgs.climbingGrade === "string") {
      p.climbingGrade = safeArgs.climbingGrade;
    }
    if (Number.isFinite(Number(safeArgs.bodyweightKg))) {
      p.benchmarks = {
        ...p.benchmarks,
        bodyweightKg: Math.max(35, Math.min(180, Math.round(Number(safeArgs.bodyweightKg)))),
      };
    }
    ctx.state = { ...ctx.state, profile: p };
    ctx.profileChanged = true;
    rebuildWorkingSession(ctx);
    ctx.changes.push({
      kind: "profile",
      title: "Updated athlete profile",
      detail: `${p.goal} · ${p.weeklyFrequency}x/wk`,
    });
    return { ok: true, profile: p };
  }

  if (name === "get_progress_insights") {
    const analytics = computeAnalytics(ctx.state, ctx.now);
    const tf = safeArgs.timeframe || "30d";
    const cutoff = tf === "7d" ? ctx.now - 7 * 86400_000 : tf === "30d" ? ctx.now - 30 * 86400_000 : 0;
    const filtered = (ctx.state.sessions || []).filter((s) => (s.date || 0) >= cutoff);
    return {
      timeframe: tf,
      sessionsInRange: filtered.length,
      minutesInRange: Math.round(filtered.reduce((sum, s) => sum + (s.seconds || 0), 0) / 60),
      summary: analytics.summary,
      recoveryStatus: analytics.recoveryStatus,
      recentPRs: (analytics.prWall || []).slice(0, 5),
      nextAdaptations: (analytics.nextAdaptationPreview || []).slice(0, 4),
    };
  }

  if (name === "get_cross_app_context") {
    return summarizePeerLoadForFieldwork(ctx.crossAppContext, ctx.now);
  }

  if (name === "acknowledge_peer_coach_note") {
    const noteId = String(safeArgs.noteId || "").trim();
    if (!noteId) return { ok: false, error: "noteId is required." };
    ctx.peerNoteActions = ctx.peerNoteActions || [];
    ctx.peerNoteActions.push({ type: "ack", noteId });
    if (ctx.crossAppContext && Array.isArray(ctx.crossAppContext.activePeerNotes)) {
      ctx.crossAppContext = {
        ...ctx.crossAppContext,
        activePeerNotes: ctx.crossAppContext.activePeerNotes.filter((n) => n.id !== noteId),
      };
    }
    return { ok: true, acknowledgedNoteId: noteId };
  }

  if (name === "leave_peer_coach_note") {
    const message = String(safeArgs.message || "").trim();
    if (!message) return { ok: false, error: "message is required." };
    const toApp = safeArgs.toApp === "cruxlab" ? "cruxlab" : "biegatak";
    const note = {
      fromApp: "fieldwork",
      toApp,
      category: String(safeArgs.category || "fatigue_warning"),
      priority: String(safeArgs.priority || "medium"),
      message: message.slice(0, 600),
      ttlHours: Number(safeArgs.ttlHours) || 48,
    };
    ctx.peerNoteActions = ctx.peerNoteActions || [];
    ctx.peerNoteActions.push({ type: "create", note });
    return { ok: true, queuedForPeer: true, note };
  }

  if (name === "get_planned_training") {
    const mesocycle = ctx.state.mesocycle || generateMesocycle(ctx.state.profile, ctx.state.sessions, ctx.now);
    const activeWeek = resolveMesocycleCurrentWeek(mesocycle, ctx.now);
    const weekNumber = safeArgs.weekNumber != null
      ? Math.max(1, Math.min(mesocycle.weeks?.length || 5, Math.round(Number(safeArgs.weekNumber))))
      : activeWeek;
    const difficultyScalePct = clampDifficultyScalePct(
      ctx.sessionConfig.difficultyScalePct ?? ctx.state.profile.difficultyScalePct ?? 0,
    );
    const microcycle = materializePlannedMicrocycle(
      { ...ctx.state, mesocycle },
      {
        weekNumber,
        difficultyScalePct,
        checkIn: ctx.checkIn,
        crossAppContext: ctx.crossAppContext,
        now: ctx.now,
      },
    );
    const orchestratedPlan = getStoredOrchestratedPlan(ctx.state);
    const difficultyCurve = (mesocycle.weeks || []).map((w) => ({
      week: w.week,
      phase: w.phase,
      phaseName: w.phaseName,
      volumeFactor: w.volumeFactor,
      difficultyBiasPct: w.difficultyBiasPct ?? difficultyScalePct,
    }));
    const activeMethods = ["fractional_volume_landmarks", "rir_rpe_autoregulation", "multi_system_ewma_banister"]
      .map((id) => {
        const m = SCIENTIFIC_METHODS_REGISTRY[id];
        if (!m) return null;
        return {
          id: m.id,
          name: m.name,
          domain: m.domain,
          summary: m.summary,
          citations: (m.citationIds || []).map((k) => LITERATURE_CITATIONS[k]).filter(Boolean),
        };
      })
      .filter(Boolean);

    return {
      ok: true,
      weekNumber,
      microcycle,
      mesocycleOverview: {
        currentWeek: activeWeek,
        goal: mesocycle.goal,
        orchestratedBy: mesocycle.orchestratedBy || null,
        weeks: difficultyCurve,
      },
      muscleVolumeStatus: microcycle.muscleVolumeStatus,
      difficultyCurve,
      orchestratedPlanStatus: orchestratedPlan
        ? {
            orchestratedBy: orchestratedPlan.orchestratedBy,
            priorityTier: orchestratedPlan.priorityTier,
            weekStart: orchestratedPlan.weekStart,
            weekEnd: orchestratedPlan.weekEnd,
            directiveId: orchestratedPlan.directiveId || null,
          }
        : null,
      scientificMethods: activeMethods,
    };
  }

  if (name === "scale_training_difficulty") {
    const prevScale = clampDifficultyScalePct(
      ctx.sessionConfig.difficultyScalePct ?? ctx.state.profile.difficultyScalePct ?? 0,
    );
    const nextRaw = safeArgs.difficultyScalePct != null
      ? Number(safeArgs.difficultyScalePct)
      : safeArgs.deltaPct != null
        ? prevScale + Number(safeArgs.deltaPct)
        : prevScale;
    const nextScale = clampDifficultyScalePct(nextRaw);
    const nextEffortId = difficultyScalePctToEffortId(nextScale);

    ctx.sessionConfig.difficultyScalePct = nextScale;
    ctx.sessionConfig.effortId = nextEffortId;
    ctx.sessionConfigChanged = true;
    ctx.state = {
      ...ctx.state,
      profile: { ...ctx.state.profile, difficultyScalePct: nextScale },
    };
    ctx.profileChanged = true;
    ctx.stationOverrides = {};

    const crossAppRuns = Array.isArray(ctx.crossAppContext?.peerLoad) ? ctx.crossAppContext.peerLoad : [];
    const systemLoads = computeMultiSystemLoadModel(ctx.state.sessions, ctx.now, crossAppRuns);
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now, ctx.crossAppContext);
    const adj = computeDifficultyScaleAdjustment(nextScale, {
      goal: ctx.state.profile.goal,
      systemLoads,
      tendonGuardrail: Boolean(readiness.fingerGuardrail?.blocked),
    });

    const validated = rebuildWorkingSession(ctx);
    const flat = flattenSessionStations(validated.session);
    const swaps = flat.filter((s) => s.progressionSwappedFrom).map((s) => ({
      from: s.progressionSwappedFrom,
      to: s.name,
      difficulty: s.difficulty ?? null,
    }));

    ctx.changes.push({
      kind: "difficulty",
      title: `Scaled difficulty to ${nextScale >= 0 ? "+" : ""}${nextScale}%`,
      detail: safeArgs.reason || `${nextEffortId} · RIR ${adj.rirDelta >= 0 ? "+" : ""}${adj.rirDelta}, sets ×${adj.volumeMultiplier}`,
    });

    return {
      ok: true,
      previousScalePct: prevScale,
      difficultyScalePct: nextScale,
      effortId: nextEffortId,
      physiologicalChanges: {
        rirDelta: adj.rirDelta,
        loadMultiplier: adj.loadMultiplier,
        volumeMultiplier: adj.volumeMultiplier,
        restMultiplier: adj.restMultiplier,
        progressionSteps: adj.progressionStepDelta,
        swaps,
        planIntelligence: validated.session.planIntelligence || null,
        guardrailClamped: Boolean(adj.clampedByGuardrail),
      },
      guardrailsApplied: validated.guardrailsApplied,
    };
  }

  if (name === "adjust_planned_microcycle") {
    const baseMeso = ctx.state.mesocycle || generateMesocycle(ctx.state.profile, ctx.state.sessions, ctx.now);
    const targetWeek = safeArgs.weekNumber != null
      ? Math.max(1, Math.min(baseMeso.weeks?.length || 5, Math.round(Number(safeArgs.weekNumber))))
      : resolveMesocycleCurrentWeek(baseMeso, ctx.now);
    const boostMuscles = Array.isArray(safeArgs.boostMuscles) ? safeArgs.boostMuscles : [];
    const reduceMuscles = Array.isArray(safeArgs.reduceMuscles) ? safeArgs.reduceMuscles : [];
    const nextWeeks = (baseMeso.weeks || []).map((w, idx) => {
      if (idx + 1 !== targetWeek) return w;
      let volumeFactor = w.volumeFactor ?? 1.0;
      if (safeArgs.reduceHighAcwrVolume) {
        volumeFactor = Math.max(0.55, Number((volumeFactor * 0.8).toFixed(2)));
      }
      if (boostMuscles.length > 0 && !safeArgs.reduceHighAcwrVolume) {
        volumeFactor = Math.min(1.25, Number((volumeFactor * 1.1).toFixed(2)));
      }
      const nextDays = (w.days || []).map((day) => {
        if (!day || day.isRest) return day;
        let nextPlanId = day.planId;
        if (safeArgs.shiftLowerBodyAwayFromRunDates && nextPlanId === "run") {
          nextPlanId = "cali";
        }
        if (boostMuscles.some((m) => m === "finger_flexors" || m === "lats_teres") && nextPlanId === "run") {
          nextPlanId = "climb";
        }
        return {
          ...day,
          planId: nextPlanId,
          targetMusclesBias: boostMuscles.length ? boostMuscles : day.targetMusclesBias,
          excludedMuscles: reduceMuscles.length ? reduceMuscles : day.excludedMuscles,
        };
      });
      return {
        ...w,
        volumeFactor,
        ...(safeArgs.weeklyDifficultyBiasPct != null
          ? { difficultyBiasPct: clampDifficultyScalePct(safeArgs.weeklyDifficultyBiasPct) }
          : {}),
        days: nextDays,
      };
    });

    const updatedMeso = {
      ...baseMeso,
      weeks: nextWeeks,
    };
    ctx.state = {
      ...ctx.state,
      mesocycle: updatedMeso,
      ...(safeArgs.weeklyDifficultyBiasPct != null
        ? {
            profile: {
              ...ctx.state.profile,
              difficultyScalePct: clampDifficultyScalePct(safeArgs.weeklyDifficultyBiasPct),
            },
          }
        : {}),
    };
    ctx.mesocycleChanged = true;
    if (safeArgs.weeklyDifficultyBiasPct != null) {
      const bias = clampDifficultyScalePct(safeArgs.weeklyDifficultyBiasPct);
      ctx.sessionConfig.difficultyScalePct = bias;
      ctx.sessionConfig.effortId = difficultyScalePctToEffortId(bias);
      ctx.sessionConfigChanged = true;
      ctx.profileChanged = true;
    }

    const microcycle = materializePlannedMicrocycle(ctx.state, {
      weekNumber: targetWeek,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct ?? ctx.state.profile.difficultyScalePct ?? 0,
      checkIn: ctx.checkIn,
      crossAppContext: ctx.crossAppContext,
      now: ctx.now,
    });
    rebuildWorkingSession(ctx);

    ctx.changes.push({
      kind: "microcycle",
      title: `Adjusted Week ${targetWeek} microcycle`,
      detail: safeArgs.reason || "Updated planned weekly balance & volume",
    });

    return {
      ok: true,
      weekNumber: targetWeek,
      boostMuscles,
      reduceMuscles,
      microcycle,
      methodsCited: [
        LITERATURE_CITATIONS.schoenfeld_2017_volume,
        LITERATURE_CITATIONS.williams_2017_ewma_acwr,
        LITERATURE_CITATIONS.schumann_2022_concurrent,
      ].filter(Boolean),
    };
  }

  return { ok: false, error: `Unknown tool: ${name}` };
}

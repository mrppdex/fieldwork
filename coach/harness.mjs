/**
 * AI Coach Harness Orchestrator.
 * - Routes active coaching skills based on user intent & surface
 * - Runs a bounded multi-step DeepSeek tool-calling loop when API key is configured
 * - Falls back cleanly to a deterministic local coach using the exact same tools & validator
 *   when no key is set, offline, or when a network error occurs
 * - Generates plain-English Progress Digests & Post-Session Debriefs
 */

import { callDeepSeekChat, normalizeCoachSettings, resolveActiveModel } from "./deepseek.mjs";
import { routeSkills, composeSkillSystemPrompt } from "./skills.mjs";
import {
  COACH_TOOL_DEFINITIONS,
  executeCoachTool,
  rebuildWorkingSession,
  collectNegatedSpans,
  analyzeAllEquipmentIntents,
} from "./tools.mjs";
import { BODY_ZONES, computeAnalytics, summarizeCompletedExercises } from "../adaptive.mjs";
import { getExerciseCatalog } from "../engine.mjs";
import { summarizePeerLoadForFieldwork } from "./crossApp.mjs";

const ZONE_KEYWORDS = {
  fingers: ["finger", "fingers", "pulley", "pulleys", "crimp", "knuckle", "knuckles"],
  wrists: ["wrist", "wrists"],
  elbows: ["elbow", "elbows", "forearm", "forearms", "tendonitis", "tendinitis"],
  shoulders: ["shoulder", "shoulders", "rotator"],
  upper_back: ["upper back", "scapula", "neck", "trap", "traps"],
  lower_back: ["lower back", "lumbar"],
  hips: ["hip", "hips", "groin"],
  knees: ["knee", "knees"],
  ankles_calves: ["ankle", "ankles", "calf", "calves", "achilles"],
};

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ZONE_KEYWORD_REGEXES = Object.fromEntries(
  Object.entries(ZONE_KEYWORDS).map(([zone, words]) => [
    zone,
    words.map((w) => new RegExp(`\\b${escapeRegExp(w).replace(/[-\s]+/g, "[-\\s]+")}\\b`, "i")),
  ]),
);

let cachedExerciseNameStripRe = null;
function getExerciseNameStripRe() {
  if (cachedExerciseNameStripRe) return cachedExerciseNameStripRe;
  const phrases = new Set([
    "forearm plank",
    "forearm planks",
    "forearm release",
    "forearm stretch",
    "forearm stretches",
    "forearm roll",
    "forearm wall slides",
    "wrist rock",
    "wrist rocks",
    "ankle rock",
    "ankle rocks",
    "calf raise",
    "calf raises",
    "bent-knee calf raises",
    "calf roll",
    "calf rolls",
    "hip thrust",
    "hip thrusts",
    "hip switch",
    "hip switches",
    "hip flexor stretch",
    "hip abduction",
    "hip compression",
    "pulley row",
    "pulley rows",
    "knee hug",
    "knee hugs",
    "knee-to-bar",
    "knees-to-bar",
    "knee to bar",
    "high knee",
    "high knees",
    "high-knee sprint",
    "high-knee sprints",
    "shoulder tap",
    "shoulder taps",
    "pike shoulder taps",
    "scapula push-up",
    "scapula push-ups",
    "scapular push-up",
    "scapular push-ups",
    "scapula pushup",
    "scapular pushup",
    "scapula pull-up",
    "scapula pull-ups",
    "scapular pull-up",
    "scapular pull-ups",
    "scapula pullup",
    "scapular pullup",
    "fingerboard hang",
    "fingerboard hangs",
    "hangboard hang",
    "hangboard hangs",
    "finger hang",
    "finger hangs",
    "3-finger drag",
    "2-finger pocket",
  ]);
  for (const ex of getExerciseCatalog()) {
    if (ex?.name) phrases.add(ex.name.toLowerCase());
    if (ex?.id) phrases.add(ex.id.toLowerCase());
  }
  const patterns = [...phrases]
    .filter((p) => p.length >= 4)
    .sort((a, b) => b.length - a.length)
    .map((p) => {
      const escaped = escapeRegExp(p)
        .replace(/[’']/g, "[’']?")
        .replace(/[-\s]+/g, "[-\\s]+");
      return /(?:ch|sh|[sxz])$/i.test(p) ? `${escaped}(?:es)?` : `${escaped}s?`;
    });
  cachedExerciseNameStripRe = new RegExp(`\\b(?:${patterns.join("|")})\\b`, "gi");
  return cachedExerciseNameStripRe;
}

const MUSCLE_PHRASE_MAP = [
  ["upper back", "upper_back_scapular"],
  ["lower back", "lower_back_erectors"],
  ["hip flexors", "hip_flexors_adductors"],
  ["hip flexor", "hip_flexors_adductors"],
  ["forearms", "finger_flexors"],
  ["forearm", "finger_flexors"],
  ["flexors", "finger_flexors"],
  ["extensors", "forearm_extensors_pronators"],
  ["hamstrings", "hamstrings"],
  ["hamstring", "hamstrings"],
  ["shoulders", "anterior_delts"],
  ["shoulder", "anterior_delts"],
  ["delts", "lateral_posterior_delts"],
  ["quads", "quads"],
  ["quad", "quads"],
  ["glutes", "glutes"],
  ["glute", "glutes"],
  ["calves", "calves_achilles"],
  ["calf", "calves_achilles"],
  ["biceps", "biceps_brachialis"],
  ["bicep", "biceps_brachialis"],
  ["triceps", "triceps"],
  ["tricep", "triceps"],
  ["chest", "pecs"],
  ["pecs", "pecs"],
  ["lats", "lats_teres"],
  ["lat", "lats_teres"],
  ["core", "core_anterior"],
  ["abs", "core_anterior"],
  ["obliques", "core_obliques"],
  ["adductors", "hip_flexors_adductors"],
];

function extractMuscleMentions(text) {
  const found = [];
  const lower = String(text || "").toLowerCase();
  for (const [phrase, canonical] of MUSCLE_PHRASE_MAP) {
    if (new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i").test(lower) && !found.includes(canonical)) {
      found.push(canonical);
    }
  }
  return found;
}

function parseDifficultyScaleIntent(msg) {
  const pctMatch =
    msg.match(/(?:make\s+(?:it|today|session|this)\s+|scale\s+(?:up|down)\s+(?:by\s+)?)?(\d{1,2})\s*%\s*(harder|heavier|more intense|up|easier|lighter|down|less intense)?/i) ||
    msg.match(/(harder|easier|lighter|heavier|scale\s+up|scale\s+down)\s+(?:by\s+)?(\d{1,2})\s*%/i);
  if (!pctMatch) return null;

  let pct = 0;
  let dir = "";
  if (/^\d+$/.test(pctMatch[1])) {
    pct = Number(pctMatch[1]);
    dir = (pctMatch[2] || "").toLowerCase();
  } else {
    dir = (pctMatch[1] || "").toLowerCase();
    pct = Number(pctMatch[2]);
  }
  if (!Number.isFinite(pct) || pct <= 0) return null;

  const isDown =
    /easier|lighter|down|less/.test(dir) ||
    /\bscale\s+down\b|\beasier\b|\blighter\b/.test(msg);
  const signedDelta = isDown ? -pct : pct;
  return { deltaPct: signedDelta };
}

function parseLocalIntent(userMessage = "", surface = "home", ctx, explicitConfig = null) {
  const msg = String(userMessage || "").toLowerCase();
  const calls = [];

  if (explicitConfig && typeof explicitConfig === "object") {
    calls.push({
      name: "build_tailored_session",
      args: {
        ...explicitConfig,
        mustIncludeGear:
          explicitConfig.gearMode === "equipment" && Array.isArray(explicitConfig.equipmentIds)
            ? explicitConfig.equipmentIds
            : [],
        reason: "Updated from your customized setup",
      },
    });
    return calls;
  }

  const negCtx = collectNegatedSpans(msg);
  const sorenessText = negCtx.stripped.replace(getExerciseNameStripRe(), " ");

  // 1b. Percentage difficulty scaling intent (e.g., "make today 25% harder", "scale down 20%")
  const scaleIntent = parseDifficultyScaleIntent(msg);
  if (scaleIntent) {
    calls.push({
      name: "scale_training_difficulty",
      args: {
        deltaPct: scaleIntent.deltaPct,
        reason: scaleIntent.deltaPct > 0
          ? `Scaled up ${scaleIntent.deltaPct}% as requested`
          : `Scaled down ${Math.abs(scaleIntent.deltaPct)}% as requested`,
      },
    });
    return calls;
  }

  // 1c. Microcycle / muscle bias adjustment intent (e.g., "more lats and hamstrings, less shoulders")
  const boostClause = msg.match(/\b(?:more|boost|prioritize|focus\s+on|add\s+more)\s+([^,.]+)/i);
  const reduceClause = msg.match(/\b(?:less|reduce|fewer|trim|avoid)\s+([^,.]+)/i);
  const boostMuscles = boostClause ? extractMuscleMentions(boostClause[1]) : [];
  const reduceMuscles = reduceClause ? extractMuscleMentions(reduceClause[1]) : [];
  if (boostMuscles.length > 0 || reduceMuscles.length > 0 || /\b(shift\s+legs|away\s+from\s+(?:quality\s+)?runs?|high\s+acwr)\b/i.test(msg)) {
    calls.push({
      name: "adjust_planned_microcycle",
      args: {
        ...(boostMuscles.length ? { boostMuscles } : {}),
        ...(reduceMuscles.length ? { reduceMuscles } : {}),
        ...( /\b(shift\s+legs|away\s+from\s+(?:quality\s+)?runs?)\b/i.test(msg) ? { shiftLowerBodyAwayFromRunDates: true } : {}),
        ...( /\b(high\s+acwr|deload\s+week|reduce\s+volume)\b/i.test(msg) ? { reduceHighAcwrVolume: true } : {}),
        reason: "Adjusted weekly muscle balance & microcycle",
      },
    });
    return calls;
  }

  // 1d. Planned training / muscle overview query (e.g., "what muscles am I training this week?")
  if (/\b(what\s+muscles|which\s+muscles|planned\s+training|this\s+week['’]?s?\s+plan|upcoming\s+week|mesocycle|microcycle|sztab\s+plan|mev|mav|mrv)\b/i.test(msg)) {
    calls.push({ name: "get_planned_training", args: {} });
    return calls;
  }

  // 1. Detect soreness / fatigue mentions
  const sorenessPatch = {};
  for (const [zone, regexes] of Object.entries(ZONE_KEYWORD_REGEXES)) {
    if (regexes.some((re) => re.test(sorenessText))) {
      sorenessPatch[zone] = /\b(pain|hurt|sharp|bad|injured)\b/.test(msg) ? 3 : 2;
    }
  }
  const tired = /\b(tired|exhausted|poor sleep|low energy|fatigued|drained|sore)\b/.test(msg);
  if (Object.keys(sorenessPatch).length > 0 || tired) {
    calls.push({
      name: "assess_readiness",
      args: {
        ...(tired ? { sleep: 2, energy: 2 } : {}),
        ...(Object.keys(sorenessPatch).length > 0 ? { soreness: sorenessPatch } : {}),
      },
    });
  }

  const allEqIntents = analyzeAllEquipmentIntents(negCtx);
  const {
    bm2000: bm2000Intent,
    bm1000: bm1000Intent,
    bench: benchIntent,
    box: { wants: wantsBox },
    entries: eqIntents,
  } = allEqIntents;

  // 2. Add-exercise intent (both Home and Action Mode)
  if (/\b(add|append|include)\b/.test(negCtx.stripped) && !/\b(swap|replace)\b/.test(negCtx.stripped)) {
    let nextEq = [...(ctx.equipmentIds || [])];
    let removedAny = false;
    const excludedEqIds = [];
    for (const [id, intent] of eqIntents) {
      if (intent.negates && !intent.wants) {
        excludedEqIds.push(id);
        if (nextEq.includes(id)) {
          nextEq = nextEq.filter((x) => x !== id);
          removedAny = true;
        }
      }
    }
    if (removedAny) {
      calls.push({
        name: "build_tailored_session",
        args: {
          gearMode: nextEq.length > 0 ? "equipment" : "bodyweight",
          equipmentIds: nextEq,
          reason: "Removed excluded equipment",
        },
      });
    }

    const excludedSet = new Set(excludedEqIds);
    let equipmentId = null;
    if (wantsBox && !excludedSet.has("box")) equipmentId = "box";
    else if (benchIntent.wants && !excludedSet.has("bench")) equipmentId = "bench";
    else if (/\b(pulley|cable)\b/.test(negCtx.stripped) && !excludedSet.has("pulley")) equipmentId = "pulley";
    else if (/\b(weighted\s*vest|vest)\b/.test(negCtx.stripped) && !excludedSet.has("vest")) equipmentId = "vest";
    else if (/\b(pull-?up|pullup|chin-?up|frenchies|bar|dip|hanging)\b/.test(negCtx.stripped) && !excludedSet.has("bar")) equipmentId = "bar";
    else if (/\b(pinch)\b/.test(negCtx.stripped) && !excludedSet.has("pinch")) equipmentId = "pinch";
    else if (/\b(plates?|weight\s*plates?)\b/.test(negCtx.stripped) && !excludedSet.has("plates")) equipmentId = "plates";
    else if (/\b(kettlebell|kettlebells|kb)\b/.test(negCtx.stripped) && !excludedSet.has("kettlebells")) equipmentId = "kettlebells";
    else if (/\b(dumbbell|dumbbells|db)\b/.test(negCtx.stripped) && !excludedSet.has("dumbbells")) equipmentId = "dumbbells";
    else if (/\b(band)\b/.test(negCtx.stripped) && !excludedSet.has("band")) equipmentId = "band";
    else if (/\b(bm\s*2000|beastmaker\s*2000)\b/.test(negCtx.stripped) && !excludedSet.has("bm2000")) equipmentId = "bm2000";
    else if (/\b(bm\s*1000|beastmaker\s*1000)\b/.test(negCtx.stripped) && !excludedSet.has("bm1000")) equipmentId = "bm1000";

    calls.push({
      name: "add_session_exercise",
      args: {
        query: negCtx.stripped,
        ...(equipmentId ? { equipmentId } : {}),
        ...(excludedEqIds.length ? { excludeEquipmentIds: excludedEqIds } : {}),
        block: /\bwarm-?up\b/.test(negCtx.stripped)
          ? "warmup"
          : /\bcool-?down\b/.test(negCtx.stripped)
            ? "cooldown"
            : "main",
        reason: "Added as requested",
      },
    });
    return calls;
  }

  // 3. Player in-session intents
  if (surface === "player") {
    const idx = ctx.activeStationIndex ?? 0;
    if (/\b(pain|hurt|swap|replace|ache|uncomfortable|joint)\b/.test(msg)) {
      calls.push({
        name: "swap_station_exercise",
        args: {
          stationIndex: idx,
          reason: "Joint-friendly swap requested during Action Mode",
        },
      });
    } else if (/\b(hard|easier|lighter|scale down|drop|reduce)\b/.test(msg)) {
      const sessionForStation = ctx.session || (ctx.state ? rebuildWorkingSession(ctx).session : null);
      const flatStations = (sessionForStation?.blocks || []).flatMap((b) => b?.exercises || []);
      const activeStation = flatStations[idx] || null;
      const curSets = Number(activeStation?.targetSets ?? activeStation?.intervals?.sets) || 1;
      calls.push({
        name: "adjust_station_dose",
        args: {
          stationIndex: idx,
          ...(curSets > 1 ? { sets: Math.max(1, curSets - 1) } : {}),
          targetRpe: 6.5,
          reason: "Scaled down for smoother completion",
        },
      });
    } else if (/\b(easy|harder|heavier|push|increase)\b/.test(msg)) {
      calls.push({
        name: "adjust_station_dose",
        args: {
          stationIndex: idx,
          targetRpe: 8.5,
          reason: "Increased intensity as requested",
        },
      });
    }
    return calls;
  }

  // 3. Progress / Summary intents
  if (surface === "progress" || /\b(progress|stats|trend|pr|streak|how am i doing|summary)\b/.test(msg)) {
    calls.push({ name: "get_progress_insights", args: { timeframe: "30d" } });
    if (calls.length === 1) return calls;
  }

  // 4. Home session tailoring intents
  const sessionPatch = {};
  const minMatch = msg.match(/\b(\d{2})\s*(?:min|mins|minutes|m)\b/);
  if (minMatch) {
    sessionPatch.minutes = Math.max(15, Math.min(90, Number(minMatch[1])));
  } else if (/\b(short|quick|fast|express)\b/.test(negCtx.stripped)) {
    sessionPatch.minutes = 20;
  } else if (/\b(long|full)\b/.test(negCtx.stripped)) {
    sessionPatch.minutes = 45;
  }

  const gradeMatch = msg.match(/\b([678][abc]\+?)\b/);
  if (gradeMatch) {
    sessionPatch.climbingGrade = gradeMatch[1];
  }

  if (/\b(climb|climbing|boulder)\b/.test(negCtx.stripped)) sessionPatch.planId = "climb";
  else if (/\b(finger|beastmaker|hangboard|crimp|pinch)\b/.test(negCtx.stripped)) {
    sessionPatch.planId = "climb";
    sessionPatch.climbFocus = "fingers";
  }
  else if (/\b(run|running|legs|cardio)\b/.test(negCtx.stripped)) sessionPatch.planId = "run";
  else if (/\b(handstand|inversion|balance)\b/.test(negCtx.stripped)) sessionPatch.planId = "hands";
  else if (/\b(calisthenics|strength|upper|push|pull|core|bodyweight)\b/.test(negCtx.stripped)) sessionPatch.planId = "cali";

  const anyPositiveEq = eqIntents.some(([, intent]) => intent.wants);
  const requestedEq = [];

  if (/\b(bodyweight|no gear|no equipment|travel|hotel)\b/.test(msg) && !anyPositiveEq) {
    sessionPatch.gearMode = "bodyweight";
    sessionPatch.equipmentIds = [];
  } else {
    let nextEq = [...(ctx.equipmentIds || [])];
    let removedAny = false;
    for (const [id, intent] of eqIntents) {
      if (intent.negates && !intent.wants && nextEq.includes(id)) {
        nextEq = nextEq.filter((x) => x !== id);
        removedAny = true;
      }
    }
    if (bm2000Intent.wants) {
      if (!bm1000Intent.wants) nextEq = nextEq.filter((id) => id !== "bm1000");
      nextEq = ["bm2000", ...nextEq.filter((id) => id !== "bm2000")];
      requestedEq.push("bm2000");
    } else if (bm1000Intent.wants) {
      if (!bm2000Intent.wants) nextEq = nextEq.filter((id) => id !== "bm2000");
      nextEq = ["bm1000", ...nextEq.filter((id) => id !== "bm1000")];
      requestedEq.push("bm1000");
    }
    for (const [id, intent] of eqIntents) {
      if (id === "bm2000" || id === "bm1000") continue;
      if (intent.wants) requestedEq.push(id);
    }

    if (requestedEq.length > 0 || removedAny) {
      for (const id of requestedEq) {
        if (!nextEq.includes(id)) nextEq.push(id);
      }
      sessionPatch.gearMode = nextEq.length > 0 ? "equipment" : "bodyweight";
      sessionPatch.equipmentIds = nextEq;
      if (requestedEq.length > 0) {
        sessionPatch.mustIncludeGear = requestedEq;
      }
    }
  }

  if (/\b(easy|gentle|light|recovery|chill)\b/.test(negCtx.stripped)) {
    sessionPatch.effortId = "easy";
    sessionPatch.variantId = "classic";
  } else if (/\b(hard|intense|push|heavy|beast)\b/.test(negCtx.stripped)) {
    sessionPatch.effortId = "hard";
  } else if (/\b(sweat|conditioning|circuit|hiit)\b/.test(negCtx.stripped)) {
    sessionPatch.variantId = "conditioning";
  }

  if (Object.keys(sessionPatch).length > 0) {
    sessionPatch.reason = "Tailored to your request";
    calls.push({ name: "build_tailored_session", args: sessionPatch });
  } else if (calls.length === 0) {
    const crossSummary = summarizePeerLoadForFieldwork(ctx.crossAppContext, ctx.now);
    if (crossSummary.hardRunWithin48h || crossSummary.activePeerNotes.length > 0) {
      calls.push({ name: "get_cross_app_context", args: {} });
      if (ctx.sessionConfig?.planId === "run" && crossSummary.hardRunWithin48h) {
        calls.push({
          name: "build_tailored_session",
          args: {
            effortId: "easy",
            reason: "Moderated lower-body intensity after recent BiegaTak running load",
          },
        });
      }
    } else {
      calls.push({ name: "get_athlete_context", args: {} });
    }
  }

  return calls;
}

export function runLocalCoachFallback({
  userMessage = "",
  surface = "home",
  activeSkills = [],
  ctx,
  explicitConfig = null,
  fallbackReason = null,
} = {}) {
  const planned = parseLocalIntent(userMessage, surface, ctx, explicitConfig);
  const toolCalls = [];

  for (const call of planned) {
    const result = executeCoachTool(call.name, call.args, ctx);
    toolCalls.push({ name: call.name, args: call.args, result });
  }

  if (!ctx.session) rebuildWorkingSession(ctx);

  // Compose friendly plain-English reply
  let reply = "";
  const failedAddCall = toolCalls.find((t) => t.name === "add_session_exercise" && t.result?.ok === false);
  const scaleCall = toolCalls.find((t) => t.name === "scale_training_difficulty" && t.result?.ok);
  const planCall = toolCalls.find((t) => t.name === "get_planned_training" && t.result?.ok);
  const adjCall = toolCalls.find((t) => t.name === "adjust_planned_microcycle" && t.result?.ok);
  if (scaleCall) {
    const r = scaleCall.result;
    const phys = r.physiologicalChanges || {};
    const swapNote = phys.swaps?.length ? ` Swapped ${phys.swaps.map((s) => `${s.from} -> ${s.to}`).join(", ")}.` : "";
    reply = `Scaled session difficulty to ${r.difficultyScalePct >= 0 ? "+" : ""}${r.difficultyScalePct}% (${r.effortId}): RIR delta ${phys.rirDelta >= 0 ? "+" : ""}${phys.rirDelta}, sets ×${phys.volumeMultiplier}, load ×${phys.loadMultiplier}.${swapNote} (Zourdos et al. 2016 RIR autoregulation; Williams et al. 2017 EWMA load guardrails).`;
  } else if (adjCall) {
    const r = adjCall.result;
    const parts = [];
    if (r.boostMuscles?.length) parts.push(`boosted ${r.boostMuscles.join(", ")}`);
    if (r.reduceMuscles?.length) parts.push(`reduced ${r.reduceMuscles.join(", ")}`);
    reply = `Updated Week ${r.weekNumber} microcycle (${parts.join("; ") || "rebalanced volume"}). Weekly fractional sets and MEV/MAV/MRV targets updated (Schoenfeld et al. 2017; Schumann et al. 2022).`;
  } else if (planCall) {
    const r = planCall.result;
    const mc = r.microcycle;
    const activeMuscles = Object.entries(mc?.weeklyFractionalSets || {})
      .filter(([, sets]) => sets > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([m, sets]) => `${m} (${sets} sets)`);
    const sztabTag = r.orchestratedPlanStatus ? ` [Sztab: ${r.orchestratedPlanStatus.priorityTier}]` : "";
    reply = `Week ${r.weekNumber} (${mc?.phaseName || "Accumulation"}${sztabTag}, scale ${mc?.difficultyScalePct >= 0 ? "+" : ""}${mc?.difficultyScalePct ?? 0}%): targeting ${activeMuscles.join(", ") || "full-body balance"}. Tracked via fractional set landmarks & Banister/EWMA load (Schoenfeld et al. 2017; Williams et al. 2017).`;
  } else if (surface === "player") {
    const addCall = toolCalls.find((t) => t.name === "add_session_exercise" && t.result?.ok);
    const swapCall = toolCalls.find((t) => t.name === "swap_station_exercise" && t.result?.ok);
    const doseCall = toolCalls.find((t) => t.name === "adjust_station_dose" && t.result?.ok);
    if (addCall) {
      reply = `Added ${addCall.result.name} to your Main block without changing your completed stations.`;
    } else if (failedAddCall) {
      reply = failedAddCall.result.error || "Could not find a safe matching exercise for your active equipment.";
    } else if (swapCall) {
      reply = `Swapped to ${swapCall.result.newName} so you can keep moving safely without irritating that joint.`;
    } else if (doseCall) {
      reply = `Adjusted ${doseCall.result.name || "this station"} (target RPE ${doseCall.result.targetRpe ?? "steady"}). Focus on clean reps.`;
    } else {
      reply = "Keep your shoulders packed, breathe steadily through each rep, and stop 1–2 reps before form breaks.";
    }
  } else if (ctx.changes.length > 0) {
    const summaryBits = ctx.changes.map((c) => `${c.title} (${c.detail})`).slice(0, 3);
    reply = `Updated your plan: ${summaryBits.join(" · ")}.`;
    if (failedAddCall) {
      reply += ` Note: ${failedAddCall.result.error}`;
    }
    if (ctx.guardrailsApplied.length > 0) {
      reply += ` Safety check: ${ctx.guardrailsApplied[0]}`;
    }
  } else if (failedAddCall) {
    reply = failedAddCall.result.error || "Could not find a safe matching exercise for your active equipment.";
  } else {
    const prog = toolCalls.find((t) => t.name === "get_progress_insights");
    const cross = toolCalls.find((t) => t.name === "get_cross_app_context");
    if (prog?.result?.summary) {
      const s = prog.result.summary;
      reply = `You've logged ${s.totalSessions} total workouts (${s.sessionsThisWeek}/${s.weeklyGoal} this week) with a ${s.currentStreakWeeks}-week streak. Recovery looks ${prog.result.recoveryStatus?.overall || "good"}.`;
    } else if (cross?.result?.available && (cross.result.hardRunWithin48h || cross.result.activePeerNotes?.length)) {
      reply = `${cross.result.summaryLine || "Recent BiegaTak running load detected."} Keeping today's lower-body strain controlled.`;
    } else {
      reply = `Your ${ctx.sessionConfig.minutes}-minute ${ctx.session?.planName || "training"} session is ready. Tell me how you feel, how much time you have, or what gear you want to use.`;
    }
  }

  return {
    reply,
    mode: "local",
    model: "local-coach",
    fallbackReason,
    skillsUsed: activeSkills.map((s) => ({ id: s.id, name: s.shortName })),
    trace: {
      mode: "local",
      model: "local-coach",
      skills: activeSkills.map((s) => s.id),
      toolCalls,
      guardrailsApplied: ctx.guardrailsApplied,
    },
  };
}

export async function runCoachTurn({
  userMessage = "",
  surface = "home",
  history = [],
  settings: rawSettings = {},
  explicitConfig = null,
  runtimeCtx,
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const settings = normalizeCoachSettings(rawSettings);
  const now = runtimeCtx.now || Date.now();
  const ctx = {
    state: runtimeCtx.state,
    checkIn: {
      ...(runtimeCtx.checkIn || { sleep: 3, energy: 3, motivation: 3, soreness: {} }),
      soreness: { ...(runtimeCtx.checkIn?.soreness || {}) },
    },
    sessionConfig: { ...(runtimeCtx.sessionConfig || {}) },
    gearMode: runtimeCtx.gearMode || "bodyweight",
    equipmentIds: [...(runtimeCtx.equipmentIds || [])],
    stationOverrides: { ...(runtimeCtx.stationOverrides || {}) },
    activeStationIndex: runtimeCtx.activeStationIndex ?? null,
    session: runtimeCtx.currentSession || null,
    now,
    changes: [],
    addedExercises: Array.isArray(runtimeCtx.addedExercises)
      ? runtimeCtx.addedExercises.map((item) => ({
          ...item,
          exercise: item?.exercise ? { ...item.exercise } : item?.exercise,
        }))
      : [],
    newlyAddedExercises: [],
    guardrailsApplied: [],
    crossAppContext: runtimeCtx.crossAppContext || null,
    peerNoteActions: [],
    sessionConfigChanged: false,
    checkinChanged: false,
    profileChanged: false,
    mesocycleChanged: false,
  };

  const crossSummary = summarizePeerLoadForFieldwork(ctx.crossAppContext, now);
  const activeSkills = routeSkills({
    userMessage,
    surface,
    context: {
      totalSessions: ctx.state?.sessions?.length || 0,
      readinessScore: runtimeCtx.readinessScore ?? 80,
      planId: ctx.sessionConfig.planId,
      equipment: ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds,
      hasCrossAppAlerts: crossSummary.hardRunWithin48h || crossSummary.activePeerNotes.length > 0,
    },
  });

  if (!settings.apiKey) {
    const local = runLocalCoachFallback({ userMessage, surface, activeSkills, ctx, explicitConfig });
    return {
      ...local,
      session: ctx.session,
      sessionConfig: ctx.sessionConfig,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct ?? ctx.state?.profile?.difficultyScalePct ?? 0,
      mesocycle: ctx.state?.mesocycle || null,
      gearMode: ctx.gearMode,
      equipmentIds: ctx.equipmentIds,
      stationOverrides: ctx.stationOverrides,
      checkIn: ctx.checkIn,
      profile: ctx.state.profile,
      changes: ctx.changes,
      addedExercises: ctx.newlyAddedExercises,
      allAddedExercises: ctx.addedExercises,
      peerNoteActions: ctx.peerNoteActions,
      sessionConfigChanged: ctx.sessionConfigChanged,
      checkinChanged: ctx.checkinChanged,
      profileChanged: ctx.profileChanged,
      mesocycleChanged: ctx.mesocycleChanged,
    };
  }

  const confirmedMemories = Array.isArray(runtimeCtx.memories)
    ? runtimeCtx.memories
    : Array.isArray(ctx.state?.coachMemories)
      ? ctx.state.coachMemories
      : [];

  const snapshot = {
    goal: ctx.state?.profile?.goal,
    experience: ctx.state?.profile?.experience,
    planId: ctx.sessionConfig.planId,
    minutes: ctx.sessionConfig.minutes,
    gearMode: ctx.gearMode,
    equipmentIds: ctx.equipmentIds,
    totalSessions: ctx.state?.sessions?.length || 0,
    surface,
    activeStationIndex: ctx.activeStationIndex,
    completedExercises: summarizeCompletedExercises(ctx.state?.exerciseState),
    crossAppSummary: crossSummary.available
      ? {
          hardRunWithin48h: crossSummary.hardRunWithin48h,
          lowerBodyFatigueScore: crossSummary.lowerBodyFatigueScore,
          activePeerNotesCount: crossSummary.activePeerNotes.length,
        }
      : null,
  };

  const messages = [
    { role: "system", content: composeSkillSystemPrompt(activeSkills, snapshot, confirmedMemories) },
    ...(Array.isArray(history) ? history.slice(-6) : [])
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: userMessage },
  ];

  const toolCallsTrace = [];
  const activeModel = resolveActiveModel(settings);

  try {
    let finalText = "";
    for (let round = 0; round < 5; round++) {
      const res = await callDeepSeekChat({
        settings,
        messages,
        tools: COACH_TOOL_DEFINITIONS,
        temperature: 0.35,
        maxTokens: 700,
        signal,
        fetchImpl,
      });

      const msg = res.message;
      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

      if (calls.length === 0) {
        finalText = String(msg.content || "").trim();
        break;
      }

      messages.push({
        role: "assistant",
        content: msg.content || "",
        tool_calls: calls,
      });

      for (const tc of calls) {
        const fnName = tc?.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolResult = executeCoachTool(fnName, parsedArgs, ctx);
        toolCallsTrace.push({ name: fnName, args: parsedArgs, result: toolResult });
        messages.push({
          role: "tool",
          tool_call_id: tc.id || `call_${round}_${fnName}`,
          content: JSON.stringify(toolResult),
        });
      }
    }

    if (!ctx.session) rebuildWorkingSession(ctx);

    if (!finalText) {
      finalText =
        ctx.changes.length > 0
          ? `Done — ${ctx.changes.map((c) => c.title).join(", ")}.`
          : "Your session is updated and ready when you are.";
    }

    const activeProviderMode = settings.provider === "gemini" ? "gemini" : "deepseek";
    return {
      reply: finalText,
      mode: activeProviderMode,
      model: activeModel,
      skillsUsed: activeSkills.map((s) => ({ id: s.id, name: s.shortName })),
      session: ctx.session,
      sessionConfig: ctx.sessionConfig,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct ?? ctx.state?.profile?.difficultyScalePct ?? 0,
      mesocycle: ctx.state?.mesocycle || null,
      gearMode: ctx.gearMode,
      equipmentIds: ctx.equipmentIds,
      stationOverrides: ctx.stationOverrides,
      checkIn: ctx.checkIn,
      profile: ctx.state.profile,
      changes: ctx.changes,
      addedExercises: ctx.newlyAddedExercises,
      allAddedExercises: ctx.addedExercises,
      peerNoteActions: ctx.peerNoteActions,
      sessionConfigChanged: ctx.sessionConfigChanged,
      checkinChanged: ctx.checkinChanged,
      profileChanged: ctx.profileChanged,
      mesocycleChanged: ctx.mesocycleChanged,
      trace: {
        mode: activeProviderMode,
        model: activeModel,
        skills: activeSkills.map((s) => s.id),
        toolCalls: toolCallsTrace,
        guardrailsApplied: ctx.guardrailsApplied,
      },
    };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    // Graceful fallback to local coach so training is never blocked
    const local = runLocalCoachFallback({
      userMessage,
      surface,
      activeSkills,
      ctx,
      explicitConfig,
      fallbackReason: err?.message || "DeepSeek unavailable",
    });
    return {
      ...local,
      session: ctx.session,
      sessionConfig: ctx.sessionConfig,
      difficultyScalePct: ctx.sessionConfig.difficultyScalePct ?? ctx.state?.profile?.difficultyScalePct ?? 0,
      mesocycle: ctx.state?.mesocycle || null,
      gearMode: ctx.gearMode,
      equipmentIds: ctx.equipmentIds,
      stationOverrides: ctx.stationOverrides,
      checkIn: ctx.checkIn,
      profile: ctx.state.profile,
      changes: ctx.changes,
      addedExercises: ctx.newlyAddedExercises,
      allAddedExercises: ctx.addedExercises,
      peerNoteActions: ctx.peerNoteActions,
      sessionConfigChanged: ctx.sessionConfigChanged,
      checkinChanged: ctx.checkinChanged,
      profileChanged: ctx.profileChanged,
      mesocycleChanged: ctx.mesocycleChanged,
    };
  }
}

export function buildLocalProgressDigest(stateInput, timeframe = "30d", now = Date.now()) {
  const analytics = computeAnalytics(stateInput, now);
  const s = analytics.summary;
  const rec = analytics.recoveryStatus;

  if (s.totalSessions === 0) {
    return {
      headline: "Ready for your first session",
      wins: ["Everything is set up — start with a 15–25 min bodyweight session to establish your baseline."],
      nextFocus: "Hit Start Workout on the Coach tab to log your first session and unlock trends.",
      mode: "local",
      model: "local-coach",
      skillsUsed: [{ id: "progress_analyst", name: "Progress Analyst" }],
    };
  }

  const wins = [];
  if (s.sessionsThisWeek >= s.weeklyGoal) {
    wins.push(`You hit your weekly goal (${s.sessionsThisWeek}/${s.weeklyGoal} workouts).`);
  } else if (s.sessionsThisWeek > 0) {
    wins.push(`${s.sessionsThisWeek} of ${s.weeklyGoal} weekly workouts completed so far.`);
  }
  if (s.currentStreakWeeks >= 2) {
    wins.push(`${s.currentStreakWeeks}-week active training streak.`);
  }
  if (analytics.prWall.length > 0) {
    const latest = analytics.prWall[0];
    wins.push(`Latest PR: ${latest.exerciseName} (${latest.label}).`);
  }
  if (wins.length === 0) {
    wins.push(`${s.totalSessions} workouts and ${s.totalMinutes} total minutes logged.`);
  }

  let nextFocus = "Keep consistency steady with 2–3 balanced sessions this week.";
  if (rec.overall === "fatigued") {
    nextFocus = "Fatigue is elevated — prioritize a lighter recovery or mobility session next.";
  } else if (rec.fingerSessionsLast7d >= rec.fingerCap) {
    nextFocus = "Finger tendon cap reached (2/2 this week) — focus on pulling, core, or legs next.";
  } else if (s.sessionsThisWeek < s.weeklyGoal) {
    const rem = s.weeklyGoal - s.sessionsThisWeek;
    nextFocus = `${rem} more workout${rem > 1 ? "s" : ""} this week will keep your streak rolling.`;
  }

  return {
    headline:
      rec.overall === "fatigued"
        ? "Focus on recovery before pushing intensity"
        : s.adherencePct >= 100
          ? "Strong week — you're ahead of your target"
          : "Steady momentum building",
    wins,
    nextFocus,
    mode: "local",
    model: "local-coach",
    skillsUsed: [{ id: "progress_analyst", name: "Progress Analyst" }],
  };
}

export async function generateCoachProgressDigest({
  state,
  timeframe = "30d",
  settings: rawSettings = {},
  fetchImpl = globalThis.fetch,
  now = Date.now(),
} = {}) {
  const local = buildLocalProgressDigest(state, timeframe, now);
  const settings = normalizeCoachSettings(rawSettings);
  if (!settings.apiKey) return local;

  const analytics = computeAnalytics(state, now);
  const prompt = [
    "Summarize this athlete's training progress in plain, encouraging English.",
    "Return valid JSON only with keys: headline (string, <= 10 words), wins (array of 1-3 short strings), nextFocus (string, 1 concise sentence).",
    `Timeframe: ${timeframe}.`,
    JSON.stringify({
      summary: analytics.summary,
      recoveryStatus: analytics.recoveryStatus,
      recentPRs: analytics.prWall.slice(0, 4),
      patternBalance: analytics.patternBalance.slice(0, 4),
    }),
  ].join("\n");

  try {
    const res = await callDeepSeekChat({
      settings,
      messages: [
        { role: "system", content: "You are Fieldwork AI Coach (Progress Analyst skill). Output concise JSON only." },
        { role: "user", content: prompt },
      ],
      tools: [],
      temperature: 0.3,
      maxTokens: 300,
      fetchImpl,
    });
    const raw = String(res.message?.content || "").trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        headline: String(parsed.headline || local.headline),
        wins: Array.isArray(parsed.wins) && parsed.wins.length ? parsed.wins.map(String) : local.wins,
        nextFocus: String(parsed.nextFocus || local.nextFocus),
        mode: settings.provider === "gemini" ? "gemini" : "deepseek",
        model: res.model || resolveActiveModel(settings),
        skillsUsed: [{ id: "progress_analyst", name: "Progress Analyst" }],
      };
    }
  } catch {
    // Fall back silently to local digest
  }
  return local;
}

export function buildLocalPostSessionDebrief(result = {}) {
  const { session = {}, newPRs = [], autoDeloadTriggered = false, nextSessionChanges = [] } = result;
  const mins = Math.max(1, Math.round((session.seconds || 0) / 60));
  const rpe = session.sessionRpe;

  let headline = `Solid ${mins}-minute session logged.`;
  if (newPRs.length > 0) {
    headline = `New personal record! ${newPRs[0].exerciseName}: ${newPRs[0].label}.`;
  } else if (autoDeloadTriggered) {
    headline = "Smart effort — automatic recovery deload queued next.";
  }

  let advice = "Hydrate and log how you feel before your next workout.";
  if (autoDeloadTriggered) {
    advice = "Two high-fatigue sessions in a row triggered a ~35% volume trim next time so you bounce back stronger.";
  } else if (rpe >= 9) {
    advice = "That was a hard push (RPE 9+). Give those muscles 48 hours before another heavy session.";
  } else if (nextSessionChanges.length > 0) {
    advice = `Next time: ${nextSessionChanges[0].exerciseName} will adjust (${nextSessionChanges[0].summary}).`;
  }

  return { headline, advice, mode: "local" };
}

export async function generatePostSessionDebrief({
  result = {},
  settings: rawSettings = {},
  fetchImpl = globalThis.fetch,
} = {}) {
  const local = buildLocalPostSessionDebrief(result);
  const settings = normalizeCoachSettings(rawSettings);
  if (!settings.apiKey) return local;

  try {
    const res = await callDeepSeekChat({
      settings,
      messages: [
        {
          role: "system",
          content:
            "You are Fieldwork AI Coach. Give a 2-sentence plain-English post-workout takeaway and recovery tip. No markdown headings.",
        },
        {
          role: "user",
          content: JSON.stringify({
            plan: result.session?.plan,
            minutes: Math.round((result.session?.seconds || 0) / 60),
            rpe: result.session?.sessionRpe,
            newPRs: (result.newPRs || []).map((p) => `${p.exerciseName}: ${p.label}`),
            autoDeloadTriggered: Boolean(result.autoDeloadTriggered),
            sorenessTags: result.session?.sorenessTags || [],
          }),
        },
      ],
      tools: [],
      temperature: 0.4,
      maxTokens: 160,
      fetchImpl,
    });
    const text = String(res.message?.content || "").trim();
    if (text) {
      return {
        headline: local.headline,
        advice: text,
        mode: settings.provider === "gemini" ? "gemini" : "deepseek",
        model: res.model || resolveActiveModel(settings),
      };
    }
  } catch {
    // Keep local debrief on error
  }
  return local;
}

const MEMORY_RULES = [
  {
    category: "injury",
    re: /\b(?:my|have|had|chronic|lingering|old|recurring)\s+([^.!?]{3,70}?\b(?:pulley|tendon|tendinitis|tendonitis|injury|injured|impingement|tear|strain|sprain|bad\s+(?:knee|shoulder|wrist|elbow|ankle|back))[^.!?]{0,40})/i,
  },
  {
    category: "equipment",
    re: /\b(?:i\s+(?:only\s+have|have\s+a|own\s+a|use\s+a|don'?t\s+have|have\s+no)|no\s+(?:access\s+to|pull-?up\s+bar|beastmaker|hangboard|weights|gym))\s*([^.!?]{0,70})/i,
  },
  {
    category: "schedule",
    re: /\b(?:i\s+(?:usually|always|only|prefer\s+to)\s+(?:train|climb|run|work\s*out)|only\s+have\s+\d+\s*(?:min|mins|minutes))\s*([^.!?]{0,70})/i,
  },
  {
    category: "goal",
    re: /\b(?:my\s+goal\s+is|aiming\s+for|training\s+for|working\s+toward(?:s)?)\s+([^.!?]{3,70})/i,
  },
];

export function detectMemoryCandidates(
  userMessage = "",
  _assistantReply = "",
  existingMemories = [],
  deletedMemoryIds = [],
) {
  const msg = String(userMessage || "").trim();
  if (!msg || msg.length < 8) return [];

  const existingFacts = new Set(
    (Array.isArray(existingMemories) ? existingMemories : [])
      .map((m) => String(m?.fact || "").trim().toLowerCase())
      .filter(Boolean),
  );
  const deletedSet = new Set(Array.isArray(deletedMemoryIds) ? deletedMemoryIds.map(String) : []);
  const candidates = [];
  const seenFacts = new Set();

  for (const rule of MEMORY_RULES) {
    const match = msg.match(rule.re);
    if (!match) continue;
    const rawFact = String(match[0] || "").replace(/\s+/g, " ").trim();
    if (rawFact.length < 10) continue;
    const fact = rawFact.charAt(0).toUpperCase() + rawFact.slice(1);
    const norm = fact.toLowerCase();
    if (existingFacts.has(norm) || seenFacts.has(norm)) continue;
    seenFacts.add(norm);
    const slug = norm.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
    const id = `fw-mem-${rule.category}-${slug}`;
    if (deletedSet.has(id)) continue;
    candidates.push({
      id,
      source: "fieldwork",
      category: rule.category,
      fact,
    });
  }

  return candidates.slice(0, 2);
}

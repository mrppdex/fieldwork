/**
 * Sztab Multi-Agent Strength Orchestrator for Fieldwork.
 * Mirrors BiegaTak's sztabOrchestrator.ts:
 * - Builds a complete physiological & statistical Athlete Dossier
 * - Proposes & deterministically builds validated strength/climbing microcycles
 *   under SztabStrengthDirective constraints
 * - Enforces 48h/2x-week Beastmaker tendon spacing and 48h pre-quality-run
 *   heavy eccentric lower-body blackout windows
 * - Persists/reads orchestrated plans via localStorage ('fieldwork.orchestratedPlan')
 *   and dispatches 'fieldwork:orchestrated-plan-updated' in browser environments
 */

import {
  DEFAULT_CHECKIN,
  buildAdaptiveSession,
  computeAnalytics,
  computeReadiness,
  createDefaultProfile,
  generateMesocycle,
  materializePlannedMicrocycle,
  migrateState,
  resolveMesocycleCurrentWeek,
} from "../adaptive.mjs";
import { getExerciseById } from "../engine.mjs";
import { getExerciseMetadata } from "../exercise-metadata.mjs";
import {
  CANONICAL_MUSCLE_IDS,
  LITERATURE_CITATIONS,
  SCIENTIFIC_METHODS_REGISTRY,
  clampDifficultyScalePct,
  computeConcurrentInterference,
  computeMultiSystemLoadModel,
  computeMuscleVolumeAndRecovery,
  estimateAthleteCapacityState,
} from "../science.mjs";
import { validateAndRepairTailoring } from "./validator.mjs";

export const ORCHESTRATED_PLAN_STORAGE_KEY = "fieldwork.orchestratedPlan";
export const ORCHESTRATED_PLAN_EVENT = "fieldwork:orchestrated-plan-updated";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function addDaysIso(isoDate, days) {
  const base = new Date(`${String(isoDate || "").slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) return String(isoDate || "").slice(0, 10);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function diffDaysIso(laterIso, earlierIso) {
  const a = Date.parse(`${String(laterIso || "").slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${String(earlierIso || "").slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / 86400_000);
}

function getStorage() {
  try {
    if (typeof globalThis !== "undefined" && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function getStoredOrchestratedPlan(state = null) {
  if (state && typeof state === "object" && state.orchestratedPlan) {
    return state.orchestratedPlan;
  }
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ORCHESTRATED_PLAN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredOrchestratedPlan(plan, state = null) {
  if (state && typeof state === "object") {
    state.orchestratedPlan = plan || null;
  }
  const storage = getStorage();
  if (storage) {
    try {
      if (plan) {
        storage.setItem(ORCHESTRATED_PLAN_STORAGE_KEY, JSON.stringify(plan));
      } else {
        storage.removeItem(ORCHESTRATED_PLAN_STORAGE_KEY);
      }
    } catch {
      // ignore storage quota errors
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
    try {
      window.dispatchEvent(new CustomEvent(ORCHESTRATED_PLAN_EVENT, { detail: { plan: plan || null } }));
    } catch {
      // ignore
    }
  }
  return plan || null;
}

function resolveMethodsDescriptors(methodIds = Object.keys(SCIENTIFIC_METHODS_REGISTRY)) {
  return methodIds
    .map((id) => {
      const desc = SCIENTIFIC_METHODS_REGISTRY[id];
      if (!desc) return null;
      const citations = (desc.citationIds || [])
        .map((ck) => LITERATURE_CITATIONS[ck])
        .filter(Boolean)
        .map((c) => ({
          id: c.id,
          authors: c.authors,
          year: c.year,
          title: c.title,
          journal: c.journal,
          pmid: c.pmid || null,
          doi: c.doi || null,
        }));
      return {
        id: desc.id,
        name: desc.name,
        domain: desc.domain,
        summary: desc.summary,
        citations,
      };
    })
    .filter(Boolean);
}

function mapExperienceToTier(experience, climbingGrade) {
  if (experience === "beginner" || experience === "foundation") return "foundation";
  if (experience === "advanced" || String(climbingGrade || "").startsWith("8")) return "advanced";
  if (experience === "elite") return "elite";
  return "intermediate";
}

function extractCrossAppRuns(crossAppContext) {
  if (!crossAppContext || typeof crossAppContext !== "object") return [];
  if (Array.isArray(crossAppContext.peerLoad)) return crossAppContext.peerLoad;
  if (Array.isArray(crossAppContext.recentLoad)) {
    return crossAppContext.recentLoad.filter((e) => (e?.source_app ?? e?.sourceApp) === "biegatak");
  }
  return [];
}

/**
 * Build a comprehensive physiological, statistical, and periodization dossier for Fieldwork.
 */
export function buildFieldworkAthleteDossier(
  stateInput = {},
  checkInInput = null,
  crossAppContext = null,
  now = Date.now(),
) {
  const refNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const state = migrateState({ adaptiveState: stateInput });
  const profile = createDefaultProfile(state.profile);
  const checkIn = { ...DEFAULT_CHECKIN, ...(checkInInput || state.lastCheckIn || {}) };
  const mesocycle = state.mesocycle || generateMesocycle(profile, state.sessions, refNow);
  const activeWeek = resolveMesocycleCurrentWeek(mesocycle, refNow);
  const difficultyScalePct = clampDifficultyScalePct(profile.difficultyScalePct ?? 0);

  const readiness = computeReadiness(checkIn, profile, state.sessions, refNow, crossAppContext);
  const analytics = computeAnalytics({ ...state, profile, mesocycle }, refNow);
  const crossAppRuns = extractCrossAppRuns(crossAppContext);
  const multiSystemLoad = computeMultiSystemLoadModel(state.sessions, refNow, crossAppRuns);
  const capacityEstimates = estimateAthleteCapacityState(state.sessions, profile, refNow);
  const concurrentInterference = computeConcurrentInterference(state.sessions, crossAppContext, refNow);

  const plannedMicrocycle = materializePlannedMicrocycle(
    { ...state, profile, mesocycle },
    {
      weekNumber: activeWeek,
      difficultyScalePct,
      checkIn,
      crossAppContext,
      now: refNow,
    },
  );

  const tier = mapExperienceToTier(profile.experience, profile.climbingGrade);
  const muscleVolumeStatus =
    plannedMicrocycle.muscleVolumeStatus ||
    computeMuscleVolumeAndRecovery(state.sessions, [], tier, getExerciseMetadata, refNow);

  const scientificMethods = resolveMethodsDescriptors();

  return {
    generatedAt: new Date(refNow).toISOString(),
    profile: {
      goal: profile.goal,
      experience: profile.experience,
      tier,
      primaryPlan: profile.primaryPlan,
      climbFocus: profile.climbFocus,
      sessionMinutes: profile.sessionMinutes,
      weeklyFrequency: profile.weeklyFrequency,
      climbingGrade: profile.climbingGrade,
      fingerWorkout: profile.fingerWorkout,
      difficultyScalePct,
      bodyweightKg: profile.benchmarks?.bodyweightKg || 70,
    },
    equipmentInventory: {
      equipment: [...(profile.equipment || [])],
      inventory: profile.inventory || {},
    },
    benchmarksAndPRs: {
      benchmarks: profile.benchmarks || {},
      prWall: (analytics.prWall || []).slice(0, 12),
      gripProfile: analytics.gripProfile || null,
    },
    capacityEstimates,
    multiSystemLoad,
    muscleVolumeStatus,
    readiness,
    concurrentInterference,
    mesocycle,
    plannedMicrocycle,
    difficultyScalePct,
    orchestratedPlan: getStoredOrchestratedPlan(state),
    scientificMethods,
  };
}

function buildWeekDates(weekStart, availableDays) {
  const start = String(weekStart || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const allDays = Array.from({ length: 7 }, (_, i) => ({
    dayIndex: i,
    dayLabel: DAY_LABELS[i],
    date: addDaysIso(start, i),
  }));
  if (!Array.isArray(availableDays) || availableDays.length === 0) return allDays;

  const isoSet = new Set(availableDays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))));
  if (isoSet.size > 0) {
    const filtered = allDays.filter((d) => isoSet.has(d.date));
    return filtered.length > 0 ? filtered : allDays;
  }

  const labelSet = new Set(availableDays.map((d) => String(d).trim().toLowerCase().slice(0, 3)));
  const byLabel = allDays.filter((d) => labelSet.has(d.dayLabel.toLowerCase()));
  return byLabel.length > 0 ? byLabel : allDays;
}

function isHeavyEccentricLowerDateBlocked(dateIso, directive) {
  const blackout = new Set((directive.heavyLegBlackoutDates || []).map((d) => String(d).slice(0, 10)));
  if (blackout.has(dateIso)) return true;
  const hardRuns = new Set((directive.hardRunDates || []).map((d) => String(d).slice(0, 10)));
  if (hardRuns.has(dateIso)) return true;

  for (const qDate of directive.qualityRunDates || []) {
    const diff = diffDaysIso(String(qDate).slice(0, 10), dateIso);
    if (diff !== null && diff >= 0 && diff <= 2) {
      return true;
    }
  }
  return false;
}

function isHeavyLowerExercise(ex) {
  if (!ex) return false;
  const meta = getExerciseMetadata(ex.id);
  const region = ex.bodyRegion || meta?.bodyRegion;
  const ecc = Number(ex.eccentricLoad ?? meta?.eccentricLoad ?? 0);
  const diff = Number(ex.difficulty ?? meta?.difficulty ?? 0);
  if (region === "lower" && (ecc >= 3 || diff >= 5)) return true;
  return /\b(squat|lunge|split-squat|rdl|deadlift|pistol|shrimp|nordic|box-jump|depth-drop|calf)\b/i.test(
    String(ex.id || ""),
  ) && ecc >= 3;
}

function isFingerExerciseId(id) {
  return typeof id === "string" && (id.startsWith("bm-") || id === "board-hang");
}

function sessionHasFingerWork(session) {
  for (const b of session?.blocks || []) {
    for (const ex of b?.exercises || []) {
      if (isFingerExerciseId(ex?.id)) return true;
    }
  }
  return false;
}

function sessionHasHeavyLowerWork(session) {
  for (const b of session?.blocks || []) {
    if (b?.title === "Warm-up" || b?.title === "Cool-down") continue;
    for (const ex of b?.exercises || []) {
      if (isHeavyLowerExercise(ex)) return true;
    }
  }
  return false;
}

function enforceDirectiveFiltersOnSession(session, { heavyLegBlocked, fingerBlocked, excludedMusclesSet, equipmentIds }) {
  const warnings = [];
  const activeGearSet = new Set(equipmentIds || []);
  const nextBlocks = (session.blocks || []).map((block, bIdx) => {
    if (bIdx === 0 || bIdx === 2) return block;
    const nextEx = [];
    for (const ex of block.exercises || []) {
      const meta = getExerciseMetadata(ex.id);
      const primaries = ex.primaryMuscles || meta?.primaryMuscles || [];
      const hitsExcluded = primaries.some((m) => excludedMusclesSet.has(m));
      const hitsHeavyLeg = heavyLegBlocked && isHeavyLowerExercise(ex);
      const hitsFinger = fingerBlocked && isFingerExerciseId(ex.id);

      if (!hitsExcluded && !hitsHeavyLeg && !hitsFinger) {
        nextEx.push(ex);
        continue;
      }

      const reason = hitsHeavyLeg
        ? "48h pre-quality-run heavy eccentric lower-body blackout"
        : hitsFinger
          ? "48h / 2x-week Beastmaker tendon spacing guardrail"
          : `excluded muscle (${primaries.filter((m) => excludedMusclesSet.has(m)).join(", ")})`;

      // Find safe replacement from upper/core/mobility catalog
      const fallbackPool = ["dead-bug", "forearm-plank", "band-row", "prone-w-pull", "hollow-body-hold", "push-up", "bird-dog"];
      let replacement = null;
      for (const candId of fallbackPool) {
        if (nextEx.some((e) => e.id === candId)) continue;
        const candMeta = getExerciseMetadata(candId);
        const candPrim = candMeta?.primaryMuscles || [];
        if (candPrim.some((m) => excludedMusclesSet.has(m))) continue;
        if (heavyLegBlocked && candMeta?.bodyRegion === "lower" && (candMeta?.eccentricLoad || 0) >= 3) continue;
        const cat = getExerciseById(candId);
        if (!cat) continue;
        if (cat.gear === "Resistance band" && !activeGearSet.has("band")) continue;
        replacement = {
          ...ex,
          ...cat,
          ...(candMeta || {}),
          id: cat.id,
          rationale: `Swapped (${reason})`,
        };
        break;
      }
      if (replacement) {
        nextEx.push(replacement);
        warnings.push(`${ex.name || ex.id} swapped to ${replacement.name} (${reason}).`);
      } else {
        warnings.push(`Removed ${ex.name || ex.id} (${reason}).`);
      }
    }
    return { ...block, exercises: nextEx };
  });

  return {
    session: { ...session, blocks: nextBlocks },
    warnings,
  };
}

/**
 * Validate an orchestrated strength microcycle against tendon, lower-body blackout,
 * and muscle exclusion guardrails.
 */
export function validateStrengthMicrocycle(plan, fieldworkState = {}) {
  const warnings = [];
  const sessions = Array.isArray(plan?.sessions) ? plan.sessions : [];
  const fingerDates = [];
  const excludedSet = new Set(plan?.excludedMuscles || []);
  const directiveLike = {
    qualityRunDates: plan?.qualityRunDates || [],
    hardRunDates: plan?.hardRunDates || [],
    heavyLegBlackoutDates: plan?.heavyLegBlackoutDates || [],
  };

  for (const s of sessions) {
    const date = String(s.date || "").slice(0, 10);
    if (sessionHasFingerWork(s.session || s)) {
      fingerDates.push(date);
    }
    if (isHeavyEccentricLowerDateBlocked(date, directiveLike) && sessionHasHeavyLowerWork(s.session || s)) {
      warnings.push(`Heavy eccentric lower-body exercise scheduled on blackout/pre-quality-run date ${date}.`);
    }
    if (excludedSet.size > 0) {
      const blocks = (s.session || s)?.blocks || [];
      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const b = blocks[bIdx];
        if (bIdx === 0 || bIdx === 2 || /warm-?up|cool-?down/i.test(b?.title || "")) continue;
        for (const ex of b?.exercises || []) {
          const meta = getExerciseMetadata(ex.id);
          const primaries = ex.primaryMuscles || meta?.primaryMuscles || [];
          if (primaries.some((m) => excludedSet.has(m))) {
            warnings.push(`Exercise ${ex.id} targets excluded muscle on ${date}.`);
          }
        }
      }
    }
  }

  fingerDates.sort();
  if (fingerDates.length > 2) {
    warnings.push(`Fingerboard cap exceeded: ${fingerDates.length} sessions scheduled (max 2/week).`);
  }
  for (let i = 1; i < fingerDates.length; i++) {
    const gap = diffDaysIso(fingerDates[i], fingerDates[i - 1]);
    if (gap !== null && gap < 2) {
      warnings.push(`Fingerboard 48h spacing violated between ${fingerDates[i - 1]} and ${fingerDates[i]}.`);
    }
  }

  return {
    valid: warnings.length === 0,
    warnings,
    fingerSessionsCount: fingerDates.length,
    fingerDates,
  };
}

/**
 * Deterministically build a validated strength/climbing microcycle from a SztabStrengthDirective.
 */
export function buildDeterministicStrengthMicrocycle(directive = {}, fieldworkState = {}) {
  const refNow = Number.isFinite(Number(fieldworkState.now)) ? Number(fieldworkState.now) : Date.now();
  const state = migrateState({ adaptiveState: fieldworkState.state || fieldworkState });
  const checkIn = { ...DEFAULT_CHECKIN, ...(fieldworkState.checkIn || state.lastCheckIn || {}) };
  const crossAppContext = fieldworkState.crossAppContext || null;
  const mode = directive.mode === "byok" || directive.mode === "live" ? directive.mode : "snapshot";

  const athleteDossier = buildFieldworkAthleteDossier(state, checkIn, crossAppContext, refNow);
  const weekStart = String(directive.weekStart || new Date(refNow).toISOString().slice(0, 10)).slice(0, 10);
  const weekEnd = directive.weekEnd ? String(directive.weekEnd).slice(0, 10) : addDaysIso(weekStart, 6);
  const priorityTier = directive.priorityTier || "secondary_build";
  const effectiveScalePct = clampDifficultyScalePct(
    directive.difficultyScalePct ?? athleteDossier.difficultyScalePct ?? 0,
  );
  const methodsUsed = [
    "fractional_volume_landmarks",
    "rir_rpe_autoregulation",
    "multi_system_ewma_banister",
    "finger_critical_force_state",
    "concurrent_interference_gating",
  ];

  const toolTrace = [
    {
      name: "build_fieldwork_athlete_dossier",
      args: { weekStart, priorityTier, difficultyScalePct: effectiveScalePct },
      summary: `Readiness ${athleteDossier.readiness.score}/100 (${athleteDossier.readiness.band}), scale ${effectiveScalePct >= 0 ? "+" : ""}${effectiveScalePct}%`,
    },
  ];

  if (priorityTier === "excluded") {
    const nowIso = new Date(refNow).toISOString();
    const days = Array.from({ length: 7 }, (_, i) => ({
      dayIndex: i,
      dayLabel: DAY_LABELS[i],
      date: addDaysIso(weekStart, i),
      isRest: true,
    }));
    const plan = {
      id: `sztab-fw-${weekStart}`,
      orchestratedBy: "sztab",
      directiveId: directive.directiveId || null,
      priorityTier: "excluded",
      weekStart,
      weekEnd,
      difficultyScalePct: effectiveScalePct,
      targetMuscles: directive.targetMuscles || [],
      excludedMuscles: directive.excludedMuscles || [],
      qualityRunDates: directive.qualityRunDates || [],
      hardRunDates: directive.hardRunDates || [],
      heavyLegBlackoutDates: directive.heavyLegBlackoutDates || [],
      syncedAt: nowIso,
      updatedAt: nowIso,
      rationale: "Strength/climbing excluded by Sztab directive for this microcycle.",
      mode,
      days,
      weeks: [{ week: athleteDossier.mesocycle.currentWeek || 1, days }],
      sessions: [],
      toolTrace,
    };
    if (directive.persistToStore) {
      setStoredOrchestratedPlan(plan, fieldworkState.state || fieldworkState);
    }
    return {
      plan,
      sessions: [],
      athleteDossier,
      muscleVolumeSummary: athleteDossier.muscleVolumeStatus,
      methodsUsed: resolveMethodsDescriptors(methodsUsed),
      toolTrace,
      guardrailWarnings: [],
      mode,
    };
  }

  const candidateDays = buildWeekDates(weekStart, directive.availableDays);
  const defaultCount =
    priorityTier === "primary_peak"
      ? Math.min(5, athleteDossier.profile.weeklyFrequency || 4)
      : priorityTier === "secondary_build"
        ? Math.min(4, athleteDossier.profile.weeklyFrequency || 3)
        : 2;
  const targetSessions = Math.max(
    1,
    Math.min(candidateDays.length, directive.maxSessions ?? defaultCount),
  );

  // Evenly space chosen days across candidateDays
  const chosenDays = [];
  if (targetSessions >= candidateDays.length) {
    chosenDays.push(...candidateDays);
  } else {
    const step = candidateDays.length / targetSessions;
    for (let i = 0; i < targetSessions; i++) {
      chosenDays.push(candidateDays[Math.min(candidateDays.length - 1, Math.floor(i * step))]);
    }
  }

  const disciplines =
    Array.isArray(directive.targetDisciplines) && directive.targetDisciplines.length > 0
      ? directive.targetDisciplines
      : [athleteDossier.profile.primaryPlan || "climb", "cali"];
  const maxMinutes = Math.max(
    15,
    Math.min(90, Number(directive.maxMinutesPerSession || athleteDossier.profile.sessionMinutes || 35)),
  );
  const excludedMusclesSet = new Set(directive.excludedMuscles || []);
  const targetMusclesSet = new Set(directive.targetMuscles || []);
  const guardrailWarnings = [];
  const sessions = [];
  const plannedExerciseLists = [];

  let fingerCount = 0;
  let lastFingerDate = null;

  for (let i = 0; i < chosenDays.length; i++) {
    const dayObj = chosenDays[i];
    const date = dayObj.date;
    const heavyLegBlocked = isHeavyEccentricLowerDateBlocked(date, directive);

    let planId = disciplines[i % disciplines.length];
    if (heavyLegBlocked && planId === "run") {
      planId = disciplines.find((d) => d !== "run") || "cali";
    }
    // If targetMuscles emphasizes climbing/pull/forearms, bias climb/cali
    if (
      targetMusclesSet.has("finger_flexors") &&
      planId === "run" &&
      !heavyLegBlocked
    ) {
      planId = "climb";
    }

    const gapFromLastFinger = lastFingerDate ? diffDaysIso(date, lastFingerDate) : 99;
    const fingerAllowedBySpacing = fingerCount < 2 && (gapFromLastFinger === null || gapFromLastFinger >= 2);
    const fingerBlocked = Boolean(athleteDossier.readiness.fingerGuardrail?.blocked) || !fingerAllowedBySpacing;

    const climbFocus =
      planId === "climb"
        ? fingerBlocked
          ? "full"
          : athleteDossier.profile.climbFocus || "full"
        : "full";

    const rawSession = buildAdaptiveSession({
      profile: state.profile,
      mesocycle: athleteDossier.mesocycle,
      checkIn,
      history: state.sessions,
      exerciseState: state.exerciseState,
      planId,
      climbFocus,
      minutes: maxMinutes,
      variantId: priorityTier === "maintenance" ? "density" : "classic",
      difficultyScalePct: effectiveScalePct,
      fingerWorkoutId: state.profile.fingerWorkout,
      now: refNow,
      crossAppContext,
    });

    const filtered = enforceDirectiveFiltersOnSession(rawSession, {
      heavyLegBlocked,
      fingerBlocked,
      excludedMusclesSet,
      equipmentIds: state.profile.equipment,
    });
    guardrailWarnings.push(...filtered.warnings);

    const validated = validateAndRepairTailoring({
      session: filtered.session,
      stationOverrides: {},
      state,
      sessionGear: state.profile.equipment,
      checkIn,
      now: refNow,
    });
    for (const g of validated.guardrailsApplied || []) {
      if (!guardrailWarnings.includes(g)) guardrailWarnings.push(g);
    }

    const finalSession = validated.session;
    if (sessionHasFingerWork(finalSession)) {
      fingerCount += 1;
      lastFingerDate = date;
    }

    const mainExercises = finalSession.blocks?.[1]?.exercises || [];
    plannedExerciseLists.push({ exercises: mainExercises });

    sessions.push({
      date,
      dayIndex: dayObj.dayIndex,
      dayLabel: dayObj.dayLabel,
      planId,
      climbFocus,
      minutes: maxMinutes,
      difficultyScalePct: effectiveScalePct,
      heavyLegBlocked,
      fingerIncluded: sessionHasFingerWork(finalSession),
      session: finalSession,
    });
  }

  // Build 7-day map for materializePlannedMicrocycle compatibility
  const sessionByDate = new Map(sessions.map((s) => [s.date, s]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDaysIso(weekStart, i);
    const scheduled = sessionByDate.get(date);
    if (!scheduled) {
      return {
        dayIndex: i,
        dayLabel: DAY_LABELS[i],
        date,
        isRest: true,
      };
    }
    return {
      dayIndex: i,
      dayLabel: DAY_LABELS[i],
      date,
      isRest: false,
      planId: scheduled.planId,
      climbFocus: scheduled.climbFocus,
      minutes: scheduled.minutes,
      variantId: priorityTier === "maintenance" ? "density" : "classic",
    };
  });

  const muscleVolumeSummary = computeMuscleVolumeAndRecovery(
    state.sessions,
    plannedExerciseLists,
    athleteDossier.profile.tier,
    getExerciseMetadata,
    refNow,
  );

  const nowIso = new Date(refNow).toISOString();
  const plan = {
    id: `sztab-fw-${weekStart}`,
    orchestratedBy: "sztab",
    directiveId: directive.directiveId || null,
    priorityTier,
    weekStart,
    weekEnd,
    difficultyScalePct: effectiveScalePct,
    targetDisciplines: disciplines,
    targetMuscles: directive.targetMuscles || [],
    excludedMuscles: directive.excludedMuscles || [],
    qualityRunDates: directive.qualityRunDates || [],
    hardRunDates: directive.hardRunDates || [],
    heavyLegBlackoutDates: directive.heavyLegBlackoutDates || [],
    peerConstraints: directive.peerConstraints || [],
    syncedAt: nowIso,
    updatedAt: nowIso,
    rationale: `Sztab ${priorityTier} strength microcycle (${sessions.length} sessions, scale ${effectiveScalePct >= 0 ? "+" : ""}${effectiveScalePct}%).`,
    mode,
    days,
    weeks: [{ week: athleteDossier.mesocycle.currentWeek || 1, days }],
    sessions,
    toolTrace,
  };

  const validation = validateStrengthMicrocycle(plan, fieldworkState);
  for (const w of validation.warnings) {
    if (!guardrailWarnings.includes(w)) guardrailWarnings.push(w);
  }

  toolTrace.push({
    name: "validate_strength_microcycle",
    args: { sessionCount: sessions.length, fingerSessions: validation.fingerSessionsCount },
    summary: validation.valid
      ? `Validated ${sessions.length} sessions (${validation.fingerSessionsCount} fingerboard)`
      : `${validation.warnings.length} guardrail warning(s)`,
  });

  if (directive.persistToStore) {
    setStoredOrchestratedPlan(plan, fieldworkState.state || fieldworkState);
  }

  return {
    plan,
    sessions,
    athleteDossier,
    muscleVolumeSummary,
    methodsUsed: resolveMethodsDescriptors(methodsUsed),
    toolTrace,
    guardrailWarnings,
    mode,
  };
}

/**
 * Propose a strength microcycle for Sztab (supports snapshot/byok/live modes,
 * falling back cleanly to deterministic orchestration).
 */
export async function proposeStrengthMicrocycle(directive = {}, fieldworkState = {}) {
  return buildDeterministicStrengthMicrocycle(directive, fieldworkState);
}

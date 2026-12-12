/**
 * Fieldwork Multi-Sport Orchestrator Adapter for SZTAB.
 * Wraps Fieldwork's real AI Coach harness (coach/harness.mjs), tool definitions
 * (coach/tools.mjs), safety validator (coach/validator.mjs), and adaptive
 * mesocycle/session engine (adaptive.mjs).
 *
 * Enforces Sztab Sub-Focus Alignment:
 * - CruxLab excluded -> strictly suppress Beastmaker fingerboard protocols & grip blocks
 * - BiegaTak primary_peak -> cap heavy eccentric lower-body fatigue within 36-48h of key runs
 * - BiegaTak excluded -> shift lower-body allocation toward general strength / calisthenics / mobility
 */

import { runCoachTurn } from "./harness.mjs";
import { COACH_TOOL_DEFINITIONS } from "./tools.mjs";
import {
  isFingerHangExercise,
  findSafeReplacement,
  validateAndRepairTailoring,
} from "./validator.mjs";
import {
  EXERCISE_PROFILES,
  DEFAULT_CHECKIN,
  createDefaultProfile,
  generateMesocycle,
  buildAdaptiveSession,
  parseSetsAndTargetsFromDose,
  summarizeCompletedExercises,
} from "../adaptive.mjs";
import { getExerciseById, plans, equipment } from "../engine.mjs";
import { normalizeFieldworkSessionToLoadEvent } from "./crossApp.mjs";

const VALID_PLAN_IDS = new Set(plans.map((p) => p.id));
const EQUIPMENT_BY_ID = new Map(equipment.map((e) => [e.id, e]));
const FINGER_AND_GRIP_GEAR = new Set(["bm1000", "bm2000", "pinch"]);

export function formatEquipmentLabel(equipmentIds = [], gearMode = "equipment") {
  if (gearMode === "bodyweight" || !Array.isArray(equipmentIds) || equipmentIds.length === 0) {
    return "Bodyweight only";
  }
  const names = equipmentIds
    .map((id) => EQUIPMENT_BY_ID.get(id)?.name || id)
    .filter(Boolean);
  return names.length > 0 ? names.join(", ") : "Bodyweight only";
}

export function recommendSessionEquipment({
  availableEquipment = [],
  planId = "cali",
  climbFocus = "full",
  effortId = "moderate",
  minutes = 30,
  nearKeyRun = false,
  suppressFinger = false,
} = {}) {
  const owned = [...new Set((Array.isArray(availableEquipment) ? availableEquipment : []).filter((id) => EQUIPMENT_BY_ID.has(id)))];
  const pickOwned = (preferred) => preferred.filter((id) => owned.includes(id) && (!suppressFinger || !FINGER_AND_GRIP_GEAR.has(id)));

  if (owned.length === 0) {
    return {
      gearMode: "bodyweight",
      equipmentIds: [],
      equipmentLabel: "Bodyweight only",
      equipmentRationale: "No equipment owned — tailored bodyweight session.",
    };
  }

  if (planId === "hands" && (effortId === "easy" || nearKeyRun)) {
    return {
      gearMode: "bodyweight",
      equipmentIds: [],
      equipmentLabel: "Bodyweight only",
      equipmentRationale: "Bodyweight handstand balance & wrist prep without extra load.",
    };
  }

  if (nearKeyRun || effortId === "easy") {
    const prehab = pickOwned(["band"]);
    if (prehab.length > 0) {
      return {
        gearMode: "equipment",
        equipmentIds: prehab,
        equipmentLabel: formatEquipmentLabel(prehab, "equipment"),
        equipmentRationale: "Low-stress resistance band prehab & recovery focus.",
      };
    }
    return {
      gearMode: "bodyweight",
      equipmentIds: [],
      equipmentLabel: "Bodyweight only",
      equipmentRationale: "Bodyweight recovery & mobility to protect upcoming run/tendon load.",
    };
  }

  if (planId === "climb" && climbFocus === "fingers" && !suppressFinger) {
    const board = owned.includes("bm2000") ? ["bm2000"] : owned.includes("bm1000") ? ["bm1000"] : [];
    const fingerGear = [...board, ...pickOwned(["pinch", "plates", "pulley", "band"])];
    if (fingerGear.length > 0) {
      return {
        gearMode: "equipment",
        equipmentIds: fingerGear,
        equipmentLabel: formatEquipmentLabel(fingerGear, "equipment"),
        equipmentRationale: "Owned fingerboard & loading gear for structured tendon strength.",
      };
    }
  }

  if (planId === "climb") {
    const climbGear = pickOwned(["bar", "dumbbells", "kettlebells", "band", "vest", "bench"]);
    if (climbGear.length > 0) {
      return {
        gearMode: "equipment",
        equipmentIds: climbGear,
        equipmentLabel: formatEquipmentLabel(climbGear, "equipment"),
        equipmentRationale: "Owned pulling & core resistance gear for climbing strength.",
      };
    }
  }

  if (planId === "run") {
    const runGear = pickOwned(["box", "kettlebells", "dumbbells", "band", "plates"]);
    if (runGear.length > 0) {
      return {
        gearMode: "equipment",
        equipmentIds: runGear,
        equipmentLabel: formatEquipmentLabel(runGear, "equipment"),
        equipmentRationale: "Owned lower-body & trunk resistance gear for running durability.",
      };
    }
  }

  if (planId === "cali" && minutes <= 20 && effortId !== "hard") {
    return {
      gearMode: "bodyweight",
      equipmentIds: [],
      equipmentLabel: "Bodyweight only",
      equipmentRationale: "Express 20-minute bodyweight calisthenics flow.",
    };
  }

  const generalGear = pickOwned(["bar", "band", "dumbbells", "kettlebells", "vest", "box", "bench"]);
  if (generalGear.length > 0) {
    return {
      gearMode: "equipment",
      equipmentIds: generalGear,
      equipmentLabel: formatEquipmentLabel(generalGear, "equipment"),
      equipmentRationale: "Owned strength equipment matched to today's calisthenics focus.",
    };
  }

  return {
    gearMode: "bodyweight",
    equipmentIds: [],
    equipmentLabel: "Bodyweight only",
    equipmentRationale: "Bodyweight session tailored to today's focus.",
  };
}

const HEAVY_ECCENTRIC_LOWER_IDS = new Set([
  "bulgarian-split-squat",
  "pistol-squat",
  "nordic-hamstring",
  "single-leg-deadlift",
  "jump-squat",
  "jump-lunge",
  "skater-bound",
  "sprawl-jump",
  "single-leg-pogo",
  "pogo-hop",
  "box-jump",
  "depth-drop",
  "box-step-up",
  "split-squat",
  "reverse-lunge",
  "lateral-lunge",
]);

function toIsoDate(input = Date.now()) {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function addDaysIso(isoDate, offsetDays) {
  const ms = Date.parse(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + offsetDays * 86400000).toISOString().slice(0, 10);
}

function isoToDayIndexMon0(isoDate) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return 0;
  return (d.getUTCDay() + 6) % 7;
}

function isClimbingGripExercise(ex) {
  if (!ex || !ex.id) return false;
  if (isFingerHangExercise(ex.id)) return true;
  const prof = EXERCISE_PROFILES[ex.id];
  if (prof?.pattern === "grip") return true;
  return /pinch|beastmaker|hangboard|crimp|sloper|pocket/i.test(`${ex.id} ${ex.name || ""}`);
}

function isHeavyEccentricLowerExercise(ex) {
  if (!ex || !ex.id) return false;
  if (HEAVY_ECCENTRIC_LOWER_IDS.has(ex.id)) return true;
  const prof = EXERCISE_PROFILES[ex.id];
  if (!prof) return false;
  const stressesLower = (prof.stressZones || []).some((z) =>
    z === "knees" || z === "hips" || z === "ankles_calves",
  );
  return stressesLower && (prof.pattern === "squat" || prof.pattern === "hinge" || Boolean(prof.isExplosive));
}

function normalizeDirective(directive = {}) {
  const rawExcluded = Array.isArray(directive.excludedSports) ? directive.excludedSports : [];
  const excludedSports = new Set(rawExcluded.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean));
  const roles = directive.sportRoles || directive.roles || directive.priorities || {};

  const cruxlabExcluded = excludedSports.has("cruxlab") || roles.cruxlab === "excluded";
  const biegatakExcluded = excludedSports.has("biegatak") || roles.biegatak === "excluded";
  const biegatakPrimaryPeak =
    !biegatakExcluded &&
    (roles.biegatak === "primary_peak" ||
      String(directive.primaryPeakSport || "").toLowerCase() === "biegatak");

  const fieldworkRole = roles.fieldwork || (excludedSports.size >= 2 ? "primary_peak" : "secondary_build");
  const startDate = toIsoDate(directive.weekStart || directive.startDate || Date.now());
  const horizonDays = Math.max(1, Math.min(14, Number(directive.horizonDays || directive.days || 7)));

  const rawSubFocus = String(directive.fieldworkSubFocus || directive.subFocus || directive.focus || "").toLowerCase();
  let effectiveSubFocus = rawSubFocus;
  if (!effectiveSubFocus) {
    if (biegatakExcluded && cruxlabExcluded) effectiveSubFocus = "general_strength_mobility";
    else if (biegatakExcluded) effectiveSubFocus = "general_strength";
    else if (biegatakPrimaryPeak) effectiveSubFocus = "running_support";
    else effectiveSubFocus = "balanced_strength";
  }

  const rawSlots = Array.isArray(directive.slotAssignments) ? directive.slotAssignments : [];
  const slotAssignments = rawSlots
    .filter((s) => s && typeof s === "object" && s.date)
    .map((s) => {
      const rawPlan = s.planId === "fingers" ? "climb" : String(s.planId || "cali").toLowerCase();
      const planId = VALID_PLAN_IDS.has(rawPlan) ? rawPlan : "cali";
      return {
        date: toIsoDate(s.date),
        slot: typeof s.slot === "string" && s.slot.trim() ? s.slot.trim() : "am",
        minutes: Math.max(15, Math.min(90, Number(s.minutes || directive.sessionMinutes || 30))),
        trackId: typeof s.trackId === "string" ? s.trackId : undefined,
        planId,
        climbFocus: s.planId === "fingers" || s.climbFocus === "fingers" ? "fingers" : "full",
        intensity: typeof s.intensity === "string" ? s.intensity.toLowerCase() : "moderate",
        capLowerEccentric: Boolean(s.capLowerEccentric),
        suppressFingerboard: Boolean(s.suppressFingerboard),
        forceBodyweight: Boolean(s.forceBodyweight),
        rationale: typeof s.rationale === "string" ? s.rationale : "",
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    excludedSports,
    cruxlabExcluded,
    biegatakExcluded,
    biegatakPrimaryPeak,
    fieldworkRole,
    startDate,
    horizonDays,
    effectiveSubFocus,
    weeklySessions: directive.weeklySessions ?? directive.sessionCap ?? directive.maxSessions ?? null,
    sessionMinutes: directive.sessionMinutes ?? directive.minutes ?? null,
    availableDays: Array.isArray(directive.availableDays) ? directive.availableDays : null,
    keyRunDates: Array.isArray(directive.keyRunDates) ? directive.keyRunDates.map(toIsoDate) : [],
    slotAssignments,
    athleteProposals: typeof directive.athleteProposals === "string" ? directive.athleteProposals.trim() : "",
    fetchImpl: typeof directive.fetchImpl === "function" ? directive.fetchImpl : undefined,
    coachSettings: directive.coachSettings || {},
  };
}

function extractFieldworkState(fieldworkState = {}) {
  const adaptive = fieldworkState?.adaptive && typeof fieldworkState.adaptive === "object"
    ? fieldworkState.adaptive
    : fieldworkState;
  const profile = createDefaultProfile(adaptive?.profile || fieldworkState?.setup || {});
  const sessions = Array.isArray(adaptive?.sessions) ? adaptive.sessions : [];
  const checkIn = fieldworkState?.checkIn || fieldworkState?.checkin || DEFAULT_CHECKIN;
  const exerciseState = adaptive?.exerciseState || {};
  const prs = adaptive?.prs && typeof adaptive.prs === "object" ? adaptive.prs : {};
  const coachHistory = Array.isArray(fieldworkState?.coachHistory)
    ? fieldworkState.coachHistory.slice(-12)
    : [];
  const coachMemories = Array.isArray(adaptive?.coachMemories)
    ? adaptive.coachMemories
    : Array.isArray(fieldworkState?.coachMemories)
      ? fieldworkState.coachMemories
      : [];
  const mesocycle = adaptive?.mesocycle || null;
  const gearMode = fieldworkState?.gearMode || (profile.equipment.length > 0 ? "equipment" : "bodyweight");
  const equipmentIds = Array.isArray(fieldworkState?.equipmentIds)
    ? fieldworkState.equipmentIds
    : profile.equipment;
  return { profile, sessions, checkIn, exerciseState, prs, coachHistory, coachMemories, mesocycle, gearMode, equipmentIds };
}

function collectKeyRunDates(normDirective, peerContext = {}) {
  const dates = new Set(normDirective.keyRunDates);
  const plannedRuns = [
    ...(Array.isArray(peerContext?.plannedRunDates) ? peerContext.plannedRunDates : []),
    ...(Array.isArray(peerContext?.keyRuns) ? peerContext.keyRuns : []),
  ];
  for (const item of plannedRuns) {
    if (typeof item === "string") dates.add(toIsoDate(item));
    else if (item?.date) dates.add(toIsoDate(item.date));
  }
  const peerPlanned = Array.isArray(peerContext?.plannedPeerSessions) ? peerContext.plannedPeerSessions : [];
  for (const s of peerPlanned) {
    if (!s || s.sport !== "biegatak") continue;
    const isKey =
      s.isKeySession ||
      /long|tempo|interval|threshold|vo2|race|hill|hard/i.test(`${s.modality || ""} ${s.title || ""} ${s.focus || ""}`) ||
      Number(s.rpe || 0) >= 7.5 ||
      Number(s.lowerBodyLoad || 0) >= 60;
    if (isKey && s.date) dates.add(toIsoDate(s.date));
  }
  const peerLoad = Array.isArray(peerContext?.peerLoad) ? peerContext.peerLoad : [];
  for (const ev of peerLoad) {
    if (!ev || ev.source_app !== "biegatak") continue;
    const isHard =
      Number(ev.lower_body_load || 0) >= 55 ||
      Number(ev.rpe || 0) >= 7.5 ||
      /long|tempo|interval|threshold/i.test(String(ev.modality || ""));
    if (isHard && (ev.local_date || ev.occurred_at)) {
      dates.add(toIsoDate(ev.local_date || ev.occurred_at));
    }
  }
  return dates;
}

function isWithinHoursOfDates(dateIso, targetDates, windowHours = 48) {
  const ms = Date.parse(`${dateIso}T12:00:00Z`);
  if (!Number.isFinite(ms)) return false;
  const windowMs = windowHours * 3600 * 1000;
  for (const t of targetDates) {
    const tMs = Date.parse(`${t}T12:00:00Z`);
    if (Number.isFinite(tMs) && Math.abs(ms - tMs) <= windowMs) {
      return true;
    }
  }
  return false;
}

function enforceSubFocusOnSession(session, {
  cruxlabExcluded,
  biegatakExcluded,
  capLowerEccentric,
  activeGearSet,
}) {
  const guardrails = [];
  const nextBlocks = (session.blocks || []).map((block, bIdx) => {
    const nextExercises = [];
    const seenIds = new Set();

    for (const ex of block.exercises || []) {
      if (!ex || !ex.id) continue;
      let current = { ...ex };

      // 1. Strictly suppress Beastmaker fingerboard & climbing grip blocks when CruxLab is excluded
      if (cruxlabExcluded && isClimbingGripExercise(current)) {
        const repId = findSafeReplacement({
          exerciseId: current.id,
          soreZones: ["fingers", "wrists"],
          activeGearSet,
          tendonBlocked: true,
          excludeIds: seenIds,
          preferredPattern: bIdx === 0 || bIdx === 2 ? "mobility" : "pull",
        });
        const repMeta = repId ? getExerciseById(repId) : null;
        if (repMeta && !isClimbingGripExercise(repMeta)) {
          current = {
            ...current,
            id: repMeta.id,
            name: repMeta.name,
            gear: repMeta.gear,
            pattern: EXERCISE_PROFILES[repMeta.id]?.pattern || current.pattern,
            loadKg: null,
            loadRecipe: null,
            boardHoldKey: undefined,
            holdName: undefined,
            deltas: [...(current.deltas || []), "SZTAB: grip suppressed (climbing excluded)"],
          };
          guardrails.push(`Suppressed climbing/fingerboard drill ${ex.id} -> ${repMeta.id} (CruxLab excluded).`);
        } else {
          guardrails.push(`Removed climbing/fingerboard drill ${ex.id} (CruxLab excluded).`);
          continue;
        }
      }

      // 2. Cap heavy eccentric lower-body fatigue within 36-48h of key runs when BiegaTak is primary_peak
      if (capLowerEccentric && isHeavyEccentricLowerExercise(current)) {
        const repId = findSafeReplacement({
          exerciseId: current.id,
          soreZones: ["knees", "ankles_calves"],
          activeGearSet,
          tendonBlocked: cruxlabExcluded,
          excludeIds: seenIds,
          preferredPattern: "core",
        });
        const safeFallback = repId && !isHeavyEccentricLowerExercise({ id: repId })
          ? getExerciseById(repId)
          : getExerciseById("single-leg-bridge") || getExerciseById("dead-bug");
        if (safeFallback) {
          current = {
            ...current,
            id: safeFallback.id,
            name: safeFallback.name,
            gear: safeFallback.gear,
            pattern: EXERCISE_PROFILES[safeFallback.id]?.pattern || "core",
            targetSets: Math.min(2, Number(current.targetSets) || 2),
            targetRpe: Math.min(7.0, Number(current.targetRpe) || 7.0),
            deltas: [...(current.deltas || []), "SZTAB: eccentric cap (48h key run)"],
          };
          guardrails.push(`Capped heavy eccentric lower-body drill ${ex.id} -> ${safeFallback.id} near key run.`);
        }
      }

      if (capLowerEccentric && (EXERCISE_PROFILES[current.id]?.stressZones || []).some((z) => z === "knees" || z === "hips" || z === "ankles_calves")) {
        current.targetSets = Math.min(2, Number(current.targetSets) || 2);
        current.targetRpe = Math.min(7.0, Number(current.targetRpe) || 7.0);
      }

      // 3. When running is excluded, bias mobility/general strength focus note cleanly
      if (biegatakExcluded && bIdx === 1 && current.pattern === "conditioning") {
        current.deltas = [...(current.deltas || []), "SZTAB: general strength & mobility focus"];
      }

      if (!seenIds.has(current.id)) {
        seenIds.add(current.id);
        nextExercises.push(parseSetsAndTargetsFromDose(current));
      }
    }

    return { ...block, exercises: nextExercises };
  });

  return {
    session: { ...session, blocks: nextBlocks },
    guardrails,
  };
}

function alignMesocycleWithDirective(mesocycle, norm, orderedDates, plannedByDate) {
  const weeks = (mesocycle.weeks || []).map((w, wIdx) => {
    const days = (w.days || []).map((d) => {
      if (d.isRest) return d;
      let planId = VALID_PLAN_IDS.has(d.planId) ? d.planId : "cali";
      let climbFocus = d.climbFocus;
      let fingerWorkoutId = d.fingerWorkoutId;
      let title = d.title;
      let focus = d.focus;

      if (norm.cruxlabExcluded && (planId === "climb" || climbFocus === "fingers" || fingerWorkoutId)) {
        planId = norm.effectiveSubFocus.includes("handstand") ? "hands" : "cali";
        climbFocus = undefined;
        fingerWorkoutId = undefined;
        title = "Strength & Calisthenics · SZTAB Aligned";
        focus = "General strength, pulling & core (climbing excluded)";
      }

      if (norm.biegatakExcluded && planId === "run") {
        planId = "cali";
        title = "General Strength & Mobility · SZTAB";
        focus = "Lower-body general strength, calisthenics & mobility";
      }

      if (wIdx === 0) {
        const matchingIso = orderedDates.find((iso) => isoToDayIndexMon0(iso) === d.dayIndex);
        const planned = matchingIso ? plannedByDate[matchingIso] : null;
        if (planned) {
          return {
            ...d,
            planId: planned.planId,
            climbFocus: planned.climbFocus,
            variantId: planned.variantId,
            fingerWorkoutId: planned.fingerWorkoutId,
            minutes: planned.minutes,
            title: planned.title,
            focus: planned.focus,
            date: matchingIso,
            orchestratedBy: "sztab",
            priorityTier: planned.priorityTier,
            rationale: planned.rationale,
          };
        }
      }

      return {
        ...d,
        planId,
        climbFocus,
        fingerWorkoutId,
        title,
        focus,
      };
    });

    return { ...w, days };
  });

  return {
    ...mesocycle,
    name: `${mesocycle.name || "Training Wave"} · SZTAB`,
    weeks,
  };
}

/**
 * Propose a Fieldwork microcycle + updated 5-week mesocycle aligned with a SZTAB directive.
 */
export async function proposeFieldworkMicrocycle(directive = {}, fieldworkState = {}, peerContext = {}) {
  const norm = normalizeDirective(directive);
  const extracted = extractFieldworkState(fieldworkState);

  const effectiveEquip = norm.cruxlabExcluded
    ? extracted.equipmentIds.filter((id) => !FINGER_AND_GRIP_GEAR.has(id))
    : [...extracted.equipmentIds];
  const activeGearSet = new Set(effectiveEquip);

  const alignedPrimaryPlan = (() => {
    let p = extracted.profile.primaryPlan;
    if (norm.cruxlabExcluded && p === "climb") p = "cali";
    if (norm.biegatakExcluded && p === "run") p = "cali";
    if (norm.biegatakPrimaryPeak && !norm.biegatakExcluded && p === "climb" && norm.cruxlabExcluded) p = "run";
    return VALID_PLAN_IDS.has(p) ? p : "cali";
  })();

  const alignedSecondaryPlans = extracted.profile.secondaryPlans.filter((p) => {
    if (norm.cruxlabExcluded && p === "climb") return false;
    if (norm.biegatakExcluded && p === "run") return false;
    return p !== alignedPrimaryPlan;
  });
  if (alignedSecondaryPlans.length === 0 && alignedPrimaryPlan !== "cali") {
    alignedSecondaryPlans.push("cali");
  }

  const alignedProfile = createDefaultProfile({
    ...extracted.profile,
    primaryPlan: alignedPrimaryPlan,
    secondaryPlans: alignedSecondaryPlans,
    climbFocus: norm.cruxlabExcluded ? "full" : extracted.profile.climbFocus,
    equipment: effectiveEquip,
    weeklyFrequency: norm.weeklySessions || extracted.profile.weeklyFrequency,
    sessionMinutes: norm.sessionMinutes || extracted.profile.sessionMinutes,
  });

  const startMs = Date.parse(`${norm.startDate}T12:00:00Z`) || Date.now();
  const baseMesocycle = extracted.mesocycle || generateMesocycle(alignedProfile, extracted.sessions, startMs);

  const orderedDates = Array.from({ length: norm.horizonDays }, (_, i) => addDaysIso(norm.startDate, i));
  const keyRunDates = collectKeyRunDates(norm, peerContext);

  const targetCount = Math.max(
    1,
    Math.min(
      orderedDates.length,
      Number(norm.weeklySessions || alignedProfile.weeklyFrequency || 3),
    ),
  );

  // Pick training dates respecting availableDays if provided, otherwise evenly spaced
  const candidateDates = norm.availableDays && norm.availableDays.length > 0
    ? orderedDates.filter((iso) => {
        const idx = isoToDayIndexMon0(iso);
        return norm.availableDays.includes(idx) || norm.availableDays.includes(iso);
      })
    : orderedDates;
  const poolDates = candidateDates.length > 0 ? candidateDates : orderedDates;

  const chosenDates = [];
  if (poolDates.length <= targetCount) {
    chosenDates.push(...poolDates);
  } else {
    const step = poolDates.length / targetCount;
    for (let i = 0; i < targetCount; i++) {
      chosenDates.push(poolDates[Math.floor(i * step)]);
    }
  }

  const plannedSessions = [];
  const orchestratedSchedule = {};
  const allGuardrails = [];
  const toolCallsTrace = [];
  const syncedAt = new Date().toISOString();

  const dayPlans =
    norm.slotAssignments.length > 0
      ? norm.slotAssignments
      : chosenDates.map((dateIso, i) => {
          const nearKeyRun = norm.biegatakPrimaryPeak && isWithinHoursOfDates(dateIso, keyRunDates, 48);
          let dayPlanId = alignedPrimaryPlan;
          if (norm.biegatakPrimaryPeak && nearKeyRun) {
            dayPlanId = norm.effectiveSubFocus.includes("handstand") ? "hands" : "cali";
          } else if (norm.biegatakExcluded) {
            dayPlanId = i % 3 === 2 && !norm.cruxlabExcluded ? "climb" : "cali";
          } else if (norm.cruxlabExcluded) {
            dayPlanId = alignedSecondaryPlans.includes("run") && i % 2 === 1 ? "run" : "cali";
          }
          return {
            date: dateIso,
            slot: "am",
            minutes: Number(norm.sessionMinutes || alignedProfile.sessionMinutes || (nearKeyRun ? 25 : 30)),
            trackId: undefined,
            planId: dayPlanId,
            climbFocus: dayPlanId === "climb" ? "full" : undefined,
            intensity: nearKeyRun ? "moderate" : "challenging",
            capLowerEccentric: nearKeyRun,
            suppressFingerboard: norm.cruxlabExcluded,
            rationale: "",
          };
        });

  let lastFingerDateIso = null;
  const seenDateCounts = new Map();

  for (let i = 0; i < dayPlans.length; i++) {
    const slot = dayPlans[i];
    const dateIso = slot.date;
    const dayMs = Date.parse(`${dateIso}T09:00:00Z`) || startMs;
    const nearKeyRun = Boolean(
      slot.capLowerEccentric || (norm.biegatakPrimaryPeak && isWithinHoursOfDates(dateIso, keyRunDates, 48)),
    );
    const fingerWithin48h = Boolean(lastFingerDateIso && isWithinHoursOfDates(dateIso, [lastFingerDateIso], 48));
    const suppressFinger = Boolean(norm.cruxlabExcluded || slot.suppressFingerboard || fingerWithin48h);
    if (fingerWithin48h && slot.climbFocus === "fingers") {
      allGuardrails.push(`48h pulley spacing enforced on ${dateIso}: shifted fingerboard to full climbing/strength.`);
    }

    const dayPlanId = VALID_PLAN_IDS.has(slot.planId) ? slot.planId : alignedPrimaryPlan;
    const dayClimbFocus =
      dayPlanId === "climb"
        ? slot.climbFocus === "fingers" && !suppressFinger
          ? "fingers"
          : "full"
        : undefined;
    if (dayClimbFocus === "fingers") {
      lastFingerDateIso = dateIso;
    }

    const minutes = Math.max(15, Math.min(90, Number(slot.minutes || alignedProfile.sessionMinutes || 30)));
    const hasCompletedEx = Object.keys(extracted.exerciseState || {}).length > 0;
    const variantId = nearKeyRun || hasCompletedEx ? "classic" : i % 2 === 0 ? "classic" : "variety";
    const effortId =
      slot.intensity === "easy" || slot.intensity === "recovery"
        ? "easy"
        : slot.intensity === "moderate"
          ? "moderate"
          : slot.intensity === "hard" || slot.intensity === "high" || slot.intensity === "max"
            ? "hard"
            : nearKeyRun
              ? "moderate"
              : "challenging";

    const forceBw =
      Boolean(slot.forceBodyweight) ||
      /\b(?:bodyweight\s+only|no\s+equipment)\b/i.test(norm.athleteProposals || "");
    const availableEquipment = forceBw ? [] : effectiveEquip;
    const recEquip = recommendSessionEquipment({
      availableEquipment,
      planId: dayPlanId,
      climbFocus: dayClimbFocus || "full",
      effortId,
      minutes,
      nearKeyRun,
      suppressFinger,
    });
    const slotEquip = recEquip.equipmentIds;
    const slotGearSet = new Set(slotEquip);

    const promptParts = [
      `Build a ${minutes}-minute ${dayPlanId}${dayClimbFocus === "fingers" ? " (fingerboard focus)" : ""} session for ${dateIso}.`,
      `Sub-focus: ${norm.effectiveSubFocus}.`,
      `Athlete owned equipment: ${availableEquipment.length > 0 ? availableEquipment.join(", ") : "none (bodyweight only)"}. Recommended for today: ${recEquip.equipmentLabel} (${recEquip.equipmentRationale}).`,
    ];
    if (suppressFinger) {
      promptParts.push("Fingerboard/grip work suppressed for tendon recovery or CruxLab exclusion: do not include Beastmaker fingerboard or grip drills.");
    }
    if (nearKeyRun) {
      promptParts.push("Key BiegaTak run within 48h: cap heavy eccentric lower-body fatigue.");
    }
    if (norm.biegatakExcluded) {
      promptParts.push("Running is excluded: prioritize general strength, calisthenics, and mobility.");
    }
    if (slot.rationale) {
      promptParts.push(`SZTAB slot directive: ${slot.rationale}`);
    }
    if (norm.athleteProposals) {
      promptParts.push(`Athlete proposal: ${norm.athleteProposals}`);
    }

    const turn = await runCoachTurn({
      userMessage: promptParts.join(" "),
      surface: "home",
      history: extracted.coachHistory,
      settings: norm.coachSettings,
      ...(norm.fetchImpl ? { fetchImpl: norm.fetchImpl } : {}),
      explicitConfig: {
        planId: dayPlanId,
        climbFocus: dayClimbFocus || "full",
        minutes,
        variantId,
        effortId,
        gearMode: recEquip.gearMode,
        equipmentIds: slotEquip,
      },
      runtimeCtx: {
        state: {
          profile: alignedProfile,
          mesocycle: baseMesocycle,
          sessions: extracted.sessions,
          prs: extracted.prs,
          exerciseState: extracted.exerciseState,
          coachMemories: extracted.coachMemories,
          completedExercises: summarizeCompletedExercises(extracted.exerciseState),
        },
        memories: extracted.coachMemories,
        checkIn: extracted.checkIn,
        sessionConfig: {
          planId: dayPlanId,
          climbFocus: dayClimbFocus || "full",
          minutes,
          variantId,
          effortId,
          fingerWorkoutId: alignedProfile.fingerWorkout,
        },
        gearMode: recEquip.gearMode,
        equipmentIds: slotEquip,
        crossAppContext: peerContext || null,
        now: dayMs,
      },
    });

    if (Array.isArray(turn.trace?.toolCalls)) {
      toolCallsTrace.push(...turn.trace.toolCalls);
    }
    if (Array.isArray(turn.trace?.guardrailsApplied)) {
      allGuardrails.push(...turn.trace.guardrailsApplied);
    }

    const baseSession = turn.session || buildAdaptiveSession({
      profile: alignedProfile,
      mesocycle: baseMesocycle,
      checkIn: extracted.checkIn,
      history: extracted.sessions,
      exerciseState: extracted.exerciseState,
      planId: dayPlanId,
      climbFocus: dayClimbFocus || "full",
      minutes,
      variantId,
      effortId,
      sessionEquipment: slotEquip,
      now: dayMs,
      crossAppContext: peerContext || null,
    });

    // Run deterministic validator + Sub-Focus Alignment enforcement
    const validated = validateAndRepairTailoring({
      session: baseSession,
      profile: alignedProfile,
      checkIn: extracted.checkIn,
      activeGearSet: slotGearSet,
      tendonBlocked: suppressFinger,
    });

    const aligned = enforceSubFocusOnSession(validated.session || baseSession, {
      cruxlabExcluded: suppressFinger,
      biegatakExcluded: norm.biegatakExcluded,
      capLowerEccentric: nearKeyRun,
      activeGearSet: slotGearSet,
    });

    allGuardrails.push(...(validated.guardrails || []), ...aligned.guardrails);

    const finalSession = aligned.session;
    const flatExercises = (finalSession.blocks || []).flatMap((b) => b.exercises || []);
    const ownedSet = new Set(availableEquipment);
    const usedGearIds = [...new Set(
      flatExercises
        .flatMap((ex) => (Array.isArray(ex.gear) ? ex.gear : ex.gear ? [ex.gear] : []))
        .filter((g) => g && g !== "bodyweight" && ownedSet.has(g) && (!suppressFinger || !FINGER_AND_GRIP_GEAR.has(g))),
    )];
    const finalGearIds = usedGearIds.length > 0 ? usedGearIds : (recEquip.gearMode === "equipment" ? slotEquip : []);
    const finalGearMode = finalGearIds.length > 0 ? "equipment" : "bodyweight";
    const finalEquipmentLabel = formatEquipmentLabel(finalGearIds, finalGearMode);
    const planMeta = plans.find((p) => p.id === dayPlanId) || plans[0];
    const focusText = slot.rationale
      ? slot.rationale
      : nearKeyRun
        ? "Upper-body & core support (low eccentric near key run)"
        : norm.biegatakExcluded
          ? "General strength, calisthenics & mobility"
          : suppressFinger
            ? `${planMeta.category} strength (no fingerboard)`
            : dayClimbFocus === "fingers"
              ? "Fingerboard & tendon strength"
              : planMeta.focus;

    const dateCount = seenDateCounts.get(dateIso) || 0;
    seenDateCounts.set(dateIso, dateCount + 1);
    const entryId =
      typeof slot.id === "string" && slot.id.trim()
        ? slot.id.trim()
        : dateCount === 0
          ? `sztab-fw-${dateIso}`
          : `sztab-fw-${dateIso}-${slot.trackId || slot.slot || dateCount}`;

    const loadEv = normalizeFieldworkSessionToLoadEvent({
      id: entryId,
      date: dayMs,
      seconds: minutes * 60,
      plan: dayPlanId,
      fingerWorkout: dayClimbFocus === "fingers" ? alignedProfile.fingerWorkout || "a" : undefined,
      sessionVariant: variantId,
      sessionRpe: nearKeyRun ? 6.5 : 7.5,
      exerciseLogs: flatExercises.map((ex) => ({
        exerciseId: ex.id,
        exerciseName: ex.name,
        pattern: ex.pattern || EXERCISE_PROFILES[ex.id]?.pattern || "",
      })),
    });

    const plannedEntry = {
      id: entryId,
      date: dateIso,
      dayIndex: isoToDayIndexMon0(dateIso),
      slot: slot.slot || "am",
      ...(slot.trackId ? { trackId: slot.trackId } : {}),
      planId: dayPlanId,
      ...(dayClimbFocus ? { climbFocus: dayClimbFocus } : {}),
      variantId,
      effortId,
      minutes,
      title: `${planMeta.category}${dayClimbFocus === "fingers" ? " · Fingerboard" : ""} · ${variantId.charAt(0).toUpperCase() + variantId.slice(1)}`,
      focus: focusText,
      rationale: slot.rationale || turn.reply || focusText,
      priorityTier: norm.fieldworkRole,
      orchestratedBy: "sztab",
      syncedAt,
      suppressFingerboard: suppressFinger,
      capLowerEccentric: nearKeyRun,
      subFocus: norm.effectiveSubFocus,
      gearMode: finalGearMode,
      equipmentIds: finalGearIds,
      equipmentLabel: finalEquipmentLabel,
      equipmentRationale: recEquip.equipmentRationale,
      exercises: flatExercises.map((ex) => ex.name || ex.id),
      exerciseIds: flatExercises.map((ex) => ex.id),
      loadEstimate: {
        lowerBodyLoad: loadEv.lowerBodyLoad,
        upperBodyLoad: loadEv.upperBodyLoad,
        fingerLoad: suppressFinger ? 0 : loadEv.fingerLoad,
        cardioLoad: loadEv.cardioLoad,
      },
      blocks: finalSession.blocks,
    };

    plannedSessions.push(plannedEntry);
    if (!orchestratedSchedule[dateIso]) {
      orchestratedSchedule[dateIso] = plannedEntry;
    }
  }

  const alignedMesocycle = alignMesocycleWithDirective(
    baseMesocycle,
    norm,
    orderedDates,
    orchestratedSchedule,
  );

  return {
    sport: "fieldwork",
    orchestratedBy: "sztab",
    generatedAt: syncedAt,
    weekStart: norm.startDate,
    subFocusAlignment: {
      cruxlabExcluded: norm.cruxlabExcluded,
      biegatakExcluded: norm.biegatakExcluded,
      biegatakPrimaryPeak: norm.biegatakPrimaryPeak,
      fingerboardSuppressed: norm.cruxlabExcluded,
      eccentricLowerCapped: norm.biegatakPrimaryPeak,
      lowerBodyShiftedToGeneralStrength: norm.biegatakExcluded,
      effectiveSubFocus: norm.effectiveSubFocus,
    },
    sessions: plannedSessions,
    scheduleSessions: plannedSessions,
    orchestratedSchedule,
    mesocycle: alignedMesocycle,
    toolDefinitionsUsed: COACH_TOOL_DEFINITIONS.map((t) => t.function.name),
    trace: {
      toolCalls: toolCallsTrace,
      guardrailsApplied: [...new Set(allGuardrails)],
    },
    guardrailsApplied: [...new Set(allGuardrails)],
    warnings: [],
  };
}

/**
 * Deterministic Safety & Schema Validator for AI Coach Tailoring.
 * Guarantees every tailored session or station edit:
 * - Uses only valid 149-movement library exercise IDs
 * - Respects available equipment & inventory load snapping
 * - Enforces 48h / 2x-week Beastmaker finger tendon guardrails
 * - Protects sore joints (soreness >= 2) via safe swaps
 * - Clamps duration, sets, RPE, and time budgets
 */

import {
  plans,
  equipment,
  sessionVariants,
  effortLevels,
  fingerWorkouts,
  climbingGrades,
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
  EXERCISE_PROFILES,
  BODY_ZONES,
  buildAdaptiveSession,
  computeReadiness,
  createDefaultProfile,
  parseSetsAndTargetsFromDose,
} from "../adaptive.mjs";
import { enrichExerciseWithMetadata, getExerciseMetadata } from "../exercise-metadata.mjs";
import { clampDifficultyScalePct } from "../science.mjs";

const VALID_PLANS = new Set(plans.map((p) => p.id));
const VALID_EQUIP = new Set(equipment.map((e) => e.id));
const VALID_VARIANTS = new Set(sessionVariants.map((v) => v.id));
const VALID_EFFORTS = new Set(effortLevels.map((l) => l.id));
const VALID_FINGER = new Set(fingerWorkouts.map((f) => f.id));
const VALID_GRADES = new Set(climbingGrades.map((g) => g.id));
const VALID_ZONES = new Set(BODY_ZONES.map((z) => z.id));

const GEAR_KEYWORDS = {
  bm1000: ["beastmaker 1000", "bm1000"],
  bm2000: ["beastmaker 2000", "bm2000"],
  bar: ["pull-up bar", "bar"],
  band: ["resistance band", "band"],
  bench: ["training bench", "bench"],
  pinch: ["pinch block", "pinch"],
  plates: ["weight plates", "plates"],
  dumbbells: ["dumbbells", "dumbbell"],
  kettlebells: ["kettlebells", "kettlebell"],
  vest: ["weighted vest", "vest"],
  pulley: ["pulley"],
  box: ["plyo box", "box"],
};

export function isFingerHangExercise(exId) {
  return typeof exId === "string" && (exId.startsWith("bm-") || exId === "board-hang");
}

export function inferRequiredEquip(ex) {
  const gearStr = String(ex?.gear || "").toLowerCase();
  const req = [];
  if (gearStr && gearStr !== "bodyweight" && gearStr !== "floor" && gearStr !== "wall" && gearStr !== "mat") {
    const scanStr = gearStr.replace(/\bpulley\s*\+\s*bar\b/g, "pulley");
    for (const [eqId, keywords] of Object.entries(GEAR_KEYWORDS)) {
      if (keywords.some((kw) => scanStr.includes(kw))) {
        req.push(eqId);
      }
    }
  }
  if ((ex?.vestLoaded || ex?.loadEquipment === "vest") && !req.includes("vest")) {
    req.push("vest");
  }
  return req;
}

export function isExerciseCompatibleWithGear(ex, activeGearSet) {
  if (!ex) return false;
  if ((ex.vestLoaded || ex.loadEquipment === "vest") && !activeGearSet.has("vest")) {
    return false;
  }
  if (isFingerHangExercise(ex.id)) {
    return activeGearSet.has("bm1000") || activeGearSet.has("bm2000");
  }
  const cat = ex.id ? getExerciseById(ex.id) : null;
  const req = [...new Set([...inferRequiredEquip(ex), ...(cat ? inferRequiredEquip(cat) : [])])];
  if (req.length === 0) return true;
  if (activeGearSet.size === 0) return false;
  // Require all non-Beastmaker equipment IDs in req (for Beastmaker, either 1000 or 2000 suffices)
  return req.every((r) => {
    if (r === "bm1000" || r === "bm2000") {
      return activeGearSet.has("bm1000") || activeGearSet.has("bm2000");
    }
    return activeGearSet.has(r);
  });
}

export function findSafeReplacement({
  exerciseId,
  soreZones = [],
  activeGearSet = new Set(),
  tendonBlocked = false,
  excludeIds = new Set(),
  preferredPattern = null,
  excludedMuscles = [],
}) {
  const prof = EXERCISE_PROFILES[exerciseId];
  const soreSet = new Set(soreZones);
  const excludedMuscleSet = new Set(excludedMuscles || []);

  const isSafeCandidate = (candId) => {
    if (!candId || candId === exerciseId || excludeIds.has(candId)) return false;
    if (tendonBlocked && isFingerHangExercise(candId)) return false;
    const ex = getExerciseById(candId);
    if (!ex) return false;
    if (!isExerciseCompatibleWithGear(ex, activeGearSet)) return false;
    const cProf = EXERCISE_PROFILES[candId];
    if (cProf?.stressZones?.some((z) => soreSet.has(z))) return false;
    if (excludedMuscleSet.size > 0) {
      const meta = getExerciseMetadata(candId);
      const primaries = meta?.primaryMuscles || [];
      if (primaries.some((m) => excludedMuscleSet.has(m))) return false;
    }
    return true;
  };

  // 1. Try explicit joint-friendly swaps for sore zones
  if (prof?.jointFriendlySwaps) {
    for (const z of soreZones) {
      const target = prof.jointFriendlySwaps[z];
      if (isSafeCandidate(target)) return target;
    }
  }

  // 2. Try regressions
  if (Array.isArray(prof?.regressions)) {
    for (const reg of prof.regressions) {
      if (isSafeCandidate(reg)) return reg;
    }
  }

  // 3. Search full catalog matching pattern first, then any safe bodyweight/available exercise
  const catalog = getExerciseCatalog();
  const targetPattern = preferredPattern || prof?.pattern || null;
  if (targetPattern) {
    const byPattern = catalog.find(
      (c) => EXERCISE_PROFILES[c.id]?.pattern === targetPattern && isSafeCandidate(c.id),
    );
    if (byPattern) return byPattern.id;
  }

  const fallback = catalog.find((c) => isSafeCandidate(c.id));
  return fallback ? fallback.id : "dead-bug";
}

const EFFORT_ALIASES = { light: "easy", gentle: "easy", chill: "easy", moderate: "standard" };
const VARIANT_ALIASES = { recovery: "classic", neural: "classic" };
const EQUIP_ALIASES = { kb: "kettlebells", db: "dumbbells" };

export function sanitizeSessionPatch(patch = {}) {
  const clean = {};
  if (patch.planId === "fingers") {
    clean.planId = "climb";
    clean.climbFocus = "fingers";
  } else if (patch.planId && VALID_PLANS.has(patch.planId)) {
    clean.planId = patch.planId;
  }
  if (patch.climbFocus === "full" || patch.climbFocus === "fingers") {
    clean.climbFocus = patch.climbFocus;
  }
  if (patch.minutes != null && Number.isFinite(Number(patch.minutes))) {
    const rounded = Math.round(Number(patch.minutes) / 5) * 5;
    clean.minutes = Math.max(15, Math.min(90, rounded));
  }
  const rawVariant = VARIANT_ALIASES[patch.variantId] || patch.variantId;
  if (rawVariant && VALID_VARIANTS.has(rawVariant)) {
    clean.variantId = rawVariant;
    if (patch.variantId === "recovery" && !patch.effortId) {
      clean.effortId = "easy";
    }
  }
  const rawEffort = EFFORT_ALIASES[patch.effortId] || patch.effortId;
  if (rawEffort && VALID_EFFORTS.has(rawEffort)) {
    clean.effortId = rawEffort;
  }
  if (patch.difficultyScalePct != null && Number.isFinite(Number(patch.difficultyScalePct))) {
    clean.difficultyScalePct = clampDifficultyScalePct(Number(patch.difficultyScalePct));
  }
  if (patch.fingerWorkoutId && VALID_FINGER.has(patch.fingerWorkoutId)) {
    clean.fingerWorkoutId = patch.fingerWorkoutId;
  }
  if (patch.climbingGrade && VALID_GRADES.has(patch.climbingGrade)) {
    clean.climbingGrade = patch.climbingGrade;
  }
  if (patch.gearMode === "bodyweight" || patch.gearMode === "equipment") {
    clean.gearMode = patch.gearMode;
  }
  if (Array.isArray(patch.equipmentIds)) {
    clean.equipmentIds = [
      ...new Set(
        patch.equipmentIds
          .map((id) => EQUIP_ALIASES[id] || id)
          .filter((id) => VALID_EQUIP.has(id)),
      ),
    ];
  }
  return clean;
}

export function sanitizeCheckInPatch(patch = {}, currentCheckIn = {}) {
  const next = {
    sleep: currentCheckIn.sleep ?? 3,
    energy: currentCheckIn.energy ?? 3,
    motivation: currentCheckIn.motivation ?? 3,
    soreness: { ...(currentCheckIn.soreness || {}) },
  };
  const clamp15 = (v, fb) =>
    Number.isFinite(Number(v)) ? Math.max(1, Math.min(5, Math.round(Number(v)))) : fb;
  if (patch.sleep != null) next.sleep = clamp15(patch.sleep, next.sleep);
  if (patch.energy != null) next.energy = clamp15(patch.energy, next.energy);
  if (patch.motivation != null) next.motivation = clamp15(patch.motivation, next.motivation);
  if (patch.soreness && typeof patch.soreness === "object" && !Array.isArray(patch.soreness)) {
    for (const [zone, val] of Object.entries(patch.soreness)) {
      if (!VALID_ZONES.has(zone)) continue;
      const lvl = Number.isFinite(Number(val)) ? Math.max(0, Math.min(3, Math.round(Number(val)))) : 0;
      if (lvl > 0) next.soreness[zone] = lvl;
      else delete next.soreness[zone];
    }
  }
  return next;
}

/**
 * Validates and repairs a tailored session or station overrides against:
 * - 149-movement exercise catalog
 * - Equipment & load inventory
 * - 48h / 2x-week finger tendon guardrail
 * - Soreness >= 2 joint protection
 */
export function validateAndRepairTailoring({
  session,
  proposedConfig = null,
  stationOverrides = {},
  state = {},
  sessionGear,
  checkIn = {},
  now = Date.now(),
} = {}) {
  const profile = createDefaultProfile(state.profile || {});
  const readiness = computeReadiness(checkIn, profile, state.sessions || [], now);
  const resolvedGear = Array.isArray(sessionGear)
    ? sessionGear
    : proposedConfig
      ? (proposedConfig.gearMode === "bodyweight"
          ? []
          : Array.isArray(proposedConfig.equipmentIds)
            ? proposedConfig.equipmentIds
            : profile.equipment)
      : [];
  const activeGearSet = new Set(resolvedGear);
  let workingSession = session;
  if ((!workingSession || !Array.isArray(workingSession.blocks)) && proposedConfig && typeof proposedConfig === "object") {
    workingSession = buildAdaptiveSession({
      profile: state.profile,
      mesocycle: state.mesocycle,
      checkIn,
      history: state.sessions || [],
      exerciseState: state.exerciseState || {},
      planId: proposedConfig.planId,
      climbFocus: proposedConfig.climbFocus,
      minutes: proposedConfig.minutes,
      variantId: proposedConfig.variantId,
      effortId: proposedConfig.effortId,
      difficultyScalePct: proposedConfig.difficultyScalePct,
      fingerWorkoutId: proposedConfig.fingerWorkoutId,
      climbingGrade: proposedConfig.climbingGrade,
      sessionEquipment: resolvedGear,
      now,
    });
  }
  const soreZones = Object.entries(checkIn?.soreness || {})
    .filter(([, lvl]) => Number(lvl) >= 2)
    .map(([z]) => z);
  const fingerSore = Number(checkIn?.soreness?.fingers || 0) >= 2;
  const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || fingerSore);

  const guardrailsApplied = [];
  const repairs = [];
  const changes = [];

  if (!workingSession || !Array.isArray(workingSession.blocks)) {
    return { session: workingSession, stationOverrides: {}, guardrailsApplied, repairs, changes, readiness };
  }

  const preferredBoardId = resolvedGear.find(
    (id) => id === "bm1000" || id === "bm2000",
  );
  const boardName = preferredBoardId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000";
  const cleanOverrides = {};

  const nextBlocks = workingSession.blocks.map((block, bIdx) => {
    const items = (block.exercises || []).map((ex, eIdx) => {
      const key = `${bIdx}:${eIdx}`;
      const ov = stationOverrides[key] || stationOverrides[ex.id] || null;
      let targetId = ov?.replaceId || ex.id;
      let current = { ...ex };

      // 1. Validate exercise ID exists in 149-movement library
      let catalogItem = getExerciseById(targetId);
      if (!catalogItem) {
        const safeId = findSafeReplacement({
          exerciseId: ex.id,
          soreZones,
          activeGearSet,
          tendonBlocked,
        });
        repairs.push(`Replaced unknown exercise "${targetId}" with ${getExerciseById(safeId)?.name || safeId}.`);
        targetId = safeId;
        catalogItem = getExerciseById(targetId);
      }

      // 2. Enforce 48h / 2x-week finger tendon guardrail & finger soreness
      if (tendonBlocked && isFingerHangExercise(targetId)) {
        const safeId = findSafeReplacement({
          exerciseId: targetId,
          soreZones: [...new Set([...soreZones, "fingers"])],
          activeGearSet,
          tendonBlocked: true,
        });
        const reason = fingerSore
          ? "Finger soreness >= 2 detected — swapped hangboard work for a tendon-safe drill."
          : readiness.tendonGuardrail?.reason || "48h / 2x-week finger tendon guardrail active.";
        guardrailsApplied.push(reason);
        changes.push({
          kind: "guardrail",
          title: `Protected fingers (${catalogItem?.name || targetId})`,
          detail: `Swapped to ${getExerciseById(safeId)?.name || safeId}`,
        });
        targetId = safeId;
        catalogItem = getExerciseById(targetId);
      }

      // 3. Enforce equipment compatibility
      if (!isExerciseCompatibleWithGear(catalogItem, activeGearSet)) {
        const safeId = findSafeReplacement({
          exerciseId: targetId,
          soreZones,
          activeGearSet,
          tendonBlocked,
          preferredPattern: EXERCISE_PROFILES[targetId]?.pattern,
        });
        repairs.push(
          `${catalogItem.name} needs unavailable gear; swapped to ${getExerciseById(safeId)?.name || safeId}.`,
        );
        targetId = safeId;
        catalogItem = getExerciseById(targetId);
      }

      // 3b. Strip vest load properties if station is vest-decorated while 'vest' is disabled
      const hasVestDecoration = Boolean(
        current.vestLoaded ||
        current.loadEquipment === "vest" ||
        String(current.gear || "").toLowerCase().includes("weighted vest"),
      );
      if (hasVestDecoration && !activeGearSet.has("vest")) {
        delete current.vestLoaded;
        delete current.loadEquipment;
        delete current.recommendedLoadKg;
        delete current.availableLoadsKg;
        delete current.loadDisplay;
        delete current.loadPair;
        delete current.loadSinglePlate;
        delete current.targetLoadKg;
        if (targetId === current.id && catalogItem) {
          current.gear = catalogItem.gear;
          const rx = getExercisePrescription(
            targetId,
            current.seconds || 180,
            boardName,
            profile.climbingGrade,
            profile.benchmarks.bodyweightKg,
          );
          if (rx) {
            Object.assign(current, rx);
          }
          const parsed = parseSetsAndTargetsFromDose(current);
          current = {
            ...current,
            targetSets: parsed.targetSets,
            targetReps: parsed.targetReps,
            targetHoldSec: parsed.targetHoldSec,
            restSec: parsed.restSec,
            pattern: parsed.profile?.pattern || EXERCISE_PROFILES[targetId]?.pattern || current.pattern,
          };
          repairs.push(`Removed weighted vest load from ${catalogItem.name} (vest unavailable).`);
        }
      }

      // 4. Enforce soreness >= 2 contraindications
      const prof = EXERCISE_PROFILES[targetId];
      const hitSore = prof?.stressZones?.filter((z) => soreZones.includes(z)) || [];
      if (hitSore.length > 0 && bIdx === 1) {
        const safeId = findSafeReplacement({
          exerciseId: targetId,
          soreZones,
          activeGearSet,
          tendonBlocked,
          preferredPattern: prof?.pattern,
        });
        if (safeId && safeId !== targetId) {
          guardrailsApplied.push(`Joint protection (${hitSore.join(", ")}): swapped ${catalogItem.name}.`);
          changes.push({
            kind: "swap",
            title: `Joint-safe swap for ${hitSore.join(", ")}`,
            detail: `${catalogItem.name} -> ${getExerciseById(safeId)?.name || safeId}`,
          });
          targetId = safeId;
          catalogItem = getExerciseById(targetId);
        }
      }

      // Apply exercise metadata if ID changed
      if (targetId !== current.id && catalogItem) {
        delete current.vestLoaded;
        delete current.loadEquipment;
        delete current.recommendedLoadKg;
        delete current.availableLoadsKg;
        delete current.loadDisplay;
        delete current.loadPair;
        delete current.loadSinglePlate;
        delete current.targetLoadKg;
        delete current.loadRecipe;
        delete current.boardHoldKey;
        delete current.gripType;
        delete current.holdName;
        delete current.edgeMm;
        delete current.intensityPct;
        delete current.recommendedLoadPctBw;
        delete current.gradeRange;
        delete current.boxHeightCm;
        const rx = getExercisePrescription(
          targetId,
          current.seconds || 180,
          boardName,
          profile.climbingGrade,
          profile.benchmarks.bodyweightKg,
        );
        let nextCurrent = {
          ...current,
          ...catalogItem,
          ...(rx || {}),
          id: targetId,
          coachSwappedFrom: current.name,
        };
        if (isFingerHangExercise(targetId)) {
          if (preferredBoardId) {
            nextCurrent.gear = boardName;
          }
          if (
            nextCurrent.recommendedLoadKg > 0 &&
            (activeGearSet.has("vest") || activeGearSet.has("plates"))
          ) {
            const loadRecipe = formatPlateRecipe(
              nextCurrent.recommendedLoadKg,
              profile.inventory,
              activeGearSet,
            );
            if (loadRecipe) nextCurrent.loadRecipe = loadRecipe;
          }
        }
        const weightedSpec = WEIGHTED_EXERCISE_SPECS[targetId];
        if (weightedSpec) {
          const effId = proposedConfig?.effortId || workingSession.effortId || "standard";
          const loadOpts = {
            singlePlate: Boolean(weightedSpec.singlePlate),
            pair: Boolean(weightedSpec.pair),
          };
          const desired = weightedSpec.effortKg[effId] ?? weightedSpec.effortKg.standard;
          const avail = getAvailableLoads(weightedSpec.loadEquipment, profile.inventory, loadOpts);
          const loadKg = snapLoadToInventory(desired, weightedSpec.loadEquipment, profile.inventory, loadOpts);
          nextCurrent = decorateExerciseWithLoad(
            nextCurrent,
            weightedSpec.loadEquipment,
            loadKg,
            avail,
            loadOpts,
            false,
          );
        }
        const parsed = parseSetsAndTargetsFromDose(nextCurrent);
        current = enrichExerciseWithMetadata(
          {
            ...nextCurrent,
            targetSets: parsed.targetSets,
            targetReps: parsed.targetReps,
            targetHoldSec: parsed.targetHoldSec,
            restSec: parsed.restSec,
            pattern: parsed.profile?.pattern || EXERCISE_PROFILES[targetId]?.pattern || nextCurrent.pattern,
          },
          EXERCISE_PROFILES[targetId],
        );
      } else {
        if (current.targetSets == null || current.pattern == null) {
          const parsed = parseSetsAndTargetsFromDose(current);
          current = {
            ...current,
            targetSets: current.targetSets ?? parsed.targetSets,
            targetReps: current.targetReps !== undefined ? current.targetReps : parsed.targetReps,
            targetHoldSec: current.targetHoldSec !== undefined ? current.targetHoldSec : parsed.targetHoldSec,
            restSec: current.restSec ?? parsed.restSec,
            targetRpe: current.targetRpe ?? (bIdx === 0 ? 6 : bIdx === 2 ? 6 : 7.5),
            pattern: current.pattern || parsed.profile?.pattern || EXERCISE_PROFILES[targetId]?.pattern || "mobility",
          };
        }
        if (isFingerHangExercise(targetId)) {
          const hangLoadKg = Number(current.targetLoadKg ?? current.recommendedLoadKg);
          if (hangLoadKg > 0 && (activeGearSet.has("vest") || activeGearSet.has("plates"))) {
            const loadRecipe = formatPlateRecipe(hangLoadKg, profile.inventory, activeGearSet);
            if (loadRecipe) current.loadRecipe = loadRecipe;
            else delete current.loadRecipe;
          } else {
            delete current.loadRecipe;
          }
        }
      }

      // 5. Apply & clamp dose overrides (sets, targetRpe, targetLoadKg, vestLoaded)
      if (ov && typeof ov === "object") {
        const vestAllowed = Boolean(
          ov.vestLoaded &&
          activeGearSet.has("vest") &&
          (VEST_UPPER_IDS.has(targetId) || VEST_LOWER_IDS.has(targetId)),
        );
        if (vestAllowed) {
          const effId = proposedConfig?.effortId || workingSession.effortId || "standard";
          const desired = VEST_LOWER_IDS.has(targetId)
            ? (VEST_EFFORT_LOWER[effId] ?? 8)
            : (VEST_EFFORT_UPPER[effId] ?? 7);
          const availableLoadsKg = getAvailableLoads("vest", profile.inventory);
          const loadKg = snapLoadToInventory(desired, "vest", profile.inventory);
          const loadDisplay = formatLoadDisplay(loadKg, "vest");
          const prefix = `Weighted vest (${loadDisplay})`;
          current.loadEquipment = "vest";
          current.vestLoaded = true;
          current.recommendedLoadKg = loadKg;
          current.availableLoadsKg = availableLoadsKg;
          current.loadDisplay = loadDisplay;
          if (current.gear === "Bodyweight") current.gear = "Weighted vest";
          else if (current.gear && !String(current.gear).toLowerCase().includes("weighted vest")) {
            current.gear = `${current.gear} + Weighted vest`;
          }
          if (!String(current.dose || "").startsWith("Weighted vest (")) {
            current.dose = `${prefix}: ${current.dose || ""}`;
          }
        }
        if (ov.sets != null && Number.isFinite(Number(ov.sets))) {
          const clampedSets = Math.max(1, Math.min(8, Math.round(Number(ov.sets))));
          if (current.intervals) {
            current.intervals = { ...current.intervals, sets: clampedSets };
          }
          current.targetSets = clampedSets;
          if (typeof current.dose === "string" && current.dose) {
            let loadPrefix = "";
            let restDose = current.dose;
            const vestMatch = restDose.match(/^Weighted vest \([^)]+\):\s*/);
            if (vestMatch) {
              loadPrefix = vestMatch[0];
              restDose = restDose.slice(loadPrefix.length);
            } else if (current.loadDisplay && restDose.startsWith(`${current.loadDisplay}: `)) {
              loadPrefix = `${current.loadDisplay}: `;
              restDose = restDose.slice(loadPrefix.length);
            }
            const updatedRest = restDose.replace(
              /^(\d+)(\s*(?:sets?|rounds?)?\s*×)/i,
              (_, _n, suffix) => `${clampedSets}${suffix}`,
            );
            if (updatedRest !== restDose) {
              current.dose = `${loadPrefix}${updatedRest}`;
            }
          }
        }
        if (ov.targetRpe != null && Number.isFinite(Number(ov.targetRpe))) {
          current.targetRpe = Math.max(5, Math.min(9.5, Math.round(Number(ov.targetRpe) * 2) / 2));
          if (typeof current.dose === "string" && /\b(?:target\s+RPE|RPE)\s+\d+(?:\.\d+)?\b/i.test(current.dose)) {
            current.dose = current.dose.replace(
              /\b(target\s+RPE|RPE)\s+\d+(?:\.\d+)?\b/gi,
              (_, label) => `${label} ${current.targetRpe}`,
            );
          }
        }
        if (ov.targetLoadKg != null && Number.isFinite(Number(ov.targetLoadKg))) {
          const loadEquip = current.loadEquipment || null;
          const loadOpts = {
            singlePlate: Boolean(current.loadSinglePlate),
            pair: Boolean(current.loadPair),
          };
          const rawLoadKg = Number(ov.targetLoadKg);
          const isHang = !loadEquip && isFingerHangExercise(targetId);
          const snapped = isHang
            ? (rawLoadKg > 0
                ? (activeGearSet.has("plates")
                    ? snapLoadToInventory(rawLoadKg, "plates", profile.inventory, loadOpts)
                    : Math.min(80, Math.round(rawLoadKg * 2) / 2))
                : Math.max(-50, Math.round(rawLoadKg * 2) / 2))
            : snapLoadToInventory(
                rawLoadKg,
                loadEquip || "plates",
                profile.inventory,
                loadOpts,
              );
          current.targetLoadKg = snapped;
          if (loadEquip) {
            current.recommendedLoadKg = snapped;
            const loadDisplay = formatLoadDisplay(snapped, loadEquip, loadOpts);
            const prefix = current.vestLoaded ? `Weighted vest (${loadDisplay})` : loadDisplay;
            const prevDisplay = current.loadDisplay;
            current.loadDisplay = loadDisplay;
            const nextDose = String(current.dose || "");
            if (/^Weighted vest \([^)]+\): /.test(nextDose)) {
              current.dose = nextDose.replace(/^Weighted vest \([^)]+\): /, `${prefix}: `);
            } else if (prevDisplay && nextDose.startsWith(`${prevDisplay}: `)) {
              current.dose = `${prefix}: ${nextDose.slice(prevDisplay.length + 2)}`;
            } else if (loadDisplay) {
              current.dose = `${prefix}: ${nextDose}`;
            }
          } else if (isHang) {
            current.recommendedLoadKg = snapped;
            const bw = Number(profile.benchmarks?.bodyweightKg) || 70;
            current.recommendedLoadPctBw = Math.round((snapped / bw) * 100);
            const recipe = snapped > 0 ? formatPlateRecipe(snapped, profile.inventory, activeGearSet) : "";
            if (recipe) current.loadRecipe = recipe;
            else delete current.loadRecipe;
            const hangLoadLabel =
              snapped > 0 ? `+${snapped} kg` : snapped < 0 ? `${snapped} kg assisted` : "bodyweight";
            const nextDose = String(current.dose || "");
            const loadParenRe =
              /\((?:[+-]?\d+(?:\.\d+)?(?:%\s*BW|\s*kg)(?:\s+assisted)?|bodyweight|70[–-]75%\s*max)(\s*(?:,[^)]*)?)\)/i;
            if (loadParenRe.test(nextDose)) {
              current.dose = nextDose.replace(loadParenRe, (_, tail) => `(${hangLoadLabel}${tail || ""})`);
            } else if (nextDose) {
              current.dose = /[.;]/.test(nextDose)
                ? nextDose.replace(/([.;])/, ` (${hangLoadLabel})$1`)
                : `${nextDose} (${hangLoadLabel})`;
            }
          }
        }
        if (ov.reason) {
          current.rationale = ov.reason;
        }
        cleanOverrides[key] = {
          replaceId: targetId !== ex.id ? targetId : undefined,
          vestLoaded: vestAllowed ? true : undefined,
          sets: ov.sets != null ? current.targetSets : undefined,
          targetRpe: ov.targetRpe != null ? current.targetRpe : undefined,
          targetLoadKg: ov.targetLoadKg != null ? current.targetLoadKg : undefined,
          reason: ov.reason,
        };
      }

      return current;
    });

    return { ...block, exercises: items };
  });

  return {
    session: { ...workingSession, blocks: nextBlocks },
    stationOverrides: cleanOverrides,
    guardrailsApplied: [...new Set(guardrailsApplied)],
    repairs,
    changes,
    readiness,
  };
}

/**
 * Ensures explicitly requested equipment (e.g. "pinch", "bm2000", "kettlebells", "box")
 * actually appears in the Main block when safe and compatible.
 */
export function ensureRequestedEquipmentInSession({
  session,
  stationOverrides = {},
  requestedGear,
  mustIncludeGear,
  effortId = "standard",
  variantId = "classic",
  state = {},
  sessionGear,
  activeGearSet,
  checkIn = {},
  now = Date.now(),
} = {}) {
  const rawReq = Array.isArray(requestedGear)
    ? requestedGear
    : Array.isArray(mustIncludeGear)
      ? mustIncludeGear
      : [];
  const reqList = [...new Set(rawReq.filter(Boolean))];
  const resolvedGearList = Array.isArray(sessionGear)
    ? sessionGear
    : activeGearSet instanceof Set
      ? [...activeGearSet]
      : Array.isArray(activeGearSet)
        ? activeGearSet
        : [];
  if (!reqList.length || !session?.blocks?.[1]?.exercises?.length) {
    return { session, stationOverrides, addedChanges: [] };
  }

  const profile = createDefaultProfile(state.profile || {});
  const readiness = computeReadiness(checkIn, profile, state.sessions || [], now);
  const fingerSore = Number(checkIn?.soreness?.fingers || 0) >= 2;
  const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || fingerSore);
  const soreZones = new Set(
    Object.entries(checkIn?.soreness || {})
      .filter(([, lvl]) => Number(lvl) >= 2)
      .map(([z]) => z),
  );

  const nextOverrides = { ...stationOverrides };
  const addedChanges = [];
  const mainList = session.blocks[1].exercises;
  const usedIds = new Set(mainList.map((e) => e.id));

  const pickReplaceIdx = (avoidPred) => {
    for (let i = mainList.length - 1; i >= 0; i--) {
      if (!nextOverrides[`1:${i}`]?.replaceId && !avoidPred(mainList[i])) return i;
    }
    for (let i = mainList.length - 1; i >= 0; i--) {
      if (!avoidPred(mainList[i])) return i;
    }
    return mainList.length - 1;
  };

  for (const eqId of reqList) {
    if (eqId === "pinch") {
      if (fingerSore) continue;
      const hasPinch = mainList.some((e) => inferRequiredEquip(e).includes("pinch"));
      if (hasPinch) continue;
      const targetId =
        effortId === "easy" ? "plate-pinch" : variantId === "conditioning" ? "pinch-hold" : "pinch-lift";
      const idx = pickReplaceIdx((e) => isFingerHangExercise(e.id));
      nextOverrides[`1:${idx}`] = {
        ...(nextOverrides[`1:${idx}`] || {}),
        replaceId: targetId,
        reason: "Included pinch block as requested",
      };
      usedIds.add(targetId);
      addedChanges.push({
        kind: "session",
        title: `Added ${getExerciseById(targetId)?.name || "Pinch block"}`,
        detail: "Matched your pinch block request",
      });
    } else if (eqId === "bm2000" || eqId === "bm1000") {
      if (tendonBlocked) continue;
      const hasHang = mainList.some((e) => isFingerHangExercise(e.id));
      if (hasHang) continue;
      const targetId = effortId === "easy" ? "bm-density-hang" : "bm-max-hang";
      const idx = pickReplaceIdx((e) => inferRequiredEquip(e).includes("pinch"));
      nextOverrides[`1:${idx}`] = {
        ...(nextOverrides[`1:${idx}`] || {}),
        replaceId: targetId,
        reason: `Included ${eqId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000"} hang as requested`,
      };
      usedIds.add(targetId);
      addedChanges.push({
        kind: "session",
        title: `Added ${eqId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000"} hang`,
        detail: "Matched your fingerboard request",
      });
    } else if (eqId === "vest") {
      const hasVest = mainList.some((e) => e.vestLoaded || e.loadEquipment === "vest" || inferRequiredEquip(e).includes("vest"));
      if (hasVest) continue;
      const eligibleIdx = mainList.findIndex((e, idx) => {
        if (nextOverrides[`1:${idx}`]?.replaceId) return false;
        if (!VEST_UPPER_IDS.has(e.id) && !VEST_LOWER_IDS.has(e.id)) return false;
        const prof = EXERCISE_PROFILES[e.id];
        if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
        return true;
      });
      if (eligibleIdx >= 0) {
        nextOverrides[`1:${eligibleIdx}`] = {
          ...(nextOverrides[`1:${eligibleIdx}`] || {}),
          vestLoaded: true,
          reason: "Added weighted vest load as requested",
        };
        addedChanges.push({
          kind: "session",
          title: `Weighted ${mainList[eligibleIdx].name}`,
          detail: "Matched weighted vest request",
        });
      } else {
        const gearWithVest = new Set([...resolvedGearList, "vest"]);
        const preferredVestIds = [
          "push-up",
          "tempo-push-up",
          "pike-push-up",
          "split-squat",
          "reverse-lunge",
          "bodyweight-squat",
          "bulgarian-split-squat",
          "strict-pull-up",
          "bar-dip",
          "chin-up",
        ];
        let cand = null;
        for (const prefId of preferredVestIds) {
          const ex = getExerciseById(prefId);
          if (!ex || usedIds.has(ex.id)) continue;
          if (!isExerciseCompatibleWithGear(ex, gearWithVest)) continue;
          const prof = EXERCISE_PROFILES[ex.id];
          if (prof?.stressZones?.some((z) => soreZones.has(z))) continue;
          cand = ex;
          break;
        }
        if (!cand) {
          cand = getExerciseCatalog().find((ex) => {
            if (usedIds.has(ex.id)) return false;
            if (!VEST_UPPER_IDS.has(ex.id) && !VEST_LOWER_IDS.has(ex.id)) return false;
            if (!isExerciseCompatibleWithGear(ex, gearWithVest)) return false;
            const prof = EXERCISE_PROFILES[ex.id];
            if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
            return true;
          });
        }
        if (cand) {
          const idx = pickReplaceIdx(
            (e) =>
              isFingerHangExercise(e.id) ||
              inferRequiredEquip(e).includes("pinch") ||
              e.id === "wall-handstand" ||
              e.id === "wall-handstand-shift" ||
              e.id === "handstand-step",
          );
          nextOverrides[`1:${idx}`] = {
            ...(nextOverrides[`1:${idx}`] || {}),
            replaceId: cand.id,
            vestLoaded: true,
            reason: "Included weighted vest exercise as requested",
          };
          usedIds.add(cand.id);
          addedChanges.push({
            kind: "session",
            title: `Added ${cand.name} (Weighted vest)`,
            detail: "Matched weighted vest request",
          });
        }
      }
    } else if (["kettlebells", "dumbbells", "bar", "band", "pulley", "bench", "plates", "box"].includes(eqId)) {
      const hasEq = mainList.some((e) => inferRequiredEquip(e).includes(eqId));
      if (hasEq) continue;
      const cand = getExerciseCatalog().find((ex) => {
        if (usedIds.has(ex.id)) return false;
        if (!inferRequiredEquip(ex).includes(eqId)) return false;
        if (eqId === "bench" && !resolvedGearList.includes("dumbbells") && ex.id.startsWith("db-")) return false;
        const prof = EXERCISE_PROFILES[ex.id];
        if (prof?.pattern === "mobility") return false;
        if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
        return true;
      });
      if (cand) {
        const idx = pickReplaceIdx((e) => isFingerHangExercise(e.id) || inferRequiredEquip(e).includes("pinch"));
        nextOverrides[`1:${idx}`] = {
          ...(nextOverrides[`1:${idx}`] || {}),
          replaceId: cand.id,
          reason: `Included ${eqId} exercise as requested`,
        };
        usedIds.add(cand.id);
        addedChanges.push({
          kind: "session",
          title: `Added ${cand.name}`,
          detail: `Matched ${eqId} request`,
        });
      }
    }
  }

  if (!addedChanges.length) {
    return { session, stationOverrides: nextOverrides, addedChanges };
  }
  const gearForRepair = resolvedGearList.length
    ? [...new Set([...resolvedGearList, ...reqList])]
    : [...new Set([...reqList, ...mainList.flatMap((e) => inferRequiredEquip(e))])];
  const repaired = validateAndRepairTailoring({
    session,
    stationOverrides: nextOverrides,
    state,
    sessionGear: gearForRepair,
    checkIn,
    now,
  });
  return { session: repaired.session, stationOverrides: nextOverrides, addedChanges };
}

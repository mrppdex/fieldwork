/**
 * Deterministic Safety & Schema Validator for AI Coach Tailoring.
 * Guarantees every tailored session or station edit:
 * - Uses only valid 114-movement library exercise IDs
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
  getExerciseCatalog,
  getExerciseById,
  getExercisePrescription,
  snapLoadToInventory,
  formatLoadDisplay,
} from "../engine.mjs";
import {
  EXERCISE_PROFILES,
  BODY_ZONES,
  computeReadiness,
  createDefaultProfile,
} from "../adaptive.mjs";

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
  pinch: ["pinch block", "pinch"],
  plates: ["weight plates", "plates"],
  dumbbells: ["dumbbells", "dumbbell"],
  kettlebells: ["kettlebells", "kettlebell"],
  vest: ["weighted vest", "vest"],
  pulley: ["pulley"],
};

export function isFingerHangExercise(exId) {
  return typeof exId === "string" && (exId.startsWith("bm-") || exId === "board-hang");
}

export function inferRequiredEquip(ex) {
  const gearStr = String(ex?.gear || "").toLowerCase();
  if (!gearStr || gearStr === "bodyweight" || gearStr === "floor" || gearStr === "wall" || gearStr === "mat") {
    return [];
  }
  const req = [];
  for (const [eqId, keywords] of Object.entries(GEAR_KEYWORDS)) {
    if (keywords.some((kw) => gearStr.includes(kw))) {
      req.push(eqId);
    }
  }
  return req;
}

export function isExerciseCompatibleWithGear(ex, activeGearSet) {
  if (!ex) return false;
  if (isFingerHangExercise(ex.id)) {
    return activeGearSet.has("bm1000") || activeGearSet.has("bm2000");
  }
  const req = inferRequiredEquip(ex);
  if (req.length === 0) return true;
  if (activeGearSet.size === 0) return false;
  // At least one required piece must be present (for Beastmaker, either 1000 or 2000 suffices)
  return req.some((r) => {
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
}) {
  const prof = EXERCISE_PROFILES[exerciseId];
  const soreSet = new Set(soreZones);

  const isSafeCandidate = (candId) => {
    if (!candId || candId === exerciseId || excludeIds.has(candId)) return false;
    if (tendonBlocked && isFingerHangExercise(candId)) return false;
    const ex = getExerciseById(candId);
    if (!ex) return false;
    if (!isExerciseCompatibleWithGear(ex, activeGearSet)) return false;
    const cProf = EXERCISE_PROFILES[candId];
    if (cProf?.stressZones?.some((z) => soreSet.has(z))) return false;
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
  if (patch.planId && VALID_PLANS.has(patch.planId)) {
    clean.planId = patch.planId;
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
 * - 114-movement exercise catalog
 * - Equipment & load inventory
 * - 48h / 2x-week finger tendon guardrail
 * - Soreness >= 2 joint protection
 */
export function validateAndRepairTailoring({
  session,
  stationOverrides = {},
  state = {},
  sessionGear = [],
  checkIn = {},
  now = Date.now(),
} = {}) {
  const profile = createDefaultProfile(state.profile || {});
  const readiness = computeReadiness(checkIn, profile, state.sessions || [], now);
  const activeGearSet = new Set(Array.isArray(sessionGear) ? sessionGear : []);
  const soreZones = Object.entries(checkIn?.soreness || {})
    .filter(([, lvl]) => Number(lvl) >= 2)
    .map(([z]) => z);
  const fingerSore = Number(checkIn?.soreness?.fingers || 0) >= 2;
  const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || fingerSore);

  const guardrailsApplied = [];
  const repairs = [];
  const changes = [];

  if (!session || !Array.isArray(session.blocks)) {
    return { session, stationOverrides: {}, guardrailsApplied, repairs, changes, readiness };
  }

  const preferredBoardId = (Array.isArray(sessionGear) ? sessionGear : []).find(
    (id) => id === "bm1000" || id === "bm2000",
  );
  const boardName = preferredBoardId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000";
  const cleanOverrides = {};

  const nextBlocks = session.blocks.map((block, bIdx) => {
    const items = (block.exercises || []).map((ex, eIdx) => {
      const key = `${bIdx}:${eIdx}`;
      const ov = stationOverrides[key] || stationOverrides[ex.id] || null;
      let targetId = ov?.replaceId || ex.id;
      let current = { ...ex };

      // 1. Validate exercise ID exists in 114-movement library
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
        const rx = getExercisePrescription(
          targetId,
          current.seconds || 180,
          boardName,
          profile.climbingGrade,
          profile.benchmarks.bodyweightKg,
        );
        current = {
          ...current,
          ...catalogItem,
          ...(rx || {}),
          id: targetId,
          coachSwappedFrom: current.name,
        };
      }

      // 5. Apply & clamp dose overrides (sets, targetRpe, targetLoadKg, seconds)
      if (ov && typeof ov === "object") {
        if (ov.sets != null && Number.isFinite(Number(ov.sets))) {
          const clampedSets = Math.max(1, Math.min(8, Math.round(Number(ov.sets))));
          if (current.intervals) {
            current.intervals = { ...current.intervals, sets: clampedSets };
          }
          current.targetSets = clampedSets;
        }
        if (ov.targetRpe != null && Number.isFinite(Number(ov.targetRpe))) {
          current.targetRpe = Math.max(5, Math.min(9.5, Math.round(Number(ov.targetRpe) * 2) / 2));
        }
        if (ov.targetLoadKg != null && Number.isFinite(Number(ov.targetLoadKg))) {
          const snapped = snapLoadToInventory(
            Number(ov.targetLoadKg),
            current.loadEquipId || "plates",
            profile.inventory,
            { pair: Boolean(current.loadPair) },
          );
          current.targetLoadKg = snapped;
          if (current.loadEquipId) {
            current.loadDisplay = formatLoadDisplay(snapped, current.loadEquipId, {
              pair: Boolean(current.loadPair),
            });
          }
        }
        if (ov.reason) {
          current.rationale = ov.reason;
        }
        cleanOverrides[key] = {
          replaceId: targetId !== ex.id ? targetId : undefined,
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
    session: { ...session, blocks: nextBlocks },
    stationOverrides: cleanOverrides,
    guardrailsApplied: [...new Set(guardrailsApplied)],
    repairs,
    changes,
    readiness,
  };
}

/**
 * Ensures explicitly requested equipment (e.g. "pinch", "bm2000", "kettlebells")
 * actually appears in the Main block when safe and compatible.
 */
export function ensureRequestedEquipmentInSession({
  session,
  stationOverrides = {},
  requestedGear = [],
  effortId = "standard",
  variantId = "classic",
  state = {},
  sessionGear = [],
  checkIn = {},
  now = Date.now(),
} = {}) {
  const reqList = [...new Set((Array.isArray(requestedGear) ? requestedGear : []).filter(Boolean))];
  if (!reqList.length || !session?.blocks?.[1]?.exercises?.length) {
    return { stationOverrides, addedChanges: [] };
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
    } else if (["kettlebells", "dumbbells", "bar", "band", "pulley"].includes(eqId)) {
      const hasEq = mainList.some((e) => inferRequiredEquip(e).includes(eqId));
      if (hasEq) continue;
      const cand = getExerciseCatalog().find((ex) => {
        if (usedIds.has(ex.id)) return false;
        if (!inferRequiredEquip(ex).includes(eqId)) return false;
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

  return { stationOverrides: nextOverrides, addedChanges };
}

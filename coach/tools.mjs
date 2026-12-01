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
  getExerciseCatalog,
  getExerciseById,
  getExercisePrescription,
} from "../engine.mjs";
import {
  TRAINING_GOALS,
  EXPERIENCE_TIERS,
  BODY_ZONES,
  EXERCISE_PROFILES,
  computeReadiness,
  buildAdaptiveSession,
  computeAnalytics,
} from "../adaptive.mjs";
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
        "Search the 114-movement 3D library for safe exercises matching a keyword, movement pattern, or available equipment.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keyword like push-up, pull, core, hip, hang, mobility" },
          pattern: {
            type: "string",
            enum: ["push", "pull", "hinge", "squat", "core", "grip", "mobility", "conditioning"],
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
          minutes: { type: "integer", minimum: 15, maximum: 90 },
          effortId: { type: "string", enum: effortLevels.map((l) => l.id) },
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
          toExerciseId: { type: "string", description: "Target exercise ID from the 114-movement library." },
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

export function rebuildWorkingSession(ctx) {
  const effectiveGear = ctx.gearMode === "bodyweight" ? [] : ctx.equipmentIds;
  const raw = buildAdaptiveSession({
    profile: ctx.state.profile,
    mesocycle: ctx.state.mesocycle,
    checkIn: ctx.checkIn,
    history: ctx.state.sessions,
    exerciseState: ctx.state.exerciseState,
    planId: ctx.sessionConfig.planId,
    minutes: ctx.sessionConfig.minutes,
    variantId: ctx.sessionConfig.variantId,
    effortId: ctx.sessionConfig.effortId,
    fingerWorkoutId: ctx.sessionConfig.fingerWorkoutId,
    climbingGrade: ctx.sessionConfig.climbingGrade,
    sessionEquipment: effectiveGear,
    now: ctx.now,
  });

  const validated = validateAndRepairTailoring({
    session: raw,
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
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now);
    return {
      profile: {
        goal: ctx.state.profile.goal,
        experience: ctx.state.profile.experience,
        primaryPlan: ctx.state.profile.primaryPlan,
        weeklyFrequency: ctx.state.profile.weeklyFrequency,
        climbingGrade: ctx.state.profile.climbingGrade,
        bodyweightKg: ctx.state.profile.benchmarks?.bodyweightKg,
      },
      sessionConfig: {
        ...ctx.sessionConfig,
        gearMode: ctx.gearMode,
        equipmentIds: ctx.equipmentIds,
      },
      readiness: {
        score: readiness.score,
        band: readiness.band,
        soreness: ctx.checkIn.soreness || {},
        tendonGuardrail: readiness.tendonGuardrail,
      },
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
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now);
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
        if (pattern && prof?.pattern !== pattern) return false;
        if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
        if (q) {
          const hay = `${ex.id} ${ex.name} ${ex.cue || ""} ${prof?.pattern || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .slice(0, limit)
      .map((ex) => ({
        id: ex.id,
        name: ex.name,
        gear: ex.gear,
        pattern: EXERCISE_PROFILES[ex.id]?.pattern || "general",
        cue: ex.cue,
      }));
    return { count: matches.length, exercises: matches };
  }

  if (name === "build_tailored_session") {
    const patch = sanitizeSessionPatch(safeArgs);
    if (patch.planId) ctx.sessionConfig.planId = patch.planId;
    if (patch.minutes) ctx.sessionConfig.minutes = patch.minutes;
    if (patch.effortId) ctx.sessionConfig.effortId = patch.effortId;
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
    // Clear manual station overrides when rebuilding entire session
    ctx.stationOverrides = {};
    let validated = rebuildWorkingSession(ctx);

    const mustInclude = Array.isArray(safeArgs.mustIncludeGear)
      ? safeArgs.mustIncludeGear
      : ctx.gearMode === "equipment"
        ? ctx.equipmentIds.filter((id) => id === "pinch" || id === "bm2000" || id === "bm1000")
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
    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now);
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
    const validated = rebuildWorkingSession(ctx);
    const updatedFlat = flattenSessionStations(validated.session);
    const updatedSt = updatedFlat[targetSt.flatIdx];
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
    const validated = rebuildWorkingSession(ctx);
    const updatedSt = flattenSessionStations(validated.session)[idx];
    ctx.changes.push({
      kind: "dose",
      title: `Adjusted ${updatedSt?.name || targetSt.name}`,
      detail: safeArgs.reason || "Updated sets/effort",
    });
    return {
      ok: true,
      stationIndex: idx,
      name: updatedSt?.name,
      targetSets: updatedSt?.targetSets,
      targetRpe: updatedSt?.targetRpe,
      targetLoadKg: updatedSt?.targetLoadKg,
    };
  }

  if (name === "add_session_exercise") {
    const session = ctx.session || rebuildWorkingSession(ctx).session;
    const blockIdx = safeArgs.block === "warmup" ? 0 : safeArgs.block === "cooldown" ? 2 : 1;
    const rawQuery = String(safeArgs.query || "").trim().toLowerCase();

    let inferredEq = safeArgs.equipmentId || null;
    if (!inferredEq && rawQuery) {
      if (/\b(pull-?up|pullup|chin-?up|frenchies|bar|dip|hanging)\b/.test(rawQuery)) inferredEq = "bar";
      else if (/\b(pinch)\b/.test(rawQuery)) inferredEq = "pinch";
      else if (/\b(kettlebell|kb)\b/.test(rawQuery)) inferredEq = "kettlebells";
      else if (/\b(dumbbell|db)\b/.test(rawQuery)) inferredEq = "dumbbells";
      else if (/\b(band)\b/.test(rawQuery)) inferredEq = "band";
      else if (/\b(bm\s*2000|beastmaker\s*2000)\b/.test(rawQuery)) inferredEq = "bm2000";
      else if (/\b(bm\s*1000|beastmaker\s*1000)\b/.test(rawQuery)) inferredEq = "bm1000";
    }

    if (inferredEq) {
      ctx.gearMode = "equipment";
      if (!ctx.equipmentIds.includes(inferredEq)) {
        ctx.equipmentIds = [...ctx.equipmentIds, inferredEq];
      }
      ctx.sessionConfigChanged = true;
    }

    const readiness = computeReadiness(ctx.checkIn, ctx.state.profile, ctx.state.sessions, ctx.now);
    const fingerSore = Number(ctx.checkIn?.soreness?.fingers || 0) >= 2;
    const tendonBlocked = Boolean(readiness.tendonGuardrail?.blocked || fingerSore);
    const soreZones = new Set(
      Object.entries(ctx.checkIn?.soreness || {})
        .filter(([, lvl]) => Number(lvl) >= 2)
        .map(([z]) => z),
    );
    const existingIds = new Set(flattenSessionStations(session).map((s) => s.id));

    let chosen = safeArgs.exerciseId ? getExerciseById(safeArgs.exerciseId) : null;
    if (chosen && tendonBlocked && isFingerHangExercise(chosen.id)) chosen = null;

    if (!chosen) {
      const catalog = getExerciseCatalog();
      const PREFERRED_BY_EQ = {
        bar: ["strict-pull-up", "scapular-pull-up", "lock-off-pull-up", "chin-up", "hanging-knee-to-bar", "bar-dip"],
        pinch: ["pinch-lift", "pinch-hold", "plate-pinch"],
      };

      const isSafeAndMatch = (ex) => {
        if (!ex) return false;
        if (tendonBlocked && isFingerHangExercise(ex.id)) return false;
        const prof = EXERCISE_PROFILES[ex.id];
        if (prof?.stressZones?.some((z) => soreZones.has(z))) return false;
        if (inferredEq && !inferRequiredEquip(ex).includes(inferredEq)) return false;
        return true;
      };

      if (inferredEq && PREFERRED_BY_EQ[inferredEq]) {
        for (const prefId of PREFERRED_BY_EQ[inferredEq]) {
          const item = getExerciseById(prefId);
          if (item && !existingIds.has(item.id) && isSafeAndMatch(item)) {
            chosen = item;
            break;
          }
        }
      }

      if (!chosen) {
        const tokens = rawQuery
          .replace(/[^a-z0-9\s-]/g, " ")
          .split(/\s+/)
          .filter((t) => t.length >= 3 && !["add", "include", "exercise", "exercises", "session", "workout", "bar"].includes(t));
        chosen =
          catalog.find((ex) => {
            if (existingIds.has(ex.id) || !isSafeAndMatch(ex)) return false;
            if (!tokens.length) return true;
            const hay = `${ex.id} ${ex.name} ${ex.cue || ""} ${EXERCISE_PROFILES[ex.id]?.pattern || ""}`.toLowerCase();
            return tokens.some((tk) => hay.includes(tk));
          }) ||
          catalog.find((ex) => !existingIds.has(ex.id) && isSafeAndMatch(ex)) ||
          catalog.find((ex) => isSafeAndMatch(ex));
      }
    }

    if (!chosen) {
      return { ok: false, error: "Could not find a safe matching exercise to add." };
    }

    const preferredBoardId = ctx.equipmentIds.find((id) => id === "bm1000" || id === "bm2000");
    const boardName = preferredBoardId === "bm2000" ? "Beastmaker 2000" : "Beastmaker 1000";
    const rx = getExercisePrescription(
      chosen.id,
      180,
      boardName,
      ctx.sessionConfig.climbingGrade || ctx.state.profile.climbingGrade || "7a",
      ctx.state.profile.benchmarks?.bodyweightKg || 70,
    );
    const newExercise = {
      ...chosen,
      ...(rx || {}),
      id: chosen.id,
      seconds: 180,
      restSec: rx?.intervals?.setRestSec ?? rx?.intervals?.restSec ?? 60,
      rationale: safeArgs.reason || "Added by AI Coach",
    };

    const nextBlocks = session.blocks.map((b, idx) =>
      idx === blockIdx ? { ...b, exercises: [...(b.exercises || []), newExercise] } : b,
    );
    ctx.session = { ...session, blocks: nextBlocks };
    if (!Array.isArray(ctx.addedExercises)) ctx.addedExercises = [];
    ctx.addedExercises.push({ blockIdx, exercise: newExercise });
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

  return { ok: false, error: `Unknown tool: ${name}` };
}

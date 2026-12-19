/**
 * Cross-App AI Coach Coordination Helpers for Fieldwork.
 * - Normalizes completed Fieldwork sessions into training_load_events payloads
 * - Evaluates whether to leave a prioritized peer note for BiegaTak
 * - Summarizes incoming BiegaTak running load and active peer notes
 */

import { getExerciseMetadata } from "../exercise-metadata.mjs";
import { LITERATURE_CITATIONS } from "../science.mjs";

const LOWER_BODY_PLAN_WEIGHT = {
  run: 0.78,
  climb: 0.2,
  cali: 0.25,
  hands: 0.05,
};

const LOWER_BODY_PATTERN_RE = /squat|lunge|split|hinge|deadlift|bridge|calf|step|jump|drop|leg|rdl|sprint|run/i;
const UPPER_BODY_PATTERN_RE = /pull|row|push|dip|press|hang|chin|muscle|handstand|wall|plank|core|hollow|tuck/i;
const FINGER_PATTERN_RE = /hang|crimp|pinch|pocket|sloper|beastmaker|repeater|edge/i;

export function clampScore(v) {
  return Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
}

/**
 * Safely extract parsed note context from either `note.context` or `note.context_json` (object or JSON string).
 */
export function parseNoteContext(note) {
  if (!note || typeof note !== "object") return null;
  const raw = note.context ?? note.context_json ?? null;
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function formatLocalIsoDate(dateInput = Date.now()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, "0")}-${String(fallback.getDate()).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Convert a completed Fieldwork session (+ adaptive result) into a normalized load event.
 */
export function normalizeFieldworkSessionToLoadEvent(session = {}, result = {}) {
  const occurredMs = Number(session.date || Date.now());
  const occurredAt = new Date(occurredMs).toISOString();
  const localDate =
    typeof session.localDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(session.localDate.trim())
      ? session.localDate.trim().slice(0, 10)
      : formatLocalIsoDate(occurredMs);
  const durationMin = Math.max(1, Math.round(Number(session.seconds || 600) / 60));
  const rpe = session.sessionRpe ? Number(session.sessionRpe) : 6.5;
  const rpeSource =
    typeof session.rpeSource === "string" && ["athlete", "planned", "derived"].includes(session.rpeSource)
      ? session.rpeSource
      : session.sessionRpe != null
        ? "athlete"
        : "derived";
  const plan = String(session.plan || "cali");

  const extractedSets = Array.isArray(session.sets) ? [...session.sets] : [];
  if (extractedSets.length === 0 && Array.isArray(session.exercises)) {
    for (const ex of session.exercises) {
      if (!ex || typeof ex !== "object") continue;
      const exName = String(ex.name || ex.id || "").trim();
      if (!exName) continue;
      for (const st of Array.isArray(ex.sets) ? ex.sets : []) {
        if (!st || typeof st !== "object") continue;
        const loadKg = Number(st.loadKg ?? 0);
        const reps = Number(st.reps ?? 0);
        if (!Number.isFinite(loadKg) || !Number.isFinite(reps)) continue;
        extractedSets.push({
          exercise: exName,
          loadKg,
          reps: Math.round(reps),
          ...(st.rpe != null && Number.isFinite(Number(st.rpe))
            ? { rir: Math.max(0, Math.min(10, Math.round((10 - Number(st.rpe)) * 10) / 10)) }
            : {}),
        });
      }
    }
  }

  const logs = Array.isArray(session.exerciseLogs) ? session.exerciseLogs : [];
  let lowerHits = 0;
  let upperHits = 0;
  let fingerHits = 0;
  const muscleSets = {};
  let eccSum = 0;
  let cnsSum = 0;
  let tendonSum = 0;
  let diffSum = 0;
  let metaCount = 0;

  for (const log of logs) {
    const idAndName = `${log?.exerciseId || ""} ${log?.exerciseName || ""} ${log?.pattern || ""}`;
    if (LOWER_BODY_PATTERN_RE.test(idAndName)) lowerHits += 1;
    if (UPPER_BODY_PATTERN_RE.test(idAndName)) upperHits += 1;
    if (FINGER_PATTERN_RE.test(idAndName)) fingerHits += 1;

    const meta = getExerciseMetadata(log?.exerciseId);
    const setsCount = Math.max(1, Number(log?.setsCompleted ?? log?.targetSets ?? (Array.isArray(log?.sets) ? log.sets.length : 1)) || 1);
    if (meta) {
      metaCount += 1;
      eccSum += meta.eccentricLoad || 0;
      cnsSum += meta.cnsDemand || 0;
      tendonSum += meta.tendonLoad || 0;
      diffSum += meta.difficulty || 0;
      for (const m of meta.primaryMuscles || []) {
        muscleSets[m] = Number(((muscleSets[m] || 0) + setsCount * 1.0).toFixed(2));
      }
      for (const m of meta.secondaryMuscles || []) {
        muscleSets[m] = Number(((muscleSets[m] || 0) + setsCount * 0.5).toFixed(2));
      }
    }
  }

  const totalLogs = Math.max(1, logs.length);
  const baseEffort = (rpe / 10) * Math.min(1.25, durationMin / 35);
  const avgEcc = metaCount > 0 ? eccSum / metaCount : 2.5;
  const avgCns = metaCount > 0 ? cnsSum / metaCount : 2.5;
  const avgTendon = metaCount > 0 ? tendonSum / metaCount : 2.0;
  const averageDifficulty = metaCount > 0 ? Number((diffSum / metaCount).toFixed(1)) : null;
  const difficultyScalePct = Number.isFinite(Number(session.difficultyScalePct ?? session.planIntelligence?.difficultyScalePct))
    ? Number(session.difficultyScalePct ?? session.planIntelligence?.difficultyScalePct)
    : 0;

  const lowerRatio = logs.length
    ? Math.max(LOWER_BODY_PLAN_WEIGHT[plan] ?? 0.2, lowerHits / totalLogs)
    : LOWER_BODY_PLAN_WEIGHT[plan] ?? 0.25;
  const upperRatio = logs.length
    ? Math.max(plan === "cali" || plan === "climb" || plan === "hands" ? 0.6 : 0.2, upperHits / totalLogs)
    : plan === "run"
      ? 0.2
      : 0.65;
  const fingerRatio =
    plan === "climb" || session.fingerWorkout
      ? Math.max(0.65, fingerHits / totalLogs)
      : fingerHits > 0
        ? fingerHits / totalLogs
        : 0;

  const lowerBodyLoad = clampScore(lowerRatio * baseEffort * 88);
  const upperBodyLoad = clampScore(upperRatio * baseEffort * 85);
  const fingerLoad = clampScore(fingerRatio * baseEffort * 90);
  const cardioLoad = clampScore(
    (plan === "run" || session.sessionVariant === "conditioning" ? 0.8 : 0.3) * baseEffort * 80,
  );
  const eccentricLoad = clampScore((avgEcc / 5) * baseEffort * 90);
  const cnsLoad = clampScore((avgCns / 5) * baseEffort * 90);
  const tendonLoad = clampScore(Math.max(fingerLoad, (avgTendon / 5) * baseEffort * 88));
  const concurrentRunCautionHours =
    lowerBodyLoad >= 75 || eccentricLoad >= 70 ? 48 : lowerBodyLoad >= 55 ? 24 : 0;
  const loadScore = Math.round(durationMin * rpe * 10) / 10;
  const methodsCited = [
    LITERATURE_CITATIONS.schoenfeld_2017_volume,
    LITERATURE_CITATIONS.williams_2017_ewma_acwr,
    LITERATURE_CITATIONS.schumann_2022_concurrent,
  ]
    .filter(Boolean)
    .map((c) => ({ id: c.id, authors: c.authors, year: c.year, title: c.title, pmid: c.pmid || null }));

  const modality =
    plan === "climb"
      ? session.fingerWorkout
        ? "fingerboard"
        : "climbing_strength"
      : plan === "run"
        ? "run_conditioning"
        : plan === "hands"
          ? "handstand_skill"
          : "strength_calisthenics";

  const soreness = {};
  if (Array.isArray(session.sorenessTags)) {
    for (const tag of session.sorenessTags) {
      if (tag) soreness[String(tag)] = 2;
    }
  }

  const externalEventId = String(session.id || `fw-${occurredMs}-${plan}`);
  const plannedTitle = typeof session.title === "string" && session.title.trim() ? session.title.trim() : null;
  const summaryLabel = plannedTitle || `Fieldwork ${plan}`;
  const summary = `${durationMin}m ${summaryLabel} (RPE ${rpe}, lower ${lowerBodyLoad}/100, upper ${upperBodyLoad}/100${fingerLoad >= 30 ? `, fingers ${fingerLoad}/100` : ""})${result.autoDeloadTriggered ? " [auto-deload triggered]" : ""}`;

  return {
    sourceApp: "fieldwork",
    externalEventId,
    occurredAt,
    localDate,
    durationMin,
    modality,
    rpe,
    loadScore,
    lowerBodyLoad,
    upperBodyLoad,
    fingerLoad,
    cardioLoad,
    eccentricLoad,
    cnsLoad,
    tendonLoad,
    muscleSets,
    averageDifficulty,
    difficultyScalePct,
    concurrentRunCautionHours,
    methodsCited,
    distanceKm: null,
    elevationGainM: null,
    soreness,
    summary,
    metadata: {
      plan,
      ...(plannedTitle ? { title: plannedTitle } : {}),
      ...(typeof session.completionSource === "string" && session.completionSource.trim()
        ? { completionSource: session.completionSource.trim() }
        : {}),
      ...(typeof session.plannedDate === "string" && session.plannedDate.trim()
        ? { plannedDate: session.plannedDate.trim() }
        : {}),
      ...(typeof session.plannedSessionId === "string" && session.plannedSessionId.trim()
        ? { plannedSessionId: session.plannedSessionId.trim() }
        : {}),
      ...(Array.isArray(session.blocksCompleted) && session.blocksCompleted.length > 0
        ? { blocksCompleted: session.blocksCompleted }
        : {}),
      rpeSource,
      ...(extractedSets.length > 0 ? { sets: extractedSets } : {}),
      variant: session.sessionVariant || "classic",
      difficultyScalePct,
      averageDifficulty,
      muscleSets,
      eccentricLoad,
      cnsLoad,
      tendonLoad,
      concurrentRunCautionHours,
      methodsCited,
      newPRs: (result.newPRs || []).map((p) => p.exerciseName).slice(0, 3),
    },
  };
}

/**
 * Decide whether a completed Fieldwork session should leave a peer note for BiegaTak.
 */
export function evaluateFieldworkHandoffNotes(session = {}, result = {}, loadEvent = null) {
  const ev = loadEvent || normalizeFieldworkSessionToLoadEvent(session, result);
  const trackSuffix = session.trackId ? `-${String(session.trackId).trim()}` : "";
  const notes = [];
  const handoffCitations = [
    LITERATURE_CITATIONS.schumann_2022_concurrent,
    LITERATURE_CITATIONS.baar_2014_concurrent,
  ]
    .filter(Boolean)
    .map((c) => ({ id: c.id, authors: c.authors, year: c.year, pmid: c.pmid || null }));

  if (ev.lowerBodyLoad >= 60 || (ev.eccentricLoad ?? 0) >= 70) {
    const cautionHours = ev.concurrentRunCautionHours || (ev.lowerBodyLoad >= 75 || (ev.rpe ?? 0) >= 8.5 ? 48 : 24);
    notes.push({
      fromApp: "fieldwork",
      toApp: "biegatak",
      category: "fatigue_warning",
      priority: ev.lowerBodyLoad >= 75 || (ev.rpe ?? 0) >= 8.5 ? "high" : "medium",
      concurrentRunCautionHours: cautionHours,
      methodsCited: handoffCitations,
      message: `Fieldwork logged heavy lower-body work (${ev.durationMin}m, lower-body load ${ev.lowerBodyLoad}/100, eccentric ${ev.eccentricLoad ?? "—"}/100, RPE ${ev.rpe ?? "—"}). Keep running easy (<=151 bpm) or allow ${cautionHours}h before quality intervals/long runs.`,
      context: {
        externalEventId: ev.externalEventId,
        lowerBodyLoad: ev.lowerBodyLoad,
        eccentricLoad: ev.eccentricLoad ?? null,
        cnsLoad: ev.cnsLoad ?? null,
        tendonLoad: ev.tendonLoad ?? null,
        muscleSets: ev.muscleSets || {},
        difficultyScalePct: ev.difficultyScalePct ?? 0,
        concurrentRunCautionHours: cautionHours,
        methodsCited: handoffCitations,
        rpe: ev.rpe,
        localDate: ev.localDate,
      },
      dedupeKey: `fw-legs-${ev.localDate}${trackSuffix}`,
      ttlHours: 48,
    });
  } else if (result.autoDeloadTriggered || (ev.rpe ?? 0) >= 8.5) {
    notes.push({
      fromApp: "fieldwork",
      toApp: "biegatak",
      category: "volume_adjustment",
      priority: "medium",
      concurrentRunCautionHours: 24,
      methodsCited: handoffCitations,
      message: `Fieldwork session reached high systemic strain (RPE ${ev.rpe ?? "—"}${result.autoDeloadTriggered ? ", auto-deload triggered" : ""}). Factor extra recovery before scheduling hard running.`,
      context: {
        externalEventId: ev.externalEventId,
        rpe: ev.rpe,
        cnsLoad: ev.cnsLoad ?? null,
        concurrentRunCautionHours: 24,
        methodsCited: handoffCitations,
        autoDeloadTriggered: Boolean(result.autoDeloadTriggered),
      },
      dedupeKey: `fw-strain-${ev.localDate}${trackSuffix}`,
      ttlHours: 48,
    });
  }

  const lowerSore = ["knees", "ankles_calves", "hips", "lower_back"].filter((z) =>
    Array.isArray(session.sorenessTags) ? session.sorenessTags.includes(z) : false,
  );
  if (lowerSore.length > 0) {
    notes.push({
      fromApp: "fieldwork",
      toApp: "biegatak",
      category: "injury_caution",
      priority: "high",
      concurrentRunCautionHours: 72,
      methodsCited: handoffCitations,
      message: `Athlete reported ${lowerSore.join(", ")} soreness in Fieldwork (${ev.localDate}). Avoid downhill/high-impact intensity until soreness clears.`,
      context: {
        zones: lowerSore,
        localDate: ev.localDate,
        concurrentRunCautionHours: 72,
        methodsCited: handoffCitations,
      },
      dedupeKey: `fw-sore-${ev.localDate}${trackSuffix}`,
      ttlHours: 72,
    });
  }

  // CruxLab climbing & finger tendon handoff notes
  if (ev.fingerLoad >= 45) {
    notes.push({
      fromApp: "fieldwork",
      toApp: "cruxlab",
      category: "fatigue_warning",
      priority: ev.fingerLoad >= 65 ? "high" : "medium",
      message: `Fieldwork logged fingerboard/grip strength (${ev.durationMin}m, finger load ${ev.fingerLoad}/100, RPE ${ev.rpe ?? "—"}). Respect 48h finger tendon recovery before max hangs or limit crimping in CruxLab.`,
      context: {
        externalEventId: ev.externalEventId,
        fingerLoad: ev.fingerLoad,
        rpe: ev.rpe,
        localDate: ev.localDate,
      },
      dedupeKey: `fw-fingers-${ev.localDate}${trackSuffix}`,
      ttlHours: 48,
    });
  }
  if (ev.upperBodyLoad >= 70) {
    notes.push({
      fromApp: "fieldwork",
      toApp: "cruxlab",
      category: "volume_adjustment",
      priority: "medium",
      message: `Fieldwork logged heavy upper-body pulling (${ev.durationMin}m, upper load ${ev.upperBodyLoad}/100). Moderate high-volume campus/pulling work in CruxLab for 48h.`,
      context: {
        externalEventId: ev.externalEventId,
        upperBodyLoad: ev.upperBodyLoad,
        rpe: ev.rpe,
      },
      dedupeKey: `fw-upper-${ev.localDate}${trackSuffix}`,
      ttlHours: 48,
    });
  }
  const upperSore = ["fingers", "wrists_elbows", "shoulders"].filter((z) =>
    Array.isArray(session.sorenessTags) ? session.sorenessTags.includes(z) : false,
  );
  if (upperSore.length > 0) {
    notes.push({
      fromApp: "fieldwork",
      toApp: "cruxlab",
      category: "injury_caution",
      priority: "high",
      message: `Athlete reported ${upperSore.join(", ")} soreness in Fieldwork (${ev.localDate}). Switch CruxLab session to open-hand/submax technique.`,
      context: { zones: upperSore, localDate: ev.localDate },
      dedupeKey: `fw-upper-sore-${ev.localDate}${trackSuffix}`,
      ttlHours: 72,
    });
  }

  return notes;
}

/**
 * Summarize incoming BiegaTak running load & active peer notes for Fieldwork readiness/coach.
 */
export function summarizePeerLoadForFieldwork(crossAppContext, now = Date.now()) {
  if (!crossAppContext || typeof crossAppContext !== "object") {
    return {
      available: false,
      hardRunWithin48h: false,
      heavyClimbWithin48h: false,
      lowerBodyFatigueScore: 0,
      cardioFatigueScore: 0,
      fingerFatigueScore: 0,
      upperBodyFatigueScore: 0,
      recentRuns48h: [],
      recentRuns7d: [],
      recentClimbs48h: [],
      recentClimbs7d: [],
      activePeerNotes: [],
      highPriorityNote: null,
      summaryLine: "",
    };
  }

  const peerLoad = Array.isArray(crossAppContext.peerLoad)
    ? crossAppContext.peerLoad
    : Array.isArray(crossAppContext.recentLoad)
      ? crossAppContext.recentLoad.filter((e) => (e.source_app ?? e.sourceApp) !== "fieldwork")
      : [];

  const cutoff48h = now - 48 * 3600 * 1000;
  const cutoff7d = now - 7 * 24 * 3600 * 1000;

  const recentRuns7d = [];
  const recentRuns48h = [];
  const recentClimbs7d = [];
  const recentClimbs48h = [];
  let lowerMax48h = 0;
  let cardioMax48h = 0;
  let fingerMax48h = 0;
  let upperMax48h = 0;
  let hardRunWithin48h = false;
  let heavyClimbWithin48h = false;

  for (const ev of peerLoad) {
    const source = ev.source_app ?? ev.sourceApp;
    const ts = Date.parse(ev.occurred_at ?? ev.occurredAt ?? "");
    if (!Number.isFinite(ts) || ts < cutoff7d || ts > now + 6 * 3600 * 1000) continue;

    if (source === "cruxlab") {
      recentClimbs7d.push(ev);
      if (ts >= cutoff48h) {
        recentClimbs48h.push(ev);
        const finger = Number(ev.finger_load ?? ev.fingerLoad ?? 0);
        const upper = Number(ev.upper_body_load ?? ev.upperBodyLoad ?? 0);
        const rpe = Number(ev.rpe ?? 0);
        fingerMax48h = Math.max(fingerMax48h, finger);
        upperMax48h = Math.max(upperMax48h, upper);
        if (finger >= 55 || upper >= 65 || rpe >= 8) {
          heavyClimbWithin48h = true;
        }
      }
    } else {
      recentRuns7d.push(ev);
      if (ts >= cutoff48h) {
        recentRuns48h.push(ev);
        const lower = Number(ev.lower_body_load ?? ev.lowerBodyLoad ?? 0);
        const cardio = Number(ev.cardio_load ?? ev.cardioLoad ?? 0);
        const dist = Number(ev.distance_km ?? ev.distanceKm ?? 0);
        const elev = Number(ev.elevation_gain_m ?? ev.elevationGainM ?? 0);
        const rpe = Number(ev.rpe ?? 0);
        lowerMax48h = Math.max(lowerMax48h, lower);
        cardioMax48h = Math.max(cardioMax48h, cardio);
        if (lower >= 65 || dist >= 16 || elev >= 400 || rpe >= 8) {
          hardRunWithin48h = true;
        }
      }
    }
  }

  const activePeerNotes = Array.isArray(crossAppContext.activePeerNotes)
    ? crossAppContext.activePeerNotes
    : [];
  const highPriorityNote =
    activePeerNotes.find(
      (n) => n.priority === "high" && (n.category === "fatigue_warning" || n.category === "injury_caution"),
    ) || null;

  if (highPriorityNote) {
    if ((highPriorityNote.from_app ?? highPriorityNote.fromApp ?? "") === "cruxlab") {
      heavyClimbWithin48h = true;
      fingerMax48h = Math.max(fingerMax48h, 70);
    } else {
      hardRunWithin48h = true;
      lowerMax48h = Math.max(lowerMax48h, 70);
    }
  }

  let summaryLine = "";
  if (highPriorityNote) {
    summaryLine = highPriorityNote.message;
  } else if (recentClimbs48h.length > 0 && heavyClimbWithin48h) {
    const latest = recentClimbs48h[0];
    summaryLine = `Recent CruxLab climb (${latest.local_date ?? latest.localDate}): finger ${latest.finger_load ?? latest.fingerLoad ?? 0}/100 — protect tendon recovery.`;
  } else if (recentRuns48h.length > 0) {
    const latest = recentRuns48h[0];
    const dist = latest.distance_km ?? latest.distanceKm;
    summaryLine = `Recent BiegaTak run (${latest.local_date ?? latest.localDate}): ${dist ? `${dist} km` : `${latest.duration_min ?? latest.durationMin} min`}${hardRunWithin48h ? " — lower-body recovery advised" : ""}.`;
  }

  return {
    available: true,
    hardRunWithin48h,
    heavyClimbWithin48h,
    lowerBodyFatigueScore: lowerMax48h,
    cardioFatigueScore: cardioMax48h,
    fingerFatigueScore: fingerMax48h,
    upperBodyFatigueScore: upperMax48h,
    recentRuns48h,
    recentRuns7d,
    recentClimbs48h,
    recentClimbs7d,
    activePeerNotes,
    highPriorityNote,
    summaryLine,
  };
}

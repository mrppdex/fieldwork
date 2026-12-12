/**
 * Pure ESM helpers for Fieldwork <-> Intervals.icu <-> BiegaTak running calendar sync,
 * conflict detection, resolution, and cross-app calendar/store merging.
 */

function normTitle(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function inferModalityAndIntensity(title = "", description = "") {
  const txt = `${title} ${description}`.toLowerCase();
  if (/interval|vo2|track|repeat|speed|fartlek|stride/i.test(txt)) {
    return { modality: "intervals", intensity: "hard" };
  }
  if (/tempo|threshold|cruise|lactate|progression/i.test(txt)) {
    return { modality: "tempo", intensity: "hard" };
  }
  if (/long|lsd|marathon|endurance/i.test(txt)) {
    return { modality: "long", intensity: "moderate" };
  }
  if (/hill|trail|climb/i.test(txt)) {
    return { modality: "hills", intensity: "moderate" };
  }
  if (/recovery|easy|jog|shakeout|aerobic/i.test(txt)) {
    return { modality: "easy", intensity: "easy" };
  }
  return { modality: "easy", intensity: "moderate" };
}

export function normalizeIntervalsRun(raw = {}) {
  const date = String(raw.date || raw.start_date_local || "").slice(0, 10);
  const title = String(raw.name || raw.title || "Planned Run").trim() || "Planned Run";
  const description = String(raw.description || "").trim();
  const durationSec = Number(raw.moving_time || raw.duration || 0);
  const durationMin =
    Number.isFinite(Number(raw.durationMin)) && Number(raw.durationMin) > 0
      ? Math.round(Number(raw.durationMin))
      : durationSec > 0
        ? Math.round(durationSec / 60)
        : null;
  const distM = Number(raw.distance || 0);
  const distanceKm =
    Number.isFinite(Number(raw.distanceKm)) && Number(raw.distanceKm) > 0
      ? Number(Number(raw.distanceKm).toFixed(1))
      : distM > 0
        ? Number((distM / 1000).toFixed(1))
        : null;
  const inferred = inferModalityAndIntensity(title, description);

  return {
    id: raw.id != null ? String(raw.id) : null,
    externalId: raw.external_id || raw.externalId || null,
    date,
    startDateLocal: String(raw.start_date_local || raw.startDateLocal || (date ? `${date}T07:00:00` : "")),
    title,
    description,
    durationMin,
    distanceKm,
    modality: raw.modality || inferred.modality,
    intensity: raw.intensity || inferred.intensity,
    source: "intervals",
  };
}

export function extractBiegatakCalendarRuns({ biegatakStore = null, sharedCalendar = null, oldest = "", newest = "" } = {}) {
  const inRange = (d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ""))) return false;
    if (oldest && d < oldest) return false;
    if (newest && d > newest) return false;
    return true;
  };

  const planSessions = Array.isArray(biegatakStore?.orchestratedPlan?.sessions)
    ? biegatakStore.orchestratedPlan.sessions
    : [];
  const calSessions = Array.isArray(sharedCalendar?.sessions)
    ? sharedCalendar.sessions.filter(
        (s) => s && s.sport === "biegatak" && s.acceptanceStatus !== "rejected" && s.status !== "rejected",
      )
    : [];

  const sourceList = planSessions.length > 0 ? planSessions : calSessions;
  return sourceList
    .filter((s) => s && inRange(s.date))
    .map((s) => {
      const title = String(s.title || s.name || s.workoutName || "Planned Run").trim();
      const description = String(s.description || s.rationale || s.notes || "").trim();
      const inferred = inferModalityAndIntensity(title, description);
      return {
        id: s.id ? String(s.id) : `bt-${s.date}`,
        externalId: s.externalId || s.external_id || (s.id ? String(s.id) : `bt-${s.date}`),
        date: s.date,
        startDateLocal: s.startDateLocal || `${s.date}T07:00:00`,
        title,
        description,
        durationMin: Number(s.durationMin || s.minutes || 0) > 0 ? Math.round(Number(s.durationMin || s.minutes)) : null,
        distanceKm: Number(s.distanceKm || 0) > 0 ? Number(Number(s.distanceKm).toFixed(1)) : null,
        modality: s.modality || inferred.modality,
        intensity: s.intensity || inferred.intensity,
        steps: Array.isArray(s.steps) ? s.steps : undefined,
        source: s.source === "intervals" ? "intervals" : "biegatak",
      };
    });
}

export function formatRunToIntervalsDescription(run = {}) {
  if (Array.isArray(run.steps) && run.steps.length > 0) {
    return run.steps
      .map((st) => {
        if (!st || typeof st !== "object") return "";
        const label = String(st.label || st.name || st.phase || "Step").trim();
        const dur = Number(st.durationMin || 0) > 0 ? `${Math.round(Number(st.durationMin))}m` : "";
        const target = st.targetValue ? String(st.targetValue).trim() : "";
        return ["- " + label, dur, target].filter(Boolean).join(" ");
      })
      .filter(Boolean)
      .join("\n");
  }
  return String(run.description || run.title || "Planned Run").trim();
}

function runsMismatch(ivRun, btRun) {
  const ivExt = ivRun.externalId ? String(ivRun.externalId) : "";
  const btExt = btRun.externalId ? String(btRun.externalId) : "";
  const sameExternalId = Boolean(ivExt && btExt && ivExt === btExt);
  const sameTitle = normTitle(ivRun.title) === normTitle(btRun.title);
  if (!sameTitle && !sameExternalId) return true;

  if (ivRun.durationMin != null && btRun.durationMin != null) {
    if (Math.abs(ivRun.durationMin - btRun.durationMin) > 10) return true;
  }
  if (ivRun.distanceKm != null && btRun.distanceKm != null) {
    if (Math.abs(ivRun.distanceKm - btRun.distanceKm) > 1.5) return true;
  }
  return false;
}

export function reconcileIntervalsWithBiegatak({
  intervalsRuns = [],
  biegatakRuns = [],
  oldest = "",
  newest = "",
} = {}) {
  const byDate = new Map();
  const ensure = (date) => {
    if (!byDate.has(date)) byDate.set(date, { date, intervals: [], biegatak: [] });
    return byDate.get(date);
  };

  for (const r of Array.isArray(intervalsRuns) ? intervalsRuns : []) {
    if (!r?.date) continue;
    if (oldest && r.date < oldest) continue;
    if (newest && r.date > newest) continue;
    ensure(r.date).intervals.push(r);
  }
  for (const r of Array.isArray(biegatakRuns) ? biegatakRuns : []) {
    if (!r?.date) continue;
    if (oldest && r.date < oldest) continue;
    if (newest && r.date > newest) continue;
    ensure(r.date).biegatak.push(r);
  }

  const dates = [...byDate.keys()].sort();
  const items = [];
  const conflicts = [];
  let matchedCount = 0;

  for (const date of dates) {
    const group = byDate.get(date);
    const hasIv = group.intervals.length > 0;
    const hasBt = group.biegatak.length > 0;

    let status = "matched";
    let defaultResolution = "intervals";

    if (hasIv && !hasBt) {
      status = "intervals_only";
      defaultResolution = "intervals";
      conflicts.push({ date, status, intervals: group.intervals, biegatak: group.biegatak, defaultResolution });
    } else if (!hasIv && hasBt) {
      status = "biegatak_only";
      defaultResolution = "biegatak";
      conflicts.push({ date, status, intervals: group.intervals, biegatak: group.biegatak, defaultResolution });
    } else if (hasIv && hasBt) {
      const iv0 = group.intervals[0];
      const bt0 = group.biegatak[0];
      if (group.intervals.length !== group.biegatak.length || runsMismatch(iv0, bt0)) {
        status = "mismatch";
        defaultResolution = "intervals";
        conflicts.push({ date, status, intervals: group.intervals, biegatak: group.biegatak, defaultResolution });
      } else {
        status = "matched";
        defaultResolution = "intervals";
        matchedCount += 1;
      }
    }

    items.push({
      date,
      status,
      intervals: group.intervals,
      biegatak: group.biegatak,
      defaultResolution,
    });
  }

  return {
    oldest,
    newest,
    items,
    conflicts,
    matchedCount,
    conflictCount: conflicts.length,
  };
}

export function buildResolvedRunningCalendar({
  reconciliation = { items: [] },
  resolutions = {},
  updatedAt = new Date().toISOString(),
} = {}) {
  const activeRuns = [];
  const workoutsToUpsert = [];
  const deleteEventIds = [];

  for (const item of reconciliation.items || []) {
    const choice = resolutions?.[item.date] || item.defaultResolution || "intervals";
    if (choice === "biegatak") {
      const btList = item.biegatak || [];
      const ivList = item.intervals || [];
      for (let i = 0; i < btList.length; i++) {
        const bt = btList[i];
        const existingIv = ivList[i] || null;
        activeRuns.push({ ...bt, source: "biegatak", resolvedAt: updatedAt });
        workoutsToUpsert.push({
          ...(existingIv?.id ? { id: existingIv.id } : {}),
          external_id: bt.externalId || `bt-${bt.date}-${i}`,
          date: bt.date,
          start_date_local: bt.startDateLocal || `${bt.date}T07:00:00`,
          name: bt.title,
          description: formatRunToIntervalsDescription(bt),
          type: "Run",
          ...(bt.durationMin ? { durationMin: bt.durationMin } : {}),
          ...(bt.distanceKm ? { distanceKm: bt.distanceKm } : {}),
        });
      }
      for (let j = btList.length; j < ivList.length; j++) {
        if (ivList[j]?.id) deleteEventIds.push(ivList[j].id);
      }
    } else if (choice === "keep_both") {
      for (const iv of item.intervals || []) {
        activeRuns.push({ ...iv, source: "intervals", resolvedAt: updatedAt });
      }
      for (const bt of item.biegatak || []) {
        activeRuns.push({ ...bt, source: "biegatak", resolvedAt: updatedAt });
        const alreadyInIv = (item.intervals || []).some((iv) => !runsMismatch(iv, bt));
        if (!alreadyInIv) {
          workoutsToUpsert.push({
            external_id: bt.externalId || `bt-${bt.date}`,
            date: bt.date,
            start_date_local: bt.startDateLocal || `${bt.date}T07:00:00`,
            name: bt.title,
            description: formatRunToIntervalsDescription(bt),
            type: "Run",
            ...(bt.durationMin ? { durationMin: bt.durationMin } : {}),
            ...(bt.distanceKm ? { distanceKm: bt.distanceKm } : {}),
          });
        }
      }
    } else {
      for (const iv of item.intervals || []) {
        activeRuns.push({ ...iv, source: "intervals", resolvedAt: updatedAt });
      }
    }
  }

  return {
    activeRuns: activeRuns.sort((a, b) => String(a.date).localeCompare(String(b.date))),
    workoutsToUpsert,
    deleteEventIds,
    needsIntervalsPush: workoutsToUpsert.length > 0 || deleteEventIds.length > 0,
  };
}

export function mergeResolvedRunsIntoSharedCalendar(
  prevSharedCalendar = null,
  { activeRuns = [], oldest = "", newest = "", updatedAt = new Date().toISOString() } = {},
) {
  const prev = prevSharedCalendar && typeof prevSharedCalendar === "object" ? prevSharedCalendar : {};
  const existing = Array.isArray(prev.sessions) ? prev.sessions : [];
  const inWindow = (d) => (!oldest || d >= oldest) && (!newest || d <= newest);

  const preserved = existing.filter((s) => {
    if (!s) return false;
    if (s.sport !== "biegatak") return true;
    return !inWindow(s.date);
  });

  const nextRunSessions = (Array.isArray(activeRuns) ? activeRuns : []).map((r, idx) => ({
    id: r.id || `run-${r.date}-${idx}`,
    sport: "biegatak",
    date: r.date,
    title: r.title || "Planned Run",
    durationMin: r.durationMin ?? null,
    distanceKm: r.distanceKm ?? null,
    modality: r.modality || "easy",
    intensity: r.intensity || "moderate",
    source: r.source || "intervals",
    status: "accepted",
    acceptanceStatus: "accepted",
    ...(r.distanceKm || r.durationMin
      ? {
          specSummary: [
            r.distanceKm ? `${r.distanceKm} km` : null,
            r.durationMin ? `${r.durationMin}m` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        }
      : {}),
  }));

  return {
    ...prev,
    updatedAt,
    weekStartIso: prev.weekStartIso || oldest || nextRunSessions[0]?.date,
    sessions: [...preserved, ...nextRunSessions].sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))),
  };
}

export function mergeResolvedRunsIntoBiegatakStore(
  prevBiegatakStore = null,
  { activeRuns = [], oldest = "", newest = "", updatedAt = new Date().toISOString() } = {},
) {
  const prev = prevBiegatakStore && typeof prevBiegatakStore === "object" ? prevBiegatakStore : {};
  const prevPlan = prev.orchestratedPlan && typeof prev.orchestratedPlan === "object" ? prev.orchestratedPlan : {};
  const existing = Array.isArray(prevPlan.sessions) ? prevPlan.sessions : [];
  const inWindow = (d) => (!oldest || d >= oldest) && (!newest || d <= newest);

  const outside = existing.filter((s) => s && !inWindow(s.date));
  const nextRunSessions = (Array.isArray(activeRuns) ? activeRuns : []).map((r, idx) => ({
    id: r.id || `run-${r.date}-${idx}`,
    externalId: r.externalId || null,
    date: r.date,
    title: r.title || "Planned Run",
    description: r.description || "",
    durationMin: r.durationMin ?? null,
    distanceKm: r.distanceKm ?? null,
    modality: r.modality || "easy",
    intensity: r.intensity || "moderate",
    source: r.source || "intervals",
  }));

  return {
    ...prev,
    updatedAt,
    orchestratedPlan: {
      ...prevPlan,
      updatedAt,
      sessions: [...outside, ...nextRunSessions].sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))),
    },
  };
}

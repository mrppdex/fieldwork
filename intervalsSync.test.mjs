import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeIntervalsRun,
  extractBiegatakCalendarRuns,
  formatRunToIntervalsDescription,
  reconcileIntervalsWithBiegatak,
  buildResolvedRunningCalendar,
  mergeResolvedRunsIntoSharedCalendar,
  mergeResolvedRunsIntoBiegatakStore,
} from "./coach/intervalsSync.mjs";
import { migrateState, createDefaultProfile } from "./adaptive.mjs";
import { readSameOriginIntervalsCredentials } from "./sync.mjs";

test("normalizeIntervalsRun and formatRunToIntervalsDescription normalize planned runs", () => {
  const norm = normalizeIntervalsRun({
    id: 42,
    external_id: "bt-2026-12-14",
    start_date_local: "2026-12-14T07:00:00",
    name: "Threshold Tempo",
    description: "Warmup + 20m threshold",
    moving_time: 3000,
    distance: 10500,
    type: "Run",
  });
  assert.equal(norm.id, "42");
  assert.equal(norm.externalId, "bt-2026-12-14");
  assert.equal(norm.date, "2026-12-14");
  assert.equal(norm.durationMin, 50);
  assert.equal(norm.distanceKm, 10.5);
  assert.equal(norm.modality, "tempo");
  assert.equal(norm.intensity, "hard");
  assert.equal(norm.source, "intervals");

  const desc = formatRunToIntervalsDescription({
    title: "VO2 Intervals",
    steps: [
      { label: "Warmup", durationMin: 15, targetValue: "5:30/km" },
      { label: "5x3m VO2", durationMin: 15, targetValue: "3:55/km" },
    ],
  });
  assert.ok(desc.includes("- Warmup 15m 5:30/km"));
  assert.ok(desc.includes("- 5x3m VO2 15m 3:55/km"));
});

test("extractBiegatakCalendarRuns prefers orchestratedPlan and filters rejected/out-of-range", () => {
  const runs = extractBiegatakCalendarRuns({
    biegatakStore: {
      orchestratedPlan: {
        sessions: [
          { id: "r1", date: "2026-12-14", title: "Easy Run", durationMin: 40, distanceKm: 7 },
          { id: "r2", date: "2026-12-25", title: "Out of Range", durationMin: 60 },
        ],
      },
    },
    oldest: "2026-12-14",
    newest: "2026-12-20",
  });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].title, "Easy Run");
  assert.equal(runs[0].source, "biegatak");

  const fromShared = extractBiegatakCalendarRuns({
    sharedCalendar: {
      sessions: [
        { id: "s1", sport: "biegatak", date: "2026-12-15", title: "Long Run", minutes: 90, acceptanceStatus: "accepted" },
        { id: "s2", sport: "biegatak", date: "2026-12-16", title: "Skipped", acceptanceStatus: "rejected" },
        { id: "s3", sport: "fieldwork", date: "2026-12-15", title: "Cali" },
      ],
    },
    oldest: "2026-12-14",
    newest: "2026-12-20",
  });
  assert.equal(fromShared.length, 1);
  assert.equal(fromShared[0].title, "Long Run");
});

test("reconcileIntervalsWithBiegatak classifies matched, intervals_only, biegatak_only, and mismatch", () => {
  const rec = reconcileIntervalsWithBiegatak({
    intervalsRuns: [
      normalizeIntervalsRun({ id: "1", date: "2026-12-14", name: "Easy Run", moving_time: 2400, distance: 7000 }),
      normalizeIntervalsRun({ id: "2", date: "2026-12-15", name: "Track Intervals", moving_time: 3000, distance: 10000 }),
      normalizeIntervalsRun({ id: "3", date: "2026-12-16", name: "Threshold", moving_time: 3600, distance: 12000 }),
    ],
    biegatakRuns: [
      { id: "b1", date: "2026-12-14", title: "Easy Run", durationMin: 40, distanceKm: 7, source: "biegatak" },
      { id: "b3", date: "2026-12-16", title: "Recovery Jog", durationMin: 30, distanceKm: 5, source: "biegatak" },
      { id: "b4", date: "2026-12-18", title: "Long Run", durationMin: 95, distanceKm: 18, source: "biegatak" },
    ],
    oldest: "2026-12-14",
    newest: "2026-12-20",
  });

  assert.equal(rec.matchedCount, 1);
  assert.equal(rec.conflictCount, 3);
  const byDate = Object.fromEntries(rec.items.map((i) => [i.date, i]));
  assert.equal(byDate["2026-12-14"].status, "matched");
  assert.equal(byDate["2026-12-15"].status, "intervals_only");
  assert.equal(byDate["2026-12-16"].status, "mismatch");
  assert.equal(byDate["2026-12-18"].status, "biegatak_only");

  const resolved = buildResolvedRunningCalendar({
    reconciliation: rec,
    resolutions: {
      "2026-12-14": "intervals",
      "2026-12-15": "intervals",
      "2026-12-16": "biegatak",
      "2026-12-18": "biegatak",
    },
    updatedAt: "2026-12-14T08:00:00Z",
  });
  assert.equal(resolved.needsIntervalsPush, true);
  assert.equal(resolved.workoutsToUpsert.length, 2);
  assert.equal(resolved.workoutsToUpsert[0].id, "3");
  assert.equal(resolved.workoutsToUpsert[0].name, "Recovery Jog");
  assert.equal(resolved.activeRuns.length, 4);

  const shared = mergeResolvedRunsIntoSharedCalendar(
    {
      updatedAt: "2026-12-13T00:00:00Z",
      sessions: [
        { id: "fw-1", sport: "fieldwork", date: "2026-12-14", title: "Strength" },
        { id: "old-run", sport: "biegatak", date: "2026-12-16", title: "Old" },
      ],
    },
    { activeRuns: resolved.activeRuns, oldest: "2026-12-14", newest: "2026-12-20", updatedAt: "2026-12-14T08:00:00Z" },
  );
  assert.equal(shared.sessions.filter((s) => s.sport === "fieldwork").length, 1);
  assert.equal(shared.sessions.filter((s) => s.sport === "biegatak").length, 4);

  const btStore = mergeResolvedRunsIntoBiegatakStore(
    { orchestratedPlan: { sessions: [{ id: "keep", date: "2026-12-25", title: "Future" }] } },
    { activeRuns: resolved.activeRuns, oldest: "2026-12-14", newest: "2026-12-20", updatedAt: "2026-12-14T08:00:00Z" },
  );
  assert.equal(btStore.orchestratedPlan.sessions.length, 5);
});

test("migrateState preserves runningCalendar and readSameOriginIntervalsCredentials fails safely", () => {
  const migrated = migrateState({
    adaptiveState: {
      profile: createDefaultProfile({}),
      runningCalendar: {
        updatedAt: "2026-12-14T08:00:00Z",
        oldest: "2026-12-14",
        newest: "2026-12-20",
        source: "intervals",
        sessions: [{ id: "1", date: "2026-12-14", title: "Easy Run", durationMin: 40, distanceKm: 7 }],
      },
    },
  });
  assert.equal(migrated.runningCalendar.sessions.length, 1);
  assert.equal(migrated.runningCalendar.sessions[0].title, "Easy Run");
  assert.deepEqual(readSameOriginIntervalsCredentials(), { apiKey: "", athleteId: "" });
});

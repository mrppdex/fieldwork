import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDefaultProfile, generateMesocycle, materializePlannedMicrocycle } from "./adaptive.mjs";
import {
  ORCHESTRATED_PLAN_STORAGE_KEY,
  buildDeterministicStrengthMicrocycle,
  buildFieldworkAthleteDossier,
  getStoredOrchestratedPlan,
  proposeStrengthMicrocycle,
  setStoredOrchestratedPlan,
  validateStrengthMicrocycle,
} from "./coach/sztabOrchestrator.mjs";

function makeBaseState(now = Date.UTC(2026, 11, 1, 10, 0, 0)) {
  const profile = createDefaultProfile({
    goal: "climbing_strength",
    experience: "intermediate",
    primaryPlan: "climb",
    climbFocus: "full",
    sessionMinutes: 35,
    weeklyFrequency: 4,
    climbingGrade: "7a",
    equipment: ["bm1000", "bar", "band", "plates", "dumbbells"],
  });
  const sessions = [
    {
      id: "s-1",
      date: now - 4 * 86400_000,
      plan: "climb",
      seconds: 2100,
      sessionRpe: 7.5,
      exercises: [
        {
          id: "bm-max-hang",
          sets: [{ holdSec: 10, loadKg: 10, rir: 2 }],
        },
        {
          id: "pull-up",
          sets: [{ reps: 8, loadKg: 10, rir: 2 }],
        },
      ],
    },
  ];
  return {
    profile,
    sessions,
    mesocycle: generateMesocycle(profile, sessions, now),
    exerciseState: {},
    lastCheckIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
  };
}

describe("Fieldwork Sztab Orchestrator", () => {
  it("builds a complete physiological & statistical Athlete Dossier", () => {
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);
    const state = makeBaseState(now);
    const dossier = buildFieldworkAthleteDossier(state, state.lastCheckIn, null, now);

    assert.equal(dossier.profile.primaryPlan, "climb");
    assert.equal(dossier.difficultyScalePct, 0);
    assert.ok(dossier.equipmentInventory.equipment.includes("bm1000"));
    assert.ok(dossier.capacityEstimates);
    assert.ok(typeof dossier.multiSystemLoad?.muscular?.ewmaAcwr === "number");
    assert.ok(dossier.multiSystemLoad?.cns);
    assert.ok(dossier.multiSystemLoad?.tendon);
    assert.ok(typeof dossier.multiSystemLoad?.foster?.monotony === "number");
    assert.ok(dossier.muscleVolumeStatus?.lats_teres?.mev > 0);
    assert.equal(dossier.mesocycle.weeks.length, 5);
    assert.equal(dossier.plannedMicrocycle.days.length, 7);
    assert.ok(Array.isArray(dossier.scientificMethods) && dossier.scientificMethods.length >= 4);
    assert.ok(dossier.scientificMethods.every((m) => Array.isArray(m.citations) && m.citations.length > 0));
  });

  it("handles priorityTier=excluded cleanly", async () => {
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);
    const state = makeBaseState(now);
    const res = await proposeStrengthMicrocycle(
      {
        directiveId: "dir-excl-1",
        weekStart: "2026-12-07",
        priorityTier: "excluded",
      },
      { state, now },
    );

    assert.equal(res.plan.orchestratedBy, "sztab");
    assert.equal(res.plan.priorityTier, "excluded");
    assert.equal(res.sessions.length, 0);
    assert.ok(res.plan.days.every((d) => d.isRest));
  });

  it("avoids heavy eccentric lower-body within 48h of qualityRunDates and enforces 48h/2x-week Beastmaker spacing", () => {
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);
    const state = makeBaseState(now);
    const res = buildDeterministicStrengthMicrocycle(
      {
        directiveId: "dir-build-1",
        weekStart: "2026-12-07",
        priorityTier: "primary_peak",
        targetDisciplines: ["climb", "run", "cali"],
        targetMuscles: ["lats_teres", "finger_flexors"],
        excludedMuscles: ["pecs"],
        difficultyScalePct: 15,
        maxSessions: 5,
        maxMinutesPerSession: 40,
        qualityRunDates: ["2026-12-09"],
        heavyLegBlackoutDates: ["2026-12-12"],
      },
      { state, now },
    );

    assert.equal(res.plan.orchestratedBy, "sztab");
    assert.equal(res.plan.difficultyScalePct, 15);
    assert.ok(res.sessions.length >= 3);
    assert.ok(res.athleteDossier);
    assert.ok(res.muscleVolumeSummary);
    assert.ok(res.methodsUsed.length >= 4);
    assert.ok(res.toolTrace.length >= 2);

    const validation = validateStrengthMicrocycle(res.plan, { state, now });
    assert.equal(validation.valid, true, `Unexpected validation warnings: ${validation.warnings.join("; ")}`);
    assert.ok(validation.fingerSessionsCount <= 2);

    // Ensure no session on 2026-12-07, 2026-12-08, 2026-12-09 (48h before qualityRunDate 2026-12-09) has chest or heavy lower
    const preQualityDates = new Set(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-12"]);
    for (const s of res.sessions) {
      if (preQualityDates.has(s.date)) {
        assert.equal(s.heavyLegBlocked, true);
      }
      for (const ex of s.session.blocks?.[1]?.exercises || []) {
        assert.ok(!(ex.primaryMuscles || []).includes("pecs"), `Excluded muscle pecs found on ${s.date}: ${ex.id}`);
      }
    }
  });

  it("persists and reads orchestratedPlan safely in Node & with localStorage, and integrates with materializePlannedMicrocycle", () => {
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);
    const state = makeBaseState(now);
    const store = new Map();
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };

    try {
      const res = buildDeterministicStrengthMicrocycle(
        {
          directiveId: "dir-persist-1",
          weekStart: "2026-12-07",
          priorityTier: "secondary_build",
          targetDisciplines: ["climb", "cali"],
          maxSessions: 3,
          persistToStore: true,
        },
        { state, now },
      );

      assert.ok(store.has(ORCHESTRATED_PLAN_STORAGE_KEY));
      const readBack = getStoredOrchestratedPlan(state);
      assert.equal(readBack.directiveId, "dir-persist-1");
      assert.equal(readBack.orchestratedBy, "sztab");

      state.mesocycle = { ...state.mesocycle, orchestratedBy: "sztab" };
      const materialized = materializePlannedMicrocycle(state, { weekNumber: 1, now });
      assert.equal(materialized.orchestratedBy, "sztab");
      assert.equal(materialized.days.length, 7);

      setStoredOrchestratedPlan(null, state);
      assert.equal(getStoredOrchestratedPlan(state), null);
    } finally {
      if (prevStorage === undefined) {
        delete globalThis.localStorage;
      } else {
        globalThis.localStorage = prevStorage;
      }
    }
  });
});

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { proposeFieldworkMicrocycle } from "./coach/orchestrator.mjs";
import { isFingerHangExercise } from "./coach/validator.mjs";
import {
  EXERCISE_PROFILES,
  createDefaultProfile,
  migrateState,
  exportBackup,
  importBackup,
  getOrchestratedSessionForDate,
} from "./adaptive.mjs";

const HEAVY_ECCENTRIC_IDS = new Set([
  "bulgarian-split-squat",
  "pistol-squat",
  "nordic-hamstring",
  "single-leg-deadlift",
  "jump-squat",
  "jump-lunge",
  "skater-bound",
  "sprawl-jump",
  "single-leg-pogo",
]);

describe("Fieldwork SZTAB Orchestrator & Sub-Focus Alignment", () => {
  it("wraps runCoachTurn, COACH_TOOL_DEFINITIONS, validator, and adaptive mesocycle", async () => {
    const profile = createDefaultProfile({
      primaryPlan: "cali",
      secondaryPlans: ["run", "climb"],
      weeklyFrequency: 3,
      sessionMinutes: 30,
      equipment: ["bar", "band", "bm2000"],
    });

    const result = await proposeFieldworkMicrocycle(
      {
        weekStart: "2026-12-07",
        horizonDays: 7,
        weeklySessions: 3,
        sportRoles: {
          biegatak: "secondary_build",
          fieldwork: "secondary_build",
          cruxlab: "maintenance",
        },
        excludedSports: [],
      },
      { profile, sessions: [], checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} } },
      { peerLoad: [], activePeerNotes: [] },
    );

    assert.equal(result.sport, "fieldwork");
    assert.equal(result.orchestratedBy, "sztab");
    assert.equal(result.sessions.length, 3);
    assert.equal(Object.keys(result.orchestratedSchedule).length, 3);
    assert.equal(result.mesocycle.weeks.length, 5);
    assert.ok(result.toolDefinitionsUsed.includes("build_tailored_session"));
    assert.ok(result.trace.toolCalls.length >= 1);
    for (const s of result.sessions) {
      assert.equal(s.orchestratedBy, "sztab");
      assert.ok(Array.isArray(s.blocks) && s.blocks.length >= 2);
    }
  });

  it("strictly suppresses Beastmaker fingerboard and grip blocks when cruxlab is excluded", async () => {
    const profile = createDefaultProfile({
      primaryPlan: "climb",
      climbFocus: "fingers",
      fingerWorkout: "d",
      secondaryPlans: ["cali"],
      weeklyFrequency: 3,
      sessionMinutes: 35,
      equipment: ["bm1000", "bm2000", "pinch", "bar", "band"],
    });

    const result = await proposeFieldworkMicrocycle(
      {
        weekStart: "2026-12-07",
        horizonDays: 7,
        weeklySessions: 3,
        excludedSports: ["cruxlab"],
        sportRoles: { fieldwork: "primary_peak", cruxlab: "excluded" },
      },
      { profile, sessions: [], checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} } },
      {},
    );

    assert.equal(result.subFocusAlignment.cruxlabExcluded, true);
    assert.equal(result.subFocusAlignment.fingerboardSuppressed, true);

    for (const s of result.sessions) {
      assert.equal(s.suppressFingerboard, true);
      assert.notEqual(s.planId, "climb");
      assert.equal(s.loadEstimate.fingerLoad, 0);
      for (const b of s.blocks || []) {
        for (const ex of b.exercises || []) {
          assert.equal(isFingerHangExercise(ex.id), false, `Unexpected fingerboard exercise ${ex.id}`);
          assert.notEqual(EXERCISE_PROFILES[ex.id]?.pattern, "grip", `Unexpected grip exercise ${ex.id}`);
        }
      }
    }

    for (const w of result.mesocycle.weeks) {
      for (const d of w.days) {
        if (!d.isRest) {
          assert.notEqual(d.planId, "climb");
          assert.notEqual(d.climbFocus, "fingers");
          assert.equal(d.fingerWorkoutId, undefined);
        }
      }
    }
  });

  it("caps heavy eccentric lower-body fatigue within 36-48h of key runs when biegatak is primary_peak", async () => {
    const profile = createDefaultProfile({
      primaryPlan: "run",
      secondaryPlans: ["cali"],
      weeklyFrequency: 3,
      sessionMinutes: 30,
      equipment: ["bar", "bench", "box"],
    });

    const result = await proposeFieldworkMicrocycle(
      {
        weekStart: "2026-12-07",
        horizonDays: 7,
        weeklySessions: 3,
        sportRoles: { biegatak: "primary_peak", fieldwork: "secondary_build" },
        keyRunDates: ["2026-12-08"],
      },
      { profile, sessions: [], checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} } },
      {
        plannedPeerSessions: [
          {
            sport: "biegatak",
            date: "2026-12-08",
            modality: "run_intervals",
            title: "VO2max Track Intervals",
            rpe: 9,
            lowerBodyLoad: 85,
            isKeySession: true,
          },
        ],
      },
    );

    assert.equal(result.subFocusAlignment.biegatakPrimaryPeak, true);
    assert.equal(result.subFocusAlignment.eccentricLowerCapped, true);

    const dec07 = result.orchestratedSchedule["2026-12-07"];
    assert.ok(dec07, "Expected session on 2026-12-07 within 48h of key run on 2026-12-08");
    assert.equal(dec07.capLowerEccentric, true);
    for (const b of dec07.blocks || []) {
      for (const ex of b.exercises || []) {
        assert.equal(
          HEAVY_ECCENTRIC_IDS.has(ex.id),
          false,
          `Unexpected heavy eccentric lower exercise ${ex.id} near key run`,
        );
      }
    }
  });

  it("shifts lower-body allocation toward general strength/calisthenics/mobility when biegatak is excluded", async () => {
    const profile = createDefaultProfile({
      primaryPlan: "run",
      secondaryPlans: ["cali"],
      weeklyFrequency: 3,
      sessionMinutes: 30,
    });

    const result = await proposeFieldworkMicrocycle(
      {
        weekStart: "2026-12-07",
        horizonDays: 7,
        weeklySessions: 3,
        excludedSports: ["biegatak"],
        sportRoles: { biegatak: "excluded", fieldwork: "primary_peak" },
      },
      { profile, sessions: [], checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} } },
      {},
    );

    assert.equal(result.subFocusAlignment.biegatakExcluded, true);
    assert.equal(result.subFocusAlignment.lowerBodyShiftedToGeneralStrength, true);
    for (const s of result.sessions) {
      assert.notEqual(s.planId, "run");
    }
  });

  it("persists and sanitizes adaptive.orchestratedSchedule across migrateState and backup roundtrip", () => {
    const state = migrateState({
      adaptiveState: {
        profile: createDefaultProfile(),
        orchestratedSchedule: {
          "2026-12-08": {
            planId: "cali",
            minutes: 40,
            variantId: "classic",
            title: "Strength · SZTAB",
            focus: "General strength & mobility",
            orchestratedBy: "sztab",
            suppressFingerboard: true,
          },
          "__proto__": { planId: "cali", minutes: 30 },
          "invalid-date": { planId: "cali", minutes: 30 },
        },
      },
    });

    assert.ok(state.orchestratedSchedule["2026-12-08"]);
    assert.equal(state.orchestratedSchedule["2026-12-08"].minutes, 40);
    assert.equal(state.orchestratedSchedule["2026-12-08"].suppressFingerboard, true);
    assert.equal(Object.hasOwn(state.orchestratedSchedule, "invalid-date"), false);

    const todayPlan = getOrchestratedSessionForDate(state, "2026-12-08");
    assert.equal(todayPlan.planId, "cali");

    const backupJson = exportBackup(state);
    const restored = importBackup(backupJson);
    assert.equal(restored.ok, true);
    assert.equal(restored.state.orchestratedSchedule["2026-12-08"].title, "Strength · SZTAB");
  });

  it("registers coach/orchestrator.mjs in sw.js and serve.mjs and bumps sw.js CACHE", () => {
    const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
    const serve = readFileSync(new URL("./serve.mjs", import.meta.url), "utf8");
    assert.ok(sw.includes('"coach/orchestrator.mjs"'));
    assert.ok(serve.includes('"coach/orchestrator.mjs"'));
    assert.equal(sw.includes('CACHE = PREFIX + "42"'), false);
    const cacheMatch = sw.match(/CACHE = PREFIX \+ "(\d+)"/);
    assert.ok(cacheMatch && Number(cacheMatch[1]) >= 43);
  });
});

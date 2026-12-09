import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildAdaptiveSession, computeReadiness, createDefaultProfile } from "./adaptive.mjs";
import { routeSkills } from "./coach/skills.mjs";
import { COACH_TOOL_DEFINITIONS, executeCoachTool } from "./coach/tools.mjs";
import { runCoachTurn } from "./coach/harness.mjs";
import {
  evaluateFieldworkHandoffNotes,
  normalizeFieldworkSessionToLoadEvent,
  summarizePeerLoadForFieldwork,
} from "./coach/crossApp.mjs";

describe("Fieldwork cross-app coordination & PWA bypass", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  const hardRunContext = {
    peerLoad: [
      {
        source_app: "biegatak",
        external_event_id: "run-long-1",
        occurred_at: "2026-12-05T07:00:00Z",
        local_date: "2026-12-05",
        duration_min: 95,
        modality: "run_long",
        rpe: 8.5,
        lower_body_load: 85,
        cardio_load: 82,
        distance_km: 21.1,
        elevation_gain_m: 480,
      },
    ],
    activePeerNotes: [
      {
        id: "note-bt-1",
        from_app: "biegatak",
        to_app: "fieldwork",
        category: "fatigue_warning",
        priority: "high",
        message: "21.1km alpine long run this morning; trim heavy leg volume.",
      },
    ],
  };

  it("normalizes Fieldwork sessions and emits handoff notes for heavy leg/strain sessions", () => {
    const session = {
      id: "fw-1",
      date: now,
      seconds: 2700,
      plan: "run",
      sessionRpe: 9,
      sorenessTags: ["knees"],
      exerciseLogs: [
        { exerciseId: "bulgarian-split-squat", exerciseName: "Bulgarian Split Squat", pattern: "lunge" },
        { exerciseId: "single-leg-bridge", exerciseName: "Single-Leg Bridge", pattern: "hinge" },
      ],
    };
    const ev = normalizeFieldworkSessionToLoadEvent(session, { autoDeloadTriggered: false, newPRs: [] });
    assert.equal(ev.sourceApp, "fieldwork");
    assert.ok(ev.lowerBodyLoad >= 60);

    const notes = evaluateFieldworkHandoffNotes(session, { autoDeloadTriggered: false }, ev);
    assert.ok(notes.some((n) => n.toApp === "biegatak" && n.category === "fatigue_warning"));
    assert.ok(notes.some((n) => n.toApp === "biegatak" && n.category === "injury_caution"));
  });

  it("factors BiegaTak running load into computeReadiness and trims lower-body sets in buildAdaptiveSession", () => {
    const profile = createDefaultProfile({ primaryPlan: "run", experience: "intermediate" });
    const checkIn = { sleep: 4, energy: 4, motivation: 4, soreness: {} };

    const baseReadiness = computeReadiness(checkIn, profile, [], now, null);
    const crossReadiness = computeReadiness(checkIn, profile, [], now, hardRunContext);
    assert.ok(crossReadiness.score < baseReadiness.score);
    assert.equal(crossReadiness.crossApp.lowerBodyFatigue, true);
    assert.ok(crossReadiness.crossApp.warnings.length >= 1);

    const baseSession = buildAdaptiveSession({ profile, checkIn, planId: "run", now, crossAppContext: null });
    const crossSession = buildAdaptiveSession({
      profile,
      checkIn,
      planId: "run",
      now,
      crossAppContext: hardRunContext,
    });
    assert.ok(crossSession.adaptations.some((a) => a.type === "cross_app"));

    const sumMainSets = (sess) =>
      (sess.blocks?.[1]?.exercises || []).reduce((acc, ex) => acc + (Number(ex.targetSets) || 1), 0);
    assert.ok(sumMainSets(crossSession) <= sumMainSets(baseSession));
  });

  it("routes cross_app_coordination skill, executes cross-app tools, and handles local fallback", async () => {
    const skills = routeSkills({
      userMessage: "What should I do today?",
      surface: "home",
      context: { totalSessions: 5, hasCrossAppAlerts: true },
    });
    assert.ok(skills.some((s) => s.id === "cross_app_coordination"));
    assert.ok(COACH_TOOL_DEFINITIONS.some((t) => t.function.name === "get_cross_app_context"));
    assert.ok(COACH_TOOL_DEFINITIONS.some((t) => t.function.name === "acknowledge_peer_coach_note"));
    assert.ok(COACH_TOOL_DEFINITIONS.some((t) => t.function.name === "leave_peer_coach_note"));

    const ctx = {
      now,
      crossAppContext: structuredClone(hardRunContext),
      peerNoteActions: [],
    };
    const summary = executeCoachTool("get_cross_app_context", {}, ctx);
    assert.equal(summary.hardRunWithin48h, true);
    assert.equal(summary.activePeerNotes.length, 1);

    const ack = executeCoachTool("acknowledge_peer_coach_note", { noteId: "note-bt-1" }, ctx);
    assert.equal(ack.ok, true);
    assert.equal(ctx.crossAppContext.activePeerNotes.length, 0);

    const leave = executeCoachTool(
      "leave_peer_coach_note",
      { category: "fatigue_warning", priority: "high", message: "Heavy legs done." },
      ctx,
    );
    assert.equal(leave.ok, true);
    assert.equal(ctx.peerNoteActions.length, 2);

    const turn = await runCoachTurn({
      userMessage: "What should I do today?",
      surface: "home",
      runtimeCtx: {
        state: { profile: createDefaultProfile(), sessions: [], prs: {}, exerciseState: {} },
        checkIn: { sleep: 4, energy: 4, motivation: 4, soreness: {} },
        sessionConfig: { planId: "run", minutes: 30 },
        gearMode: "bodyweight",
        equipmentIds: [],
        crossAppContext: hardRunContext,
        now,
      },
    });
    assert.equal(turn.mode, "local");
    assert.ok(turn.trace.toolCalls.some((t) => t.name === "get_cross_app_context"));
  });

  it("bypasses /api/* and /.netlify/* in sw.js and includes sync.mjs & coach/crossApp.mjs in serve.mjs", () => {
    const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
    const serve = readFileSync(new URL("./serve.mjs", import.meta.url), "utf8");
    assert.ok(sw.includes('"/api/"'));
    assert.ok(sw.includes('"/.netlify/"'));
    assert.ok(sw.includes('"sync.mjs"'));
    assert.ok(sw.includes('"coach/crossApp.mjs"'));
    assert.ok(serve.includes('"sync.mjs"'));
    assert.ok(serve.includes('"coach/crossApp.mjs"'));
  });
  it("enriches load events and handoff notes with fractional muscleSets, eccentric/cns/tendon load, caution hours, and citations", async () => {
    const syncMod = await import("./sync.mjs");
    assert.equal(typeof syncMod.buildFieldworkAthleteDossier, "function");
    assert.equal(typeof syncMod.proposeStrengthMicrocycle, "function");
    assert.equal(typeof syncMod.getStoredOrchestratedPlan, "function");
    assert.equal(typeof syncMod.setStoredOrchestratedPlan, "function");

    const ev = normalizeFieldworkSessionToLoadEvent(
      {
        id: "fw-rich-1",
        date: Date.UTC(2026, 11, 1, 9, 0, 0),
        seconds: 2400,
        plan: "run",
        sessionRpe: 8.5,
        difficultyScalePct: 15,
        exerciseLogs: [
          { exerciseId: "bulgarian-split-squat", exerciseName: "Bulgarian Split Squat", setsCompleted: 4 },
          { exerciseId: "kb-rdl", exerciseName: "Kettlebell RDL", setsCompleted: 3 },
        ],
      },
      { autoDeloadTriggered: false, newPRs: [] },
    );
    assert.ok(ev.muscleSets.quads >= 3);
    assert.ok(ev.muscleSets.hamstrings >= 3);
    assert.ok(ev.eccentricLoad > 0);
    assert.ok(ev.cnsLoad > 0);
    assert.ok(ev.tendonLoad > 0);
    assert.ok(ev.averageDifficulty >= 5);
    assert.equal(ev.difficultyScalePct, 15);
    assert.ok(ev.concurrentRunCautionHours >= 24);
    assert.ok(Array.isArray(ev.methodsCited) && ev.methodsCited.length >= 2);

    const notes = evaluateFieldworkHandoffNotes(
      {
        id: "fw-rich-1",
        date: Date.UTC(2026, 11, 1, 9, 0, 0),
        seconds: 2400,
        plan: "run",
        sessionRpe: 8.5,
      },
      {},
      ev,
    );
    assert.ok(notes.length >= 1);
    assert.ok(notes[0].concurrentRunCautionHours >= 24);
    assert.ok(Array.isArray(notes[0].methodsCited) && notes[0].methodsCited.length >= 2);
  });

  it("emits CruxLab fingerboard handoff notes and blocks Beastmaker hangs when CruxLab reports heavy climbing", () => {
    const fingerSession = {
      id: "fw-hang-1",
      date: now,
      seconds: 2400,
      plan: "climb",
      fingerWorkout: true,
      sessionRpe: 8.5,
      sorenessTags: ["fingers"],
      exerciseLogs: [
        { exerciseId: "bm-max-hang", exerciseName: "Beastmaker 20mm Max Hang", pattern: "grip" },
      ],
    };
    const ev = normalizeFieldworkSessionToLoadEvent(fingerSession, { autoDeloadTriggered: false, newPRs: [] });
    assert.ok(ev.fingerLoad >= 45);
    const notes = evaluateFieldworkHandoffNotes(fingerSession, { autoDeloadTriggered: false }, ev);
    assert.ok(notes.some((n) => n.toApp === "cruxlab" && n.category === "fatigue_warning"));
    assert.ok(notes.some((n) => n.toApp === "cruxlab" && n.category === "injury_caution"));

    const heavyClimbContext = {
      peerLoad: [
        {
          source_app: "cruxlab",
          external_event_id: "cl-1",
          occurred_at: "2026-12-05T08:00:00Z",
          local_date: "2026-12-05",
          duration_min: 100,
          modality: "climbing_boulder",
          rpe: 8.5,
          finger_load: 82,
          upper_body_load: 75,
        },
      ],
      activePeerNotes: [],
    };
    const profile = createDefaultProfile({ primaryPlan: "climb", experience: "intermediate" });
    const readiness = computeReadiness({ sleep: 4, energy: 4, motivation: 4, soreness: {} }, profile, [], now, heavyClimbContext);
    assert.equal(readiness.crossApp.fingerFatigue, true);
    assert.equal(readiness.fingerGuardrail.blocked, true);
  });
>>>>>>> origin/main
});

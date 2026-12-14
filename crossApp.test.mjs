import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applySztabProposalDecision,
  buildAdaptiveSession,
  computeReadiness,
  createDefaultProfile,
  generateMesocycle,
  materializePlannedMicrocycle,
  migrateState,
  resolveMesocycleCurrentWeek,
} from "./adaptive.mjs";
import {
  collectRecentFieldworkLoadEvents,
  createFieldworkSyncBridge,
} from "./sync.mjs";
import { routeSkills } from "./coach/skills.mjs";
import { COACH_TOOL_DEFINITIONS, executeCoachTool } from "./coach/tools.mjs";
import { runCoachTurn } from "./coach/harness.mjs";
import {
  evaluateFieldworkHandoffNotes,
  normalizeFieldworkSessionToLoadEvent,
  parseNoteContext,
  summarizePeerLoadForFieldwork,
} from "./coach/crossApp.mjs";
import { proposeFieldworkMicrocycle } from "./coach/orchestrator.mjs";
import {
  FIELDWORK_APP_META,
  formatFieldworkVersionLabel,
  mergeFieldworkAppMeta,
  refreshFieldworkAppMeta,
} from "./meta.mjs";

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

  it("handles note context_json, camelCase fromApp, multi-session microcycles, and FIELDWORK_APP_META fallbacks", async () => {
    assert.deepEqual(parseNoteContext({ context: { kind: "plan_acceptance" } }), { kind: "plan_acceptance" });
    assert.deepEqual(parseNoteContext({ context_json: '{"kind":"plan_acceptance","proposalId":"p1"}' }), {
      kind: "plan_acceptance",
      proposalId: "p1",
    });
    assert.equal(parseNoteContext({ context_json: "{bad-json" }), null);

    const camelSummary = summarizePeerLoadForFieldwork(
      {
        peerLoad: [],
        activePeerNotes: [
          {
            id: "n-cx-camel",
            fromApp: "cruxlab",
            category: "fatigue_warning",
            priority: "high",
            message: "Heavy boulder limit session",
          },
        ],
      },
      now,
    );
    assert.equal(camelSummary.heavyClimbWithin48h, true);
    assert.ok(camelSummary.fingerFatigueScore >= 70);

    const multi = await proposeFieldworkMicrocycle(
      {
        weekStart: "2026-12-14",
        slotAssignments: [
          { date: "2026-12-14", slot: "am", trackId: "fingerboard", planId: "climb", climbFocus: "fingers", minutes: 30 },
          { date: "2026-12-14", slot: "pm", trackId: "handstands", planId: "hands", minutes: 20 },
        ],
      },
      { adaptive: { profile: createDefaultProfile({ equipment: ["bm2000"] }), sessions: [] } },
    );
    assert.equal(multi.sessions.length, 2);
    assert.equal(multi.scheduleSessions.length, 2);
    assert.notEqual(multi.sessions[0].id, multi.sessions[1].id);
    assert.ok(multi.orchestratedSchedule["2026-12-14"]);

    assert.equal(FIELDWORK_APP_META.id, "strength");
    assert.equal(formatFieldworkVersionLabel({ version: "1.0.0", gitUpdatedAt: "2026-12-11" }), "v1.0.0 · updated 2026-12-11");
    assert.equal(formatFieldworkVersionLabel({ version: "1.0.0", gitUpdatedAt: null }), "v1.0.0 · git date unavailable");
    assert.equal(
      mergeFieldworkAppMeta(FIELDWORK_APP_META, { version: "1.0.1", gitUpdatedAt: null }).gitUpdatedAt,
      "2026-12-11",
    );

    const refreshed = await refreshFieldworkAppMeta(
      async () => new Response(JSON.stringify({ apps: { strength: { version: "1.0.2", gitUpdatedAt: null } } }), { status: 200 }),
      FIELDWORK_APP_META,
      { force: true },
    );
    assert.equal(refreshed.version, "1.0.2");
    assert.equal(refreshed.gitUpdatedAt, "2026-12-11");

    const sw = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
    const serve = readFileSync(new URL("./serve.mjs", import.meta.url), "utf8");
    assert.ok(sw.includes('"meta.mjs"'));
    assert.ok(serve.includes('"meta.mjs"'));
  });

  it("handles multi-session-per-day SZTAB proposal acceptance by session id / trackId without collapsing same-day sessions", () => {
    const base = migrateState({
      adaptiveState: {
        profile: createDefaultProfile({}),
        pendingSztabProposal: {
          proposalId: "sztab-prop-multi-day",
          weekStartIso: "2026-12-14",
          sessions: [
            {
              id: "sz-fw-strength-2026-12-14",
              date: "2026-12-14",
              slot: "am",
              trackId: "strength",
              planId: "cali",
              minutes: 35,
              title: "Upper Strength AM",
            },
            {
              id: "sz-fw-hands-2026-12-14",
              date: "2026-12-14",
              slot: "pm",
              trackId: "handstands",
              planId: "hands",
              minutes: 25,
              title: "Handstand Balance PM",
            },
          ],
        },
      },
    });

    // Partial accept by session ID: accept only strength, reject handstands
    const partialById = applySztabProposalDecision(base, {
      selectedDates: ["sz-fw-strength-2026-12-14"],
      decision: "accept",
      decidedAt: "2026-12-14T08:00:00Z",
    });
    assert.equal(partialById.acceptedSessions.length, 1);
    assert.equal(partialById.rejectedSessions.length, 1);
    assert.equal(partialById.acceptedSessions[0].id, "sz-fw-strength-2026-12-14");
    assert.equal(partialById.rejectedSessions[0].id, "sz-fw-hands-2026-12-14");
    assert.equal(partialById.ledgerEntries["sz-fw-strength-2026-12-14"].status, "accepted");
    assert.equal(partialById.ledgerEntries["sz-fw-hands-2026-12-14"].status, "rejected");

    // Partial accept by composite `${date}|${trackId}`: accept only handstands
    const partialByTrack = applySztabProposalDecision(base, {
      selectedDates: ["2026-12-14|handstands"],
      decision: "accept",
      decidedAt: "2026-12-14T08:05:00Z",
    });
    assert.equal(partialByTrack.acceptedSessions.length, 1);
    assert.equal(partialByTrack.rejectedSessions.length, 1);
    assert.equal(partialByTrack.acceptedSessions[0].id, "sz-fw-hands-2026-12-14");
    assert.equal(partialByTrack.rejectedSessions[0].id, "sz-fw-strength-2026-12-14");

    // Accept all preserves both sessions in orchestratedSchedule['2026-12-14'].sessions without losing cali
    const acceptAll = applySztabProposalDecision(base, {
      decision: "accept",
      decidedAt: "2026-12-14T08:10:00Z",
    });
    assert.equal(acceptAll.acceptedSessions.length, 2);
    assert.equal(acceptAll.rejectedSessions.length, 0);
    const schedDay = acceptAll.nextState.orchestratedSchedule["2026-12-14"];
    assert.equal(schedDay.planId, "cali");
    assert.equal(schedDay.sessions.length, 2);
    assert.deepEqual(
      schedDay.sessions.map((s) => s.planId),
      ["cali", "hands"],
    );

    // Round-trips cleanly through migrateState
    const roundtrip = migrateState({ adaptiveState: acceptAll.nextState });
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions.length, 2);
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions[0].planId, "cali");
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions[1].planId, "hands");
  });

  it("derives mesocycle currentWeek from startDate (epoch ms or ISO) and clamps 1..weekCount (#82)", () => {
    const profile = createDefaultProfile({ primaryPlan: "climb", experience: "intermediate" });
    const startMs = 1796224337515; // 2026-12-02T15:12:17.515Z (Wed, Week 1 Mon 2026-11-30)
    const dec14Ms = Date.parse("2026-12-14T16:10:00Z"); // Mon, Week 3
    const meso = generateMesocycle(profile, [], startMs);
    assert.equal(meso.currentWeek, 1);

    // Issue #82 exact case: started 2026-12-02, evaluated 2026-12-14 -> Week 3
    assert.equal(resolveMesocycleCurrentWeek(meso, dec14Ms), 3);
    assert.equal(
      resolveMesocycleCurrentWeek({ ...meso, startDate: "2026-12-02" }, dec14Ms),
      3,
    );

    // Clamping: future startDate -> 1; far future evaluation -> weekCount (5)
    assert.equal(
      resolveMesocycleCurrentWeek({ ...meso, startDate: "2026-12-28" }, dec14Ms),
      1,
    );
    assert.equal(
      resolveMesocycleCurrentWeek(meso, Date.parse("2027-03-01T12:00:00Z")),
      5,
    );

    // Manual override stays during same week and advances next Monday
    const manualMeso = { ...meso, currentWeek: 2, manualWeekSetAt: Date.parse("2026-12-14T10:00:00Z") };
    assert.equal(resolveMesocycleCurrentWeek(manualMeso, Date.parse("2026-12-18T12:00:00Z")), 2);
    assert.equal(resolveMesocycleCurrentWeek(manualMeso, Date.parse("2026-12-21T08:00:00Z")), 3);

    // migrateState, buildAdaptiveSession, and materializePlannedMicrocycle all honor derived currentWeek
    const migrated = migrateState({
      adaptiveState: { profile, mesocycle: meso, sessions: [] },
      now: dec14Ms,
    });
    assert.equal(migrated.mesocycle.currentWeek, 3);

    const built = buildAdaptiveSession({ profile, mesocycle: meso, now: dec14Ms });
    assert.equal(built.weekNumber, 3);

    const micro = materializePlannedMicrocycle(
      { profile, mesocycle: meso, sessions: [] },
      { now: dec14Ms },
    );
    assert.equal(micro.weekNumber, 3);
  });

  it("queues Fieldwork load events when signed out and flushes + backfills recent sessions on init/sync (#75)", async () => {
    const storeMap = new Map();
    const prevWindow = globalThis.window;
    const prevNavigator = globalThis.navigator;
    globalThis.window = {
      location: { protocol: "https:" },
      localStorage: {
        getItem: (k) => storeMap.get(k) ?? null,
        setItem: (k, v) => storeMap.set(k, String(v)),
        removeItem: (k) => storeMap.delete(k),
      },
      addEventListener: () => {},
    };
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: true },
      configurable: true,
    });

    try {
      const refNow = Date.now();
      const sess5 = {
        id: "sess-1796600000000-5",
        date: refNow - 3 * 86_400_000,
        seconds: 1800,
        plan: "climb",
        sessionRpe: 8,
        exerciseLogs: [{ exerciseId: "bm-max-hang", exerciseName: "Beastmaker Max Hang" }],
      };
      const sess7 = {
        id: "sess-1796800000000-7",
        date: refNow - 1 * 86_400_000,
        seconds: 2100,
        plan: "cali",
        sessionRpe: 7.5,
        exerciseLogs: [{ exerciseId: "pull-up", exerciseName: "Pull-Up" }],
      };

      const collected = collectRecentFieldworkLoadEvents(
        { adaptive: { sessions: [sess5, sess7] } },
        refNow,
      );
      assert.deepEqual(
        collected.map((e) => e.externalEventId),
        ["sess-1796600000000-5", "sess-1796800000000-7"],
      );

      const pushedBatches = [];
      let signedInUser = null;
      const fakeSdk = {
        createCloudSyncClient: () => ({
          init: async () => {},
          getCurrentUser: () => signedInUser,
          getStatus: () => ({ user: signedInUser, state: signedInUser ? "synced" : "signed_out", revision: 1, error: null }),
          fetchCoachContext: async () => ({ peerLoad: [], activePeerNotes: [] }),
          pushLoadEvents: async (events) => {
            pushedBatches.push(events);
            return { ok: true };
          },
          createPeerNote: async () => ({ ok: true }),
          syncNow: async () => {},
          schedulePush: () => {},
          signOut: async () => {},
        }),
      };

      const bridge = createFieldworkSyncBridge({
        readLocalState: () => ({ adaptive: { sessions: [sess5, sess7] } }),
        writeLocalState: () => {},
        hasLocalData: () => true,
        mergeLocalAndRemote: (l) => l,
        sdkLoader: async () => fakeSdk,
      });

      // 1. Before init / signed out: pushLoadAndNotes queues locally without firing network calls
      const queuedEv = normalizeFieldworkSessionToLoadEvent(sess7, {});
      await bridge.pushLoadAndNotes([queuedEv], []);
      assert.equal(pushedBatches.length, 0);
      assert.ok(storeMap.get("fieldwork.pendingCrossAppOps.v1"));

      // 2. Init while signed in: flushes pending local queue AND backfills recent sessions (sess-...-5, -7)
      signedInUser = { id: "user-pawel", email: "pawel@example.com" };
      await bridge.init();
      const allPushedIds = pushedBatches.flat().map((e) => e.externalEventId);
      assert.ok(allPushedIds.includes("sess-1796600000000-5"));
      assert.ok(allPushedIds.includes("sess-1796800000000-7"));
      assert.equal(storeMap.get("fieldwork.pendingCrossAppOps.v1"), undefined);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevNavigator === undefined) delete globalThis.navigator;
      else Object.defineProperty(globalThis, "navigator", { value: prevNavigator, configurable: true });
    }
  });
});

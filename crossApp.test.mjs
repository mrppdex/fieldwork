import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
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
    assert.equal(COACH_TOOL_DEFINITIONS.some((t) => t.function.name === "acknowledge_peer_coach_note"), false);
    assert.equal(COACH_TOOL_DEFINITIONS.some((t) => t.function.name === "leave_peer_coach_note"), false);

    const ctx = {
      now,
      crossAppContext: structuredClone(hardRunContext),
    };
    const summary = executeCoachTool("get_cross_app_context", {}, ctx);
    assert.equal(summary.hardRunWithin48h, true);
    assert.equal(summary.activePeerNotes.length, 1);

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
    assert.equal(syncMod.buildFieldworkAthleteDossier, undefined);
    assert.equal(syncMod.proposeStrengthMicrocycle, undefined);
    assert.equal(syncMod.getStoredOrchestratedPlan, undefined);
    assert.equal(syncMod.setStoredOrchestratedPlan, undefined);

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

  it("preserves MCP coach orchestratedSchedule metadata and multi-session entries through migrateState without clobbering orchestratedBy", () => {
    const base = migrateState({
      adaptiveState: {
        profile: createDefaultProfile({}),
        orchestratedSchedule: {
          "2026-12-14": {
            id: "mcp-fw-2026-12-14",
            date: "2026-12-14",
            planId: "cali",
            minutes: 35,
            origin: "coach",
            orchestratedBy: "mcp",
            ownership: "coach",
            targetRpe: 7.5,
            status: "planned",
            sessions: [
              {
                id: "mcp-fw-strength-2026-12-14",
                date: "2026-12-14",
                slot: "am",
                trackId: "strength",
                planId: "cali",
                minutes: 35,
                origin: "coach",
                orchestratedBy: "mcp",
                title: "Upper Strength AM",
              },
              {
                id: "mcp-fw-hands-2026-12-14",
                date: "2026-12-14",
                slot: "pm",
                trackId: "handstands",
                planId: "hands",
                minutes: 25,
                origin: "coach",
                orchestratedBy: "mcp",
                title: "Handstand Balance PM",
              },
            ],
          },
        },
      },
    });

    const schedDay = base.orchestratedSchedule["2026-12-14"];
    assert.equal(schedDay.origin, "coach");
    assert.equal(schedDay.orchestratedBy, "mcp");
    assert.equal(schedDay.ownership, "coach");
    assert.equal(schedDay.targetRpe, 7.5);
    assert.equal(schedDay.status, "planned");
    assert.equal(schedDay.sessions.length, 2);
    assert.deepEqual(
      schedDay.sessions.map((s) => s.planId),
      ["cali", "hands"],
    );
    assert.equal(schedDay.sessions[0].orchestratedBy, "mcp");

    // Round-trips cleanly through migrateState
    const roundtrip = migrateState({ adaptiveState: base });
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions.length, 2);
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions[0].planId, "cali");
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].sessions[1].planId, "hands");
    assert.equal(roundtrip.orchestratedSchedule["2026-12-14"].orchestratedBy, "mcp");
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

      // 3. Athlete RPE & per-set strength logs propagate with rpeSource='athlete' and sets[] (#87)
      const setEv = normalizeFieldworkSessionToLoadEvent({
        id: "sess-sets-1",
        plan: "cali",
        date: Date.parse("2026-12-14T18:00:00Z"),
        seconds: 2400,
        sessionRpe: 8,
        rpeSource: "athlete",
        exercises: [
          {
            id: "weighted-pullup",
            name: "Weighted Pull-Up",
            sets: [
              { loadKg: 20, reps: 5, rpe: 8 },
              { loadKg: 20, reps: 5, rpe: 8.5 },
            ],
          },
        ],
      });
      assert.equal(setEv.metadata.rpeSource, "athlete");
      assert.equal(setEv.metadata.sets.length, 2);
      assert.deepEqual(setEv.metadata.sets[0], {
        exercise: "Weighted Pull-Up",
        loadKg: 20,
        reps: 5,
        rir: 2,
      });
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevNavigator === undefined) delete globalThis.navigator;
      else Object.defineProperty(globalThis, "navigator", { value: prevNavigator, configurable: true });
    }
  });

  it("MCP token bridge guards signed-out calls and supports fetch fallback + SDK delegation", async () => {
    const prevFetch = globalThis.fetch;
    const fetchCalls = [];
    globalThis.fetch = async (url, init = {}) => {
      fetchCalls.push({ url, init });
      if (url === "/api/sync/mcp-tokens" && (!init.method || init.method === "GET")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tokens: [{ id: "tok-1", label: "Claude", tokenPrefix: "mcp_abc" }],
            endpoints: { proxy: "/mcp", direct: "https://example.com/mcp" },
          }),
        };
      }
      if (url === "/api/sync/mcp-tokens" && init.method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            token: "mcp_secret_value",
            key: { id: "tok-2", label: "Cursor", tokenPrefix: "mcp_def" },
          }),
        };
      }
      if (url === "/api/sync/mcp-tokens/tok-2" && init.method === "DELETE") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, revokedId: "tok-2" }),
        };
      }
      return { ok: false, status: 404, json: async () => ({ error: "Not found" }) };
    };

    try {
      let signedInUser = null;
      const fakeSdk = {
        createCloudSyncClient: () => ({
          init: async () => {},
          getCurrentUser: () => signedInUser,
          getStatus: () => ({ user: signedInUser, state: signedInUser ? "synced" : "signed_out", revision: 1 }),
          pushLoadEvents: async () => ({ ok: true }),
          fetchCoachContext: async () => null,
          syncNow: async () => {},
          schedulePush: () => {},
          signOut: async () => {},
        }),
      };

      const bridge = createFieldworkSyncBridge({
        readLocalState: () => ({}),
        writeLocalState: () => {},
        hasLocalData: () => false,
        mergeLocalAndRemote: (l) => l,
        sdkLoader: async () => fakeSdk,
      });

      // Signed out: must never fire /api/sync/mcp-tokens
      const emptyRes = await bridge.listMcpTokens();
      assert.deepEqual(emptyRes, { tokens: [], endpoints: null });
      await assert.rejects(() => bridge.createMcpToken({ label: "Blocked" }), /Sign in/);
      await assert.rejects(() => bridge.revokeMcpToken("tok-1"), /Sign in/);
      assert.equal(fetchCalls.length, 0);

      // Signed in: falls back to same-origin fetch when SDK lacks MCP token methods
      signedInUser = { id: "user-1", email: "athlete@example.com" };
      await bridge.init();

      const listed = await bridge.listMcpTokens();
      assert.equal(listed.tokens.length, 1);
      assert.equal(listed.endpoints.proxy, "/mcp");
      assert.equal(fetchCalls[0].init.credentials, "same-origin");

      const created = await bridge.createMcpToken({ label: "Cursor", expiresInDays: 30 });
      assert.equal(created.token, "mcp_secret_value");
      assert.equal(fetchCalls[1].init.method, "POST");
      assert.equal(fetchCalls[1].init.credentials, "same-origin");

      const revoked = await bridge.revokeMcpToken("tok-2");
      assert.equal(revoked.revokedId, "tok-2");
      assert.equal(fetchCalls[2].init.method, "DELETE");
      assert.equal(fetchCalls[2].init.credentials, "same-origin");

      // SDK delegation when methods are present
      let sdkDelegated = 0;
      fakeSdk.listMcpTokens = async () => {
        sdkDelegated += 1;
        return { tokens: [], endpoints: { proxy: "/mcp" } };
      };
      fakeSdk.createMcpToken = async (inp) => {
        sdkDelegated += 1;
        return { ok: true, token: "sdk_tok", key: { id: "tok-sdk", label: inp.label } };
      };
      fakeSdk.revokeMcpToken = async (id) => {
        sdkDelegated += 1;
        return { ok: true, revokedId: id };
      };
      await bridge.listMcpTokens();
      await bridge.createMcpToken({ label: "SDK" });
      await bridge.revokeMcpToken("tok-sdk");
      assert.equal(sdkDelegated, 3);
      assert.equal(fetchCalls.length, 3);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
